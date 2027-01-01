"use client";

import { useSyncExternalStore } from "react";

import { MaterialIcon } from "@/components/material-icon";
import { formatMediaDate, type GalleryLayout } from "@/lib/media/pagination";

export type AlbumFolder = {
  id: string;
  title: string;
  itemCount: number;
  createdAt?: string;
  coverMediaId?: string | null;
};

type AlbumGalleryProps = {
  albums: AlbumFolder[];
  layout: GalleryLayout;
  previewById: Record<string, string>;
  onOpen: (albumId: string) => void;
};

function subscribeMobileViewport(onStoreChange: () => void) {
  const mediaQuery = window.matchMedia("(max-width: 767px)");
  mediaQuery.addEventListener("change", onStoreChange);
  return () => mediaQuery.removeEventListener("change", onStoreChange);
}

function readMobileViewport() {
  return window.matchMedia("(max-width: 767px)").matches;
}

function itemCountLabel(count: number) {
  return count === 1 ? "1 item" : `${count} items`;
}

function AlbumCover({
  album,
  previewUrl,
  iconSize,
}: {
  album: AlbumFolder;
  previewUrl: string | null;
  iconSize: number;
}) {
  if (previewUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={previewUrl}
        alt=""
        draggable={false}
        className="pointer-events-none h-full w-full object-cover"
      />
    );
  }

  return (
    <div className="flex h-full w-full items-center justify-center text-text-muted">
      <MaterialIcon name="folder" filled size={iconSize} />
      <span className="sr-only">{album.title}</span>
    </div>
  );
}

export function AlbumGallery({
  albums,
  layout,
  previewById,
  onOpen,
}: AlbumGalleryProps) {
  const isMobile = useSyncExternalStore(
    subscribeMobileViewport,
    readMobileViewport,
    () => false,
  );
  const isList = layout === "list";

  if (isList) {
    return (
      <div className="grid gap-sm" aria-label="Album folders">
        {albums.map((album) => {
          const previewUrl = album.coverMediaId
            ? previewById[album.coverMediaId] ?? null
            : null;
          return (
            <button
              key={album.id}
              type="button"
              onClick={() => onOpen(album.id)}
              className="flex items-center gap-md rounded-card border border-border-subtle bg-surface-elevated px-md py-sm text-left transition-colors duration-120 ease-out hover:border-electric-indigo"
            >
              <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-md bg-surface-hover">
                <AlbumCover album={album} previewUrl={previewUrl} iconSize={22} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-label text-label-md text-text-primary">
                  {album.title}
                </p>
                <p className="mt-0.5 font-mono text-mono-sm text-text-muted tabular-nums">
                  Folder · {itemCountLabel(album.itemCount)}
                  {album.createdAt ? ` · ${formatMediaDate(album.createdAt)}` : ""}
                </p>
              </div>
              <MaterialIcon name="chevron_right" size={18} className="text-text-muted" />
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={`grid gap-md ${isMobile ? "grid-cols-2" : "grid-cols-2 md:grid-cols-3 xl:grid-cols-4"}`}
      aria-label="Album folders"
    >
      {albums.map((album) => {
        const previewUrl = album.coverMediaId
          ? previewById[album.coverMediaId] ?? null
          : null;
        return (
          <button
            key={album.id}
            type="button"
            onClick={() => onOpen(album.id)}
            className="overflow-hidden rounded-card border border-border-subtle bg-surface-elevated text-left transition-colors duration-120 ease-out hover:border-electric-indigo"
          >
            <div className="relative aspect-square bg-surface-hover">
              <AlbumCover album={album} previewUrl={previewUrl} iconSize={36} />
              <span className="pointer-events-none absolute top-2 left-2 inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas/85 px-2 py-0.5 text-text-primary">
                <MaterialIcon name="folder" size={14} />
                <span className="font-mono text-mono-sm">Folder</span>
              </span>
            </div>
            <div className="grid gap-0.5 px-md py-sm">
              <p className="truncate font-label text-label-md text-text-primary">
                {album.title}
              </p>
              <p className="font-mono text-mono-sm text-text-muted tabular-nums">
                {itemCountLabel(album.itemCount)}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
