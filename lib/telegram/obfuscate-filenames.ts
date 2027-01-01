import { getStoredVault } from "@/lib/db";
import { fetchVaultMediaList } from "@/lib/media/filenames";
import type { VaultMediaItem } from "@/lib/media/types";
import { getActiveClient } from "@/lib/telegram/client";
import {
  deleteChannelMessages,
  downloadVaultMessage,
  getChannelMessage,
} from "@/lib/telegram/download";
import {
  isOpaqueTelegramFilename,
  opaqueTelegramFilename,
} from "@/lib/telegram/opaque-filename";
import {
  resolveVaultPeer,
  sendEncryptedDocument,
  uploadEncryptedBlob,
} from "@/lib/telegram/upload";
import type { MediaShard } from "@/db/schema";

function documentFilename(message: { media?: unknown }) {
  const media = message.media as
    | {
        document?: {
          attributes?: Array<{ className?: string; fileName?: string }>;
        };
      }
    | undefined;
  const attributes = media?.document?.attributes ?? [];
  const filename = attributes.find(
    (attribute) =>
      attribute.className === "DocumentAttributeFilename" ||
      typeof attribute.fileName === "string",
  );
  return filename?.fileName ?? null;
}

async function rewriteCiphertextMessage(messageId: number, topicId: number) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    throw new Error("Vault is locked.");
  }

  const peer = await resolveVaultPeer(client, vault);
  const message = await getChannelMessage(client, peer, messageId);
  if (isOpaqueTelegramFilename(documentFilename(message))) {
    return messageId;
  }

  const ciphertext = await downloadVaultMessage(client, vault, messageId);
  const filename = opaqueTelegramFilename();
  const uploaded = await uploadEncryptedBlob(
    client,
    new Blob([new Uint8Array(ciphertext)], { type: "application/octet-stream" }),
    filename,
    null,
    {
      isPaused: () => false,
      onCheckpoint: async () => undefined,
    },
  );
  return sendEncryptedDocument(client, vault, uploaded.inputFile, {
    filename,
    topicId,
  });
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
  if (!response.ok) {
    const payload = (await response.json()) as { error?: string };
    throw new Error(payload.error ?? "Could not update rewritten media metadata.");
  }
}

export async function obfuscateVaultTelegramFilenames(telegramUserId: string) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    return;
  }

  const items = (await fetchVaultMediaList(telegramUserId)).sort(
    (left, right) => left.sizeBytes - right.sizeBytes,
  );
  const peer = await resolveVaultPeer(client, vault);

  for (const item of items) {
    if (item.privacyMode !== "private") {
      continue;
    }
    await rewritePrivateItem(
      item,
      telegramUserId,
      peer,
      vault.topics.Thumbnails,
    );
  }
}

async function rewritePrivateItem(
  item: VaultMediaItem,
  telegramUserId: string,
  peer: unknown,
  thumbsTopicId: number,
) {
  const client = getActiveClient();
  const vault = await getStoredVault();
  if (!client || !vault) {
    return;
  }

  const topicId =
    item.tgTopicId ??
    (item.shards.length > 1 ? vault.topics["Large Shards"] : vault.topics.Videos);
  const previousIds: number[] = [];
  const nextShards: MediaShard[] = [];

  for (const shard of item.shards) {
    const nextMessageId = await rewriteCiphertextMessage(shard.tgMessageId, topicId);
    if (nextMessageId !== shard.tgMessageId) {
      previousIds.push(shard.tgMessageId);
    }
    nextShards.push({ ...shard, tgMessageId: nextMessageId });
  }

  let nextThumbMsgId = item.thumbMsgId;
  if (item.thumbMsgId) {
    const rewrittenThumb = await rewriteCiphertextMessage(
      item.thumbMsgId,
      item.thumbTopicId ?? thumbsTopicId,
    );
    if (rewrittenThumb !== item.thumbMsgId) {
      previousIds.push(item.thumbMsgId);
      nextThumbMsgId = rewrittenThumb;
    }
  }

  if (previousIds.length === 0) {
    return;
  }

  const uploadedIds = nextShards
    .map((shard) => shard.tgMessageId)
    .concat(nextThumbMsgId && nextThumbMsgId !== item.thumbMsgId ? [nextThumbMsgId] : []);

  try {
    await patchMedia(item.id, telegramUserId, {
      shards: nextShards,
      tgMessageId: nextShards[0]?.tgMessageId ?? item.tgMessageId,
      thumbMsgId: nextThumbMsgId,
    });
  } catch (error) {
    await deleteChannelMessages(client, peer, uploadedIds);
    throw error;
  }

  await deleteChannelMessages(client, peer, previousIds);
}
