"use client";

import { useEffect, useState } from "react";

import { MaterialIcon } from "@/components/material-icon";
import { TelegramLoginModal } from "@/components/telegram-login-modal";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  decryptSharedAlbum,
  decryptSharedOriginal,
  fetchShareMetadata,
  readLocalShareKey,
  setShareViewerClient,
  type ShareMetadata,
  type SharedAlbumItem,
} from "@/lib/access/share-viewer";

type ShareAlbumViewerProps = {
  token: string;
};

export function ShareAlbumViewer({ token }: ShareAlbumViewerProps) {
  const [encodedKey, setEncodedKey] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<ShareMetadata | null>(null);
  const [items, setItems] = useState<SharedAlbumItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [activeItem, setActiveItem] = useState<SharedAlbumItem | null>(null);

  useEffect(() => {
    function syncHash() {
      setEncodedKey(readLocalShareKey());
    }
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const payload = await fetchShareMetadata(token);
        if (!cancelled) {
          setMetadata(payload);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load this share.");
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!metadata || !encodedKey) {
      return;
    }

    let cancelled = false;
    async function decrypt() {
      try {
        const decrypted = await decryptSharedAlbum(metadata!, encodedKey!);
        if (!cancelled) {
          setItems(decrypted);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : "Could not decrypt this album.";
          setError(message);
          if (message.includes("Connect a Telegram session")) {
            setLoginOpen(true);
          }
        }
      }
    }

    void decrypt();
    return () => {
      cancelled = true;
    };
  }, [encodedKey, metadata]);

  async function openItem(item: SharedAlbumItem) {
    if (!metadata || !encodedKey) {
      return;
    }
    setActiveItem(item);
    try {
      const url = await decryptSharedOriginal(metadata, encodedKey, item.mediaItemId);
      setActiveUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open this file.");
    }
  }

  return (
    <div className="min-h-screen bg-canvas text-text-primary">
      <header className="border-b border-border-subtle bg-surface-elevated px-lg py-lg">
        <div className="mx-auto flex max-w-6xl items-start justify-between gap-md">
          <div className="flex min-w-0 items-start gap-md">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-button bg-primary">
              <MaterialIcon
                name="enhanced_encryption"
                filled
                size={18}
                className="text-on-primary"
              />
            </div>
            <div>
              <p className="font-mono text-mono-sm text-text-muted">PetaStore shared album</p>
              <h1 className="font-headline text-headline-md">
                {metadata?.albumTitle ?? "Shared album"}
              </h1>
              <p className="mt-sm text-body-sm text-text-muted">
                The decryption key is read from window.location.hash and never sent to the server.
              </p>
            </div>
          </div>
          <ThemeToggle compact />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-lg py-xl">
        {!metadata && !error ? (
          <p className="text-body-md text-text-muted">Loading shared album metadata…</p>
        ) : null}
        {metadata && !encodedKey ? (
          <p className="text-body-md text-text-muted">
            This share link is missing the #key fragment.
          </p>
        ) : null}
        {metadata && encodedKey && items.length === 0 && !error ? (
          <p className="text-body-md text-text-muted">Unwrapping album keys in the browser…</p>
        ) : null}
        {error ? (
          <div className="rounded-card border border-error/40 bg-error-container px-lg py-md text-body-md text-on-error-container">
            <p>{error}</p>
            {error.includes("Connect a Telegram session") ? (
              <Button className="mt-md" onClick={() => setLoginOpen(true)}>
                Connect Telegram to download
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="mt-lg grid grid-cols-2 gap-md md:grid-cols-4">
          {items.map((item) => (
            <button
              key={item.mediaItemId}
              type="button"
              onClick={() => void openItem(item)}
              className="overflow-hidden rounded-card border border-border-subtle bg-surface-elevated text-left"
            >
              {item.previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={item.previewUrl}
                  alt={item.filename}
                  className="aspect-square w-full object-cover"
                />
              ) : (
                <div className="flex aspect-square items-center justify-center bg-surface-hover px-md text-center text-body-sm text-text-muted">
                  {item.filename}
                </div>
              )}
              <div className="px-md py-sm">
                <p className="truncate font-label text-label-md">{item.filename}</p>
              </div>
            </button>
          ))}
        </div>
      </main>

      {activeItem && activeUrl ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-lg">
          <button
            type="button"
            className="absolute right-lg top-lg rounded-button border border-border-subtle px-md py-sm"
            onClick={() => {
              setActiveItem(null);
              setActiveUrl(null);
            }}
          >
            Close
          </button>
          {activeItem.isVideo ? (
            <video src={activeUrl} controls className="max-h-[85vh] max-w-full" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={activeUrl} alt={activeItem.filename} className="max-h-[85vh] max-w-full" />
          )}
        </div>
      ) : null}

      <TelegramLoginModal
        open={loginOpen}
        onOpenChange={setLoginOpen}
        persistMode="none"
        isolated
        title="Connect Telegram to open this album"
        description="Encrypted share copies live on Telegram. The #key fragment stays in this browser and is never uploaded."
        onAuthorized={async ({ client }) => {
          setShareViewerClient(client);
          setLoginOpen(false);
          setError(null);
          if (metadata && encodedKey) {
            const decrypted = await decryptSharedAlbum(metadata, encodedKey);
            setItems(decrypted);
          }
        }}
      />
    </div>
  );
}
