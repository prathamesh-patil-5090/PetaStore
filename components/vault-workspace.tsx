"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";

import { AlbumGallery, type AlbumFolder } from "@/components/album-gallery";
import { AlbumPickerDialog } from "@/components/album-picker-dialog";
import { AppSidebar } from "@/components/app-sidebar";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { GalleryLayoutToggle } from "@/components/gallery-layout-toggle";
import { GalleryPager } from "@/components/gallery-pager";
import { GallerySelectionBar } from "@/components/gallery-selection-bar";
import { MaterialIcon } from "@/components/material-icon";
import { MediaGallery } from "@/components/media-gallery";
import { MediaLightbox } from "@/components/media-lightbox";
import {
  MobileBottomNav,
  MobileUploadFab,
  MobileVaultHeader,
} from "@/components/mobile-vault-chrome";
import { ThemeToggle } from "@/components/theme-toggle";
import { UploadDrawer } from "@/components/upload-drawer";
import { createAlbumShareLink, ensureShareAlbum } from "@/lib/access/share";
import type { StoredVault } from "@/lib/db";
import {
  hydrateGalleryPreviews,
  loadUploadPreviewMap,
  toGalleryItem,
  vaultItemsToGallery,
} from "@/lib/media/gallery";
import { deleteMediaItems } from "@/lib/media/delete";
import {
  clampPage,
  GALLERY_LAYOUT_KEY,
  pageForItemIndex,
  pageSizeForLayout,
  parseGalleryLayout,
  parsePageNumber,
  slicePage,
  totalPagesFor,
  type GalleryLayout,
} from "@/lib/media/pagination";
import { toggleMediaPrivacy, type PrivacyProgress } from "@/lib/media/privacy";
import {
  isTypingTarget,
  moveSelectedIndex,
  pruneSelectedIds,
  rangeSelectedIds,
  toggleSelectedId,
} from "@/lib/media/selection";
import {
  ensureServiceWorkerControl,
  rememberMediaMetadata,
} from "@/lib/media/stream-bridge";
import { decryptVaultMediaItems, fetchVaultMediaList } from "@/lib/media/filenames";
import { refreshViewerGrants } from "@/lib/access/viewer";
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
  readOnly?: boolean;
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

function galleryHref(
  searchParams: { toString(): string },
  page: number,
  layout: GalleryLayout,
) {
  const params = new URLSearchParams(searchParams.toString());
  if (page > 1) {
    params.set("page", String(page));
  } else {
    params.delete("page");
  }
  if (layout === "list") {
    params.set("layout", "list");
  } else {
    params.delete("layout");
  }
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

function subscribeGalleryLayout(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

function readStoredGalleryLayout(): GalleryLayout {
  return parseGalleryLayout(localStorage.getItem(GALLERY_LAYOUT_KEY)) ?? "grid";
}

function subscribeMobileViewport(onStoreChange: () => void) {
  const mediaQuery = window.matchMedia("(max-width: 767px)");
  mediaQuery.addEventListener("change", onStoreChange);
  return () => mediaQuery.removeEventListener("change", onStoreChange);
}

function readMobileViewport() {
  return window.matchMedia("(max-width: 767px)").matches;
}

export function VaultWorkspace({
  vault,
  phone,
  telegramUserId,
  statusLabel,
  connected,
  onLockVault,
  onConnect,
  readOnly = false,
}: VaultWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const nav = parseVaultView(searchParams.get("view"));
  const openAlbumId = nav === "albums" ? searchParams.get("album") : null;
  const [filter, setFilter] = useState<VisibilityFilter>("all");
  const [query, setQuery] = useState("");
  const storedLayout = useSyncExternalStore(
    subscribeGalleryLayout,
    readStoredGalleryLayout,
    () => "grid" as const,
  );
  const urlLayout = parseGalleryLayout(searchParams.get("layout"));
  const isMobileViewport = useSyncExternalStore(
    subscribeMobileViewport,
    readMobileViewport,
    () => false,
  );
  const layout = urlLayout ?? (isMobileViewport ? "grid" : storedLayout);
  const urlPage = parsePageNumber(searchParams.get("page"));
  const [queue, setQueue] = useState<UploadQueueSnapshot>({
    jobs: [],
    paused: false,
    activeJobId: null,
    bytesPerSecond: 0,
    uploadedBytesByFile: {},
  });
  const [records, setRecords] = useState<VaultMediaItem[]>([]);
  const [previewById, setPreviewById] = useState<Record<string, string>>({});
  const [albums, setAlbums] = useState<AlbumFolder[]>([]);
  const [albumItemIdsByAlbum, setAlbumItemIdsByAlbum] = useState<
    Record<string, string[]>
  >({});
  const albumItemIds = openAlbumId
    ? (albumItemIdsByAlbum[openAlbumId] ?? null)
    : null;
  const [shareLinks, setShareLinks] = useState<Array<{ id: string; albumId: string }>>([]);
  const [activeItem, setActiveItem] = useState<GalleryMediaItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [privacyProgress, setPrivacyProgress] = useState<PrivacyProgress | null>(
    null,
  );
  const [batchBusy, setBatchBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [selectedIdsState, setSelectedIdsState] = useState<Set<string>>(new Set());
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [albumPickerOpen, setAlbumPickerOpen] = useState(false);
  const reloadMediaRef = useRef<(() => Promise<void>) | null>(null);
  const previousActiveUploads = useRef(0);
  const previewByIdRef = useRef(previewById);
  const selectionStateRef = useRef({
    selectedIds: selectedIdsState,
    anchorId,
    visibleIds: [] as string[],
    lightboxOpen: false,
    modalOpen: false,
    layout: layout as GalleryLayout,
    page: urlPage,
    pageSize: pageSizeForLayout(layout),
  });

  const media = useMemo(
    () => vaultItemsToGallery(records, previewById),
    [previewById, records],
  );
  const galleryItems = useMemo(
    () => (connected && telegramUserId ? media : []),
    [connected, media, telegramUserId],
  );
  const visibleAlbums = useMemo(
    () => (connected && telegramUserId ? albums : []),
    [albums, connected, telegramUserId],
  );
  const filteredAlbums = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return visibleAlbums;
    }
    return visibleAlbums.filter((album) =>
      album.title.toLowerCase().includes(normalized),
    );
  }, [query, visibleAlbums]);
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
      if (nav === "albums" && openAlbumId) {
        return Boolean(albumItemIds?.includes(item.id));
      }
      return matchesQuery(item, normalized);
    });
  }, [albumItemIds, filter, galleryItems, nav, openAlbumId, query]);

  const pageSize = pageSizeForLayout(layout);
  const totalPages = totalPagesFor(visibleItems.length, pageSize);
  const currentPage =
    visibleItems.length > 0 ? clampPage(urlPage, totalPages) : urlPage;
  const pageItems = useMemo(
    () => slicePage(visibleItems, currentPage, pageSize),
    [currentPage, pageSize, visibleItems],
  );
  const prefetchItems = useMemo(
    () => slicePage(visibleItems, currentPage + 1, pageSize),
    [currentPage, pageSize, visibleItems],
  );
  const hydrateIdsKey = useMemo(() => {
    const ids = [...pageItems, ...prefetchItems].map((item) => item.id);
    if (nav === "all-media" || (nav === "albums" && !openAlbumId)) {
      for (const album of filteredAlbums) {
        if (album.coverMediaId) {
          ids.push(album.coverMediaId);
        }
      }
    }
    return [...new Set(ids)].join(",");
  }, [filteredAlbums, nav, openAlbumId, pageItems, prefetchItems]);

  const visibleIds = useMemo(
    () => visibleItems.map((item) => item.id),
    [visibleItems],
  );
  const selectedIds = useMemo(
    () => pruneSelectedIds(selectedIdsState, visibleIds),
    [selectedIdsState, visibleIds],
  );
  const isSelectionMode = selectedIds.size > 0;
  const selectedItems = useMemo(
    () => visibleItems.filter((item) => selectedIds.has(item.id)),
    [selectedIds, visibleItems],
  );
  const privacyAction = selectedItems.some((item) => item.privacyMode === "private")
    ? "public"
    : "private";
  const modalOpen = Boolean(pendingDeleteIds) || albumPickerOpen;
  const resolvedAnchorId =
    anchorId && visibleIds.includes(anchorId) ? anchorId : null;
  const lightboxItem = activeItem
    ? galleryItems.find((item) => item.id === activeItem.id) ?? activeItem
    : null;

  useEffect(() => {
    previewByIdRef.current = previewById;
  }, [previewById]);

  useEffect(() => {
    selectionStateRef.current = {
      selectedIds,
      anchorId: resolvedAnchorId,
      visibleIds,
      lightboxOpen: Boolean(activeItem),
      modalOpen,
      layout,
      page: currentPage,
      pageSize,
    };
  }, [
    activeItem,
    currentPage,
    layout,
    modalOpen,
    pageSize,
    resolvedAnchorId,
    selectedIds,
    visibleIds,
  ]);

  function writeGalleryState(nextPage: number, nextLayout: GalleryLayout) {
    const clamped = clampPage(
      nextPage,
      totalPagesFor(visibleItems.length, pageSizeForLayout(nextLayout)),
    );
    router.replace(galleryHref(searchParams, clamped, nextLayout), { scroll: false });
  }

  function changePage(nextPage: number) {
    writeGalleryState(nextPage, layout);
  }

  function changeLayout(nextLayout: GalleryLayout) {
    localStorage.setItem(GALLERY_LAYOUT_KEY, nextLayout);
    writeGalleryState(1, nextLayout);
  }

  function writeAlbumView(albumId: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", "albums");
    if (albumId) {
      params.set("album", albumId);
    } else {
      params.delete("album");
    }
    params.delete("page");
    router.replace(`/?${params.toString()}`, { scroll: false });
  }

  function openAlbum(albumId: string) {
    writeAlbumView(albumId);
  }

  function clearSelection() {
    setSelectedIdsState(new Set());
    setAnchorId(null);
  }

  function selectOnly(id: string) {
    setSelectedIdsState(new Set([id]));
    setAnchorId(id);
  }

  async function refreshAlbumsAndLinks() {
    if (!telegramUserId) {
      return;
    }
    const [albumPayload, linkPayload] = await Promise.all([
      fetch(`/api/albums?telegramUserId=${encodeURIComponent(telegramUserId)}`).then((res) =>
        res.json(),
      ),
      fetch(`/api/share-links?telegramUserId=${encodeURIComponent(telegramUserId)}`).then((res) =>
        res.json(),
      ),
    ]);
    setAlbums(albumPayload.albums ?? []);
    setShareLinks(linkPayload.links ?? []);
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const mobile = window.matchMedia("(max-width: 767px)").matches;
        (mobile ? mobileSearchRef : searchRef).current?.focus();
        return;
      }

      const state = selectionStateRef.current;
      if (state.modalOpen || isTypingTarget(event.target)) {
        return;
      }

      if (event.key === "Escape") {
        if (state.lightboxOpen) {
          setActiveItem(null);
          return;
        }
        if (state.selectedIds.size > 0) {
          event.preventDefault();
          clearSelection();
        }
        return;
      }

      if (state.lightboxOpen) {
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        if (state.visibleIds.length === 0) {
          return;
        }
        event.preventDefault();
        setSelectedIdsState(new Set(state.visibleIds));
        setAnchorId(state.visibleIds[0] ?? null);
        return;
      }

      if (event.key === "Enter" && state.selectedIds.size > 0) {
        const openId = state.anchorId ?? [...state.selectedIds][0];
        const item = visibleItems.find((entry) => entry.id === openId);
        if (item) {
          event.preventDefault();
          setActiveItem(item);
        }
        return;
      }

      const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
      const vertical =
        state.layout === "list" &&
        (event.key === "ArrowUp" || event.key === "ArrowDown");
      if (horizontal || vertical) {
        if (state.visibleIds.length === 0) {
          return;
        }
        event.preventDefault();
        const delta =
          event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
        const currentId =
          state.anchorId ??
          [...state.selectedIds][state.selectedIds.size - 1] ??
          null;
        const nextId = moveSelectedIndex(state.visibleIds, currentId, delta);
        if (!nextId) {
          return;
        }
        if (event.shiftKey) {
          const fromId = state.anchorId ?? nextId;
          setSelectedIdsState(rangeSelectedIds(state.visibleIds, fromId, nextId));
          setAnchorId(fromId);
        } else {
          setSelectedIdsState(new Set([nextId]));
          setAnchorId(nextId);
        }
        const nextIndex = state.visibleIds.indexOf(nextId);
        const nextPage = pageForItemIndex(nextIndex, state.pageSize);
        if (nextPage !== state.page) {
          router.replace(
            galleryHref(searchParams, nextPage, state.layout),
            { scroll: false },
          );
        }
        return;
      }

      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        state.selectedIds.size > 0 &&
        !readOnly
      ) {
        event.preventDefault();
        setPendingDeleteIds([...state.selectedIds]);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [readOnly, router, searchParams, visibleItems]);

  useEffect(() => subscribeUploadQueue(setQueue), []);

  useEffect(() => {
    void ensureServiceWorkerControl();
  }, [telegramUserId]);

  useEffect(() => {
    if (!connected || !telegramUserId) {
      return;
    }

    let cancelled = false;

    async function loadVaultMedia() {
      if (readOnly) {
        await refreshViewerGrants().catch(() => undefined);
      }
      const items = await fetchVaultMediaList(telegramUserId ?? "");
      for (const item of items) {
        rememberMediaMetadata(item);
      }
      if (!cancelled) {
        setRecords(items);
        setPreviewById((current) => {
          const next: Record<string, string> = {};
          for (const item of items) {
            if (current[item.id]) {
              next[item.id] = current[item.id];
            }
          }
          return next;
        });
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
    const refreshTimer = readOnly
      ? window.setInterval(() => {
          void loadVaultMedia();
        }, 15000)
      : null;

    return () => {
      cancelled = true;
      reloadMediaRef.current = null;
      unsubscribe();
      if (refreshTimer !== null) {
        window.clearInterval(refreshTimer);
      }
    };
  }, [connected, readOnly, telegramUserId]);

  useEffect(() => {
    if (!connected || !telegramUserId || records.length === 0) {
      return;
    }

    const wantedIds = hydrateIdsKey.split(",").filter(Boolean);
    const wantedRecords = records.filter((item) => wantedIds.includes(item.id));
    if (wantedRecords.length === 0) {
      return;
    }

    let cancelled = false;

    async function hydratePage() {
      const jobPreviews = await loadUploadPreviewMap();
      const hydrated = await hydrateGalleryPreviews(
        wantedRecords,
        previewByIdRef.current,
        jobPreviews,
      );
      if (cancelled) {
        return;
      }
      const changed = wantedRecords.some(
        (item) => hydrated[item.id] && hydrated[item.id] !== previewByIdRef.current[item.id],
      );
      if (changed) {
        setPreviewById((current) => ({ ...current, ...hydrated }));
      }
    }

    void hydratePage();
    return () => {
      cancelled = true;
    };
  }, [connected, hydrateIdsKey, records, telegramUserId]);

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

  useEffect(() => {
    if (!openAlbumId || !telegramUserId) {
      return;
    }

    let cancelled = false;
    void fetch(
      `/api/albums/${openAlbumId}?telegramUserId=${encodeURIComponent(telegramUserId)}`,
    )
      .then((res) => res.json())
      .then(async (payload: { items?: VaultMediaItem[] }) => {
        const items = await decryptVaultMediaItems(payload.items ?? []);
        if (!cancelled) {
          setAlbumItemIdsByAlbum((current) => ({
            ...current,
            [openAlbumId]: items.map((item) => item.id),
          }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [openAlbumId, telegramUserId]);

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

  function handleDesktopSelect(item: GalleryMediaItem, event: MouseEvent) {
    if (event.shiftKey && resolvedAnchorId) {
      setSelectedIdsState(rangeSelectedIds(visibleIds, resolvedAnchorId, item.id));
      return;
    }
    if (event.metaKey || event.ctrlKey || selectedIds.size > 0) {
      setSelectedIdsState((current) =>
        toggleSelectedId(pruneSelectedIds(current, visibleIds), item.id),
      );
      setAnchorId(item.id);
      return;
    }
    selectOnly(item.id);
  }

  function handleTouchHold(item: GalleryMediaItem) {
    selectOnly(item.id);
  }

  function handleTouchTap(item: GalleryMediaItem) {
    if (!isSelectionMode) {
      setActiveItem(item);
      return;
    }
    setSelectedIdsState((current) =>
      toggleSelectedId(pruneSelectedIds(current, visibleIds), item.id),
    );
    setAnchorId(item.id);
  }

  function requestDelete(ids: string[]) {
    if (readOnly || ids.length === 0) {
      return;
    }
    setPendingDeleteIds(ids);
  }

  async function confirmDelete() {
    if (!telegramUserId || !pendingDeleteIds?.length) {
      return;
    }
    setBatchBusy(true);
    setActionError(null);
    try {
      const deleted = await deleteMediaItems(pendingDeleteIds, telegramUserId);
      const deletedSet = new Set(deleted);
      setRecords((current) => current.filter((entry) => !deletedSet.has(entry.id)));
      setPreviewById((current) => {
        const next = { ...current };
        for (const id of deletedSet) {
          delete next[id];
        }
        return next;
      });
      setActiveItem((current) =>
        current && deletedSet.has(current.id) ? null : current,
      );
      setSelectedIdsState((current) => {
        const next = new Set(current);
        for (const id of deletedSet) {
          next.delete(id);
        }
        return next;
      });
      setPendingDeleteIds(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not delete media.");
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleTogglePrivacy(item: GalleryMediaItem) {
    if (!telegramUserId) {
      return;
    }
    setBusyId(item.id);
    setPrivacyProgress(null);
    setActionError(null);
    try {
      const updated = await toggleMediaPrivacy(
        item.id,
        telegramUserId,
        setPrivacyProgress,
      );
      rememberMediaMetadata(updated);
      setRecords((current) =>
        current.map((entry) => (entry.id === item.id ? updated : entry)),
      );
      setActiveItem((current) =>
        current?.id === item.id
          ? toGalleryItem(updated, previewByIdRef.current[item.id] ?? current.previewUrl)
          : current,
      );
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not change visibility.");
    } finally {
      setBusyId(null);
      setPrivacyProgress(null);
    }
  }

  async function handleBatchPrivacy() {
    if (!telegramUserId || selectedItems.length === 0) {
      return;
    }
    setBatchBusy(true);
    setActionError(null);
    try {
      for (const item of selectedItems) {
        const shouldToggle =
          privacyAction === "public"
            ? item.privacyMode === "private"
            : item.privacyMode === "public";
        if (!shouldToggle) {
          continue;
        }
        setBusyId(item.id);
        setPrivacyProgress(null);
        const updated = await toggleMediaPrivacy(
          item.id,
          telegramUserId,
          setPrivacyProgress,
        );
        rememberMediaMetadata(updated);
        setRecords((current) =>
          current.map((entry) => (entry.id === item.id ? updated : entry)),
        );
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not change visibility.");
    } finally {
      setBatchBusy(false);
      setBusyId(null);
      setPrivacyProgress(null);
    }
  }

  async function handleAddToAlbum(albumId: string) {
    if (!telegramUserId || selectedIds.size === 0) {
      return;
    }
    setBatchBusy(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/albums/${albumId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          telegramUserId,
          mediaItemIds: [...selectedIds],
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error ?? "Could not add media to album.");
      }
      await refreshAlbumsAndLinks();
      setAlbumPickerOpen(false);
      setActionNotice("Added selected media to the album.");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not add media to album.");
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleCreateAlbum(title: string) {
    if (!telegramUserId || selectedIds.size === 0) {
      return;
    }
    setBatchBusy(true);
    setActionError(null);
    try {
      await ensureShareAlbum(telegramUserId, title, [...selectedIds]);
      await refreshAlbumsAndLinks();
      setAlbumPickerOpen(false);
      setActionNotice("Created album from the selected media.");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not create album.");
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleShareLink() {
    if (!telegramUserId || selectedIds.size === 0) {
      return;
    }
    setBatchBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const albumId = await ensureShareAlbum(
        telegramUserId,
        "Shared selection",
        [...selectedIds],
      );
      const created = await createAlbumShareLink({ telegramUserId, albumId });
      await refreshAlbumsAndLinks();
      setActionNotice(`Share link created: ${created.url}`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not create share link.");
    } finally {
      setBatchBusy(false);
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
        viewer={readOnly}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <MobileVaultHeader
          query={query}
          filter={filter}
          searchRef={mobileSearchRef}
          connected={connected}
          readOnly={readOnly}
          onConnect={onConnect}
          onLockVault={onLockVault}
          onQueryChange={(value) => {
            setQuery(value);
            changePage(1);
          }}
          onFilterChange={(value) => {
            setFilter(value);
            changePage(1);
          }}
        />
        <header className="sticky top-0 z-30 hidden min-h-topbar-height flex-wrap items-center justify-between gap-lg border-b border-border-subtle bg-canvas/90 px-xl py-md backdrop-blur-md md:flex">
          <div className="flex min-w-[280px] flex-1 flex-wrap items-center gap-lg">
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
                onChange={(event) => {
                  setQuery(event.target.value);
                  changePage(1);
                }}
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
                    onClick={() => {
                      setFilter(value);
                      changePage(1);
                    }}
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
            {connected && !readOnly ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-sm rounded-button bg-primary px-lg py-sm text-on-primary transition-opacity duration-120 ease-out hover:opacity-90"
              >
                <MaterialIcon name="upload" size={18} />
                <span className="font-label text-label-lg">Upload</span>
              </button>
            ) : null}
            {connected || readOnly ? null : (
              <button
                type="button"
                onClick={onConnect}
                className="inline-flex items-center gap-sm rounded-button bg-primary px-lg py-sm text-on-primary transition-opacity duration-120 ease-out hover:opacity-90"
              >
                <MaterialIcon name="login" size={18} />
                <span className="font-label text-label-lg">Connect Telegram</span>
              </button>
            )}
            <ThemeToggle />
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

        <main className={`flex flex-1 flex-col gap-lg p-lg md:p-xl ${selectedIds.size > 0 ? "pb-52 md:pb-32" : "pb-52 md:pb-24"}`}>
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
          {actionNotice ? (
            <div className="rounded-card border border-border-subtle bg-surface-elevated px-lg py-md text-body-md text-text-primary">
              {actionNotice}
            </div>
          ) : null}

          {nav === "all-media" || nav === "large-videos" || (nav === "albums" && openAlbumId) ? (
            <section className="flex min-h-0 flex-1 flex-col gap-lg">
              <div className="flex flex-wrap items-center justify-between gap-md">
                <div className="flex items-center gap-md">
                  {nav === "albums" && openAlbumId ? (
                    <button
                      type="button"
                      className="font-label text-label-md text-text-muted hover:text-text-primary"
                      onClick={() => {
                        writeAlbumView(null);
                      }}
                    >
                      Back to albums
                    </button>
                  ) : null}
                  <h1 className="font-headline text-title-lg text-text-primary md:text-headline-md">
                    {nav === "large-videos" ? (
                      <>
                        <span className="md:hidden">Videos</span>
                        <span className="hidden md:inline">Large Videos (&gt;2GB)</span>
                      </>
                    ) : nav === "albums" ? (
                      albums.find((album) => album.id === openAlbumId)?.title ?? "Album"
                    ) : (
                      <>
                        <span className="md:hidden">Media</span>
                        <span className="hidden md:inline">All Media</span>
                      </>
                    )}
                  </h1>
                </div>
                <div className="flex items-center gap-md">
                  <span className="font-mono text-mono-sm text-text-muted tabular-nums">
                    {visibleItems.length} items
                    <span className="hidden md:inline">
                      {" "}
                      · {nav === "large-videos" ? "sharded" : "AES-256-GCM"}
                    </span>
                  </span>
                  <GalleryLayoutToggle layout={layout} onChange={changeLayout} />
                </div>
              </div>
              {nav === "all-media" && filteredAlbums.length > 0 ? (
                <div className="grid gap-md">
                  <div className="flex items-center justify-between gap-md">
                    <h2 className="font-title text-title-md text-text-primary">Folders</h2>
                    <span className="font-mono text-mono-sm text-text-muted tabular-nums">
                      {filteredAlbums.length}{" "}
                      {filteredAlbums.length === 1 ? "album" : "albums"}
                    </span>
                  </div>
                  <AlbumGallery
                    albums={filteredAlbums}
                    layout={layout}
                    previewById={previewById}
                    onOpen={openAlbum}
                  />
                </div>
              ) : null}
              {visibleItems.length > 0 ? (
                <>
                  <MediaGallery
                    key={layout}
                    items={pageItems}
                    layout={layout}
                    busyId={busyId}
                    privacyProgress={privacyProgress}
                    selectedIds={selectedIds}
                    isSelectionMode={isSelectionMode}
                    onOpen={setActiveItem}
                    onTogglePrivacy={(item) => void handleTogglePrivacy(item)}
                    onDelete={(item) => requestDelete([item.id])}
                    onDesktopSelect={handleDesktopSelect}
                    onTouchHold={handleTouchHold}
                    onTouchTap={handleTouchTap}
                    readOnly={readOnly}
                  />
                  <GalleryPager
                    page={currentPage}
                    totalPages={totalPages}
                    totalItems={visibleItems.length}
                    pageSize={pageSize}
                    onPageChange={changePage}
                  />
                </>
              ) : (
                <div className="rounded-card border border-border-subtle bg-surface-elevated p-xl text-body-md text-text-muted">
                  {query.trim() || filter !== "all" || nav === "large-videos" || nav === "albums"
                    ? "No media matches this filter."
                    : readOnly
                      ? "No media in this vault yet."
                      : "No media in this vault yet. Upload photos or videos to get started."}
                </div>
              )}
            </section>
          ) : nav === "albums" ? (
            <section className="flex min-h-0 flex-1 flex-col gap-lg">
              <div className="flex flex-wrap items-center justify-between gap-md">
                <h1 className="font-headline text-title-lg text-text-primary md:text-headline-md">
                  Albums
                </h1>
                <div className="flex items-center gap-md">
                  <span className="font-mono text-mono-sm text-text-muted tabular-nums">
                    {filteredAlbums.length}{" "}
                    {filteredAlbums.length === 1 ? "folder" : "folders"}
                  </span>
                  <GalleryLayoutToggle layout={layout} onChange={changeLayout} />
                </div>
              </div>
              {filteredAlbums.length === 0 ? (
                <div className="rounded-card border border-border-subtle bg-surface-elevated p-xl text-body-md text-text-muted">
                  {query.trim()
                    ? "No folders match this search."
                    : "Albums will appear here after you group vault media."}
                </div>
              ) : (
                <AlbumGallery
                  albums={filteredAlbums}
                  layout={layout}
                  previewById={previewById}
                  onOpen={openAlbum}
                />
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
              {readOnly ? null : (
              <Link
                href="/settings/access"
                className="mt-lg inline-flex items-center gap-sm rounded-button bg-primary px-lg py-sm font-label text-label-lg text-on-primary hover:opacity-90"
              >
                <MaterialIcon name="key" size={18} />
                Manage access and share links
              </Link>
              )}
            </section>
          ) : null}
        </main>
      </div>

      {readOnly || !connected || selectedIds.size > 0 ? null : (
        <MobileUploadFab lifted onClick={() => fileInputRef.current?.click()} />
      )}
      <MobileBottomNav viewer={readOnly} />
      {readOnly ? null : <UploadDrawer queue={queue} />}
      {readOnly ? null : (
      <GallerySelectionBar
        selectedCount={selectedIds.size}
        totalCount={visibleItems.length}
        busy={batchBusy}
        progressLabel={
          privacyProgress
            ? `${privacyProgress.phase === "downloading" ? "Downloading" : privacyProgress.phase === "decrypting" ? "Decrypting" : privacyProgress.phase === "uploading" ? "Uploading" : "Saving"} ${privacyProgress.percent}%`
            : batchBusy
              ? "Starting…"
              : null
        }
        privacyAction={privacyAction}
        onSelectAll={() => {
          setSelectedIdsState(new Set(visibleIds));
          setAnchorId(visibleIds[0] ?? null);
        }}
        onTogglePrivacy={() => void handleBatchPrivacy()}
        onAddToAlbum={() => setAlbumPickerOpen(true)}
        onShareLink={() => void handleShareLink()}
        onDelete={() => requestDelete([...selectedIds])}
        onClear={clearSelection}
      />
      )}
      <MediaLightbox
        item={lightboxItem}
        telegramUserId={telegramUserId}
        busy={busyId === lightboxItem?.id || batchBusy}
        privacyProgress={
          privacyProgress?.mediaId === lightboxItem?.id ? privacyProgress : null
        }
        onClose={() => setActiveItem(null)}
        onTogglePrivacy={(item) => void handleTogglePrivacy(item)}
        onDelete={(item) => requestDelete([item.id])}
        readOnly={readOnly}
      />
      {pendingDeleteIds ? (
        <DeleteConfirmDialog
          count={pendingDeleteIds.length}
          busy={batchBusy}
          onCancel={() => {
            if (!batchBusy) {
              setPendingDeleteIds(null);
            }
          }}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
      {albumPickerOpen ? (
        <AlbumPickerDialog
          albums={visibleAlbums}
          busy={batchBusy}
          onCancel={() => {
            if (!batchBusy) {
              setAlbumPickerOpen(false);
            }
          }}
          onAddToAlbum={(albumId) => void handleAddToAlbum(albumId)}
          onCreateAlbum={(title) => void handleCreateAlbum(title)}
        />
      ) : null}
    </div>
  );
}
