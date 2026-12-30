import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export const VAULT_TOPIC_TITLES = [
  "Photos",
  "Videos",
  "Large Shards",
  "Thumbnails",
  "Documents",
] as const;

export type VaultTopicTitle = (typeof VAULT_TOPIC_TITLES)[number];

export type EncryptedBlob = {
  iv: number[];
  ciphertext: number[];
};

export type StoredCredentials = {
  apiId: number;
  phone: string;
  encryptedApiHash: EncryptedBlob;
  encryptedSession: EncryptedBlob;
};

export type StoredVault = {
  vaultChannelId: string;
  vaultAccessHash: string;
  vaultTitle: string;
  publicChannelId: string;
  publicAccessHash: string;
  publicTitle: string;
  topics: Record<VaultTopicTitle, number>;
  updatedAt: number;
};

interface PetaStoreDB extends DBSchema {
  keys: {
    key: string;
    value: CryptoKey;
  };
  session: {
    key: string;
    value: StoredCredentials;
  };
  vault: {
    key: string;
    value: StoredVault;
  };
}

const DB_NAME = "petastore";
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<PetaStoreDB>> | null = null;

export function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<PetaStoreDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains("keys")) {
          db.createObjectStore("keys");
        }
        if (!db.objectStoreNames.contains("session")) {
          db.createObjectStore("session");
        }
        if (!db.objectStoreNames.contains("vault")) {
          db.createObjectStore("vault");
        }
      },
    });
  }

  return dbPromise;
}

export async function getWrapKey() {
  const db = await getDb();
  return db.get("keys", "session-wrap");
}

export async function setWrapKey(key: CryptoKey) {
  const db = await getDb();
  await db.put("keys", key, "session-wrap");
}

export async function getStoredCredentials() {
  const db = await getDb();
  return db.get("session", "telegram");
}

export async function setStoredCredentials(value: StoredCredentials) {
  const db = await getDb();
  await db.put("session", value, "telegram");
}

export async function clearStoredCredentials() {
  const db = await getDb();
  await db.delete("session", "telegram");
}

export async function getStoredVault() {
  const db = await getDb();
  return db.get("vault", "primary");
}

export async function setStoredVault(value: StoredVault) {
  const db = await getDb();
  await db.put("vault", value, "primary");
}

export async function clearStoredVault() {
  const db = await getDb();
  await db.delete("vault", "primary");
}

export async function clearAllLocalState() {
  const db = await getDb();
  await Promise.all([
    db.delete("session", "telegram"),
    db.delete("vault", "primary"),
    db.delete("keys", "session-wrap"),
  ]);
}
