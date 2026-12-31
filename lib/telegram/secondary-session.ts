import {
  clearStoredSecondaryCredentials,
  getStoredSecondaryCredentials,
  setStoredSecondaryCredentials,
  type StoredSecondaryCredentials,
} from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto/session";
import {
  createIsolatedTelegramClient,
  disconnectIsolatedTelegramClient,
  type TelegramCredentials,
} from "@/lib/telegram/client";
import type { GramJsClient } from "@/lib/telegram/gramjs";

let secondaryClient: GramJsClient | null = null;

export function getSecondaryClient() {
  return secondaryClient;
}

export async function persistEncryptedSecondarySession(
  credentials: TelegramCredentials,
  client: GramJsClient,
  extra?: Partial<
    Pick<
      StoredSecondaryCredentials,
      "telegramUserId" | "displayName" | "publicKey" | "encryptedPrivateKey"
    >
  >,
) {
  const sessionString = client.session.save() as unknown as string;
  const [encryptedApiHash, encryptedSession] = await Promise.all([
    encryptSecret(credentials.apiHash),
    encryptSecret(sessionString),
  ]);
  const existing = await getStoredSecondaryCredentials();

  await setStoredSecondaryCredentials({
    apiId: credentials.apiId,
    phone: credentials.phone,
    encryptedApiHash,
    encryptedSession,
    telegramUserId: extra?.telegramUserId ?? existing?.telegramUserId ?? "",
    displayName: extra?.displayName ?? existing?.displayName ?? credentials.phone,
    publicKey: extra?.publicKey ?? existing?.publicKey ?? "",
    encryptedPrivateKey:
      extra?.encryptedPrivateKey ?? existing?.encryptedPrivateKey ?? "",
  });
}

export async function restoreSecondaryTelegramClient() {
  const stored = await getStoredSecondaryCredentials();
  if (!stored) {
    return null;
  }

  const [apiHash, sessionString] = await Promise.all([
    decryptSecret(stored.encryptedApiHash),
    decryptSecret(stored.encryptedSession),
  ]);

  if (secondaryClient) {
    await disconnectIsolatedTelegramClient(secondaryClient);
    secondaryClient = null;
  }

  const client = await createIsolatedTelegramClient(
    { apiId: stored.apiId, apiHash },
    sessionString,
  );
  const authorized = await client.checkAuthorization();
  if (!authorized) {
    await disconnectIsolatedTelegramClient(client);
    return null;
  }

  secondaryClient = client;
  return {
    client,
    credentials: {
      apiId: stored.apiId,
      apiHash,
      phone: stored.phone,
    } satisfies TelegramCredentials,
    stored,
  };
}

export async function disconnectSecondaryTelegramClient() {
  if (secondaryClient) {
    await disconnectIsolatedTelegramClient(secondaryClient);
    secondaryClient = null;
  }
}

export async function clearSecondaryTelegramSession() {
  await disconnectSecondaryTelegramClient();
  await clearStoredSecondaryCredentials();
}
