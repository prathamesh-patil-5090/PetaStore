"use client";

import { MaterialIcon } from "@/components/material-icon";

type GallerySelectionBarProps = {
  selectedCount: number;
  totalCount: number;
  busy: boolean;
  progressLabel?: string | null;
  privacyAction: "public" | "private";
  onSelectAll: () => void;
  onTogglePrivacy: () => void;
  onAddToAlbum: () => void;
  onShareLink: () => void;
  onDelete: () => void;
  onClear: () => void;
};

export function GallerySelectionBar({
  selectedCount,
  totalCount,
  busy,
  progressLabel = null,
  privacyAction,
  onSelectAll,
  onTogglePrivacy,
  onAddToAlbum,
  onShareLink,
  onDelete,
  onClear,
}: GallerySelectionBarProps) {
  if (selectedCount <= 0) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-md md:bottom-6">
      <div className="pointer-events-auto flex max-w-[min(100%,56rem)] flex-wrap items-center justify-center gap-sm rounded-modal border border-border-subtle bg-surface-elevated/95 px-md py-sm shadow-lg backdrop-blur-md">
        <span className="px-sm font-label text-label-md text-text-primary tabular-nums">
          {selectedCount} selected
        </span>
        <button
          type="button"
          disabled={busy || selectedCount === totalCount}
          onClick={onSelectAll}
          className="rounded-button border border-border-subtle px-md py-xs font-label text-label-sm text-text-primary hover:border-electric-indigo disabled:opacity-50"
        >
          Select all
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onTogglePrivacy}
          className="rounded-button border border-border-subtle px-md py-xs font-label text-label-sm text-text-primary hover:border-electric-indigo disabled:opacity-50"
        >
          {busy && progressLabel
            ? progressLabel
            : privacyAction === "public"
              ? "Make public"
              : "Make private"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onAddToAlbum}
          className="inline-flex items-center gap-xs rounded-button border border-border-subtle px-md py-xs font-label text-label-sm text-text-primary hover:border-electric-indigo disabled:opacity-50"
        >
          <MaterialIcon name="photo_album" size={16} />
          Add to album
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onShareLink}
          className="inline-flex items-center gap-xs rounded-button border border-border-subtle px-md py-xs font-label text-label-sm text-text-primary hover:border-electric-indigo disabled:opacity-50"
        >
          <MaterialIcon name="link" size={16} />
          Share link
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onDelete}
          className="rounded-button border border-error px-md py-xs font-label text-label-sm text-error hover:bg-error-container disabled:opacity-50"
        >
          Delete
        </button>
        <button
          type="button"
          aria-label="Clear selection"
          onClick={onClear}
          className="inline-flex h-8 w-8 items-center justify-center rounded-button text-text-muted hover:bg-surface-hover hover:text-text-primary"
        >
          <MaterialIcon name="close" size={16} />
        </button>
      </div>
    </div>
  );
}
