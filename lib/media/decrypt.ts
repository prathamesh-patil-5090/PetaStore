import {
  decryptBytes,
  ivFromBase64,
  unwrapFekWithMasterKey,
} from "@/lib/crypto/media";
import {
  ENCRYPTION_VERSION_V2,
  FRAME_PLAINTEXT_BYTES,
  encryptedFrameSize,
  framePlainLength,
  framedPlainSize,
  mediaMimeType,
} from "@/lib/crypto/frames";
import { decryptUploadFrame } from "@/lib/upload/cpu";
import {
  DOWNLOAD_WORKERS,
  V1_DOWNLOAD_WORKERS,
} from "@/lib/upload/constants";
import { getReadyTelegramClient } from "@/lib/telegram/client";
import {
  downloadMessageParallel,
  downloadPublicMessage,
  downloadVaultMessage,
  resolvePublicPeer,
} from "@/lib/telegram/download";
import { formatPlaybackError } from "@/lib/media/playback-error";
import { resolveVaultPeer } from "@/lib/telegram/upload";
import { getStoredVault } from "@/lib/db";
import { loadVaultMasterKey } from "@/lib/upload/identity";
import { unwrapFekFromGrant } from "@/lib/crypto/sharing";
import { getViewerPrivateKey } from "@/lib/db";
import { GCM_TAG_BYTES, type VaultMediaItem } from "@/lib/media/types";
import type { MediaShard } from "@/db/schema";

const fekCache = new Map<string, CryptoKey>();
let viewerGrantFeks: Map<string, string> | null = null;

export function setViewerGrantFeks(
  grants: Array<{ mediaItemId: string; wrappedFek: string }> | null,
) {
  viewerGrantFeks = grants
    ? new Map(grants.map((grant) => [grant.mediaItemId, grant.wrappedFek]))
    : null;
  fekCache.clear();
}
const thumbCache = new Map<string, string>();
const shardCache = new Map<string, Uint8Array>();
const frameCache = new Map<string, Uint8Array>();
const blobUrlCache = new Map<string, string>();
const blobCache = new Map<string, Blob>();
const shardInflight = new Map<string, Promise<Uint8Array>>();
const blobInflight = new Map<string, Promise<string>>();
export type MediaTransferStats = {
  downloadedBytes: number;
  decryptedBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
  workers: number;
};

const blobProgressListeners = new Map<
  string,
  Set<(stats: MediaTransferStats) => void>
>();
const blobProgressState = new Map<string, MediaTransferStats>();
const blobSpeedState = new Map<
  string,
  { lastBytes: number; lastTick: number; bytesPerSecond: number }
>();
const downloadedByMedia = new Map<string, number>();
const decryptedByMedia = new Map<string, number>();
const countedTransferFrames = new Map<string, Set<string>>();
const transferWorkers = new Map<string, number>();
const framedPipelines = new Map<string, Promise<void>>();
const framedPipelineErrors = new Map<string, Error>();
const framedPipelineGeneration = new Map<string, number>();
const frameWaiters = new Map<
  string,
  Array<{ resolve: (plain: Uint8Array) => void; reject: (error: Error) => void }>
>();

function markFrameCounted(mediaId: string, cacheKey: string) {
  const counted = countedTransferFrames.get(mediaId) ?? new Set<string>();
  if (counted.has(cacheKey)) {
    return false;
  }
  counted.add(cacheKey);
  countedTransferFrames.set(mediaId, counted);
  return true;
}

export function beginMediaTransfer(
  mediaId: string,
  totalBytes: number,
  workers = DOWNLOAD_WORKERS,
) {
  downloadedByMedia.set(mediaId, 0);
  decryptedByMedia.set(mediaId, 0);
  countedTransferFrames.set(mediaId, new Set());
  transferWorkers.set(mediaId, workers);
  blobSpeedState.set(mediaId, {
    lastBytes: 0,
    lastTick: Date.now(),
    bytesPerSecond: 0,
  });
  emitMediaTransfer(mediaId, {
    downloadedBytes: 0,
    decryptedBytes: 0,
    totalBytes,
  });
}

function addDownloaded(mediaId: string, bytes: number, totalBytes: number) {
  const next = Math.min(
    totalBytes || Number.POSITIVE_INFINITY,
    (downloadedByMedia.get(mediaId) ?? 0) + Math.max(0, bytes),
  );
  downloadedByMedia.set(mediaId, next);
  emitMediaTransfer(mediaId, {
    downloadedBytes: next,
    totalBytes,
  });
}

function addDecrypted(mediaId: string, bytes: number, totalBytes: number) {
  const next = Math.min(
    totalBytes || Number.POSITIVE_INFINITY,
    (decryptedByMedia.get(mediaId) ?? 0) + Math.max(0, bytes),
  );
  decryptedByMedia.set(mediaId, next);
  emitMediaTransfer(mediaId, {
    decryptedBytes: next,
    totalBytes,
  });
}

function currentTransferStats(
  mediaId: string,
  patch: Partial<MediaTransferStats> & { totalBytes?: number },
): MediaTransferStats {
  const previous = blobProgressState.get(mediaId);
  const downloadedBytes = patch.downloadedBytes ?? previous?.downloadedBytes ?? 0;
  const decryptedBytes = patch.decryptedBytes ?? previous?.decryptedBytes ?? 0;
  const totalBytes = patch.totalBytes ?? previous?.totalBytes ?? 0;
  const speed = blobSpeedState.get(mediaId) ?? {
    lastBytes: 0,
    lastTick: Date.now(),
    bytesPerSecond: 0,
  };
  const now = Date.now();
  const elapsed = (now - speed.lastTick) / 1000;
  if (elapsed >= 0.5) {
    speed.bytesPerSecond = Math.max(
      0,
      (downloadedBytes - speed.lastBytes) / elapsed,
    );
    speed.lastBytes = downloadedBytes;
    speed.lastTick = now;
    blobSpeedState.set(mediaId, speed);
  } else if (!blobSpeedState.has(mediaId)) {
    blobSpeedState.set(mediaId, speed);
  }

  return {
    downloadedBytes,
    decryptedBytes,
    totalBytes,
    bytesPerSecond: blobSpeedState.get(mediaId)?.bytesPerSecond ?? 0,
    workers: transferWorkers.get(mediaId) ?? DOWNLOAD_WORKERS,
  };
}

function emitMediaTransfer(
  mediaId: string,
  patch: Partial<MediaTransferStats> & { totalBytes?: number },
) {
  const stats = currentTransferStats(mediaId, patch);
  blobProgressState.set(mediaId, stats);
  for (const listener of blobProgressListeners.get(mediaId) ?? []) {
    listener(stats);
  }
}

function emitBlobProgress(mediaId: string, received: number, total: number) {
  const capped = Math.min(received, total || received);
  downloadedByMedia.set(mediaId, capped);
  emitMediaTransfer(mediaId, {
    downloadedBytes: capped,
    totalBytes: total,
  });
}

export function subscribeMediaTransfer(
  mediaId: string,
  onProgress?: (stats: MediaTransferStats) => void,
) {
  if (!onProgress) {
    return () => undefined;
  }
  const listeners = blobProgressListeners.get(mediaId) ?? new Set();
  listeners.add(onProgress);
  blobProgressListeners.set(mediaId, listeners);
  const current = blobProgressState.get(mediaId);
  if (current) {
    onProgress(current);
  }
  return () => {
    listeners.delete(onProgress);
    if (listeners.size === 0) {
      blobProgressListeners.delete(mediaId);
    }
  };
}

function subscribeBlobProgress(
  mediaId: string,
  onProgress?: (stats: MediaTransferStats) => void,
) {
  return subscribeMediaTransfer(mediaId, onProgress);
}

export function isFramedEncryption(item: VaultMediaItem) {
  return (item.encryptionVersion ?? 1) === ENCRYPTION_VERSION_V2;
}

export function shardPlainSize(item: VaultMediaItem, shard: MediaShard) {
  if (item.privacyMode === "public") {
    return shard.plainSize ?? shard.size;
  }
  if (typeof shard.plainSize === "number") {
    return shard.plainSize;
  }
  if (isFramedEncryption(item)) {
    return framedPlainSize(shard.size, item.blockSize ?? FRAME_PLAINTEXT_BYTES);
  }
  return Math.max(0, shard.size - GCM_TAG_BYTES);
}

export async function unwrapMediaFek(item: VaultMediaItem) {
  const cached = fekCache.get(item.id);
  if (cached) {
    return cached;
  }
  if (viewerGrantFeks) {
    const wrappedFek = viewerGrantFeks.get(item.id);
    const privateKey = await getViewerPrivateKey();
    if (!wrappedFek || !privateKey) {
      throw new Error("This file is not granted to the viewer account.");
    }
    const fek = await unwrapFekFromGrant(wrappedFek, privateKey);
    fekCache.set(item.id, fek);
    return fek;
  }

  const masterKey = await loadVaultMasterKey();
  const fek = await unwrapFekWithMasterKey(item.ownerWrappedFek, masterKey);
  fekCache.set(item.id, fek);
  return fek;
}

export function plaintextShardSize(encryptedSize: number) {
  return Math.max(0, encryptedSize - GCM_TAG_BYTES);
}

export async function decryptThumbnail(item: VaultMediaItem) {
  const cached = thumbCache.get(item.id);
  if (cached) {
    return cached;
  }
  if (!item.thumbMsgId || !item.thumbIv) {
    return null;
  }

  const client = await getReadyTelegramClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    return null;
  }

  const fek = await unwrapMediaFek(item);
  const encrypted = await Promise.race([
    downloadVaultMessage(client, vault, item.thumbMsgId),
    new Promise<Uint8Array>((_, reject) => {
      globalThis.setTimeout(
        () => reject(new Error("Thumbnail download timed out.")),
        8000,
      );
    }),
  ]);
  const plaintext = await decryptBytes(fek, {
    iv: ivFromBase64(item.thumbIv),
    ciphertext: encrypted,
  });
  const url = URL.createObjectURL(
    new Blob([plaintext], { type: "image/webp" }),
  );
  thumbCache.set(item.id, url);
  return url;
}

function frameCacheKey(item: VaultMediaItem, shard: MediaShard, frameIndex: number) {
  return `${item.id}:${shard.part}:${frameIndex}`;
}

function settleFrameWaiters(
  cacheKey: string,
  plain?: Uint8Array,
  error?: Error,
) {
  const waiters = frameWaiters.get(cacheKey) ?? [];
  frameWaiters.delete(cacheKey);
  for (const waiter of waiters) {
    if (error) {
      waiter.reject(error);
    } else if (plain) {
      waiter.resolve(plain);
    }
  }
}

function rejectMediaFrameWaiters(mediaId: string, error: Error) {
  for (const [cacheKey, waiters] of [...frameWaiters.entries()]) {
    if (!cacheKey.startsWith(`${mediaId}:`)) {
      continue;
    }
    frameWaiters.delete(cacheKey);
    for (const waiter of waiters) {
      waiter.reject(error);
    }
  }
}

async function runFramedPipeline(item: VaultMediaItem) {
  const client = await getReadyTelegramClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Vault is locked.");
  }

  const fek = await unwrapMediaFek(item);
  const peer = await resolveVaultPeer(client, vault);
  const blockSize = item.blockSize ?? FRAME_PLAINTEXT_BYTES;
  const generation = framedPipelineGeneration.get(item.id) ?? 0;
  const inflight = new Set<Promise<void>>();

  const isCurrent = () =>
    (framedPipelineGeneration.get(item.id) ?? 0) === generation;

  const enqueueDecrypt = async (
    shard: MediaShard,
    frameIndex: number,
    frame: Uint8Array,
  ) => {
    while (inflight.size >= DOWNLOAD_WORKERS) {
      await Promise.race(inflight);
    }

    const cacheKey = frameCacheKey(item, shard, frameIndex);
    const task = (async () => {
      const plain = await decryptUploadFrame(fek, frame);
      if (!isCurrent()) {
        return;
      }
      frameCache.set(cacheKey, plain);
      if (markFrameCounted(item.id, cacheKey)) {
        addDecrypted(item.id, plain.byteLength, item.sizeBytes);
      }
      settleFrameWaiters(cacheKey, plain);
    })();
    inflight.add(task);
    void task.catch(() => undefined).finally(() => {
      inflight.delete(task);
    });
  };

  if (!blobProgressState.has(item.id)) {
    beginMediaTransfer(item.id, item.sizeBytes, DOWNLOAD_WORKERS);
  }

  for (const shard of item.shards) {
    const buffer: Uint8Array = new Uint8Array(Math.max(shard.size, 1));
    const partSize = 524288;
    const partCount = Math.ceil(Math.max(shard.size, 1) / partSize);
    const partReady = new Uint8Array(partCount);
    const plainSize = shardPlainSize(item, shard);
    const frameCount = Math.ceil(plainSize / blockSize) || 0;
    const frameQueued = new Uint8Array(Math.max(frameCount, 1));
    let filled = 0;
    let decryptChain = Promise.resolve();

    const rangeReady = (start: number, end: number) => {
      if (end <= start) {
        return true;
      }
      const firstPart = Math.floor(start / partSize);
      const lastPart = Math.floor((end - 1) / partSize);
      for (let part = firstPart; part <= lastPart; part += 1) {
        if (!partReady[part]) {
          return false;
        }
      }
      return true;
    };

    const decryptReadyFrames = async () => {
      for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
        if (frameQueued[frameIndex]) {
          continue;
        }
        const plainLength = framePlainLength(frameIndex, plainSize, blockSize);
        if (plainLength <= 0) {
          continue;
        }
        const encryptedOffset = frameIndex * encryptedFrameSize(blockSize);
        const frameLength = encryptedFrameSize(plainLength);
        if (!rangeReady(encryptedOffset, encryptedOffset + frameLength)) {
          continue;
        }
        frameQueued[frameIndex] = 1;
        const frame = buffer.slice(encryptedOffset, encryptedOffset + frameLength);
        await enqueueDecrypt(shard, frameIndex, frame);
      }
    };

    const queueReadyFrames = () => {
      decryptChain = decryptChain.then(() => decryptReadyFrames());
      return decryptChain;
    };

    await downloadMessageParallel(
      client,
      peer,
      shard.tgMessageId,
      DOWNLOAD_WORKERS,
      (received) => {
        if (!isCurrent()) {
          return;
        }
        const next = Math.min(received, shard.size);
        if (next > filled) {
          addDownloaded(item.id, next - filled, item.sizeBytes);
          filled = next;
        }
      },
      "vault",
      (offset, chunk) => {
        if (!isCurrent()) {
          return;
        }
        buffer.set(chunk, offset);
        const partIndex = Math.floor(offset / partSize);
        if (partIndex >= 0 && partIndex < partReady.length) {
          partReady[partIndex] = 1;
        }
        void queueReadyFrames().catch(() => undefined);
      },
    );

    if (!isCurrent()) {
      return;
    }
    if (filled < shard.size) {
      throw new Error("Telegram download ended before the encrypted shard completed.");
    }
    await queueReadyFrames();
    if (frameQueued.some((queued) => queued === 0) && frameCount > 0) {
      throw new Error("Encrypted frame is truncated.");
    }
  }

  await Promise.all(inflight);
}

export function getFramedPipelineError(mediaId: string) {
  return framedPipelineErrors.get(mediaId)?.message ?? null;
}

export function getMediaTransferStats(mediaId: string) {
  return blobProgressState.get(mediaId) ?? null;
}

export function isFramedPipelineActive(mediaId: string) {
  return framedPipelines.has(mediaId);
}

export async function ensureFramedPipeline(item: VaultMediaItem) {
  if (!isFramedEncryption(item) || item.privacyMode === "public") {
    return;
  }

  const existingError = framedPipelineErrors.get(item.id);
  if (existingError) {
    throw existingError;
  }

  const pending = framedPipelines.get(item.id);
  if (pending) {
    return pending;
  }

  const task = runFramedPipeline(item).catch((error) => {
    const wrapped = new Error(formatPlaybackError(error));
    framedPipelineErrors.set(item.id, wrapped);
    rejectMediaFrameWaiters(item.id, wrapped);
    framedPipelines.delete(item.id);
    throw wrapped;
  });
  framedPipelines.set(item.id, task);
  return task;
}

async function waitForFramedFrame(
  item: VaultMediaItem,
  shard: MediaShard,
  frameIndex: number,
) {
  const cacheKey = frameCacheKey(item, shard, frameIndex);
  const cached = frameCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const pipelineError = framedPipelineErrors.get(item.id);
  if (pipelineError) {
    throw pipelineError;
  }

  void ensureFramedPipeline(item).catch(() => undefined);

  const ready = frameCache.get(cacheKey);
  if (ready) {
    return ready;
  }

  return new Promise<Uint8Array>((resolve, reject) => {
    const waiters = frameWaiters.get(cacheKey) ?? [];
    waiters.push({ resolve, reject });
    frameWaiters.set(cacheKey, waiters);
    const pending = framedPipelines.get(item.id);
    void pending
      ?.then(() => {
        const plain = frameCache.get(cacheKey);
        if (plain) {
          settleFrameWaiters(cacheKey, plain);
          return;
        }
        settleFrameWaiters(
          cacheKey,
          undefined,
          new Error("Encrypted video frame failed to decrypt."),
        );
      })
      .catch((error) => {
        settleFrameWaiters(
          cacheKey,
          undefined,
          error instanceof Error ? error : new Error(formatPlaybackError(error)),
        );
      });
  });
}

function assembleFramedPlaintext(item: VaultMediaItem, shard: MediaShard) {
  const plainSize = shardPlainSize(item, shard);
  const output = new Uint8Array(plainSize);
  let offset = 0;
  let frameIndex = 0;
  while (offset < plainSize) {
    const plain = frameCache.get(frameCacheKey(item, shard, frameIndex));
    if (!plain) {
      throw new Error("Encrypted video frame failed to decrypt.");
    }
    output.set(plain, offset);
    offset += plain.byteLength;
    frameIndex += 1;
  }
  return output;
}

async function decryptFramedShard(
  item: VaultMediaItem,
  shard: MediaShard,
) {
  await ensureFramedPipeline(item);
  return assembleFramedPlaintext(item, shard);
}

export async function decryptShard(
  item: VaultMediaItem,
  shardIndex: number,
) {
  const shard = item.shards[shardIndex];
  if (!shard) {
    throw new Error("Shard is missing.");
  }
  const cacheKey = `${item.id}:${shard.part}`;
  const cached = shardCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const pending = shardInflight.get(cacheKey);
  if (pending) {
    return pending;
  }

  const client = await getReadyTelegramClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Vault is locked.");
  }

  const task = (async () => {
    if (item.privacyMode === "public") {
      const bytes = await downloadPublicMessage(
        client,
        vault,
        shard.tgMessageId || item.tgMessageId || 0,
        (received, total) => {
          emitBlobProgress(item.id, received, item.sizeBytes || total);
        },
      );
      shardCache.set(cacheKey, bytes);
      return bytes;
    }

    if (isFramedEncryption(item)) {
      const plaintext = await decryptFramedShard(item, shard);
      shardCache.set(cacheKey, plaintext);
      return plaintext;
    }

    const fek = await unwrapMediaFek(item);
    const encrypted = await downloadVaultMessage(
      client,
      vault,
      shard.tgMessageId,
      (received, total) => {
        emitBlobProgress(item.id, received, item.sizeBytes || total);
      },
    );
    const plaintext = await decryptBytes(fek, {
      iv: ivFromBase64(shard.iv),
      ciphertext: encrypted,
    });
    shardCache.set(cacheKey, plaintext);
    return plaintext;
  })();

  shardInflight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    shardInflight.delete(cacheKey);
  }
}

async function decryptFramedRange(
  item: VaultMediaItem,
  shard: MediaShard,
  start: number,
  end: number,
) {
  const blockSize = item.blockSize ?? FRAME_PLAINTEXT_BYTES;
  const plainSize = shardPlainSize(item, shard);
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(plainSize, end);
  if (safeStart >= safeEnd) {
    return new Uint8Array();
  }

  void ensureFramedPipeline(item).catch(() => undefined);
  const firstFrame = Math.floor(safeStart / blockSize);
  const lastFrame = Math.floor((safeEnd - 1) / blockSize);
  const frameIndexes: number[] = [];
  for (let frameIndex = firstFrame; frameIndex <= lastFrame; frameIndex += 1) {
    frameIndexes.push(frameIndex);
  }

  const output = new Uint8Array(safeEnd - safeStart);
  let written = 0;
  for (const frameIndex of frameIndexes) {
    const plain = await waitForFramedFrame(item, shard, frameIndex);
    if (!plain) {
      throw new Error("Encrypted video frame failed to decrypt.");
    }
    const framePlainStart = frameIndex * blockSize;
    const from = Math.max(0, safeStart - framePlainStart);
    const to = Math.min(plain.byteLength, safeEnd - framePlainStart);
    output.set(plain.subarray(from, to), written);
    written += to - from;
  }

  return output.subarray(0, written);
}

export async function readMediaRange(
  item: VaultMediaItem,
  start: number,
  end: number,
) {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(item.sizeBytes, end);
  if (safeStart >= safeEnd) {
    return new Uint8Array();
  }

  if (!blobProgressState.has(item.id)) {
    beginMediaTransfer(
      item.id,
      item.sizeBytes,
      isFramedEncryption(item) ? DOWNLOAD_WORKERS : V1_DOWNLOAD_WORKERS,
    );
  }

  if (item.privacyMode !== "public" && isFramedEncryption(item)) {
    void ensureFramedPipeline(item).catch(() => undefined);
  }

  if (item.privacyMode === "public" && item.shards.length <= 1) {
    const client = await getReadyTelegramClient();
    const vault = await getStoredVault();
    if (!client || !vault || !item.tgMessageId) {
      throw new Error("Public media is unavailable.");
    }
    const { downloadMessageRange } = await import("@/lib/telegram/download");
    const peer = await resolvePublicPeer(client, vault);
    return downloadMessageRange(
      client,
      peer,
      item.tgMessageId,
      safeStart,
      safeEnd,
    );
  }

  const output = new Uint8Array(safeEnd - safeStart);
  let written = 0;
  let cursor = 0;

  for (let index = 0; index < item.shards.length; index += 1) {
    const shard = item.shards[index];
    const plainSize = shardPlainSize(item, shard);
    const shardStart = cursor;
    const shardEnd = cursor + plainSize;
    cursor = shardEnd;

    if (shardEnd <= safeStart || shardStart >= safeEnd) {
      continue;
    }

    const from = Math.max(0, safeStart - shardStart);
    const to = Math.min(plainSize, safeEnd - shardStart);
    const plaintext =
      item.privacyMode !== "public" && isFramedEncryption(item)
        ? await decryptFramedRange(item, shard, from, to)
        : (await decryptShard(item, index)).subarray(from, to);
    output.set(plaintext, written);
    written += plaintext.byteLength;
  }

  return output.subarray(0, written);
}

export async function decryptMediaBlobUrl(
  item: VaultMediaItem,
  onProgress?: (stats: MediaTransferStats) => void,
) {
  const cached = blobUrlCache.get(item.id);
  if (cached) {
    onProgress?.({
      downloadedBytes: item.sizeBytes,
      decryptedBytes: item.sizeBytes,
      totalBytes: item.sizeBytes,
      bytesPerSecond: 0,
      workers: transferWorkers.get(item.id) ?? V1_DOWNLOAD_WORKERS,
    });
    return cached;
  }

  const unsubscribe = subscribeBlobProgress(item.id, onProgress);
  const pending = blobInflight.get(item.id);
  if (pending) {
    try {
      return await pending;
    } finally {
      unsubscribe();
    }
  }

  const totalHint = Math.max(item.sizeBytes, 1);
  beginMediaTransfer(
    item.id,
    totalHint,
    isFramedEncryption(item) ? DOWNLOAD_WORKERS : V1_DOWNLOAD_WORKERS,
  );

  const task = (async () => {
    const mimeType = mediaMimeType(item.mimeType, item.filename);
    const parts: Uint8Array[] = [];
    let received = 0;
    const client = await getReadyTelegramClient();
    const vault = await getStoredVault();
    if (!client || !vault) {
      throw new Error("Vault is locked.");
    }

    for (let index = 0; index < item.shards.length; index += 1) {
      const shard = item.shards[index];
      if (item.privacyMode === "public") {
        const bytes = await downloadPublicMessage(
          client,
          vault,
          shard.tgMessageId || item.tgMessageId || 0,
          (chunkReceived, chunkTotal) => {
            emitBlobProgress(
              item.id,
              received + chunkReceived,
              item.sizeBytes || chunkTotal || totalHint,
            );
          },
        );
        parts.push(bytes);
        received += bytes.byteLength;
        emitBlobProgress(item.id, received, item.sizeBytes || received);
        continue;
      }

      if (isFramedEncryption(item)) {
        await ensureFramedPipeline(item);
        parts.push(assembleFramedPlaintext(item, shard));
      } else {
        const encrypted = await downloadVaultMessage(
          client,
          vault,
          shard.tgMessageId,
          (chunkReceived) => {
            emitBlobProgress(
              item.id,
              received + chunkReceived,
              item.sizeBytes || totalHint,
            );
          },
        );

        emitBlobProgress(
          item.id,
          received + encrypted.byteLength,
          item.sizeBytes || totalHint,
        );

        const fek = await unwrapMediaFek(item);
        parts.push(
          await decryptBytes(fek, {
            iv: ivFromBase64(shard.iv),
            ciphertext: encrypted,
          }),
        );
      }
      received += shardPlainSize(item, shard);
      decryptedByMedia.set(item.id, received);
      emitMediaTransfer(item.id, {
        downloadedBytes: Math.min(
          item.sizeBytes || received,
          downloadedByMedia.get(item.id) ?? received,
        ),
        decryptedBytes: received,
        totalBytes: item.sizeBytes || received,
      });
    }

    const blob = new Blob(
      parts.map((part) => part.slice()),
      { type: mimeType || "video/mp4" },
    );
    const url = URL.createObjectURL(blob);
    blobCache.set(item.id, blob);
    blobUrlCache.set(item.id, url);
    emitMediaTransfer(item.id, {
      downloadedBytes: item.sizeBytes || received,
      decryptedBytes: item.sizeBytes || received,
      totalBytes: item.sizeBytes || received,
    });
    return url;
  })();

  blobInflight.set(item.id, task);
  try {
    return await task;
  } catch (error) {
    throw new Error(formatPlaybackError(error));
  } finally {
    blobInflight.delete(item.id);
    unsubscribe();
  }
}

export function getCachedDecryptedBlob(mediaId: string) {
  return blobCache.get(mediaId) ?? null;
}

export function invalidateMediaCryptoCaches(mediaId: string) {
  fekCache.delete(mediaId);
  framedPipelineGeneration.set(
    mediaId,
    (framedPipelineGeneration.get(mediaId) ?? 0) + 1,
  );
  framedPipelines.delete(mediaId);
  framedPipelineErrors.delete(mediaId);
  for (const key of shardCache.keys()) {
    if (key.startsWith(`${mediaId}:`)) {
      shardCache.delete(key);
    }
  }
  for (const key of frameCache.keys()) {
    if (key.startsWith(`${mediaId}:`)) {
      frameCache.delete(key);
    }
  }
}

export function clearMediaItemCaches(mediaId: string) {
  const thumbUrl = thumbCache.get(mediaId);
  if (thumbUrl) {
    URL.revokeObjectURL(thumbUrl);
    thumbCache.delete(mediaId);
  }
  const blobUrl = blobUrlCache.get(mediaId);
  if (blobUrl) {
    URL.revokeObjectURL(blobUrl);
    blobUrlCache.delete(mediaId);
  }
  blobCache.delete(mediaId);
  fekCache.delete(mediaId);
  framedPipelineGeneration.set(
    mediaId,
    (framedPipelineGeneration.get(mediaId) ?? 0) + 1,
  );
  framedPipelines.delete(mediaId);
  framedPipelineErrors.delete(mediaId);
  blobInflight.delete(mediaId);
  downloadedByMedia.delete(mediaId);
  decryptedByMedia.delete(mediaId);
  blobProgressState.delete(mediaId);
  blobSpeedState.delete(mediaId);
  countedTransferFrames.delete(mediaId);
  transferWorkers.delete(mediaId);
  rejectMediaFrameWaiters(mediaId, new Error("Playback retry requested."));
  for (const key of shardCache.keys()) {
    if (key.startsWith(`${mediaId}:`)) {
      shardCache.delete(key);
    }
  }
  for (const key of frameCache.keys()) {
    if (key.startsWith(`${mediaId}:`)) {
      frameCache.delete(key);
    }
  }
}

export function clearMediaCaches() {
  for (const url of thumbCache.values()) {
    URL.revokeObjectURL(url);
  }
  for (const url of blobUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  thumbCache.clear();
  blobUrlCache.clear();
  fekCache.clear();
  shardCache.clear();
  frameCache.clear();
  shardInflight.clear();
  blobInflight.clear();
  blobProgressListeners.clear();
  blobProgressState.clear();
  blobSpeedState.clear();
  downloadedByMedia.clear();
  decryptedByMedia.clear();
  countedTransferFrames.clear();
  transferWorkers.clear();
  framedPipelines.clear();
  framedPipelineErrors.clear();
  frameWaiters.clear();
}
