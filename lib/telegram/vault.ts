import {
  VAULT_TOPIC_TITLES,
  setStoredVault,
  type StoredVault,
  type VaultTopicTitle,
} from "@/lib/db";
import { loadGramJs, type GramJsClient } from "@/lib/telegram/gramjs";
import { getTelegramErrorMessage } from "@/lib/telegram/errors";

export const VAULT_TITLE = "PetaStore Vault";
export const PUBLIC_CHANNEL_TITLE = "PetaStore Public";

type ChannelLike = {
  id: { toString(): string };
  accessHash?: { toString(): string };
  title?: string;
  megagroup?: boolean;
  broadcast?: boolean;
  forum?: boolean;
  className?: string;
};

function asChannel(entity: unknown): ChannelLike | null {
  if (!entity || typeof entity !== "object") {
    return null;
  }

  const channel = entity as ChannelLike;
  if (channel.className === "Channel" || ("megagroup" in channel && "id" in channel)) {
    return channel;
  }

  return null;
}

function extractChannelFromUpdates(updates: unknown): ChannelLike {
  const chats =
    updates && typeof updates === "object" && "chats" in updates
      ? ((updates as { chats?: unknown[] }).chats ?? [])
      : [];

  const channel = chats.map(asChannel).find(Boolean);
  if (!channel) {
    throw new Error("Telegram did not return the created channel.");
  }
  return channel;
}

function extractTopicId(updates: unknown): number {
  const list =
    updates && typeof updates === "object" && "updates" in updates
      ? ((updates as { updates?: Array<Record<string, unknown>> }).updates ?? [])
      : [];

  for (const update of list) {
    const message = update.message as
      | { id?: number; action?: { className?: string } }
      | undefined;
    if (message?.id && message.action?.className === "MessageActionTopicCreate") {
      return message.id;
    }
  }

  throw new Error("Telegram did not return the created forum topic id.");
}

async function findDialogChannel(
  client: GramJsClient,
  title: string,
  predicate: (channel: ChannelLike) => boolean,
) {
  const dialogs = await client.getDialogs({ limit: 200 });
  for (const dialog of dialogs) {
    if (dialog.title !== title) {
      continue;
    }
    const channel = asChannel(dialog.entity);
    if (channel && predicate(channel)) {
      return channel;
    }
  }
  return null;
}

async function ensureForumEnabled(client: GramJsClient, channel: ChannelLike) {
  if (channel.forum) {
    return channel;
  }

  const { Api } = await loadGramJs();
  await client.invoke(
    new Api.channels.ToggleForum({
      channel: channel as never,
      enabled: true,
    }),
  );
  channel.forum = true;
  return channel;
}

async function listForumTopics(client: GramJsClient, channel: ChannelLike) {
  const { Api } = await loadGramJs();
  const result = await client.invoke(
    new Api.channels.GetForumTopics({
      channel: channel as never,
      offsetDate: 0,
      offsetId: 0,
      offsetTopic: 0,
      limit: 100,
    }),
  );

  const topics = new Map<string, number>();
  for (const topic of result.topics) {
    if ("title" in topic && "id" in topic) {
      topics.set(String(topic.title), Number(topic.id));
    }
  }
  return topics;
}

async function createForumTopic(
  client: GramJsClient,
  channel: ChannelLike,
  title: VaultTopicTitle,
) {
  const { Api } = await loadGramJs();
  const updates = await client.invoke(
    new Api.channels.CreateForumTopic({
      channel: channel as never,
      title,
    }),
  );
  return extractTopicId(updates);
}

async function ensureVaultTopics(client: GramJsClient, channel: ChannelLike) {
  const existing = await listForumTopics(client, channel);
  const topics = {} as Record<VaultTopicTitle, number>;

  for (const title of VAULT_TOPIC_TITLES) {
    const current = existing.get(title);
    topics[title] = current ?? (await createForumTopic(client, channel, title));
  }

  return topics;
}

async function ensureVaultSupergroup(client: GramJsClient) {
  const existing = await findDialogChannel(
    client,
    VAULT_TITLE,
    (channel) => Boolean(channel.megagroup),
  );

  if (existing) {
    return ensureForumEnabled(client, existing);
  }

  const { Api } = await loadGramJs();
  const updates = await client.invoke(
    new Api.channels.CreateChannel({
      title: VAULT_TITLE,
      about: "Private PetaStore vault. Media stays in Telegram forum topics.",
      megagroup: true,
      forum: true,
    }),
  );

  return extractChannelFromUpdates(updates);
}

async function ensurePublicChannel(client: GramJsClient) {
  const existing = await findDialogChannel(
    client,
    PUBLIC_CHANNEL_TITLE,
    (channel) => Boolean(channel.broadcast) && !channel.megagroup,
  );

  if (existing) {
    return existing;
  }

  const { Api } = await loadGramJs();
  const updates = await client.invoke(
    new Api.channels.CreateChannel({
      title: PUBLIC_CHANNEL_TITLE,
      about: "Public PetaStore channel.",
      broadcast: true,
    }),
  );

  return extractChannelFromUpdates(updates);
}

export async function ensurePetaStoreVault(client: GramJsClient): Promise<StoredVault> {
  try {
    const vault = await ensureVaultSupergroup(client);
    const topics = await ensureVaultTopics(client, vault);
    const publicChannel = await ensurePublicChannel(client);

    const record: StoredVault = {
      vaultChannelId: vault.id.toString(),
      vaultAccessHash: vault.accessHash?.toString() ?? "",
      vaultTitle: VAULT_TITLE,
      publicChannelId: publicChannel.id.toString(),
      publicAccessHash: publicChannel.accessHash?.toString() ?? "",
      publicTitle: PUBLIC_CHANNEL_TITLE,
      topics,
      updatedAt: Date.now(),
    };

    await setStoredVault(record);
    return record;
  } catch (error) {
    throw new Error(getTelegramErrorMessage(error));
  }
}
