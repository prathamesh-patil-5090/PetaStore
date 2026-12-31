"use client";

import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { MaterialIcon } from "@/components/material-icon";
import { formatBytes } from "@/lib/upload/format";
import { buildJustifiedRows } from "@/lib/media/gallery";
import {
  TOUCH_HOLD_MOVE_PX,
  TOUCH_HOLD_MS,
} from "@/lib/media/selection";
import type { GalleryMediaItem } from "@/lib/media/types";

type MediaGalleryProps = {
  items: GalleryMediaItem[];
  busyId: string | null;
  selectedIds: Set<string>;
  isSelectionMode: boolean;
  onOpen: (item: GalleryMediaItem) => void;
  onTogglePrivacy: (item: GalleryMediaItem) => void;
  onDelete: (item: GalleryMediaItem) => void;
  onDesktopSelect: (item: GalleryMediaItem, event: MouseEvent) => void;
  onTouchHold: (item: GalleryMediaItem) => void;
  onTouchTap: (item: GalleryMediaItem) => void;
};

function PrivacyBadge({ item }: { item: GalleryMediaItem }) {
  if (item.visibility === "aes-256") {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald bg-emerald-container px-2.5 py-1 text-on-emerald-container">
        <MaterialIcon name="lock" size={14} />
        <span className="font-mono text-mono-sm">AES-256</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-sky-blue bg-sky-container px-2.5 py-1 text-on-sky-container">
      <MaterialIcon name="public" size={14} />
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

export function MediaGallery({
  items,
  busyId,
  selectedIds = new Set<string>(),
  isSelectionMode = false,
  onOpen,
  onTogglePrivacy,
  onDelete,
  onDesktopSelect,
  onTouchHold,
  onTouchTap,
}: MediaGalleryProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const pointerTypeRef = useRef<string>("mouse");
  const suppressClickRef = useRef(false);
  const holdRef = useRef<{
    id: string;
    timer: number;
    startX: number;
    startY: number;
    held: boolean;
  } | null>(null);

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
  }, []);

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
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => (rows[index]?.height ?? 220) + 96,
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

  return (
    <div
      ref={parentRef}
      className="h-[calc(100vh-220px)] min-h-[420px] overflow-auto"
      aria-label="Virtualized media gallery"
    >
      <div
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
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
                    onPointerDown={(event) => handlePointerDown(item, event)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    onClick={(event) => handleCardClick(item, event)}
                    onDoubleClick={(event) => handleCardDoubleClick(item, event)}
                    onContextMenu={(event) => {
                      const pointerType = (
                        event.nativeEvent as MouseEvent["nativeEvent"] & {
                          pointerType?: string;
                        }
                      ).pointerType;
                      if (pointerType !== "mouse") {
                        event.preventDefault();
                      }
                    }}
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
                    <div className="flex items-center justify-between gap-sm border-t border-border-subtle bg-surface-elevated p-md">
                      <span className="truncate font-label text-label-md text-text-primary">
                        {item.filename}
                      </span>
                      <div className="flex shrink-0 items-center gap-sm">
                        <span className="font-mono text-mono-sm text-text-muted tabular-nums">
                          {formatBytes(item.sizeBytes)}
                        </span>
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
                            ? "Working…"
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
