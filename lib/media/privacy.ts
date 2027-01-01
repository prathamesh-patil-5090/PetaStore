import { encryptFramedBlob, ENCRYPTION_VERSION_V2, FRAME_PLAINTEXT_BYTES } from "@/lib/crypto/frames";
import {
  generateFileEncryptionKey,
  wrapFekWithMasterKey,
} from "@/lib/crypto/media";
import { ensureTelegramConnection, getActiveClient } from "@/lib/telegram/client";
import {
  deleteChannelMessages,
  downloadPublicMessage,
  downloadVaultMessage,
  resolvePublicPeer,
} from "@/lib/telegram/download";
import { resolveVaultPeer, sendEncryptedDocument, uploadEncryptedBlob } from "@/lib/telegram/upload";
import { getStoredVault } from "@/lib/db";
import {
  beginMediaTransfer,
  decryptShard,
  subscribeMediaTransfer,
  unwrapMediaFek,
} from "@/lib/media/decrypt";
import type { VaultMediaItem } from "@/lib/media/types";
import { loadVaultMasterKey } from "@/lib/upload/identity";
import { DOWNLOAD_WORKERS, SHARD_SIZE_BYTES, UPLOAD_WORKERS } from "@/lib/upload/constants";
import { opaqueTelegramFilename } from "@/lib/telegram/opaque-filename";
import { decryptVaultMediaItem, fetchVaultMediaItem } from "@/lib/media/filenames";
import { withFloodWaitRetry } from "@/lib/telegram/flood";
import { loadGramJs } from "@/lib/telegram/gramjs";
import type { MediaShard } from "@/db/schema";

async function fetchMediaDetail(mediaId: string, telegramUserId: string) {
  return fetchVaultMediaItem(mediaId, telegramUserId);
}

async function patchMedia(
  mediaId: string,
  telegramUserId: string,
  body: Record<string, unknown>,
) {
  const response = await fetch(`/api/media/${mediaId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ telegramUserId, ...body }),
  });
  const payload = (await response.json()) as { item?: VaultMediaItem; error?: string };
  if (!response.ok || !payload.item) {
    throw new Error(payload.error ?? "Could not update media metadata.");
  }
  return decryptVaultMediaItem(payload.item);
}

export type PrivacyProgress = {
  mediaId: string;
  phase: "downloading" | "decrypting" | "uploading" | "saving";
  percent: number;
  currentBytes: number;
  totalBytes: number;
  downloadedBytes: number;
  decryptedBytes: number;
  uploadedBytes: number;
};

type PrivacyProgressFn = (progress: PrivacyProgress) => void;

function emitPrivacyProgress(
  onProgress: PrivacyProgressFn | undefined,
  progress: PrivacyProgress,
) {
  onProgress?.(progress);
}

function percentOf(current: number, total: number) {
  if (total <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round((current / total) * 100)));
}

async function assemblePlaintext(
  item: VaultMediaItem,
  onProgress?: PrivacyProgressFn,
) {
  const totalBytes = Math.max(item.sizeBytes, 1);
  beginMediaTransfer(item.id, totalBytes, DOWNLOAD_WORKERS);
  const unsubscribe = subscribeMediaTransfer(item.id, (stats) => {
    const downloadedBytes = stats.downloadedBytes;
    const decryptedBytes = stats.decryptedBytes;
    const decrypting = decryptedBytes > 0;
    const currentBytes = decrypting ? decryptedBytes : downloadedBytes;
    emitPrivacyProgress(onProgress, {
      mediaId: item.id,
      phase: decrypting ? "decrypting" : "downloading",
      percent: percentOf(currentBytes, totalBytes),
      currentBytes,
      totalBytes,
      downloadedBytes,
      decryptedBytes,
      uploadedBytes: 0,
    });
  });

  const parts: Uint8Array[] = [];
  try {
    for (let index = 0; index < item.shards.length; index += 1) {
      parts.push(await decryptShard(item, index));
    }
  } finally {
    unsubscribe();
  }
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return new Blob([output], { type: item.mimeType });
}

async function uploadPublicBlob(
  blob: Blob,
  filename: string,
  mediaId: string,
  onProgress?: PrivacyProgressFn,
) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Vault is locked.");
  }
  const { Api } = await loadGramJs();
  const peer = await resolvePublicPeer(client, vault);
  const uploaded = await uploadEncryptedBlob(
    client,
    blob,
    filename,
    null,
    {
      isPaused: () => false,
      onCheckpoint: async () => undefined,
      onProgress: (progress) => {
        const uploadedBytes = Math.min(progress.uploadedBytes, blob.size);
        emitPrivacyProgress(onProgress, {
          mediaId,
          phase: "uploading",
          percent: percentOf(uploadedBytes, blob.size),
          currentBytes: uploadedBytes,
          totalBytes: blob.size,
          downloadedBytes: blob.size,
          decryptedBytes: blob.size,
          uploadedBytes,
        });
      },
    },
  );
  const message = await withFloodWaitRetry(
    async () => {
      await ensureTelegramConnection(client);
      return client.sendFile(peer, {
        file: uploaded.inputFile as never,
        forceDocument: !blob.type.startsWith("image/") && !blob.type.startsWith("video/"),
        workers: UPLOAD_WORKERS,
        supportsStreaming: blob.type.startsWith("video/"),
        attributes: [new Api.DocumentAttributeFilename({ fileName: filename })],
      });
    },
    {
      reconnect: async () => {
        await ensureTelegramConnection(client);
      },
    },
  );
  return message.id;
}

async function encryptAndUploadPrivate(
  item: VaultMediaItem,
  plaintext: Blob,
  onProgress?: PrivacyProgressFn,
) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Vault is locked.");
  }

  const masterKey = await loadVaultMasterKey();
  const fek = await generateFileEncryptionKey();
  const wrappedFek = await wrapFekWithMasterKey(fek, masterKey);
  const topicTitle = plaintext.size > SHARD_SIZE_BYTES
    ? "Large Shards"
    : item.mimeType.startsWith("image/")
      ? "Photos"
      : item.mimeType.startsWith("video/")
        ? "Videos"
        : "Documents";
  const topicId = vault.topics[topicTitle];
  const shards: MediaShard[] = [];
  let start = 0;
  let part = 0;
  let fileIv: string | null = null;

  while (start < plaintext.size) {
    const end = Math.min(start + SHARD_SIZE_BYTES, plaintext.size);
    const slice = plaintext.slice(start, end);
    const encryptedBlob = await encryptFramedBlob(
      fek,
      slice,
      FRAME_PLAINTEXT_BYTES,
    );
    const uploaded = await uploadEncryptedBlob(
      client,
      encryptedBlob,
      opaqueTelegramFilename(),
      null,
      {
        isPaused: () => false,
        onCheckpoint: async () => undefined,
        onProgress: (progress) => {
          const uploadedBytes = Math.min(
            plaintext.size,
            start + Math.round((progress.uploadedBytes / Math.max(progress.totalBytes, 1)) * slice.size),
          );
          emitPrivacyProgress(onProgress, {
            mediaId: item.id,
            phase: "uploading",
            percent: percentOf(uploadedBytes, plaintext.size),
            currentBytes: uploadedBytes,
            totalBytes: plaintext.size,
            downloadedBytes: plaintext.size,
            decryptedBytes: plaintext.size,
            uploadedBytes,
          });
        },
      },
    );
    const tgMessageId = await sendEncryptedDocument(
      client,
      vault,
      uploaded.inputFile,
      {
        filename: opaqueTelegramFilename(),
        topicId,
      },
    );
    fileIv ??= "framed";
    shards.push({
      part,
      tgMessageId,
      size: encryptedBlob.size,
      plainSize: slice.size,
      iv: "framed",
    });
    start = end;
    part += 1;
  }

  return {
    wrappedFek,
    fileIv,
    shards,
    topicId,
    tgMessageId: shards[0]?.tgMessageId ?? null,
  };
}

export async function toggleMediaPrivacy(
  mediaId: string,
  telegramUserId: string,
  onProgress?: PrivacyProgressFn,
) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Connect Telegram before changing visibility.");
  }

  const item = await fetchMediaDetail(mediaId, telegramUserId);

  if (item.privacyMode === "private") {
    emitPrivacyProgress(onProgress, {
      mediaId,
      phase: "downloading",
      percent: 0,
      currentBytes: 0,
      totalBytes: item.sizeBytes,
      downloadedBytes: 0,
      decryptedBytes: 0,
      uploadedBytes: 0,
    });
    await unwrapMediaFek(item);
    const plaintext = await assemblePlaintext(item, onProgress);
    emitPrivacyProgress(onProgress, {
      mediaId,
      phase: "uploading",
      percent: 0,
      currentBytes: 0,
      totalBytes: plaintext.size,
      downloadedBytes: plaintext.size,
      decryptedBytes: plaintext.size,
      uploadedBytes: 0,
    });
    const publicMessageId = await uploadPublicBlob(
      plaintext,
      item.filename,
      mediaId,
      onProgress,
    );
    emitPrivacyProgress(onProgress, {
      mediaId,
      phase: "saving",
      percent: 100,
      currentBytes: plaintext.size,
      totalBytes: plaintext.size,
      downloadedBytes: plaintext.size,
      decryptedBytes: plaintext.size,
      uploadedBytes: plaintext.size,
    });
    const vaultPeer = await resolveVaultPeer(client, vault);
    await deleteChannelMessages(
      client,
      vaultPeer,
      item.shards.map((shard) => shard.tgMessageId),
    );
    return patchMedia(mediaId, telegramUserId, {
      privacyMode: "public",
      tgTopicId: null,
      tgMessageId: publicMessageId,
      shards: [
        {
          part: 0,
          tgMessageId: publicMessageId,
          size: plaintext.size,
          iv: item.shards[0]?.iv ?? "",
        },
      ],
    });
  }

  const publicPeer = await resolvePublicPeer(client, vault);
  emitPrivacyProgress(onProgress, {
    mediaId,
    phase: "downloading",
    percent: 0,
    currentBytes: 0,
    totalBytes: item.sizeBytes,
    downloadedBytes: 0,
    decryptedBytes: 0,
    uploadedBytes: 0,
  });
  const onDownload = (received: number, total: number) => {
    const totalBytes = item.sizeBytes || total;
    emitPrivacyProgress(onProgress, {
      mediaId,
      phase: "downloading",
      percent: percentOf(received, totalBytes),
      currentBytes: received,
      totalBytes,
      downloadedBytes: received,
      decryptedBytes: received,
      uploadedBytes: 0,
    });
  };
  const publicBytes = item.tgMessageId
    ? await downloadPublicMessage(client, vault, item.tgMessageId, onDownload)
    : await downloadVaultMessage(
        client,
        vault,
        item.shards[0]?.tgMessageId ?? 0,
        onDownload,
      );
  const plaintext = new Blob([publicBytes], { type: item.mimeType });
  emitPrivacyProgress(onProgress, {
    mediaId,
    phase: "uploading",
    percent: 0,
    currentBytes: 0,
    totalBytes: plaintext.size,
    downloadedBytes: plaintext.size,
    decryptedBytes: plaintext.size,
    uploadedBytes: 0,
  });
  const uploaded = await encryptAndUploadPrivate(item, plaintext, onProgress);
  emitPrivacyProgress(onProgress, {
    mediaId,
    phase: "saving",
    percent: 100,
    currentBytes: plaintext.size,
    totalBytes: plaintext.size,
    downloadedBytes: plaintext.size,
    decryptedBytes: plaintext.size,
    uploadedBytes: plaintext.size,
  });
  await deleteChannelMessages(client, publicPeer, [
    item.tgMessageId ?? item.shards[0]?.tgMessageId ?? 0,
  ]);
  return patchMedia(mediaId, telegramUserId, {
    privacyMode: "private",
    ownerWrappedFek: uploaded.wrappedFek,
    fileIv: uploaded.fileIv,
    encryptionVersion: ENCRYPTION_VERSION_V2,
    blockSize: FRAME_PLAINTEXT_BYTES,
    shards: uploaded.shards,
    tgTopicId: uploaded.topicId,
    tgMessageId: uploaded.tgMessageId,
  });
}
