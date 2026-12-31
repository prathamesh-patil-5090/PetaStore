import {
  getStoredSecondaryCredentials,
  getStoredVault,
  setStoredSecondaryCredentials,
} from "@/lib/db";
import { createEncryptedUserKeyPair } from "@/lib/crypto/sharing";
import { unwrapFekWithMasterKey } from "@/lib/crypto/media";
import { wrapFekForRecipient } from "@/lib/crypto/sharing";
import {
  grantSecondaryVaultReadAccess,
  kickSecondaryFromVault,
  resolveSecondaryParticipant,
} from "@/lib/telegram/access";
import { getActiveClient } from "@/lib/telegram/client";
import {
  clearSecondaryTelegramSession,
  restoreSecondaryTelegramClient,
} from "@/lib/telegram/secondary-session";
import type { GramJsClient } from "@/lib/telegram/gramjs";
import type { VaultMediaItem } from "@/lib/media/types";
import { loadVaultMasterKey } from "@/lib/upload/identity";

export type SecondaryAccountRecord = {
  id: string;
  userId: string;
  telegramUserId: string;
  displayName: string | null;
  publicKey: string;
  status: "active" | "revoked";
};

async function loadOwnerMedia(telegramUserId: string) {
  const response = await fetch(
    `/api/media?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const payload = (await response.json()) as { items?: VaultMediaItem[] };
  return payload.items ?? [];
}

export async function grantLibraryToSecondary(
  telegramUserId: string,
  account: SecondaryAccountRecord,
) {
  const masterKey = await loadVaultMasterKey();
  const items = await loadOwnerMedia(telegramUserId);
  const grants: Array<{ mediaItemId: string; wrappedFek: string }> = [];

  for (const item of items) {
    const fek = await unwrapFekWithMasterKey(item.ownerWrappedFek, masterKey);
    grants.push({
      mediaItemId: item.id,
      wrappedFek: await wrapFekForRecipient(fek, account.publicKey),
    });
  }

  if (grants.length === 0) {
    return 0;
  }

  const response = await fetch("/api/access-grants", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      telegramUserId,
      granteeId: account.userId,
      grants,
    }),
  });
  const payload = (await response.json()) as { error?: string; count?: number };
  if (!response.ok) {
    throw new Error(payload.error ?? "Could not save access grants.");
  }
  return payload.count ?? grants.length;
}

export async function linkSecondaryAccount(options: {
  telegramUserId: string;
  secondaryClient: GramJsClient;
  secondaryPhone: string;
}) {
  const masterClient = getActiveClient();
  const vault = await getStoredVault();
  if (!masterClient || !vault) {
    throw new Error("Unlock the master vault before linking a secondary account.");
  }

  const me = await options.secondaryClient.getMe();
  const secondaryTelegramUserId = String(me.id);
  if (secondaryTelegramUserId === options.telegramUserId) {
    throw new Error("The secondary account must be a different Telegram user.");
  }

  const masterKey = await loadVaultMasterKey();
  const keyPair = await createEncryptedUserKeyPair(masterKey);
  const displayName =
    [me.firstName, me.lastName].filter(Boolean).join(" ") ||
    me.username ||
    options.secondaryPhone;

  const stored = await getStoredSecondaryCredentials();
  if (stored) {
    await setStoredSecondaryCredentials({
      ...stored,
      telegramUserId: secondaryTelegramUserId,
      displayName,
      publicKey: keyPair.publicKey,
      encryptedPrivateKey: keyPair.encryptedPrivateKey,
    });
  }

  const response = await fetch("/api/secondary-accounts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      telegramUserId: options.telegramUserId,
      secondaryTelegramUserId,
      displayName,
      publicKey: keyPair.publicKey,
      encryptedPrivateKey: keyPair.encryptedPrivateKey,
    }),
  });
  const payload = (await response.json()) as {
    account?: SecondaryAccountRecord;
    error?: string;
  };
  if (!response.ok || !payload.account) {
    throw new Error(payload.error ?? "Could not save the secondary account.");
  }

  const participant = await resolveSecondaryParticipant(
    masterClient,
    options.secondaryPhone,
  );
  await grantSecondaryVaultReadAccess(masterClient, vault, participant);
  await grantLibraryToSecondary(options.telegramUserId, payload.account);
  await restoreSecondaryTelegramClient();

  return payload.account;
}

export async function revokeSecondaryAccess(telegramUserId: string) {
  const masterClient = getActiveClient();
  const vault = await getStoredVault();
  const stored = await getStoredSecondaryCredentials();
  if (!masterClient || !vault) {
    throw new Error("Unlock the master Telegram session before revoking access.");
  }

  const accountResponse = await fetch(
    `/api/secondary-accounts?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const accountPayload = (await accountResponse.json()) as {
    account?: SecondaryAccountRecord | null;
    error?: string;
  };
  const account = accountPayload.account;
  if (!account) {
    throw new Error("No secondary account is linked.");
  }

  let participant: unknown;
  if (stored?.phone) {
    participant = await resolveSecondaryParticipant(masterClient, stored.phone);
  } else {
    participant = await masterClient.getInputEntity(account.telegramUserId);
  }
  await kickSecondaryFromVault(masterClient, vault, participant);

  const grantsResponse = await fetch(
    `/api/access-grants?telegramUserId=${encodeURIComponent(telegramUserId)}&granteeId=${encodeURIComponent(account.userId)}`,
    { method: "DELETE" },
  );
  const grantsPayload = (await grantsResponse.json()) as {
    deleted?: number;
    error?: string;
  };
  if (!grantsResponse.ok) {
    throw new Error(grantsPayload.error ?? "Could not delete access grants.");
  }

  const revokeResponse = await fetch(
    `/api/secondary-accounts?telegramUserId=${encodeURIComponent(telegramUserId)}`,
    { method: "DELETE" },
  );
  if (!revokeResponse.ok) {
    const revokePayload = (await revokeResponse.json()) as { error?: string };
    throw new Error(revokePayload.error ?? "Could not mark the secondary account revoked.");
  }

  await clearSecondaryTelegramSession();
  return { deletedGrants: grantsPayload.deleted ?? 0 };
}
