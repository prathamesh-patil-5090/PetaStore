import { generateRandomBigInt, returnBigInt } from "telegram/Helpers";

import type { StoredVault } from "@/lib/db";
import { withFloodWaitRetry } from "@/lib/telegram/flood";
import { getTelegramErrorMessage } from "@/lib/telegram/errors";
import { loadGramJs, type GramJsClient } from "@/lib/telegram/gramjs";
import { resolveVaultPeer } from "@/lib/telegram/upload";
import { resolvePublicPeer } from "@/lib/telegram/download";

function readOnlyBannedRights(Api: Awaited<ReturnType<typeof loadGramJs>>["Api"]) {
  return new Api.ChatBannedRights({
    untilDate: 0,
    viewMessages: false,
    sendMessages: true,
    sendMedia: true,
    sendStickers: true,
    sendGifs: true,
    sendGames: true,
    sendInline: true,
    embedLinks: true,
    sendPolls: true,
    changeInfo: true,
    inviteUsers: true,
    pinMessages: true,
    manageTopics: true,
    sendPhotos: true,
    sendVideos: true,
    sendRoundvideos: true,
    sendAudios: true,
    sendVoices: true,
    sendDocs: true,
    sendPlain: true,
  });
}

function kickedBannedRights(Api: Awaited<ReturnType<typeof loadGramJs>>["Api"]) {
  return new Api.ChatBannedRights({
    untilDate: 0,
    viewMessages: true,
    sendMessages: true,
    sendMedia: true,
    sendStickers: true,
    sendGifs: true,
    sendGames: true,
    sendInline: true,
    embedLinks: true,
    sendPolls: true,
    changeInfo: true,
    inviteUsers: true,
    pinMessages: true,
    manageTopics: true,
    sendPhotos: true,
    sendVideos: true,
    sendRoundvideos: true,
    sendAudios: true,
    sendVoices: true,
    sendDocs: true,
    sendPlain: true,
  });
}

export async function resolveSecondaryParticipant(
  masterClient: GramJsClient,
  phone: string,
) {
  const { Api } = await loadGramJs();
  const imported = await withFloodWaitRetry(() =>
    masterClient.invoke(
      new Api.contacts.ImportContacts({
        contacts: [
          new Api.InputPhoneContact({
            clientId: generateRandomBigInt(),
            phone,
            firstName: "PetaStore",
            lastName: "Secondary",
          }),
        ],
      }),
    ),
  );

  const user = imported.users.find(
    (entry) => "id" in entry && entry.className === "User",
  );
  if (!user || !("id" in user)) {
    throw new Error(
      "Telegram could not resolve the secondary account. Check the phone number and contact privacy settings.",
    );
  }

  return user;
}

export async function grantSecondaryVaultReadAccess(
  masterClient: GramJsClient,
  vault: StoredVault,
  participant: unknown,
) {
  const { Api } = await loadGramJs();
  const channel = await resolveVaultPeer(masterClient, vault);

  try {
    await withFloodWaitRetry(() =>
      masterClient.invoke(
        new Api.channels.InviteToChannel({
          channel: channel as never,
          users: [participant as never],
        }),
      ),
    );
  } catch (error) {
    const message = getTelegramErrorMessage(error);
    if (
      !message.includes("USER_ALREADY_PARTICIPANT") &&
      !message.includes("INVITE_REQUEST_SENT")
    ) {
      throw error;
    }
  }

  await withFloodWaitRetry(() =>
    masterClient.invoke(
      new Api.channels.EditBanned({
        channel: channel as never,
        participant: participant as never,
        bannedRights: readOnlyBannedRights(Api),
      }),
    ),
  );
}

export async function kickSecondaryFromVault(
  masterClient: GramJsClient,
  vault: StoredVault,
  participant: unknown,
) {
  const { Api } = await loadGramJs();
  const channel = new Api.InputChannel({
    channelId: returnBigInt(vault.vaultChannelId),
    accessHash: returnBigInt(vault.vaultAccessHash),
  });

  try {
    await withFloodWaitRetry(() =>
      masterClient.invoke(
        new Api.channels.EditBanned({
          channel,
          participant: participant as never,
          bannedRights: kickedBannedRights(Api),
        }),
      ),
    );
  } catch (error) {
    const message = getTelegramErrorMessage(error);
    if (
      message.includes("USER_NOT_PARTICIPANT") ||
      message.includes("PARTICIPANT_ID_INVALID")
    ) {
      return;
    }
    throw error;
  }
}

export function inviteHashFromLink(inviteLink: string) {
  const trimmed = inviteLink.trim();
  const plus = trimmed.match(/t\.me\/\+([A-Za-z0-9_-]+)/i);
  if (plus?.[1]) {
    return plus[1];
  }
  const joinchat = trimmed.match(/joinchat\/([A-Za-z0-9_-]+)/i);
  if (joinchat?.[1]) {
    return joinchat[1];
  }
  return trimmed.replace(/^\+/, "");
}

export async function exportPublicChannelInvite(
  client: GramJsClient,
  vault: StoredVault,
) {
  const { Api } = await loadGramJs();
  const peer = await resolvePublicPeer(client, vault);
  const invite = await withFloodWaitRetry(() =>
    client.invoke(
      new Api.messages.ExportChatInvite({
        peer: peer as never,
      }),
    ),
  );

  if (!invite || typeof invite !== "object" || !("link" in invite)) {
    throw new Error("Telegram did not return a public channel invite link.");
  }

  return String(invite.link);
}

export async function joinPublicShareChannel(
  client: GramJsClient,
  inviteLink: string,
) {
  const { Api } = await loadGramJs();
  const hash = inviteHashFromLink(inviteLink);

  try {
    const updates = await withFloodWaitRetry(() =>
      client.invoke(new Api.messages.ImportChatInvite({ hash })),
    );
    const chats =
      updates && typeof updates === "object" && "chats" in updates
        ? ((updates as { chats?: unknown[] }).chats ?? [])
        : [];
    if (chats[0]) {
      return chats[0];
    }
  } catch (error) {
    const message = getTelegramErrorMessage(error);
    if (
      !message.includes("USER_ALREADY_PARTICIPANT") &&
      !message.includes("INVITE_HASH_EXPIRED")
    ) {
      const checked = await withFloodWaitRetry(() =>
        client.invoke(new Api.messages.CheckChatInvite({ hash })),
      );
      if (checked && typeof checked === "object" && "chat" in checked && checked.chat) {
        return checked.chat;
      }
      throw error;
    }
  }

  const checked = await withFloodWaitRetry(() =>
    client.invoke(new Api.messages.CheckChatInvite({ hash })),
  );
  if (checked && typeof checked === "object" && "chat" in checked && checked.chat) {
    return checked.chat;
  }

  throw new Error("Could not join the public share channel.");
}
