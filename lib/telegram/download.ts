import { Buffer } from "buffer";
import { returnBigInt } from "telegram/Helpers";

import type { StoredVault } from "@/lib/db";
import { withFloodWaitRetry } from "@/lib/telegram/flood";
import { loadGramJs, type GramJsClient } from "@/lib/telegram/gramjs";
import {
  ensureTelegramConnection,
  getReadyTelegramClient,
  rebuildTelegramClient,
  withTelegramTimeout,
} from "@/lib/telegram/client";
import { getTelegramErrorMessage } from "@/lib/telegram/errors";
import { resolveVaultPeer } from "@/lib/telegram/upload";
import { TELEGRAM_DOWNLOAD_ALIGN } from "@/lib/crypto/frames";
import {
  DOWNLOAD_WORKERS,
  PARALLEL_DOWNLOAD_THRESHOLD_BYTES,
  UPLOAD_PART_SIZE_BYTES,
  V1_DOWNLOAD_WORKERS,
} from "@/lib/upload/constants";

export async function resolvePublicPeer(client: GramJsClient, vault: StoredVault) {
  const { Api } = await loadGramJs();
  return client.getInputEntity(
    new Api.InputPeerChannel({
      channelId: returnBigInt(vault.publicChannelId),
      accessHash: returnBigInt(vault.publicAccessHash),
    }),
  );
}

const messageCache = new Map<string, Awaited<ReturnType<GramJsClient["getMessages"]>>[number]>();

function toByteCount(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (value && typeof value === "object" && "toJSNumber" in value) {
    const numeric = (value as { toJSNumber: () => number }).toJSNumber();
    if (Number.isFinite(numeric)) {
      return numeric;
    }
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function toUint8Array(value: unknown) {
  if (!value) {
    return new Uint8Array();
  }
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    const copy = new Uint8Array(value.byteLength);
    copy.set(value);
    return copy;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  throw new Error("Telegram download returned an unexpected payload.");
}

export function clearCachedChannelMessage(
  messageId: number,
  cacheScope = "vault",
) {
  messageCache.delete(`${cacheScope}:${messageId}`);
}

export function clearAllCachedChannelMessages() {
  messageCache.clear();
}

const TELEGRAM_RPC_TIMEOUT_MS = 20_000;

let lastLiveClient: GramJsClient | null = null;

async function liveTelegramClient(fallback: GramJsClient) {
  const live = (await getReadyTelegramClient()) ?? fallback;
  if (lastLiveClient && lastLiveClient !== live) {
    messageCache.clear();
  }
  lastLiveClient = live;
  return live;
}

export async function getChannelMessage(
  client: GramJsClient,
  peer: unknown,
  messageId: number,
  cacheScope = "vault",
) {
  const cacheKey = `${cacheScope}:${messageId}`;
  const cached = messageCache.get(cacheKey);
  if (cached?.media) {
    return cached;
  }

  const messages = await withFloodWaitRetry(
    async () => {
      const live = await liveTelegramClient(client);
      return withTelegramTimeout(
        live.getMessages(peer as never, { ids: [messageId] }),
        TELEGRAM_RPC_TIMEOUT_MS,
        "Telegram message lookup timed out.",
      );
    },
    {
      reconnect: async () => {
        await rebuildTelegramClient();
      },
    },
  );
  const message = messages[0];
  if (!message) {
    throw new Error(`Telegram message ${messageId} was not found.`);
  }
  messageCache.set(cacheKey, message);
  return message;
}

type ParallelDownloadOptions = {
  workers?: number;
  onProgress?: (received: number, total: number) => void;
  onPart?: (offset: number, chunk: Uint8Array) => void;
  cacheScope?: string;
};

function playbackPartOrder(partCount: number) {
  const order: number[] = [];
  const seen = new Set<number>();
  const push = (partIndex: number) => {
    if (partIndex < 0 || partIndex >= partCount || seen.has(partIndex)) {
      return;
    }
    seen.add(partIndex);
    order.push(partIndex);
  };

  // MP4 players often need the start plus a moov atom at the end.
  // Fetch those parts first so framed decrypt and playback can start early.
  const headParts = Math.min(partCount, 6);
  const tailParts = Math.min(partCount, 8);
  for (let partIndex = 0; partIndex < headParts; partIndex += 1) {
    push(partIndex);
  }
  for (let partIndex = partCount - tailParts; partIndex < partCount; partIndex += 1) {
    push(partIndex);
  }
  for (let partIndex = 0; partIndex < partCount; partIndex += 1) {
    push(partIndex);
  }
  return order;
}

function migrateDcId(error: unknown) {
  if (error && typeof error === "object" && "newDc" in error) {
    const dcId = Number((error as { newDc: unknown }).newDc);
    if (Number.isFinite(dcId) && dcId > 0) {
      return dcId;
    }
  }
  return null;
}

function readMessageDocument(message: {
  media?: { document?: unknown } | null;
  document?: unknown;
  file?: { size?: unknown } | null;
}) {
  const mediaDocument =
    message.media && typeof message.media === "object"
      ? message.media.document
      : undefined;
  const document = (mediaDocument ?? message.document) as
    | {
        id?: unknown;
        accessHash?: unknown;
        fileReference?: unknown;
        dcId?: number;
        size?: unknown;
      }
    | undefined;
  if (!document?.id || document.accessHash == null || !document.fileReference) {
    return null;
  }
  return document;
}

async function resolveDownloadLocation(
  client: GramJsClient,
  peer: unknown,
  messageId: number,
  cacheScope: string,
) {
  const message = await getChannelMessage(client, peer, messageId, cacheScope);
  if (!message.media) {
    throw new Error(`Telegram message ${messageId} has no media.`);
  }
  const document = readMessageDocument(message as never);
  if (!document) {
    throw new Error(`Telegram message ${messageId} has no downloadable file.`);
  }
  const { Api } = await loadGramJs();
  const size = toByteCount(document.size ?? message.file?.size ?? 0);
  if (size <= 0) {
    throw new Error(`Telegram message ${messageId} has no downloadable file.`);
  }
  return {
    message,
    location: new Api.InputDocumentFileLocation({
      id: document.id as never,
      accessHash: document.accessHash as never,
      fileReference: document.fileReference as never,
      thumbSize: "",
    }),
    dcId: document.dcId,
    size,
  };
}

async function fetchDownloadPart(
  client: GramJsClient,
  location: unknown,
  dcId: number | undefined,
  offset: number,
  limit: number,
) {
  const { Api } = await loadGramJs();
  let activeDcId = dcId;
  const requestOnce = async (activeClient: GramJsClient) => {
    const sender = activeDcId
      ? await activeClient.getSender(activeDcId)
      : undefined;
    const request = new Api.upload.GetFile({
      location: location as never,
      offset: returnBigInt(offset),
      limit,
      precise: true,
    });
    const result = sender
      ? await activeClient.invokeWithSender(request, sender)
      : await activeClient.invoke(request);
    if (result instanceof Api.upload.FileCdnRedirect) {
      throw new Error("Telegram CDN downloads are not supported.");
    }
    return toUint8Array(result.bytes);
  };

  const run = async (activeClient: GramJsClient) =>
    withTelegramTimeout(
      requestOnce(activeClient),
      TELEGRAM_RPC_TIMEOUT_MS,
      "Telegram download timed out.",
    );

  try {
    return await run(await liveTelegramClient(client));
  } catch (error) {
    const migrated = migrateDcId(error);
    if (migrated) {
      activeDcId = migrated;
      return run(await liveTelegramClient(client));
    }
    const message = getTelegramErrorMessage(error);
    if (/timed out|not connected|timeout|disconnect|network/i.test(message)) {
      clearAllCachedChannelMessages();
      const rebuilt = (await rebuildTelegramClient()) ?? client;
      return run(rebuilt);
    }
    throw error;
  }
}

export async function downloadMessageParallel(
  client: GramJsClient,
  peer: unknown,
  messageId: number,
  workers = V1_DOWNLOAD_WORKERS,
  onProgress?: (received: number, total: number) => void,
  cacheScope = "vault",
  onPart?: (offset: number, chunk: Uint8Array) => void,
) {
  client = await liveTelegramClient(client);
  await ensureTelegramConnection(client);
  const options: ParallelDownloadOptions = {
    workers,
    onProgress,
    onPart,
    cacheScope,
  };

  const downloadOnce = async () => {
    const file = await resolveDownloadLocation(
      client,
      peer,
      messageId,
      options.cacheScope ?? "vault",
    );
    const partSize = UPLOAD_PART_SIZE_BYTES;
    const partCount = Math.ceil(file.size / partSize);
    const partOrder = playbackPartOrder(partCount);
    const output = new Uint8Array(file.size);
    const workerCount = Math.max(1, Math.min(options.workers ?? V1_DOWNLOAD_WORKERS, partCount));
    let nextPart = 0;
    let received = 0;

    const runWorker = async () => {
      while (true) {
        const orderIndex = nextPart;
        nextPart += 1;
        if (orderIndex >= partOrder.length) {
          return;
        }
        const partIndex = partOrder[orderIndex];
        const offset = partIndex * partSize;
        const chunk = await withFloodWaitRetry(
          () =>
            fetchDownloadPart(
              client,
              file.location,
              file.dcId,
              offset,
              partSize,
            ),
          {
            reconnect: async () => {
              await ensureTelegramConnection(client);
            },
          },
        );
        const usable = chunk.subarray(0, Math.max(0, file.size - offset));
        if (usable.byteLength === 0) {
          throw new Error(`Telegram returned an empty part at offset ${offset}.`);
        }
        output.set(usable, offset);
        options.onPart?.(offset, usable);
        received += usable.byteLength;
        options.onProgress?.(Math.min(received, file.size), file.size);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    if (received < file.size) {
      throw new Error(`Telegram download ended before the file completed.`);
    }
    options.onProgress?.(file.size, file.size);
    return output;
  };

  try {
    return await downloadOnce();
  } catch (error) {
    const message = getTelegramErrorMessage(error);
    if (/FILE_REFERENCE_EXPIRED/i.test(message)) {
      clearCachedChannelMessage(messageId, options.cacheScope ?? "vault");
      return downloadOnce();
    }
    throw error;
  }
}

export async function downloadMessageBytes(
  client: GramJsClient,
  peer: unknown,
  messageId: number,
  onProgress?: (received: number, total: number) => void,
  cacheScope = "vault",
) {
  client = await liveTelegramClient(client);
  await ensureTelegramConnection(client);

  const downloadOnce = async () => {
    const message = await getChannelMessage(client, peer, messageId, cacheScope);
    if (!message.media) {
      throw new Error(`Telegram message ${messageId} has no media.`);
    }

    const totalHint = toByteCount(message.file?.size ?? 0);
    if (totalHint > 0) {
      try {
        return await downloadMessageParallel(
          client,
          peer,
          messageId,
          totalHint >= PARALLEL_DOWNLOAD_THRESHOLD_BYTES
            ? DOWNLOAD_WORKERS
            : 1,
          onProgress,
          cacheScope,
        );
      } catch (parallelError) {
        const parallelMessage = getTelegramErrorMessage(parallelError);
        if (/OFFSET_INVALID|LIMIT_INVALID/i.test(parallelMessage)) {
          clearCachedChannelMessage(messageId, cacheScope);
        } else {
          throw parallelError;
        }
      }
    }

    const result = await client.downloadMedia(message as never, {
      workers: V1_DOWNLOAD_WORKERS,
      progressCallback: (received: unknown, total: unknown) => {
        onProgress?.(toByteCount(received), toByteCount(total) || totalHint);
      },
    } as never);

    const bytes = toUint8Array(result);
    if (bytes.byteLength === 0) {
      throw new Error(`Could not download Telegram message ${messageId}.`);
    }
    onProgress?.(bytes.byteLength, totalHint || bytes.byteLength);
    return bytes;
  };

  try {
    return await withFloodWaitRetry(downloadOnce, {
      reconnect: async () => {
        await ensureTelegramConnection(client);
      },
    });
  } catch (error) {
    const message = getTelegramErrorMessage(error);
    if (/FILE_REFERENCE_EXPIRED/i.test(message)) {
      clearCachedChannelMessage(messageId, cacheScope);
      return downloadOnce();
    }
    throw error;
  }
}

async function* iterateMessageDownloadOnce(
  client: GramJsClient,
  peer: unknown,
  messageId: number,
  cacheScope: string,
) {
  await ensureTelegramConnection(client);
  const message = await getChannelMessage(client, peer, messageId, cacheScope);
  if (!message.media) {
    throw new Error(`Telegram message ${messageId} has no media.`);
  }

  for await (const chunk of client.iterDownload({
    file: message.media as never,
    requestSize: UPLOAD_PART_SIZE_BYTES,
  })) {
    const bytes = toUint8Array(chunk);
    yield bytes.slice();
  }
}

export async function* iterateMessageDownload(
  client: GramJsClient,
  peer: unknown,
  messageId: number,
  cacheScope = "vault",
) {
  try {
    yield* iterateMessageDownloadOnce(client, peer, messageId, cacheScope);
  } catch (error) {
    const message = getTelegramErrorMessage(error);
    if (!/FILE_REFERENCE_EXPIRED/i.test(message)) {
      throw error;
    }
    clearCachedChannelMessage(messageId, cacheScope);
    yield* iterateMessageDownloadOnce(client, peer, messageId, cacheScope);
  }
}

export async function downloadMessageRange(
  client: GramJsClient,
  peer: unknown,
  messageId: number,
  start: number,
  end: number,
) {
  const message = await getChannelMessage(client, peer, messageId, "public");
  const media = message.media;
  if (!media) {
    throw new Error(`Telegram message ${messageId} has no media.`);
  }

  const chunks: Uint8Array[] = [];
  let received = 0;
  const alignedStart =
    Math.floor(start / TELEGRAM_DOWNLOAD_ALIGN) * TELEGRAM_DOWNLOAD_ALIGN;
  const skip = start - alignedStart;
  const length = Math.max(0, end - start) + skip;

  for await (const chunk of client.iterDownload({
    file: media,
    offset: returnBigInt(alignedStart),
    requestSize: UPLOAD_PART_SIZE_BYTES,
    chunkSize: UPLOAD_PART_SIZE_BYTES,
    limit: Math.ceil(length / UPLOAD_PART_SIZE_BYTES) + 1,
  })) {
    const bytes = toUint8Array(chunk);
    chunks.push(bytes);
    received += bytes.byteLength;
    if (received >= length) {
      break;
    }
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.subarray(skip, skip + Math.max(0, end - start));
}

export async function deleteChannelMessages(
  client: GramJsClient,
  peer: unknown,
  messageIds: number[],
) {
  const ids = [...new Set(messageIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (ids.length === 0) {
    return;
  }
  await withFloodWaitRetry(() =>
    client.deleteMessages(peer as never, ids, { revoke: true }),
  );
}

export async function downloadVaultMessage(
  client: GramJsClient,
  vault: StoredVault,
  messageId: number,
  onProgress?: (received: number, total: number) => void,
) {
  const peer = await resolveVaultPeer(client, vault);
  return downloadMessageBytes(client, peer, messageId, onProgress, "vault");
}

export async function downloadPublicMessage(
  client: GramJsClient,
  vault: StoredVault,
  messageId: number,
  onProgress?: (received: number, total: number) => void,
) {
  const peer = await resolvePublicPeer(client, vault);
  return downloadMessageBytes(client, peer, messageId, onProgress, "public");
}
