import type { WrappedSharePayload } from "@/db/schema";
import {
  decryptFramedBlob,
  ENCRYPTION_VERSION_V2,
  FRAME_PLAINTEXT_BYTES,
  mediaMimeType,
} from "@/lib/crypto/frames";
import {
  decryptBytes,
  ivFromBase64,
} from "@/lib/crypto/media";
import {
  importShareKey,
  readShareKeyFromFragment,
  unwrapFekWithShareKey,
} from "@/lib/crypto/sharing";
import { getStoredVault } from "@/lib/db";
import { getActiveClient, restoreTelegramClient } from "@/lib/telegram/client";
import { joinPublicShareChannel } from "@/lib/telegram/access";
import { downloadMessageBytes } from "@/lib/telegram/download";
import { restoreSecondaryTelegramClient } from "@/lib/telegram/secondary-session";
import type { GramJsClient } from "@/lib/telegram/gramjs";

let shareViewerClient: GramJsClient | null = null;

export function setShareViewerClient(client: GramJsClient | null) {
  shareViewerClient = client;
}

export type ShareMetadata = {
  token: string;
  albumTitle: string;
  items: WrappedSharePayload[];
  publicChannelId: string | null;
  publicInviteLink: string | null;
  error?: string;
};

export type SharedAlbumItem = {
  mediaItemId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl: string | null;
  isVideo: boolean;
};

async function resolveShareClient(): Promise<GramJsClient> {
  if (shareViewerClient) {
    return shareViewerClient;
  }

  const active = getActiveClient();
  if (active) {
    return active;
  }

  const restored = await restoreTelegramClient();
  if (restored) {
    return restored.client;
  }

  const secondary = await restoreSecondaryTelegramClient();
  if (secondary) {
    return secondary.client;
  }

  throw new Error("Connect a Telegram session to download encrypted share copies.");
}

async function resolveSharePeer(
  client: GramJsClient,
  metadata: ShareMetadata,
) {
  const vault = await getStoredVault();
  if (vault && metadata.publicChannelId === vault.publicChannelId) {
    try {
      const { resolvePublicPeer } = await import("@/lib/telegram/download");
      return await resolvePublicPeer(client, vault);
    } catch {
      // Fall through to invite join for viewers without the owner access hash.
    }
  }

  if (!metadata.publicInviteLink) {
    throw new Error("This share link is missing a public channel invite.");
  }

  return joinPublicShareChannel(client, metadata.publicInviteLink);
}

export function readLocalShareKey() {
  if (typeof window === "undefined") {
    return null;
  }
  return readShareKeyFromFragment(window.location.hash);
}

export async function fetchShareMetadata(token: string): Promise<ShareMetadata> {
  const response = await fetch(`/api/s/${encodeURIComponent(token)}`);
  const payload = (await response.json()) as ShareMetadata & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error ?? "Could not load this shared album.");
  }
  return payload;
}

export async function decryptSharedAlbum(
  metadata: ShareMetadata,
  encodedKey: string,
): Promise<SharedAlbumItem[]> {
  const shareKey = await importShareKey(encodedKey);
  const client = await resolveShareClient();
  const peer = await resolveSharePeer(client, metadata);
  const items: SharedAlbumItem[] = [];

  for (const item of metadata.items) {
    let previewUrl: string | null = null;
    try {
      const fek = await unwrapFekWithShareKey(item.wrappedFek, shareKey);
      if (item.thumbMsgId && item.thumbIv) {
        const encrypted = await downloadMessageBytes(client, peer, item.thumbMsgId);
        const plaintext = await decryptBytes(fek, {
          iv: ivFromBase64(item.thumbIv),
          ciphertext: encrypted,
        });
        previewUrl = URL.createObjectURL(
          new Blob([plaintext], { type: "image/webp" }),
        );
      }
    } catch {
      previewUrl = null;
    }

    items.push({
      mediaItemId: item.mediaItemId,
      filename: item.filename ?? item.mediaItemId,
      mimeType: item.mimeType ?? "application/octet-stream",
      sizeBytes: item.sizeBytes ?? 0,
      previewUrl,
      isVideo: (item.mimeType ?? "").startsWith("video/"),
    });
  }

  return items;
}

export async function decryptSharedOriginal(
  metadata: ShareMetadata,
  encodedKey: string,
  mediaItemId: string,
) {
  const item = metadata.items.find((entry) => entry.mediaItemId === mediaItemId);
  if (!item?.shards?.length) {
    throw new Error("Shared file is missing encrypted shards.");
  }

  const shareKey = await importShareKey(encodedKey);
  const fek = await unwrapFekWithShareKey(item.wrappedFek, shareKey);
  const client = await resolveShareClient();
  const peer = await resolveSharePeer(client, metadata);
  const parts: Uint8Array[] = [];

  for (const shard of [...item.shards].sort((a, b) => a.part - b.part)) {
    const encrypted = await downloadMessageBytes(client, peer, shard.tgMessageId);
    if (
      item.encryptionVersion === ENCRYPTION_VERSION_V2 ||
      shard.iv === "framed"
    ) {
      parts.push(
        await decryptFramedBlob(
          fek,
          new Blob([encrypted]),
          item.blockSize ?? FRAME_PLAINTEXT_BYTES,
        ),
      );
    } else {
      parts.push(
        await decryptBytes(fek, {
          iv: ivFromBase64(shard.iv),
          ciphertext: encrypted,
        }),
      );
    }
  }

  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }

  return URL.createObjectURL(
    new Blob([output], {
      type: mediaMimeType(item.mimeType, item.filename) || "video/mp4",
    }),
  );
}
