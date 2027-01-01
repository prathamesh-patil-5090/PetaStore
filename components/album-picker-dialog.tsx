"use client";

import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

type AlbumOption = {
  id: string;
  title: string;
  itemCount: number;
};

type AlbumPickerDialogProps = {
  albums: AlbumOption[];
  busy: boolean;
  onCancel: () => void;
  onAddToAlbum: (albumId: string) => void;
  onCreateAlbum: (title: string) => void;
};

export function AlbumPickerDialog({
  albums,
  busy,
  onCancel,
  onAddToAlbum,
  onCreateAlbum,
}: AlbumPickerDialogProps) {
  const [title, setTitle] = useState("New album");

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="bg-surface-elevated text-text-primary ring-border-subtle sm:max-w-[28rem]">
        <DialogHeader>
          <DialogTitle>Add to album</DialogTitle>
          <DialogDescription className="text-text-muted">
            Add the selected media to an existing album or create a new one.
          </DialogDescription>
        </DialogHeader>
        <div className="grid max-h-56 gap-sm overflow-auto">
          {albums.length === 0 ? (
            <p className="text-body-md text-text-muted">No albums yet.</p>
          ) : (
            albums.map((album) => (
              <button
                key={album.id}
                type="button"
                disabled={busy}
                onClick={() => onAddToAlbum(album.id)}
                className="flex items-center justify-between rounded-button border border-border-subtle bg-surface px-md py-sm text-left hover:border-electric-indigo disabled:opacity-50"
              >
                <span className="font-label text-label-md text-text-primary">
                  {album.title}
                </span>
                <span className="font-mono text-mono-sm text-text-muted">
                  {album.itemCount} items
                </span>
              </button>
            ))
          )}
        </div>
        <label className="grid gap-xs">
          <span className="font-label text-label-sm text-text-muted">
            New album title
          </span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="rounded-input border border-border-subtle bg-surface px-md py-sm text-body-md text-text-primary outline-none focus:border-electric-indigo"
          />
        </label>
        <DialogFooter className="border-border-subtle bg-surface">
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => onCreateAlbum(title.trim() || "New album")}
            disabled={busy}
          >
            {busy ? "Saving…" : "Create album"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
