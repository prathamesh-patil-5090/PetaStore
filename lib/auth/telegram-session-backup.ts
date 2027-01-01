import {
  decryptWithMasterKey,
  encryptWithMasterKey,
  parseAesGcmBlob,
  serializeAesGcmBlob,
  utf8Decode,
  utf8Encode,
} from "@/lib/crypto";
import { loadTelegramCredentialsForMaster } from "@/lib/auth/telegram-credentials";
import {
  getSignedInMaster,
  getStoredCredentials,
  getVaultMasterKey,
} from "@/lib/db";
import {
  connectAuthorizedTelegramClient,
  getActiveClient,
  getActiveCredentials,
  type TelegramCredentials,
} from "@/lib/telegram/client";

export type TelegramSessionBackup = {
  telegramUserId: string;
  encryptedPayload: string;
};

type TelegramSessionPayload = TelegramCredentials & {
  session: string;
};

function isPayload(value: unknown): value is TelegramSessionPayload {
  if (!value || typeof value !== "object") {
    return false;
  }
  const payload = value as TelegramSessionPayload;
  return (
    Number.isInteger(payload.apiId) &&
    typeof payload.apiHash === "string" &&
    typeof payload.phone === "string" &&
    typeof payload.session === "string" &&
    payload.session.length > 0
  );
}

export async function fetchTelegramSessionBackup() {
  const response = await fetch("/api/telegram-session");
  if (response.status === 404 || response.status === 401) {
    return null;
  }
  const payload = (await response.json()) as TelegramSessionBackup & {
    error?: string;
  };
  if (!response.ok || !payload.telegramUserId || !payload.encryptedPayload) {
    throw new Error(payload.error ?? "Could not load the Telegram session backup.");
  }
  return {
    telegramUserId: payload.telegramUserId,
    encryptedPayload: payload.encryptedPayload,
  } satisfies TelegramSessionBackup;
}

async function decryptBackupPayload(
  backup: TelegramSessionBackup,
  masterKey: CryptoKey,
) {
  const plaintext = await decryptWithMasterKey(
    masterKey,
    parseAesGcmBlob(backup.encryptedPayload),
  );
  const parsed = JSON.parse(utf8Decode(plaintext)) as unknown;
  if (!isPayload(parsed)) {
    throw new Error("Telegram session backup is invalid.");
  }
  return parsed;
}

export async function restoreTelegramFromBackup(
  backup: TelegramSessionBackup,
  masterKey: CryptoKey,
) {
  const payload = await decryptBackupPayload(backup, masterKey);
  return connectAuthorizedTelegramClient(
    {
      apiId: payload.apiId,
      apiHash: payload.apiHash,
      phone: payload.phone,
    },
    payload.session,
  );
}

export async function tryRestoreTelegramFromBackup(backup: TelegramSessionBackup) {
  const masterKey = await getVaultMasterKey();
  if (!masterKey) {
    return null;
  }
  try {
    return await restoreTelegramFromBackup(backup, masterKey);
  } catch {
    return null;
  }
}

export async function syncTelegramSessionBackup() {
  const masterKey = await getVaultMasterKey();
  const client = getActiveClient();
  const active = getActiveCredentials();
  if (!masterKey || !client || !active) {
    return;
  }

  const session = client.session.save() as unknown as string;
  if (!session) {
    return;
  }

  const master = await getSignedInMaster();
  const stored = master?.email
    ? await loadTelegramCredentialsForMaster(master.email)
    : await getStoredCredentials();
  if (!stored?.phone) {
    return;
  }

  const me = await client.getMe();
  const encrypted = await encryptWithMasterKey(
    masterKey,
    utf8Encode(
      JSON.stringify({
        apiId: active.apiId,
        apiHash: active.apiHash,
        phone: stored.phone,
        session,
      } satisfies TelegramSessionPayload),
    ),
  );

  const response = await fetch("/api/telegram-session", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      telegramUserId: String(me.id),
      encryptedPayload: serializeAesGcmBlob(encrypted),
    }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(payload?.error ?? "Could not save the Telegram session backup.");
  }
}
