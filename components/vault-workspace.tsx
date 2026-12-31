"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { AppSidebar, MobileNavButton } from "@/components/app-sidebar";
import { MaterialIcon } from "@/components/material-icon";
import { MediaGallery } from "@/components/media-gallery";
import { MediaLightbox } from "@/components/media-lightbox";
import { UploadDrawer } from "@/components/upload-drawer";
import type { StoredVault } from "@/lib/db";
import { toGalleryItems, vaultItemsToGallery } from "@/lib/media/gallery";
import { deleteMediaItem } from "@/lib/media/delete";
import { toggleMediaPrivacy } from "@/lib/media/privacy";
import {
  ensureServiceWorkerControl,
  registerStreamBridge,
  rememberMediaMetadata,
} from "@/lib/media/stream-bridge";
import type { GalleryMediaItem, VaultMediaItem } from "@/lib/media/types";
import {
  holdUploadWakeLock,
  releaseUploadWakeLock,
} from "@/lib/upload/background";
import {
  queueUploadFiles,
  subscribeUploadQueue,
} from "@/lib/upload/controller";
import type { UploadQueueSnapshot } from "@/lib/upload/types";
import { parseVaultView } from "@/lib/nav";

type VisibilityFilter = "all" | "aes-256" | "tg-public";

type VaultWorkspaceProps = {
  vault: StoredVault | null;
  phone: string | null;
  telegramUserId: string | null;
  statusLabel: string;
  connected: boolean;
  onLockVault: () => void;
  onConnect: () => void;
};

function matchesQuery(item: GalleryMediaItem, query: string) {
  if (!query) {
    return true;
  }
  const haystack = [item.filename, item.id, item.dHash ?? "", item.mimeType]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

export function VaultWorkspace({
  vault,
  phone,
  telegramUserId,
  statusLabel,
  connected,
  onLockVault,
  onConnect,
}: VaultWorkspaceProps) {
  const searchParams = useSearchParams();
  const searchRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const nav = parseVaultView(searchParams.get("view"));
  const [filter, setFilter] = useState<VisibilityFilter>("all");
  const [query, setQuery] = useState("");
  const [queue, setQueue] = useState<UploadQueueSnapshot>({
    jobs: [],
    paused: false,
    activeJobId: null,
    bytesPerSecond: 0,
    uploadedBytesByFile: {},
  });
  const [media, setMedia] = useState<GalleryMediaItem[]>([]);
  const [albums, setAlbums] = useState<Array<{ id: string; title: string; itemCount: number }>>([]);
  const [shareLinks, setShareLinks] = useState<Array<{ id: string; albumId: string }>>([]);
  const [activeItem, setActiveItem] = useState<GalleryMediaItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const reloadMediaRef = useRef<(() => Promise<void>) | null>(null);
  const previousActiveUploads = useRef(0);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => subscribeUploadQueue(setQueue), []);

  useEffect(() => {
    void ensureServiceWorkerControl();
    return registerStreamBridge(telegramUserId ?? "");
  }, [telegramUserId]);

  useEffect(() => {
    if (!connected || !telegramUserId) {
      return;
    }

    let cancelled = false;

    async function loadVaultMedia() {
      const response = await fetch(
        `/api/media?telegramUserId=${encodeURIComponent(telegramUserId ?? "")}`,
      );
      const payload = (await response.json()) as { items?: VaultMediaItem[] };
      const items = payload.items ?? [];
      for (const item of items) {
        rememberMediaMetadata(item);
      }
      if (!cancelled) {
        setMedia(vaultItemsToGallery(items));
      }
      const gallery = await toGalleryItems(items);
      if (!cancelled) {
        setMedia(gallery);
      }
    }

    reloadMediaRef.current = loadVaultMedia;
    void loadVaultMedia();
    let primed = false;
    let seenDoneIds = new Set<string>();
    const unsubscribe = subscribeUploadQueue((snapshot) => {
      const doneIds = snapshot.jobs
        .filter((job) => job.status === "done")
        .map((job) => job.id);
      if (!primed) {
        seenDoneIds = new Set(doneIds);
        primed = true;
        return;
      }
      if (doneIds.some((id) => !seenDoneIds.has(id))) {
        seenDoneIds = new Set(doneIds);
        void loadVaultMedia();
      }
    });

    return () => {
      cancelled = true;
      reloadMediaRef.current = null;
      unsubscribe();
    };
  }, [connected, telegramUserId]);

  useEffect(() => {
    if (!connected || !telegramUserId) {
      return;
    }

    void Promise.all([
      fetch(`/api/albums?telegramUserId=${encodeURIComponent(telegramUserId)}`).then((res) => res.json()),
      fetch(`/api/share-links?telegramUserId=${encodeURIComponent(telegramUserId)}`).then((res) => res.json()),
    ]).then(([albumPayload, linkPayload]) => {
      setAlbums(albumPayload.albums ?? []);
      setShareLinks(linkPayload.links ?? []);
    });
  }, [connected, telegramUserId]);

  const galleryItems = useMemo(
    () => (connected && telegramUserId ? media : []),
    [connected, media, telegramUserId],
  );
  const visibleAlbums = connected && telegramUserId ? albums : [];
  const visibleShareLinks = connected && telegramUserId ? shareLinks : [];

  const visibleItems = useMemo(() => {
    const normalized = query.trim().toLowerCase().replace(/^#/, "");
    return galleryItems.filter((item) => {
      if (filter !== "all" && item.visibility !== filter) {
        return false;
      }
      if (nav === "large-videos" && !item.isLargeVideo) {
        return false;
      }
      return matchesQuery(item, normalized);
    });
  }, [filter, galleryItems, nav, query]);

  const fingerprint = vault?.vaultChannelId
    ? `0x${vault.vaultChannelId.slice(0, 4)}...${vault.vaultChannelId.slice(-4)}`
    : "0x7a2f...c91b";

  const activeJobs = queue.jobs.filter((job) => job.status !== "done");
  const uploading = connected && activeJobs.length > 0 && !queue.paused;

  useEffect(() => {
    if (uploading) {
      void holdUploadWakeLock();
    } else {
      void releaseUploadWakeLock();
    }
  }, [uploading]);

  useEffect(() => {
    const activeCount = activeJobs.length;
    if (previousActiveUploads.current > 0 && activeCount === 0) {
      void reloadMediaRef.current?.();
    }
    previousActiveUploads.current = activeCount;
  }, [activeJobs.length]);

  async function handleDeleteMedia(item: GalleryMediaItem) {
    if (!telegramUserId) {
      return;
    }
    const confirmed = window.confirm(
      `Delete ${item.filename} from this vault and Telegram?`,
    );
    if (!confirmed) {
      return;
    }

    setBusyId(item.id);
    setActionError(null);
    try {
      await deleteMediaItem(item.id, telegramUserId);
      setMedia((current) => current.filter((entry) => entry.id !== item.id));
      setActiveItem((current) => (current?.id === item.id ? null : current));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not delete media.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleTogglePrivacy(item: GalleryMediaItem) {
    if (!telegramUserId) {
      return;
    }
    setBusyId(item.id);
    setActionError(null);
    try {
      const updated = await toggleMediaPrivacy(item.id, telegramUserId);
      rememberMediaMetadata(updated);
      const gallery = await toGalleryItems([updated]);
      setMedia((current) =>
        current.map((entry) => (entry.id === item.id ? gallery[0] ?? entry : entry)),
      );
      setActiveItem((current) =>
        current?.id === item.id ? gallery[0] ?? current : current,
      );
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not change visibility.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex min-h-screen bg-canvas">
      <AppSidebar
        active={nav}
        connected={connected}
        phone={phone}
        fingerprint={fingerprint}
        mobileOpen={mobileNavOpen}
        onMobileOpenChange={setMobileNavOpen}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-topbar-height flex-wrap items-center justify-between gap-lg border-b border-border-subtle bg-canvas/90 px-xl py-md backdrop-blur-md">
          <div className="flex min-w-[280px] flex-1 flex-wrap items-center gap-lg">
            <MobileNavButton onClick={() => setMobileNavOpen(true)} />
            <form
              role="search"
              className="relative flex w-full max-w-[28rem] items-center"
              onSubmit={(event) => event.preventDefault()}
            >
              <MaterialIcon
                name="search"
                size={18}
                className="pointer-events-none absolute left-3 text-text-muted"
              />
              <input
                ref={searchRef}
                id="vault-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Search encrypted media, tags, or shard hashes"
                placeholder="Search files, #tags, or 0x hash..."
                className="w-full rounded-input border border-border-subtle bg-surface-elevated py-sm pr-14 pl-10 text-body-md text-text-primary placeholder:text-text-muted transition-colors duration-120 ease-out focus:border-electric-indigo focus:ring-1 focus:ring-electric-indigo focus:outline-none"
              />
              <span className="pointer-events-none absolute right-2.5 rounded-sm border border-border-subtle bg-surface-hover px-sm py-xs font-mono text-mono-sm text-text-muted">
                ⌘K
              </span>
            </form>

            <div role="group" aria-label="Visibility filter" className="flex items-center gap-sm">
              {(
                [
                  ["all", "All"],
                  ["aes-256", "Private Vault"],
                  ["tg-public", "Public on TG"],
                ] as const
              ).map(([value, label]) => {
                const active = filter === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(value)}
                    className={`rounded-full px-md py-1.5 font-label text-label-md transition-colors duration-120 ease-out ${
                      active
                        ? "bg-primary text-on-primary"
                        : "border border-border-subtle bg-surface-elevated text-text-muted hover:bg-surface-hover hover:text-text-primary"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-md">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              accept="image/*,video/*,.dng,.raf,.arw,.cr2,.nef,.mkv,.mov"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length > 0) {
                  void queueUploadFiles(files);
                }
              }}
            />
            {connected ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-sm rounded-button bg-primary px-lg py-sm text-on-primary transition-opacity duration-120 ease-out hover:opacity-90"
              >
                <MaterialIcon name="upload" size={18} />
                <span className="font-label text-label-lg">Upload</span>
              </button>
            ) : null}
            {connected ? null : (
              <button
                type="button"
                onClick={onConnect}
                className="inline-flex items-center gap-sm rounded-button bg-primary px-lg py-sm text-on-primary transition-opacity duration-120 ease-out hover:opacity-90"
              >
                <MaterialIcon name="login" size={18} />
                <span className="font-label text-label-lg">Connect Telegram</span>
              </button>
            )}
            <button
              type="button"
              onClick={onLockVault}
              className="inline-flex items-center gap-sm rounded-button bg-error px-lg py-sm text-on-error transition-opacity duration-120 ease-out hover:opacity-90 focus-visible:ring-2 focus-visible:ring-error focus-visible:outline-none"
            >
              <MaterialIcon name="lock" size={18} />
              <span className="font-label text-label-lg">Lock Vault</span>
            </button>
          </div>
        </header>

        <main className="flex flex-1 flex-col gap-lg p-lg pb-40 md:p-xl md:pb-28">
          {!connected ? (
            <div className="rounded-card border border-border-subtle bg-surface-elevated px-lg py-md text-body-md text-text-muted">
              {statusLabel}
            </div>
          ) : null}
          {actionError ? (
            <div className="rounded-card border border-error bg-error-container px-lg py-md text-body-md text-on-error-container">
              {actionError}
            </div>
          ) : null}

          {nav === "all-media" || nav === "large-videos" ? (
            <section className="flex min-h-0 flex-1 flex-col gap-lg">
              <div className="flex items-baseline justify-between">
                <h1 className="font-headline text-headline-md text-text-primary">
                  {nav === "large-videos" ? "Large Videos (>2GB)" : "All Media"}
                </h1>
                <span className="font-mono text-mono-sm text-text-muted tabular-nums">
                  {visibleItems.length} items · {nav === "large-videos" ? "sharded" : "AES-256-GCM"}
                </span>
              </div>
              {visibleItems.length > 0 ? (
                <MediaGallery
                  items={visibleItems}
                  busyId={busyId}
                  onOpen={setActiveItem}
                  onTogglePrivacy={(item) => void handleTogglePrivacy(item)}
                  onDelete={(item) => void handleDeleteMedia(item)}
                />
              ) : (
                <div className="rounded-card border border-border-subtle bg-surface-elevated p-xl text-body-md text-text-muted">
                  {query.trim() || filter !== "all" || nav === "large-videos"
                    ? "No media matches this filter."
                    : "No media in this vault yet. Upload photos or videos to get started."}
                </div>
              )}
            </section>
          ) : nav === "albums" ? (
            <section className="rounded-card border border-border-subtle bg-surface-elevated p-xl">
              <h1 className="font-headline text-headline-md text-text-primary">Albums</h1>
              {visibleAlbums.length === 0 ? (
                <p className="mt-md text-body-md text-text-muted">
                  Albums will appear here after you group vault media.
                </p>
              ) : (
                <ul className="mt-lg grid gap-sm">
                  {visibleAlbums.map((album) => (
                    <li key={album.id} className="font-label text-label-lg text-text-primary">
                      {album.title} · {album.itemCount} items
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : nav === "shared-links" ? (
            <section className="rounded-card border border-border-subtle bg-surface-elevated p-xl">
              <h1 className="font-headline text-headline-md text-text-primary">Shared Links</h1>
              {visibleShareLinks.length === 0 ? (
                <p className="mt-md text-body-md text-text-muted">
                  Friend share links will appear here. Keys stay in the URL fragment.
                </p>
              ) : (
                <ul className="mt-lg grid gap-sm font-mono text-mono-sm">
                  {visibleShareLinks.map((link) => (
                    <li key={link.id}>
                      <Link href={`/s/${link.id}`} className="underline underline-offset-2">
                        /s/{link.id}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <Link
                href="/settings/access"
                className="mt-lg inline-flex items-center gap-sm rounded-button bg-primary px-lg py-sm font-label text-label-lg text-on-primary hover:opacity-90"
              >
                <MaterialIcon name="key" size={18} />
                Manage access and share links
              </Link>
            </section>
          ) : null}
        </main>
      </div>

      <UploadDrawer queue={queue} />
      <MediaLightbox
        item={activeItem}
        telegramUserId={telegramUserId}
        busy={busyId === activeItem?.id}
        onClose={() => setActiveItem(null)}
        onTogglePrivacy={(item) => void handleTogglePrivacy(item)}
        onDelete={(item) => void handleDeleteMedia(item)}
      />
    </div>
  );
}
