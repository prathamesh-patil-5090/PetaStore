"use client";

import { readMediaRange } from "@/lib/media/decrypt";
import type { VaultMediaItem } from "@/lib/media/types";

const metadataCache = new Map<string, VaultMediaItem>();

async function loadMedia(mediaId: string, telegramUserId: string) {
  const cached = metadataCache.get(mediaId);
  if (cached?.shards?.length && cached.ownerWrappedFek && cached.sizeBytes) {
    return cached;
  }
  const response = await fetch(
    `/api/media/${mediaId}?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const payload = (await response.json()) as { item?: VaultMediaItem; error?: string };
  if (!response.ok || !payload.item) {
    throw new Error(payload.error ?? "Media metadata is unavailable.");
  }
  metadataCache.set(mediaId, payload.item);
  return payload.item;
}

export function rememberMediaMetadata(item: VaultMediaItem) {
  metadataCache.set(item.id, item);
}

export function forgetMediaMetadata(mediaId?: string) {
  if (mediaId) {
    metadataCache.delete(mediaId);
    return;
  }
  metadataCache.clear();
}

export async function ensureServiceWorkerControl() {
  if (!("serviceWorker" in navigator)) {
    return false;
  }

  const registration = await navigator.serviceWorker.register("/sw.js", {
    scope: "/",
  });
  await navigator.serviceWorker.ready;

  if (!navigator.serviceWorker.controller) {
    registration.active?.postMessage({ type: "petastore-claim" });
    await Promise.race([
      new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          () => resolve(),
          { once: true },
        );
      }),
      new Promise<void>((resolve) => {
        globalThis.setTimeout(resolve, 2500);
      }),
    ]);
  }

  return Boolean(navigator.serviceWorker.controller);
}

export function registerStreamBridge(telegramUserId: string) {
  if (!("serviceWorker" in navigator)) {
    return () => undefined;
  }

  const onMessage = (event: MessageEvent) => {
    const data = event.data as
      | {
          type?: string;
          requestId?: string;
          mediaId?: string;
          start?: number;
          end?: number;
        }
      | undefined;
    if (data?.type !== "petastore-stream-range" || !data.requestId || !data.mediaId) {
      return;
    }

    const port = event.ports[0];
    void (async () => {
      try {
        if (!telegramUserId) {
          throw new Error("Unlock the vault to stream media.");
        }
        const item = await loadMedia(data.mediaId!, telegramUserId);
        const start = data.start ?? 0;
        const end = data.end ?? item.sizeBytes;
        const bytes = await readMediaRange(item, start, end);
        const { mediaMimeType } = await import("@/lib/crypto/frames");
        port?.postMessage({
          ok: true,
          mimeType: mediaMimeType(item.mimeType, item.filename),
          sizeBytes: item.sizeBytes,
          start,
          end: start + bytes.byteLength,
          buffer: bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ),
        });
      } catch (error) {
        port?.postMessage({
          ok: false,
          error: error instanceof Error ? error.message : "Stream failed.",
        });
      }
    })();
  };

  navigator.serviceWorker.addEventListener("message", onMessage);
  return () => {
    navigator.serviceWorker.removeEventListener("message", onMessage);
  };
}
