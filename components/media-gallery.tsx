"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { MaterialIcon } from "@/components/material-icon";
import { formatBytes } from "@/lib/upload/format";
import { buildJustifiedRows } from "@/lib/media/gallery";
import type { GalleryMediaItem } from "@/lib/media/types";

type MediaGalleryProps = {
  items: GalleryMediaItem[];
  busyId: string | null;
  onOpen: (item: GalleryMediaItem) => void;
  onTogglePrivacy: (item: GalleryMediaItem) => void;
  onDelete: (item: GalleryMediaItem) => void;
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

export function MediaGallery({
  items,
  busyId,
  onOpen,
  onTogglePrivacy,
  onDelete,
}: MediaGalleryProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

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
              {row.items.map((item) => (
                <article
                  key={item.id}
                  data-visibility={item.visibility}
                  className="relative rounded-card border border-border-subtle bg-surface-elevated transition-colors duration-120 ease-out hover:border-electric-indigo"
                  style={{ width: item.width, flex: "0 0 auto" }}
                >
                  <button
                    type="button"
                    className="block w-full text-left"
                    onClick={() => onOpen(item)}
                  >
                    {item.previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.previewUrl}
                        alt={item.filename}
                        className="w-full rounded-t-card object-cover"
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
                  </button>
                  {item.isVideo ? (
                    <div className="absolute top-3 left-3">
                      <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2 py-0.5 text-text-primary">
                        <MaterialIcon name="play_arrow" size={14} />
                        <span className="font-mono text-mono-sm">Video</span>
                      </span>
                    </div>
                  ) : null}
                  <div className="absolute top-3 right-3">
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
                        onClick={() => onTogglePrivacy(item)}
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
                        onClick={() => onDelete(item)}
                        className="rounded-button border border-border-subtle px-sm py-xs font-label text-label-sm text-text-muted hover:border-error hover:text-error disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
