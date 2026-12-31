import { getActiveClient } from "@/lib/telegram/client";
import {
  deleteChannelMessages,
  resolvePublicPeer,
} from "@/lib/telegram/download";
import { resolveVaultPeer } from "@/lib/telegram/upload";
import { getStoredVault } from "@/lib/db";
import { clearMediaItemCaches } from "@/lib/media/decrypt";
import { forgetMediaMetadata } from "@/lib/media/stream-bridge";
import type { VaultMediaItem } from "@/lib/media/types";

const TELEGRAM_DELETE_BATCH = 100;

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

async function deleteMessageBatches(
  client: Parameters<typeof deleteChannelMessages>[0],
  peer: unknown,
  messageIds: number[],
) {
  const ids = [...new Set(messageIds.filter((id) => Number.isInteger(id) && id > 0))];
  for (let index = 0; index < ids.length; index += TELEGRAM_DELETE_BATCH) {
    await deleteChannelMessages(
      client,
      peer,
      ids.slice(index, index + TELEGRAM_DELETE_BATCH),
    );
  }
}

async function deleteMediaRecord(mediaId: string, telegramUserId: string) {
  const response = await fetch(
    `/api/media/${mediaId}?telegramUserId=${encodeURIComponent(telegramUserId)}`,
    { method: "DELETE" },
  );
  const payload = (await response.json()) as { id?: string; error?: string };
  if (!response.ok || !payload.id) {
    throw new Error(payload.error ?? "Could not delete media metadata.");
  }
  clearMediaItemCaches(mediaId);
  forgetMediaMetadata(mediaId);
  return payload.id;
}

export async function deleteMediaItems(
  mediaIds: string[],
  telegramUserId: string,
) {
  const uniqueIds = [...new Set(mediaIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return [];
  }

  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Connect Telegram before deleting media.");
  }

  const items = await Promise.all(
    uniqueIds.map((mediaId) => fetchMediaDetail(mediaId, telegramUserId)),
  );
  const vaultPeer = await resolveVaultPeer(client, vault);
  const vaultMessageIds: number[] = [];
  const publicMessageIds: number[] = [];

  for (const item of items) {
    const shardIds = item.shards.map((shard) => shard.tgMessageId);
    if (item.thumbMsgId) {
      vaultMessageIds.push(item.thumbMsgId);
    }
    if (item.privacyMode === "public") {
      publicMessageIds.push(item.tgMessageId ?? shardIds[0] ?? 0);
    } else {
      vaultMessageIds.push(...shardIds);
    }
  }

  if (publicMessageIds.length > 0) {
    const publicPeer = await resolvePublicPeer(client, vault);
    await deleteMessageBatches(client, publicPeer, publicMessageIds);
  }
  await deleteMessageBatches(client, vaultPeer, vaultMessageIds);

  const deleted: string[] = [];
  for (const mediaId of uniqueIds) {
    deleted.push(await deleteMediaRecord(mediaId, telegramUserId));
  }
  return deleted;
}

export async function deleteMediaItem(mediaId: string, telegramUserId: string) {
  const [deletedId] = await deleteMediaItems([mediaId], telegramUserId);
  if (!deletedId) {
    throw new Error("Could not delete media.");
  }
  return deletedId;
}
