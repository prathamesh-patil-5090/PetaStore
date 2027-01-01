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
let uploadSession: Promise<void> | null = null;
let endUploadSession: (() => void) | null = null;
let rebuildLock: Promise<GramJsClient | null> | null = null;
let lastHealthyAt = 0;
let persistMasterBackup = true;

export function setTelegramPersistMode(mode: "master" | "viewer") {
  persistMasterBackup = mode === "master";
}

const TELEGRAM_HEALTH_TIMEOUT_MS = 8_000;
const TELEGRAM_HEALTH_TTL_MS = 15_000;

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

export function beginTelegramUploadSession() {
  if (uploadSession) {
    return;
  }
  uploadSession = new Promise<void>((resolve) => {
    endUploadSession = resolve;
  });
}

export function endTelegramUploadSession() {
  endUploadSession?.();
  endUploadSession = null;
  uploadSession = null;
}

export async function waitForTelegramUploadSession() {
  if (uploadSession) {
    await uploadSession;
  }
}

export async function withTelegramTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
) {
  return withTimeout(promise, ms, message);
}

async function isTelegramClientHealthy(client: GramJsClient) {
  if (Date.now() - lastHealthyAt < TELEGRAM_HEALTH_TTL_MS && client.connected) {
    return true;
  }
  try {
    await ensureTelegramConnection(client);
    await withTimeout(
      Promise.resolve(client.getMe()),
      TELEGRAM_HEALTH_TIMEOUT_MS,
      "Telegram ping timed out.",
    );
    lastHealthyAt = Date.now();
    return true;
  } catch {
    return false;
  }
}

export async function rebuildTelegramClient() {
  if (rebuildLock) {
    return rebuildLock;
  }

  rebuildLock = (async () => {
    const credentials = getActiveCredentials();
    const current = activeClient;
    if (!credentials || !current) {
      return current;
    }

    const sessionString = current.session.save() as unknown as string;
    lastHealthyAt = 0;
    const client = await createTelegramClient(credentials, sessionString);
    const stored = await getStoredCredentials();
    if (stored) {
      await persistEncryptedSession(
        {
          apiId: credentials.apiId,
          apiHash: credentials.apiHash,
          phone: stored.phone,
        },
        client,
      );
    }
    lastHealthyAt = Date.now();
    return client;
  })();

  try {
    return await rebuildLock;
  } finally {
    rebuildLock = null;
  }
}

export async function getReadyTelegramClient() {
  await waitForTelegramUploadSession();
  if (rebuildLock) {
    await rebuildLock;
  }

  const client = activeClient;
  if (!client) {
    return null;
  }

  if (await isTelegramClientHealthy(client)) {
    return client;
  }

  return rebuildTelegramClient();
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
      await withTimeout(
        activeClient.disconnect(),
        5_000,
        "Telegram disconnect timed out.",
      );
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
  if (!sessionString) {
    throw new Error("Telegram session is not ready to save yet.");
  }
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

  if (!persistMasterBackup) {
    return;
  }

  void import("@/lib/auth/telegram-session-backup")
    .then((module) => module.syncTelegramSessionBackup())
    .catch(() => {
      // Local restore still works if the encrypted backup cannot be uploaded yet.
    });
}

export async function connectAuthorizedTelegramClient(
  credentials: TelegramCredentials,
  sessionString: string,
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const restoredClient = await createTelegramClient(
        { apiId: credentials.apiId, apiHash: credentials.apiHash },
        sessionString,
      );

      const authorized = await restoredClient.checkAuthorization();
      if (!authorized) {
        await disconnectTelegramClient();
        return null;
      }

      await persistEncryptedSession(credentials, restoredClient);
      return { client: restoredClient, credentials };
    } catch (error) {
      lastError = error;
      await disconnectTelegramClient();
      if (attempt < 2) {
        await new Promise((resolve) => {
          globalThis.setTimeout(resolve, 750 * (attempt + 1));
        });
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Could not restore the Telegram session.");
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

  return connectAuthorizedTelegramClient(credentials, sessionString);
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
  try {
    if (activeClient && activeApiId && activeApiHash) {
      const master = await getSignedInMaster();
      const stored = master?.email
        ? await loadTelegramCredentialsForMaster(master.email)
        : await getStoredCredentials();
      if (stored) {
        await persistEncryptedSession(
          {
            apiId: activeApiId,
            apiHash: activeApiHash,
            phone: stored.phone,
          },
          activeClient,
        );
      }
    }
  } catch {
    // Keep the last saved session if the live client cannot be snapshotted.
  }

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
