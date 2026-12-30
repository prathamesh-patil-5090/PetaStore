"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { MaterialIcon } from "@/components/material-icon";
import { DEMO_MEDIA, type DemoMediaItem, type MediaVisibility } from "@/lib/demo-media";
import type { StoredVault } from "@/lib/db";

type NavId = "all-media" | "albums" | "large-videos" | "shared-links" | "access-control";
type VisibilityFilter = "all" | MediaVisibility;

type VaultWorkspaceProps = {
  vault: StoredVault | null;
  phone: string | null;
  statusLabel: string;
  connected: boolean;
  onLockVault: () => void;
  onConnect: () => void;
};

const NAV_ITEMS: Array<{
  id: NavId;
  label: string;
  icon: string;
}> = [
  { id: "all-media", label: "All Media", icon: "photo_library" },
  { id: "albums", label: "Albums", icon: "folder_special" },
  { id: "large-videos", label: "Large Videos (>2GB)", icon: "movie" },
  { id: "shared-links", label: "Shared Links", icon: "link" },
  { id: "access-control", label: "Access Control", icon: "key" },
];

function matchesQuery(item: DemoMediaItem, query: string) {
  if (!query) {
    return true;
  }
  const haystack = [item.filename, item.alt, item.id, ...item.tags]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function MediaCard({ item }: { item: DemoMediaItem }) {
  return (
    <article
      data-visibility={item.visibility}
      className={`${item.colSpanClassName} relative overflow-hidden rounded-card border border-border-subtle bg-surface-elevated transition-colors duration-120 ease-out hover:border-electric-indigo`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={item.src}
        alt={item.alt}
        className={`w-full object-cover ${item.imageClassName}`}
      />
      {item.duration ? (
        <div className="absolute top-3 left-3">
          <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-text-primary">
            <MaterialIcon name="play_arrow" size={14} />
            <span className="font-mono text-mono-sm tabular-nums">{item.duration}</span>
          </span>
        </div>
      ) : null}
      <div className="absolute top-3 right-3">
        {item.visibility === "aes-256" ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald bg-emerald-container px-2.5 py-1 text-on-emerald-container">
            <MaterialIcon name="lock" size={14} />
            <span className="font-mono text-mono-sm">AES-256</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-sky-blue bg-sky-container px-2.5 py-1 text-on-sky-container">
            <MaterialIcon name="public" size={14} />
            <span className="font-mono text-mono-sm">TG Public</span>
          </span>
        )}
      </div>
      <div className="flex items-center justify-between border-t border-border-subtle bg-surface-elevated p-md">
        <span className="truncate font-label text-label-md text-text-primary">
          {item.filename}
        </span>
        <span className="shrink-0 font-mono text-mono-sm text-text-muted tabular-nums">
          {item.sizeLabel}
        </span>
      </div>
    </article>
  );
}

export function VaultWorkspace({
  vault,
  phone,
  statusLabel,
  connected,
  onLockVault,
  onConnect,
}: VaultWorkspaceProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [nav, setNav] = useState<NavId>("all-media");
  const [filter, setFilter] = useState<VisibilityFilter>("all");
  const [query, setQuery] = useState("");
  const [queuePaused, setQueuePaused] = useState(false);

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

  const visibleItems = useMemo(() => {
    const normalized = query.trim().toLowerCase().replace(/^#/, "");
    return DEMO_MEDIA.filter((item) => {
      if (filter !== "all" && item.visibility !== filter) {
        return false;
      }
      if (nav === "large-videos" && !item.isLargeVideo) {
        return false;
      }
      if (nav === "albums" || nav === "shared-links" || nav === "access-control") {
        return false;
      }
      return matchesQuery(item, normalized);
    });
  }, [filter, nav, query]);

  const recentItems = visibleItems.filter((item) => item.section === "recent");
  const decemberItems = visibleItems.filter((item) => item.section === "december");
  const fingerprint = vault?.vaultChannelId
    ? `0x${vault.vaultChannelId.slice(0, 4)}...${vault.vaultChannelId.slice(-4)}`
    : "0x7a2f...c91b";

  const emptyCopy =
    nav === "albums"
      ? "Albums will appear here after you group vault media."
      : nav === "shared-links"
        ? "Friend share links will appear here. Keys stay in the URL fragment."
        : nav === "access-control"
          ? "Access grants will appear here after you share wrapped file keys."
          : "No media matches this filter.";

  const railWidth = collapsed ? "w-rail-collapsed" : "w-rail-width";

  return (
    <div className="flex min-h-screen bg-canvas">
      <aside
        className={`${railWidth} sticky top-0 hidden h-screen shrink-0 flex-col justify-between self-start border-r border-border-subtle bg-surface-elevated md:flex`}
      >
        <div className="flex flex-col gap-xl p-lg">
          <div className="flex items-center justify-between px-sm pt-xs">
            <div className="flex items-center gap-md">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-button bg-primary">
                <MaterialIcon
                  name="enhanced_encryption"
                  filled
                  size={18}
                  className="text-on-primary"
                />
              </div>
              {collapsed ? null : (
                <div className="flex flex-col">
                  <span className="font-title text-title-md leading-none text-text-primary">
                    PetaStore
                  </span>
                  <span className="mt-xs font-mono text-mono-sm text-text-muted">
                    v2.4 · ZK-Vault
                  </span>
                </div>
              )}
            </div>
            {collapsed ? null : (
              <button
                type="button"
                aria-label="Collapse navigation rail"
                onClick={() => setCollapsed(true)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-button text-text-muted transition-colors duration-120 ease-out hover:bg-surface-hover hover:text-text-primary"
              >
                <MaterialIcon name="dock_to_left" size={18} />
              </button>
            )}
          </div>

          {collapsed ? (
            <button
              type="button"
              aria-label="Expand navigation rail"
              onClick={() => setCollapsed(false)}
              className="inline-flex h-8 w-8 items-center justify-center self-center rounded-button text-text-muted hover:bg-surface-hover hover:text-text-primary"
            >
              <MaterialIcon name="dock_to_right" size={18} />
            </button>
          ) : null}

          <nav aria-label="Vault sections" className="flex flex-col gap-xs">
            {NAV_ITEMS.map((item) => {
              const active = nav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setNav(item.id)}
                  className={`flex items-center gap-md rounded-button px-md py-sm text-left transition-colors duration-120 ease-out ${
                    active
                      ? "border border-border-subtle bg-surface-hover text-text-primary"
                      : "text-text-muted hover:bg-surface-hover hover:text-text-primary"
                  } ${collapsed ? "justify-center px-0" : ""}`}
                  title={item.label}
                >
                  <MaterialIcon
                    name={item.icon}
                    filled={active && item.id === "all-media"}
                    size={18}
                    className={active ? "text-electric-indigo" : undefined}
                  />
                  {collapsed ? null : (
                    <span className="font-label text-label-lg">{item.label}</span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-border-subtle p-lg">
          {collapsed ? (
            <div className="flex justify-center">
              <span className="h-2 w-2 rounded-full bg-emerald" aria-label="Synced" />
            </div>
          ) : (
            <div className="flex flex-col gap-sm rounded-card border border-border-subtle bg-canvas p-md">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-md text-text-muted">Storage</span>
                <span className="inline-flex items-center gap-xs text-emerald">
                  <span className="h-2 w-2 rounded-full bg-emerald" aria-hidden="true" />
                  <span className="font-mono text-mono-sm text-on-emerald-container">
                    {connected ? "Synced" : "Locked"}
                  </span>
                </span>
              </div>
              <p className="font-mono text-mono-sm leading-4 text-text-primary">
                Unlimited (Telegram MTProto)
              </p>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-hover">
                <div className="h-full w-full rounded-full bg-emerald" />
              </div>
              <span className="font-mono text-mono-sm text-text-muted tabular-nums">
                {connected ? `${phone ?? "Vault"} · ${fingerprint}` : "Connect Telegram to sync"}
              </span>
            </div>
          )}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-topbar-height flex-wrap items-center justify-between gap-lg border-b border-border-subtle bg-canvas/90 px-xl py-md backdrop-blur-md">
          <div className="flex min-w-[280px] flex-1 flex-wrap items-center gap-lg">
            <button
              type="button"
              className="inline-flex h-8 w-8 items-center justify-center rounded-button text-text-muted hover:bg-surface-hover hover:text-text-primary md:hidden"
              aria-label="Open navigation"
              onClick={() => setMobileNavOpen(true)}
            >
              <MaterialIcon name="menu" size={20} />
            </button>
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
            {connected ? (
              <button
                type="button"
                onClick={onLockVault}
                className="inline-flex items-center gap-sm rounded-button bg-error px-lg py-sm text-on-error transition-opacity duration-120 ease-out hover:opacity-90 focus-visible:ring-2 focus-visible:ring-error focus-visible:outline-none"
              >
                <MaterialIcon name="lock" size={18} />
                <span className="font-label text-label-lg">Lock Vault</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onConnect}
                className="inline-flex items-center gap-sm rounded-button bg-primary px-lg py-sm text-on-primary transition-opacity duration-120 ease-out hover:opacity-90"
              >
                <MaterialIcon name="login" size={18} />
                <span className="font-label text-label-lg">Connect Telegram</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex flex-1 flex-col gap-2xl p-lg pb-40 md:p-xl md:pb-28">
          {!connected ? (
            <div className="rounded-card border border-border-subtle bg-surface-elevated px-lg py-md text-body-md text-text-muted">
              {statusLabel}
            </div>
          ) : null}

          {nav === "all-media" ? (
            <>
              {recentItems.length > 0 ? (
                <section aria-labelledby="heading-recent-uploads" className="flex flex-col gap-lg">
                  <div className="flex items-baseline justify-between">
                    <h1
                      id="heading-recent-uploads"
                      className="font-headline text-headline-md text-text-primary"
                    >
                      Recent Uploads
                    </h1>
                    <span className="font-mono text-mono-sm text-text-muted tabular-nums">
                      {recentItems.length} items · AES-256-GCM
                    </span>
                  </div>
                  <div className="grid grid-cols-12 gap-lg">
                    {recentItems.map((item) => (
                      <MediaCard key={item.id} item={item} />
                    ))}
                  </div>
                </section>
              ) : null}

              {decemberItems.length > 0 ? (
                <section aria-labelledby="heading-december-2026" className="flex flex-col gap-lg">
                  <div className="flex items-baseline justify-between">
                    <h2
                      id="heading-december-2026"
                      className="font-headline text-headline-md text-text-primary"
                    >
                      December 2026
                    </h2>
                    <span className="font-mono text-mono-sm text-text-muted tabular-nums">
                      {decemberItems.length} items · 16/16 shards verified
                    </span>
                  </div>
                  <div className="grid grid-cols-12 gap-lg">
                    {decemberItems.map((item) => (
                      <MediaCard key={item.id} item={item} />
                    ))}
                  </div>
                </section>
              ) : null}

              {visibleItems.length === 0 ? (
                <div className="rounded-card border border-border-subtle bg-surface-elevated p-xl text-body-md text-text-muted">
                  {emptyCopy}
                </div>
              ) : null}
            </>
          ) : nav === "large-videos" ? (
            <section aria-labelledby="heading-large-videos" className="flex flex-col gap-lg">
              <div className="flex items-baseline justify-between">
                <h1
                  id="heading-large-videos"
                  className="font-headline text-headline-md text-text-primary"
                >
                  Large Videos (&gt;2GB)
                </h1>
                <span className="font-mono text-mono-sm text-text-muted tabular-nums">
                  {visibleItems.length} items · sharded
                </span>
              </div>
              {visibleItems.length > 0 ? (
                <div className="grid grid-cols-12 gap-lg">
                  {visibleItems.map((item) => (
                    <MediaCard key={item.id} item={item} />
                  ))}
                </div>
              ) : (
                <div className="rounded-card border border-border-subtle bg-surface-elevated p-xl text-body-md text-text-muted">
                  {emptyCopy}
                </div>
              )}
            </section>
          ) : (
            <div className="rounded-card border border-border-subtle bg-surface-elevated p-xl">
              <h1 className="font-headline text-headline-md text-text-primary">
                {NAV_ITEMS.find((item) => item.id === nav)?.label}
              </h1>
              <p className="mt-md text-body-md text-text-muted">{emptyCopy}</p>
              {nav === "access-control" && vault ? (
                <dl className="mt-lg grid gap-sm font-mono text-mono-sm text-text-primary">
                  <div>Vault: {vault.vaultTitle}</div>
                  <div>Public channel: {vault.publicTitle}</div>
                  <div>Photos topic: {vault.topics.Photos}</div>
                  <div>Videos topic: {vault.topics.Videos}</div>
                </dl>
              ) : null}
            </div>
          )}
        </main>
      </div>

      {mobileNavOpen ? (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-canvas/70"
            aria-label="Close navigation"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative flex h-full w-rail-width flex-col gap-xl border-r border-border-subtle bg-surface-elevated p-lg">
            <div className="flex items-center justify-between">
              <span className="font-title text-title-md">PetaStore</span>
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setMobileNavOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-button text-text-muted"
              >
                <MaterialIcon name="close" size={18} />
              </button>
            </div>
            <nav className="flex flex-col gap-xs">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setNav(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`flex items-center gap-md rounded-button px-md py-sm text-left ${
                    nav === item.id
                      ? "border border-border-subtle bg-surface-hover text-text-primary"
                      : "text-text-muted"
                  }`}
                >
                  <MaterialIcon name={item.icon} size={18} />
                  <span className="font-label text-label-lg">{item.label}</span>
                </button>
              ))}
            </nav>
          </aside>
        </div>
      ) : null}

      <aside
        aria-label="Active upload queue"
        className="fixed right-4 bottom-4 z-40 flex w-[500px] max-w-[calc(100vw-2rem)] flex-col gap-sm rounded-card border border-border-subtle bg-surface-elevated p-md md:right-6 md:bottom-6 md:gap-md md:p-lg"
      >
        <div className="flex items-center justify-between gap-md">
          <div className="flex min-w-0 items-center gap-sm">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${queuePaused ? "bg-text-muted" : "bg-electric-indigo"}`}
              aria-hidden="true"
            />
            <span className="truncate font-mono text-mono-sm text-text-primary tabular-nums">
              {queuePaused
                ? "Queue paused • 6 MTProto Workers"
                : "Uploading 4 of 18 files • 6 MTProto Workers • 24.8 MB/s"}
            </span>
          </div>
          <button
            type="button"
            aria-label={queuePaused ? "Resume upload queue" : "Pause upload queue"}
            onClick={() => setQueuePaused((value) => !value)}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-button border border-border-subtle bg-surface-hover text-text-primary transition-colors duration-120 ease-out hover:border-electric-indigo"
          >
            <MaterialIcon name={queuePaused ? "play_arrow" : "pause"} size={16} />
          </button>
        </div>

        <div
          className="h-2 w-full overflow-hidden rounded-full bg-surface-hover"
          role="progressbar"
          aria-valuenow={64}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Upload progress"
        >
          <div className="h-full w-2/3 rounded-full bg-electric-indigo" />
        </div>

        <div className="flex items-center justify-between">
          <span className="font-mono text-mono-sm text-text-muted tabular-nums">
            Chunk 42/64 · AES-256-GCM
          </span>
          <span className="font-mono text-mono-sm text-on-primary-container tabular-nums">
            {queuePaused ? "Paused" : "64% · 00:48 left"}
          </span>
        </div>
      </aside>
    </div>
  );
}
