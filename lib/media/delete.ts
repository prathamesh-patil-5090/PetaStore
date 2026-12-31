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

export async function deleteMediaItem(mediaId: string, telegramUserId: string) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Connect Telegram before deleting media.");
  }

  const item = await fetchMediaDetail(mediaId, telegramUserId);
  const vaultPeer = await resolveVaultPeer(client, vault);
  const shardIds = item.shards.map((shard) => shard.tgMessageId);
  const thumbIds = item.thumbMsgId ? [item.thumbMsgId] : [];

  if (item.privacyMode === "public") {
    const publicPeer = await resolvePublicPeer(client, vault);
    await deleteChannelMessages(client, publicPeer, [
      item.tgMessageId ?? shardIds[0] ?? 0,
    ]);
    await deleteChannelMessages(client, vaultPeer, thumbIds);
  } else {
    await deleteChannelMessages(client, vaultPeer, [...shardIds, ...thumbIds]);
  }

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
