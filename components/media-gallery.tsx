"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { MaterialIcon } from "@/components/material-icon";
import { formatBytes } from "@/lib/upload/format";
import { buildJustifiedRows } from "@/lib/media/gallery";
import { formatMediaDate, type GalleryLayout } from "@/lib/media/pagination";
import type { PrivacyProgress } from "@/lib/media/privacy";
import {
  TOUCH_HOLD_MOVE_PX,
  TOUCH_HOLD_MS,
} from "@/lib/media/selection";
import type { GalleryMediaItem } from "@/lib/media/types";

type MediaGalleryProps = {
  items: GalleryMediaItem[];
  layout: GalleryLayout;
  busyId: string | null;
  privacyProgress?: PrivacyProgress | null;
  selectedIds: Set<string>;
  isSelectionMode: boolean;
  onOpen: (item: GalleryMediaItem) => void;
  onTogglePrivacy: (item: GalleryMediaItem) => void;
  onDelete: (item: GalleryMediaItem) => void;
  onDesktopSelect: (item: GalleryMediaItem, event: MouseEvent) => void;
  onTouchHold: (item: GalleryMediaItem) => void;
  onTouchTap: (item: GalleryMediaItem) => void;
  readOnly?: boolean;
};

function privacyPhaseLabel(progress: PrivacyProgress | null | undefined) {
  if (!progress) {
    return "Starting…";
  }
  const phase =
    progress.phase === "downloading"
      ? "Downloading"
      : progress.phase === "decrypting"
        ? "Decrypting"
        : progress.phase === "uploading"
          ? "Uploading"
          : "Saving";
  return `${phase} ${progress.percent}%`;
}

function PrivacyProgressMeter({
  progress,
}: {
  progress: PrivacyProgress | null | undefined;
}) {
  const percent = progress?.percent ?? 0;
  return (
    <div className="mt-xs grid gap-xs">
      <p className="font-mono text-mono-sm text-text-muted tabular-nums">
        {privacyPhaseLabel(progress)}
        {progress
          ? ` · ${formatBytes(progress.currentBytes)} / ${formatBytes(progress.totalBytes)}`
          : ""}
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-border-subtle">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-200"
          style={{ width: `${Math.max(percent, progress ? 2 : 0)}%` }}
        />
      </div>
    </div>
  );
}

function PrivacyBadge({
  item,
  compact = false,
}: {
  item: GalleryMediaItem;
  compact?: boolean;
}) {
  const pad = compact ? "px-2 py-0.5" : "px-2.5 py-1";
  if (item.visibility === "aes-256") {
    return (
      <span
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald bg-emerald-container ${pad} text-on-emerald-container`}
      >
        <MaterialIcon name="lock" size={compact ? 12 : 14} />
        <span className="font-mono text-mono-sm">AES-256</span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-sky-blue bg-sky-container ${pad} text-on-sky-container`}
    >
      <MaterialIcon name="public" size={compact ? 12 : 14} />
      <span className="font-mono text-mono-sm">TG Public</span>
    </span>
  );
}

function SelectionMark({
  selected,
  visible,
}: {
  selected: boolean;
  visible: boolean;
}) {
  if (!visible) {
    return null;
  }

  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute top-3 left-3 z-10 flex h-6 w-6 items-center justify-center rounded-full border ${
        selected
          ? "border-electric-indigo bg-electric-indigo text-white"
          : "border-white/50 bg-canvas/70 text-transparent"
      }`}
    >
      <MaterialIcon name="check" size={14} />
    </span>
  );
}

function subscribeMobileViewport(onStoreChange: () => void) {
  const mediaQuery = window.matchMedia("(max-width: 767px)");
  mediaQuery.addEventListener("change", onStoreChange);
  return () => mediaQuery.removeEventListener("change", onStoreChange);
}

function readMobileViewport() {
  return window.matchMedia("(max-width: 767px)").matches;
}

function ListCheckbox({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border ${
        selected
          ? "border-electric-indigo bg-electric-indigo text-white"
          : "border-border-subtle bg-canvas text-transparent"
      }`}
    >
      <MaterialIcon name="check" size={14} />
    </span>
  );
}

export function MediaGallery({
  items,
  layout,
  busyId,
  privacyProgress = null,
  selectedIds = new Set<string>(),
  isSelectionMode = false,
  onOpen,
  onTogglePrivacy,
  onDelete,
  onDesktopSelect,
  onTouchHold,
  onTouchTap,
  readOnly = false,
}: MediaGalleryProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const isMobile = useSyncExternalStore(
    subscribeMobileViewport,
    readMobileViewport,
    () => false,
  );
  const pointerTypeRef = useRef<string>("mouse");
  const suppressClickRef = useRef(false);
  const holdRef = useRef<{
    id: string;
    timer: number;
    startX: number;
    startY: number;
    held: boolean;
  } | null>(null);

  const isList = layout === "list";
  const isMobileGrid = isMobile && !isList;

  useEffect(() => {
    const node = parentRef.current;
    if (!node) {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      setWidth(entries[0]?.contentRect.width ?? 0);
    });
    observer.observe(node);
    setWidth(node.clientWidth);
    return () => observer.disconnect();
  }, [isMobileGrid]);

  useEffect(() => {
    return () => {
      if (holdRef.current) {
        window.clearTimeout(holdRef.current.timer);
      }
    };
  }, []);

  const rows = useMemo(
    () => buildJustifiedRows(items, width),
    [items, width],
  );

  const virtualizer = useVirtualizer({
    count: isList ? items.length : rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) =>
      isList ? 80 : (rows[index]?.height ?? 220) + 96,
    overscan: 6,
    measureElement: (element) => element.getBoundingClientRect().height,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [rows, virtualizer]);

  function clearHoldTimer() {
    if (!holdRef.current) {
      return;
    }
    window.clearTimeout(holdRef.current.timer);
    if (!holdRef.current.held) {
      holdRef.current = null;
    }
  }

  function handlePointerDown(item: GalleryMediaItem, event: PointerEvent) {
    pointerTypeRef.current = event.pointerType || "mouse";
    if (event.pointerType !== "touch" || isSelectionMode) {
      return;
    }

    if (holdRef.current) {
      window.clearTimeout(holdRef.current.timer);
    }
    holdRef.current = {
      id: item.id,
      startX: event.clientX,
      startY: event.clientY,
      held: false,
      timer: window.setTimeout(() => {
        if (!holdRef.current || holdRef.current.id !== item.id) {
          return;
        }
        holdRef.current.held = true;
        suppressClickRef.current = true;
        navigator.vibrate?.(35);
        onTouchHold(item);
      }, TOUCH_HOLD_MS),
    };
  }

  function handlePointerMove(event: PointerEvent) {
    if (!holdRef.current || holdRef.current.held) {
      return;
    }
    const dx = event.clientX - holdRef.current.startX;
    const dy = event.clientY - holdRef.current.startY;
    if (dx * dx + dy * dy > TOUCH_HOLD_MOVE_PX * TOUCH_HOLD_MOVE_PX) {
      window.clearTimeout(holdRef.current.timer);
      holdRef.current = null;
    }
  }

  function handlePointerUp() {
    if (holdRef.current?.held) {
      suppressClickRef.current = true;
    }
    clearHoldTimer();
    holdRef.current = null;
  }

  function handleCardClick(item: GalleryMediaItem, event: MouseEvent) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (pointerTypeRef.current === "touch") {
      onTouchTap(item);
      return;
    }

    onDesktopSelect(item, event);
  }

  function handleCardDoubleClick(item: GalleryMediaItem, event: MouseEvent) {
    if (pointerTypeRef.current === "touch") {
      return;
    }
    event.preventDefault();
    onOpen(item);
  }

  const interactionProps = (item: GalleryMediaItem) => ({
    onPointerDown: (event: PointerEvent) => handlePointerDown(item, event),
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerUp,
    onPointerCancel: handlePointerUp,
    onClick: (event: MouseEvent) => handleCardClick(item, event),
    onDoubleClick: (event: MouseEvent) => handleCardDoubleClick(item, event),
    onContextMenu: (event: MouseEvent) => {
      const pointerType = (
        event.nativeEvent as MouseEvent["nativeEvent"] & {
          pointerType?: string;
        }
      ).pointerType;
      if (pointerType !== "mouse") {
        event.preventDefault();
      }
    },
  });

  if (isMobileGrid) {
    return (
      <div
        ref={parentRef}
        className="grid grid-cols-2 gap-md"
        aria-label="Media gallery"
      >
        {items.map((item) => {
          const selected = selectedIds.has(item.id);
          return (
            <article
              key={item.id}
              data-visibility={item.visibility}
              data-media-id={item.id}
              data-selected={selected ? "true" : "false"}
              className={`relative select-none overflow-hidden rounded-card border bg-surface-elevated [-webkit-touch-callout:none] ${
                selected ? "border-electric-indigo" : "border-border-subtle"
              }`}
              {...interactionProps(item)}
            >
              <div className="relative aspect-square bg-surface-hover">
                {item.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.previewUrl}
                    alt={item.filename}
                    draggable={false}
                    className="pointer-events-none h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-text-muted">
                    <MaterialIcon name={item.isVideo ? "movie" : "lock"} size={28} />
                  </div>
                )}
                <SelectionMark selected={selected} visible={isSelectionMode} />
                <div className="pointer-events-none absolute top-2 right-2">
                  <PrivacyBadge item={item} compact />
                </div>
                {item.isVideo ? (
                  <div className="pointer-events-none absolute bottom-2 left-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-canvas/85 px-2 py-0.5 text-text-primary">
                      <MaterialIcon name="play_arrow" size={14} />
                      <span className="font-mono text-mono-sm">Video</span>
                    </span>
                  </div>
                ) : null}
              </div>
              <div className="grid gap-0.5 px-md py-sm">
                <p className="truncate font-label text-label-md text-text-primary">
                  {item.filename}
                </p>
                <p className="font-mono text-mono-sm text-text-muted tabular-nums">
                  {formatBytes(item.sizeBytes)}
                </p>
                {busyId === item.id ? (
                  <PrivacyProgressMeter
                    progress={
                      privacyProgress?.mediaId === item.id ? privacyProgress : null
                    }
                  />
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={parentRef}
      className="h-[calc(100vh-280px)] min-h-[380px] overflow-auto"
      aria-label={isList ? "Virtualized media list" : "Virtualized media gallery"}
    >
      <div
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
          if (isList) {
            const item = items[virtualRow.index];
            if (!item) {
              return null;
            }
            const selected = selectedIds.has(item.id);
            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full pb-sm"
                style={{
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                <article
                  data-visibility={item.visibility}
                  data-media-id={item.id}
                  data-selected={selected ? "true" : "false"}
                  className={`flex select-none items-center gap-md rounded-card border bg-surface-elevated px-md py-sm transition-colors duration-120 ease-out hover:border-electric-indigo [-webkit-touch-callout:none] ${
                    selected
                      ? "border-electric-indigo"
                      : "border-border-subtle"
                  }`}
                  {...interactionProps(item)}
                >
                  <ListCheckbox selected={selected} />
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-md bg-surface-hover">
                    {item.previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.previewUrl}
                        alt={item.filename}
                        draggable={false}
                        className="pointer-events-none h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-text-muted">
                        <MaterialIcon name={item.isVideo ? "movie" : "lock"} size={22} />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-label text-label-md text-text-primary">
                      {item.filename}
                    </p>
                    <p className="mt-0.5 font-mono text-mono-sm text-text-muted tabular-nums">
                      {item.isVideo ? "Video" : "Photo"} · {formatBytes(item.sizeBytes)} ·{" "}
                      {formatMediaDate(item.createdAt)}
                    </p>
                    {busyId === item.id ? (
                      <PrivacyProgressMeter
                        progress={
                          privacyProgress?.mediaId === item.id ? privacyProgress : null
                        }
                      />
                    ) : null}
                  </div>
                  <div className="shrink-0">
                    <PrivacyBadge item={item} compact />
                  </div>
                  {readOnly ? null : (
                  <div className="hidden shrink-0 items-center gap-sm md:flex">
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onTogglePrivacy(item);
                      }}
                      className="rounded-button border border-border-subtle px-sm py-xs font-label text-label-sm text-text-muted hover:border-electric-indigo hover:text-text-primary disabled:opacity-50"
                    >
                      {busyId === item.id
                        ? privacyPhaseLabel(
                            privacyProgress?.mediaId === item.id
                              ? privacyProgress
                              : null,
                          )
                        : item.privacyMode === "private"
                          ? "Make public"
                          : "Make private"}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      aria-label={`Delete ${item.filename}`}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onDelete(item);
                      }}
                      className="rounded-button border border-border-subtle px-sm py-xs font-label text-label-sm text-text-muted hover:border-error hover:text-error disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                  )}
                </article>
              </div>
            );
          }

          const row = rows[virtualRow.index];
          if (!row) {
            return null;
          }
          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 flex w-full gap-lg pb-lg"
              style={{
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              {row.items.map((item) => {
                const selected = selectedIds.has(item.id);
                return (
                  <article
                    key={item.id}
                    data-visibility={item.visibility}
                    data-media-id={item.id}
                    data-selected={selected ? "true" : "false"}
                    className={`relative select-none rounded-card border bg-surface-elevated transition-colors duration-120 ease-out hover:border-electric-indigo [-webkit-touch-callout:none] ${
                      selected
                        ? "border-electric-indigo"
                        : "border-border-subtle"
                    }`}
                    style={{ width: item.width, flex: "0 0 auto" }}
                    {...interactionProps(item)}
                  >
                    <div className="block w-full text-left">
                      {item.previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.previewUrl}
                          alt={item.filename}
                          draggable={false}
                          className="pointer-events-none w-full rounded-t-card object-cover"
                          style={{ height: item.height }}
                        />
                      ) : (
                        <div
                          className="flex items-center justify-center rounded-t-card bg-surface-hover text-text-muted"
                          style={{ height: item.height }}
                        >
                          <MaterialIcon name={item.isVideo ? "movie" : "lock"} size={28} />
                        </div>
                      )}
                    </div>
                    <SelectionMark selected={selected} visible={isSelectionMode} />
                    {item.isVideo ? (
                      <div
                        className={`pointer-events-none absolute top-3 ${isSelectionMode ? "left-11" : "left-3"}`}
                      >
                        <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-text-primary">
                          <MaterialIcon name="play_arrow" size={14} />
                          <span className="font-mono text-mono-sm">Video</span>
                        </span>
                      </div>
                    ) : null}
                    <div className="pointer-events-none absolute top-3 right-3">
                      <PrivacyBadge item={item} />
                    </div>
                    <div className="grid gap-sm border-t border-border-subtle bg-surface-elevated p-md">
                      <div className="flex items-center justify-between gap-sm">
                        <span className="truncate font-label text-label-md text-text-primary">
                          {item.filename}
                        </span>
                        <span className="shrink-0 font-mono text-mono-sm text-text-muted tabular-nums">
                          {formatBytes(item.sizeBytes)}
                        </span>
                      </div>
                      {readOnly ? null : (
                      <div className="flex items-center gap-sm">
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            onTogglePrivacy(item);
                          }}
                          className="rounded-button border border-border-subtle px-sm py-xs font-label text-label-sm text-text-muted hover:border-electric-indigo hover:text-text-primary disabled:opacity-50"
                        >
                          {busyId === item.id
                            ? privacyPhaseLabel(
                                privacyProgress?.mediaId === item.id
                                  ? privacyProgress
                                  : null,
                              )
                            : item.privacyMode === "private"
                              ? "Make public"
                              : "Make private"}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          aria-label={`Delete ${item.filename}`}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            onDelete(item);
                          }}
                          className="rounded-button border border-border-subtle px-sm py-xs font-label text-label-sm text-text-muted hover:border-error hover:text-error disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </div>
                      )}
                      {busyId === item.id ? (
                        <PrivacyProgressMeter
                          progress={
                            privacyProgress?.mediaId === item.id
                              ? privacyProgress
                              : null
                          }
                        />
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
