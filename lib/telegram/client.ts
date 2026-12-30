import {
  clearAllLocalState,
  getStoredCredentials,
  setStoredCredentials,
} from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto/session";
import { loadGramJs, type GramJsClient } from "@/lib/telegram/gramjs";

let activeClient: GramJsClient | null = null;
let activeApiId: number | null = null;
let activeApiHash: string | null = null;

export type TelegramCredentials = {
  apiId: number;
  apiHash: string;
  phone: string;
};

export function getActiveClient() {
  return activeClient;
}

export function getActiveCredentials() {
  if (!activeApiId || !activeApiHash) {
    return null;
  }
  return { apiId: activeApiId, apiHash: activeApiHash };
}

export async function createTelegramClient(
  credentials: Pick<TelegramCredentials, "apiId" | "apiHash">,
  sessionString = "",
) {
  const { TelegramClient, StringSession } = await loadGramJs();

  if (activeClient) {
    try {
      await activeClient.disconnect();
    } catch {
      // Ignore disconnect errors from a stale socket.
    }
  }

  const client = new TelegramClient(
    new StringSession(sessionString),
    credentials.apiId,
    credentials.apiHash,
    {
      connectionRetries: 5,
      useWSS: true,
      deviceModel: "PetaStore Web",
      systemVersion: "browser",
      appVersion: "0.1.0",
    },
  );

  await client.connect();
  activeClient = client;
  activeApiId = credentials.apiId;
  activeApiHash = credentials.apiHash;
  return client;
}

export async function persistEncryptedSession(
  credentials: TelegramCredentials,
  client: GramJsClient,
) {
  const sessionString = client.session.save() as unknown as string;
  const [encryptedApiHash, encryptedSession] = await Promise.all([
    encryptSecret(credentials.apiHash),
    encryptSecret(sessionString),
  ]);

  await setStoredCredentials({
    apiId: credentials.apiId,
    phone: credentials.phone,
    encryptedApiHash,
    encryptedSession,
  });
}

export async function restoreTelegramClient() {
  const stored = await getStoredCredentials();
  if (!stored) {
    return null;
  }

  const [apiHash, sessionString] = await Promise.all([
    decryptSecret(stored.encryptedApiHash),
    decryptSecret(stored.encryptedSession),
  ]);

  const client = await createTelegramClient(
    { apiId: stored.apiId, apiHash },
    sessionString,
  );

  const authorized = await client.checkAuthorization();
  if (!authorized) {
    await disconnectTelegramClient();
    return null;
  }

  return {
    client,
    credentials: {
      apiId: stored.apiId,
      apiHash,
      phone: stored.phone,
    } satisfies TelegramCredentials,
  };
}

export async function disconnectTelegramClient() {
  if (activeClient) {
    try {
      await activeClient.disconnect();
    } catch {
      // Ignore disconnect errors.
    }
  }

  activeClient = null;
  activeApiId = null;
  activeApiHash = null;
}

export async function logoutTelegram() {
  const client = activeClient;
  if (client) {
    try {
      await client.invoke(
        new (await loadGramJs()).Api.auth.LogOut(),
      );
    } catch {
      // Session may already be invalid.
    }
  }

  await disconnectTelegramClient();
  await clearAllLocalState();
}
