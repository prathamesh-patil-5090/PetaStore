import {
  ENCRYPTION_VERSION_V2,
  FRAME_PLAINTEXT_BYTES,
} from "@/lib/crypto/frames";
import { getStoredVault } from "@/lib/db";
import {
  invalidateMediaCryptoCaches,
  unwrapMediaFek,
} from "@/lib/media/decrypt";
import { rememberMediaMetadata } from "@/lib/media/stream-bridge";
import type { VaultMediaItem } from "@/lib/media/types";
import { getActiveClient } from "@/lib/telegram/client";
import { deleteChannelMessages } from "@/lib/telegram/download";
import {
  resolveVaultPeer,
  sendEncryptedDocument,
  uploadEncryptedBlob,
} from "@/lib/telegram/upload";
import { encryptUploadBlobFramed } from "@/lib/upload/cpu";
import { SHARD_SIZE_BYTES } from "@/lib/upload/constants";
import type { MediaShard } from "@/db/schema";

const reframeInflight = new Map<string, Promise<VaultMediaItem | null>>();

function isVideoItem(item: VaultMediaItem) {
  return (
    item.mimeType.startsWith("video/") ||
    /\.(mp4|m4v|mov|mkv|webm)$/i.test(item.filename)
  );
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
  const payload = (await response.json()) as {
    item?: VaultMediaItem;
    error?: string;
  };
  if (!response.ok || !payload.item) {
    throw new Error(payload.error ?? "Could not update media metadata.");
  }
  return payload.item;
}

async function uploadFramedPrivateVideo(
  item: VaultMediaItem,
  plaintext: Blob,
) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Vault is locked.");
  }

  const fek = await unwrapMediaFek(item);
  const topicTitle =
    plaintext.size > SHARD_SIZE_BYTES ? "Large Shards" : "Videos";
  const topicId = vault.topics[topicTitle];
  const shards: MediaShard[] = [];
  const uploadedIds: number[] = [];
  let start = 0;
  let part = 0;

  try {
    while (start < plaintext.size) {
      const end = Math.min(start + SHARD_SIZE_BYTES, plaintext.size);
      const slice = plaintext.slice(start, end);
      const encryptedBlob = await encryptUploadBlobFramed(
        fek,
        slice,
        FRAME_PLAINTEXT_BYTES,
      );
      const filename =
        plaintext.size > SHARD_SIZE_BYTES
          ? `${item.filename}.part${part}.enc`
          : `${item.filename}.enc`;
      const uploaded = await uploadEncryptedBlob(
        client,
        encryptedBlob,
        filename,
        null,
        {
          isPaused: () => false,
          onCheckpoint: async () => undefined,
        },
      );
      const tgMessageId = await sendEncryptedDocument(
        client,
        vault,
        uploaded.inputFile,
        {
          filename,
          topicId,
        },
      );
      uploadedIds.push(tgMessageId);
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
  } catch (error) {
    const peer = await resolveVaultPeer(client, vault);
    await deleteChannelMessages(client, peer, uploadedIds);
    throw error;
  }

  return {
    shards,
    topicId,
    tgMessageId: shards[0]?.tgMessageId ?? null,
    uploadedIds,
  };
}

export async function reframeLegacyPrivateVideo(
  item: VaultMediaItem,
  plaintext: Blob,
  telegramUserId: string,
) {
  if (
    item.privacyMode !== "private" ||
    (item.encryptionVersion ?? 1) >= ENCRYPTION_VERSION_V2 ||
    !isVideoItem(item)
  ) {
    return null;
  }

  const pending = reframeInflight.get(item.id);
  if (pending) {
    return pending;
  }

  const task = (async () => {
    const client = getActiveClient();
    const vault = await getStoredVault();
    if (!client || !vault) {
      throw new Error("Vault is locked.");
    }

    const latestResponse = await fetch(
      `/api/media/${item.id}?telegramUserId=${encodeURIComponent(telegramUserId)}`,
    );
    const latestPayload = (await latestResponse.json()) as {
      item?: VaultMediaItem;
    };
    if ((latestPayload.item?.encryptionVersion ?? 1) >= ENCRYPTION_VERSION_V2) {
      return latestPayload.item ?? null;
    }

    const uploaded = await uploadFramedPrivateVideo(item, plaintext);
    let updated: VaultMediaItem;
    try {
      updated = await patchMedia(item.id, telegramUserId, {
        fileIv: "framed",
        encryptionVersion: ENCRYPTION_VERSION_V2,
        blockSize: FRAME_PLAINTEXT_BYTES,
        shards: uploaded.shards,
        tgTopicId: uploaded.topicId,
        tgMessageId: uploaded.tgMessageId,
      });
    } catch (error) {
      const peer = await resolveVaultPeer(client, vault);
      await deleteChannelMessages(client, peer, uploaded.uploadedIds);
      throw error;
    }

    rememberMediaMetadata(updated);
    invalidateMediaCryptoCaches(item.id);
    const peer = await resolveVaultPeer(client, vault);
    await deleteChannelMessages(
      client,
      peer,
      item.shards.map((shard) => shard.tgMessageId),
    );
    return updated;
  })();

  reframeInflight.set(item.id, task);
  try {
    return await task;
  } finally {
    reframeInflight.delete(item.id);
  }
}
