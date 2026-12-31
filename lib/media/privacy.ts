import { encryptFramedBlob, ENCRYPTION_VERSION_V2, FRAME_PLAINTEXT_BYTES } from "@/lib/crypto/frames";
import {
  generateFileEncryptionKey,
  wrapFekWithMasterKey,
} from "@/lib/crypto/media";
import { getActiveClient } from "@/lib/telegram/client";
import {
  deleteChannelMessages,
  downloadPublicMessage,
  downloadVaultMessage,
  resolvePublicPeer,
} from "@/lib/telegram/download";
import { resolveVaultPeer, sendEncryptedDocument, uploadEncryptedBlob } from "@/lib/telegram/upload";
import { getStoredVault } from "@/lib/db";
import { decryptShard, unwrapMediaFek } from "@/lib/media/decrypt";
import type { VaultMediaItem } from "@/lib/media/types";
import { loadVaultMasterKey } from "@/lib/upload/identity";
import { SHARD_SIZE_BYTES, UPLOAD_WORKERS } from "@/lib/upload/constants";
import { withFloodWaitRetry } from "@/lib/telegram/flood";
import { loadGramJs } from "@/lib/telegram/gramjs";
import type { MediaShard } from "@/db/schema";

async function fetchMediaDetail(mediaId: string, telegramUserId: string) {
  const response = await fetch(
    `/api/media/${mediaId}?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const payload = (await response.json()) as { item?: VaultMediaItem; error?: string };
  if (!response.ok || !payload.item) {
    throw new Error(payload.error ?? "Could not load media metadata.");
  }
  return payload.item;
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
  return payload.item;
}

async function assemblePlaintext(item: VaultMediaItem) {
  const parts: Uint8Array[] = [];
  for (let index = 0; index < item.shards.length; index += 1) {
    parts.push(await decryptShard(item, index));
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
) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Vault is locked.");
  }
  const { Api } = await loadGramJs();
  const peer = await resolvePublicPeer(client, vault);
  const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
  const message = await withFloodWaitRetry(() =>
    client.sendFile(peer, {
      file,
      forceDocument: !blob.type.startsWith("image/") && !blob.type.startsWith("video/"),
      workers: UPLOAD_WORKERS,
      supportsStreaming: blob.type.startsWith("video/"),
      attributes: [new Api.DocumentAttributeFilename({ fileName: filename })],
    }),
  );
  return message.id;
}

async function encryptAndUploadPrivate(
  item: VaultMediaItem,
  plaintext: Blob,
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
      plaintext.size > SHARD_SIZE_BYTES
        ? `${item.filename}.part${part}.enc`
        : `${item.filename}.enc`,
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
        filename:
          plaintext.size > SHARD_SIZE_BYTES
            ? `${item.filename}.part${part}.enc`
            : `${item.filename}.enc`,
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
) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Connect Telegram before changing visibility.");
  }

  const item = await fetchMediaDetail(mediaId, telegramUserId);

  if (item.privacyMode === "private") {
    await unwrapMediaFek(item);
    const plaintext = await assemblePlaintext(item);
    const publicMessageId = await uploadPublicBlob(plaintext, item.filename);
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
  const publicBytes = item.tgMessageId
    ? await downloadPublicMessage(client, vault, item.tgMessageId)
    : await downloadVaultMessage(client, vault, item.shards[0]?.tgMessageId ?? 0);
  const plaintext = new Blob([publicBytes], { type: item.mimeType });
  const uploaded = await encryptAndUploadPrivate(item, plaintext);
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
