import {
  wrapBytesForRecipient,
  wrapFekForRecipient,
} from "@/lib/crypto/sharing";
import { unwrapFekWithMasterKey } from "@/lib/crypto/media";
import { utf8Encode } from "@/lib/crypto/encoding";
import { getStoredCredentials, getStoredVault } from "@/lib/db";
import {
  getActiveClient,
  getActiveCredentials,
} from "@/lib/telegram/client";
import { loadVaultMasterKey } from "@/lib/upload/identity";
import { fetchVaultMediaList } from "@/lib/media/filenames";

export type SecondaryAccountRecord = {
  id: string;
  userId: string;
  telegramUserId: string | null;
  viewerEmail: string | null;
  displayName: string | null;
  publicKey: string;
  wrappedSession?: string | null;
  enrolled?: boolean;
  granted?: boolean;
  status: "active" | "revoked";
};

async function loadOwnerMedia(telegramUserId: string) {
  return fetchVaultMediaList(telegramUserId);
}

export async function inviteGmailViewer(
  telegramUserId: string,
  viewerEmail: string,
) {
  const response = await fetch("/api/secondary-accounts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      telegramUserId,
      viewerEmail,
      displayName: viewerEmail,
    }),
  });
  const payload = (await response.json()) as {
    account?: SecondaryAccountRecord;
    error?: string;
  };
  if (!response.ok || !payload.account) {
    throw new Error(payload.error ?? "Could not invite that Gmail account.");
  }
  return payload.account;
}

export async function grantLibraryToSecondary(
  telegramUserId: string,
  account: SecondaryAccountRecord,
) {
  if (!account.publicKey || account.publicKey === "pending" || !account.enrolled) {
    throw new Error(
      "The viewer must sign in with Gmail once before you can grant access.",
    );
  }

  const masterClient = getActiveClient();
  const credentials = getActiveCredentials();
  const vault = await getStoredVault();
  if (!masterClient || !credentials || !vault) {
    throw new Error("Unlock the vault before granting viewer access.");
  }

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

  if (grants.length > 0) {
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
  }

  const session = masterClient.session.save() as unknown as string;
  if (!session) {
    throw new Error("Telegram session is not ready to grant yet.");
  }

  const stored = await getStoredCredentials();
  const phone = stored?.phone;
  if (!phone) {
    throw new Error("The master Telegram phone number is missing.");
  }

  const wrappedSession = await wrapBytesForRecipient(
    utf8Encode(
      JSON.stringify({
        apiId: credentials.apiId,
        apiHash: credentials.apiHash,
        phone,
        session,
        vault,
        ownerTelegramUserId: telegramUserId,
      }),
    ),
    account.publicKey,
  );

  const sessionResponse = await fetch("/api/secondary-accounts", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ telegramUserId, wrappedSession }),
  });
  const sessionPayload = (await sessionResponse.json()) as { error?: string };
  if (!sessionResponse.ok) {
    throw new Error(sessionPayload.error ?? "Could not grant the viewer session.");
  }

  return grants.length;
}

export async function loadSecondaryAccount(telegramUserId: string) {
  const response = await fetch(
    `/api/secondary-accounts?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const payload = (await response.json()) as {
    account?: SecondaryAccountRecord | null;
  };
  return payload.account ?? null;
}

export async function syncViewerLibraryGrant(telegramUserId: string) {
  const account = await loadSecondaryAccount(telegramUserId);
  if (!account || account.status !== "active" || !account.enrolled) {
    return 0;
  }
  return grantLibraryToSecondary(telegramUserId, account);
}

export async function grantUploadedMediaToViewer(
  telegramUserId: string,
  mediaItemId: string,
  fek: CryptoKey,
) {
  const account = await loadSecondaryAccount(telegramUserId);
  if (!account || account.status !== "active" || !account.enrolled || !account.publicKey) {
    return;
  }

  const response = await fetch("/api/access-grants", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      telegramUserId,
      granteeId: account.userId,
      grants: [
        {
          mediaItemId,
          wrappedFek: await wrapFekForRecipient(fek, account.publicKey),
        },
      ],
    }),
  });
  const payload = (await response.json()) as { error?: string };
  if (!response.ok) {
    throw new Error(payload.error ?? "Could not grant the new file to the viewer.");
  }

  if (!account.granted) {
    await grantLibraryToSecondary(telegramUserId, account);
  }
}

export async function revokeSecondaryAccess(telegramUserId: string) {
  const accountResponse = await fetch(
    `/api/secondary-accounts?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const accountPayload = (await accountResponse.json()) as {
    account?: SecondaryAccountRecord | null;
    error?: string;
  };
  const account = accountPayload.account;
  if (!account) {
    throw new Error("No viewer account is linked.");
  }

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
    throw new Error(revokePayload.error ?? "Could not revoke viewer access.");
  }

  return { deletedGrants: grantsPayload.deleted ?? 0 };
}
