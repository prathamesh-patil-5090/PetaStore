import {
  clearAllLocalState,
  getSignedInMaster,
  getStoredCredentials,
  setMasterTelegramCredentials,
  setStoredCredentials,
} from "@/lib/db";
import {
  credentialsBelongToMaster,
  loadTelegramCredentialsForMaster,
} from "@/lib/auth/telegram-credentials";
import { decryptSecret, encryptSecret } from "@/lib/crypto/session";
import { loadGramJs, type GramJsClient } from "@/lib/telegram/gramjs";

let activeClient: GramJsClient | null = null;
let activeApiId: number | null = null;
let activeApiHash: string | null = null;
let isolatedClients: GramJsClient[] = [];

export type TelegramCredentials = {
  apiId: number;
  apiHash: string;
  phone: string;
};

export function getActiveClient() {
  return activeClient;
}

export async function ensureTelegramConnection(client: GramJsClient) {
  if (client.connected) {
    return client;
  }

  await withTimeout(
    client.connect(),
    CONNECT_TIMEOUT_MS,
    "Telegram connection timed out.",
  );
  return client;
}

export function getActiveCredentials() {
  if (!activeApiId || !activeApiHash) {
    return null;
  }
  return { apiId: activeApiId, apiHash: activeApiHash };
}

const CONNECT_TIMEOUT_MS = 20_000;

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = globalThis.setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
    }
  }
}

async function buildTelegramClient(
  credentials: Pick<TelegramCredentials, "apiId" | "apiHash">,
  sessionString = "",
) {
  const { TelegramClient, StringSession } = await loadGramJs();
  const client = new TelegramClient(
    new StringSession(sessionString),
    credentials.apiId,
    credentials.apiHash,
    {
      connectionRetries: 10,
      retryDelay: 1000,
      autoReconnect: true,
      useWSS: true,
      deviceModel: "PetaStore Web",
      systemVersion: "browser",
      appVersion: "0.1.0",
    },
  );
  client.setLogLevel("none" as never);

  try {
    await withTimeout(
      client.connect(),
      CONNECT_TIMEOUT_MS,
      "Telegram connection timed out.",
    );
  } catch (error) {
    try {
      await client.disconnect();
    } catch {
      // Ignore disconnect errors from a failed handshake.
    }
    throw error;
  }
  return client;
}

export async function createTelegramClient(
  credentials: Pick<TelegramCredentials, "apiId" | "apiHash">,
  sessionString = "",
) {
  if (activeClient) {
    try {
      await activeClient.disconnect();
    } catch {
      // Ignore disconnect errors from a stale socket.
    }
  }

  const client = await buildTelegramClient(credentials, sessionString);
  activeClient = client;
  activeApiId = credentials.apiId;
  activeApiHash = credentials.apiHash;
  return client;
}

export async function createIsolatedTelegramClient(
  credentials: Pick<TelegramCredentials, "apiId" | "apiHash">,
  sessionString = "",
) {
  const client = await buildTelegramClient(credentials, sessionString);
  isolatedClients.push(client);
  return client;
}

export async function disconnectIsolatedTelegramClient(client: GramJsClient) {
  isolatedClients = isolatedClients.filter((entry) => entry !== client);
  try {
    await client.disconnect();
  } catch {
    // Ignore disconnect errors from a stale isolated socket.
  }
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

  const master = await getSignedInMaster();
  const record = {
    apiId: credentials.apiId,
    phone: credentials.phone,
    encryptedApiHash,
    encryptedSession,
    masterEmail: master?.email,
  };

  await setStoredCredentials(record);
  if (master?.email) {
    await setMasterTelegramCredentials(master.email, record);
  }
}

export async function restoreTelegramClient() {
  const master = await getSignedInMaster();
  const stored = master?.email
    ? await loadTelegramCredentialsForMaster(master.email)
    : await getStoredCredentials();
  if (!stored) {
    return null;
  }

  if (master?.email && !credentialsBelongToMaster(stored, master.email)) {
    return null;
  }

  let apiHash: string;
  let sessionString: string;
  try {
    [apiHash, sessionString] = await Promise.all([
      decryptSecret(stored.encryptedApiHash),
      decryptSecret(stored.encryptedSession),
    ]);
  } catch {
    return null;
  }

  const credentials = {
    apiId: stored.apiId,
    apiHash,
    phone: stored.phone,
  } satisfies TelegramCredentials;

  if (activeClient?.connected) {
    try {
      const authorized = await activeClient.checkAuthorization();
      if (authorized) {
        activeApiId = stored.apiId;
        activeApiHash = apiHash;
        return { client: activeClient, credentials };
      }
    } catch {
      // Rebuild the socket if the live client is no longer usable.
    }
  }

  const client = await createTelegramClient(
    { apiId: stored.apiId, apiHash },
    sessionString,
  );

  const authorized = await client.checkAuthorization();
  if (!authorized) {
    await disconnectTelegramClient();
    return null;
  }

  if (master?.email) {
    await persistEncryptedSession(
      { apiId: stored.apiId, apiHash, phone: stored.phone },
      client,
    );
  }

  return { client, credentials };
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

export async function lockTelegramSession() {
  await disconnectTelegramClient();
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
