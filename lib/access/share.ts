import {
  encryptBlob,
  ivToBase64,
  unwrapFekWithMasterKey,
} from "@/lib/crypto/media";
import {
  buildShareFragment,
  exportShareKey,
  generateShareKey,
  wrapFekWithShareKey,
} from "@/lib/crypto/sharing";
import type { MediaShard, WrappedSharePayload } from "@/db/schema";
import {
  getStoredVault,
  setStoredShareKey,
} from "@/lib/db";
import { getActiveClient } from "@/lib/telegram/client";
import {
  downloadPublicMessage,
  downloadVaultMessage,
  resolvePublicPeer,
} from "@/lib/telegram/download";
import { exportPublicChannelInvite } from "@/lib/telegram/access";
import { loadGramJs } from "@/lib/telegram/gramjs";
import { withFloodWaitRetry } from "@/lib/telegram/flood";
import { uploadEncryptedBlob } from "@/lib/telegram/upload";
import { toCryptoBytes } from "@/lib/crypto/encoding";
import type { VaultMediaItem } from "@/lib/media/types";
import { loadVaultMasterKey } from "@/lib/upload/identity";

type AlbumMediaItem = VaultMediaItem & {
  privacyMode: "private" | "public";
};

async function uploadPublicCiphertext(bytes: Uint8Array, filename: string) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Vault is locked.");
  }

  const blob = new Blob([toCryptoBytes(bytes)], { type: "application/octet-stream" });
  const uploaded = await uploadEncryptedBlob(client, blob, filename, null, {
    isPaused: () => false,
    onCheckpoint: async () => undefined,
  });

  const { Api } = await loadGramJs();
  const peer = await resolvePublicPeer(client, vault);
  const message = await withFloodWaitRetry(() =>
    client.sendFile(peer, {
      file: uploaded.inputFile as never,
      forceDocument: true,
      workers: 6,
      attributes: [new Api.DocumentAttributeFilename({ fileName: filename })],
    }),
  );
  return message.id;
}

async function copyShareItem(
  item: AlbumMediaItem,
  fek: CryptoKey,
): Promise<WrappedSharePayload> {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Vault is locked.");
  }

  const shards: MediaShard[] = [];
  for (const shard of item.shards) {
    let ciphertext: Uint8Array;
    if (item.privacyMode === "private") {
      ciphertext = await downloadVaultMessage(client, vault, shard.tgMessageId);
    } else {
      const plaintext = await downloadPublicMessage(
        client,
        vault,
        item.tgMessageId ?? shard.tgMessageId,
      );
      const { encryptFramedBlob } = await import("@/lib/crypto/frames");
      ciphertext = new Uint8Array(
        await (
          await encryptFramedBlob(
            fek,
            new Blob([plaintext], { type: item.mimeType }),
          )
        ).arrayBuffer(),
      );
      shard.iv = "framed";
    }

    const tgMessageId = await uploadPublicCiphertext(
      ciphertext,
      `${item.filename}.share.part${shard.part}.enc`,
    );
    shards.push({
      part: shard.part,
      tgMessageId,
      size: ciphertext.byteLength,
      iv: shard.iv,
    });
  }

  let thumbMsgId: number | null = null;
  if (item.thumbMsgId && item.thumbIv) {
    let thumbCipher: Uint8Array;
    if (item.privacyMode === "private") {
      thumbCipher = await downloadVaultMessage(client, vault, item.thumbMsgId);
    } else if (shards[0]) {
      const first = await downloadPublicMessage(client, vault, item.tgMessageId ?? item.shards[0].tgMessageId);
      const encrypted = await encryptBlob(
        fek,
        new Blob([first], { type: item.mimeType }),
      );
      thumbCipher = encrypted.ciphertext;
      item.thumbIv = ivToBase64(encrypted.iv);
    } else {
      thumbCipher = new Uint8Array();
    }
    if (thumbCipher.byteLength > 0) {
      thumbMsgId = await uploadPublicCiphertext(
        thumbCipher,
        `${item.filename}.share.thumb.enc`,
      );
    }
  }

  return {
    mediaItemId: item.id,
    wrappedFek: "",
    filename: item.filename,
    mimeType: item.mimeType,
    sizeBytes: item.sizeBytes,
    encryptionVersion:
      item.privacyMode === "public" ? 2 : (item.encryptionVersion ?? 1),
    blockSize:
      item.privacyMode === "public" || item.encryptionVersion === 2
        ? 1_048_576
        : item.blockSize ?? null,
    shards,
    thumbMsgId,
    thumbIv: item.thumbIv,
  };
}

export async function createAlbumShareLink(options: {
  telegramUserId: string;
  albumId: string;
}) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Unlock the vault before creating a share link.");
  }

  const albumResponse = await fetch(
    `/api/albums/${options.albumId}?telegramUserId=${encodeURIComponent(options.telegramUserId)}`,
  );
  const albumPayload = (await albumResponse.json()) as {
    items?: AlbumMediaItem[];
    error?: string;
  };
  if (!albumResponse.ok || !albumPayload.items?.length) {
    throw new Error(albumPayload.error ?? "Album has no media to share.");
  }

  const masterKey = await loadVaultMasterKey();
  const shareKey = await generateShareKey();
  const encodedKey = await exportShareKey(shareKey);
  const wrappedFeks: WrappedSharePayload[] = [];

  for (const item of albumPayload.items) {
    const fek = await unwrapFekWithMasterKey(item.ownerWrappedFek, masterKey);
    const copied = await copyShareItem(item, fek);
    copied.wrappedFek = await wrapFekWithShareKey(fek, shareKey);
    wrappedFeks.push(copied);
  }

  const publicInviteLink = await exportPublicChannelInvite(client, vault);
  const response = await fetch("/api/share-links", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      telegramUserId: options.telegramUserId,
      albumId: options.albumId,
      wrappedFeks,
      publicChannelId: vault.publicChannelId,
      publicInviteLink,
    }),
  });
  const payload = (await response.json()) as {
    link?: { id: string };
    error?: string;
  };
  if (!response.ok || !payload.link) {
    throw new Error(payload.error ?? "Could not save the share link.");
  }

  const url = `${window.location.origin}/s/${payload.link.id}${buildShareFragment(encodedKey)}`;
  await setStoredShareKey(payload.link.id, {
    encodedKey,
    url,
    updatedAt: Date.now(),
  });
  return { id: payload.link.id, url };
}

export async function ensureShareAlbum(
  telegramUserId: string,
  title: string,
  mediaItemIds: string[],
) {
  const response = await fetch("/api/albums", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ telegramUserId, title, mediaItemIds }),
  });
  const payload = (await response.json()) as {
    album?: { id: string };
    error?: string;
  };
  if (!response.ok || !payload.album) {
    throw new Error(payload.error ?? "Could not create album.");
  }
  return payload.album.id;
}
