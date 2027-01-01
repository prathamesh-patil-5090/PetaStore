import { openDB, type DBSchema, type IDBPDatabase } from "idb";

import type {
  StoredVaultIdentity,
  UploadJob,
} from "@/lib/upload/types";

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
  masterEmail?: string;
};

export type StoredMasterUser = {
  email: string;
  signedInAt: number;
};

export type StoredTelegramDraft = {
  apiId: string;
  phone: string;
  encryptedApiHash: EncryptedBlob;
  masterEmail: string;
  updatedAt: number;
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

export type UploadQueueControl = {
  paused: boolean;
  updatedAt: number;
};

export type StoredSecondaryCredentials = StoredCredentials & {
  telegramUserId: string;
  displayName: string;
  publicKey: string;
  encryptedPrivateKey: string;
};

export type StoredShareKey = {
  encodedKey: string;
  url: string;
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
  identity: {
    key: string;
    value: StoredVaultIdentity;
  };
  uploadQueue: {
    key: string;
    value: UploadJob;
    indexes: { "by-status": UploadJob["status"]; "by-created": number };
  };
  uploadControl: {
    key: string;
    value: UploadQueueControl;
  };
  secondarySession: {
    key: string;
    value: StoredSecondaryCredentials;
  };
  shareKeys: {
    key: string;
    value: StoredShareKey;
  };
  masterUser: {
    key: string;
    value: StoredMasterUser;
  };
  masterTelegram: {
    key: string;
    value: StoredCredentials;
  };
  telegramDraft: {
    key: string;
    value: StoredTelegramDraft;
  };
}

const DB_NAME = "petastore";
const DB_VERSION = 4;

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
        if (!db.objectStoreNames.contains("identity")) {
          db.createObjectStore("identity");
        }
        if (!db.objectStoreNames.contains("uploadQueue")) {
          const queue = db.createObjectStore("uploadQueue", { keyPath: "id" });
          queue.createIndex("by-status", "status");
          queue.createIndex("by-created", "createdAt");
        }
        if (!db.objectStoreNames.contains("uploadControl")) {
          db.createObjectStore("uploadControl");
        }
        if (!db.objectStoreNames.contains("secondarySession")) {
          db.createObjectStore("secondarySession");
        }
        if (!db.objectStoreNames.contains("shareKeys")) {
          db.createObjectStore("shareKeys");
        }
        if (!db.objectStoreNames.contains("masterUser")) {
          db.createObjectStore("masterUser");
        }
        if (!db.objectStoreNames.contains("masterTelegram")) {
          db.createObjectStore("masterTelegram");
        }
        if (!db.objectStoreNames.contains("telegramDraft")) {
          db.createObjectStore("telegramDraft");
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

export async function getVaultMasterKey() {
  const db = await getDb();
  return db.get("keys", "vault-master");
}

export async function setVaultMasterKey(key: CryptoKey) {
  const db = await getDb();
  await db.put("keys", key, "vault-master");
}

export async function clearVaultMasterKey() {
  const db = await getDb();
  await db.delete("keys", "vault-master");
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

export async function getStoredIdentity() {
  const db = await getDb();
  return db.get("identity", "primary");
}

export async function setStoredIdentity(value: StoredVaultIdentity) {
  const db = await getDb();
  await db.put("identity", value, "primary");
}

export async function clearStoredIdentity() {
  const db = await getDb();
  await db.delete("identity", "primary");
}

export async function getUploadJob(id: string) {
  const db = await getDb();
  return db.get("uploadQueue", id);
}

export async function putUploadJob(job: UploadJob) {
  const db = await getDb();
  await db.put("uploadQueue", { ...job, updatedAt: Date.now() });
}

export async function deleteUploadJob(id: string) {
  const db = await getDb();
  await db.delete("uploadQueue", id);
}

export async function listUploadJobs() {
  const db = await getDb();
  const jobs = await db.getAllFromIndex("uploadQueue", "by-created");
  return jobs;
}

export async function getUploadControl(): Promise<UploadQueueControl> {
  const db = await getDb();
  return (
    (await db.get("uploadControl", "primary")) ?? {
      paused: false,
      updatedAt: Date.now(),
    }
  );
}

export async function setUploadControl(paused: boolean) {
  const db = await getDb();
  await db.put(
    "uploadControl",
    { paused, updatedAt: Date.now() },
    "primary",
  );
}

export async function getViewerPrivateKey() {
  const db = await getDb();
  return db.get("keys", "viewer-private");
}

export async function setViewerPrivateKey(value: CryptoKey) {
  const db = await getDb();
  await db.put("keys", value, "viewer-private");
}

export async function clearViewerPrivateKey() {
  const db = await getDb();
  await db.delete("keys", "viewer-private");
}

export async function getStoredSecondaryCredentials() {
  const db = await getDb();
  return db.get("secondarySession", "secondary");
}

export async function setStoredSecondaryCredentials(
  value: StoredSecondaryCredentials,
) {
  const db = await getDb();
  await db.put("secondarySession", value, "secondary");
}

export async function clearStoredSecondaryCredentials() {
  const db = await getDb();
  await db.delete("secondarySession", "secondary");
}

export async function getStoredShareKey(token: string) {
  const db = await getDb();
  return db.get("shareKeys", token);
}

export async function setStoredShareKey(token: string, value: StoredShareKey) {
  const db = await getDb();
  await db.put("shareKeys", value, token);
}

export async function deleteStoredShareKey(token: string) {
  const db = await getDb();
  await db.delete("shareKeys", token);
}

export async function getSignedInMaster() {
  const db = await getDb();
  return db.get("masterUser", "current");
}

export async function setSignedInMaster(value: StoredMasterUser) {
  const db = await getDb();
  await db.put("masterUser", value, "current");
}

export async function clearSignedInMaster() {
  const db = await getDb();
  await db.delete("masterUser", "current");
}

export async function getMasterTelegramCredentials(email: string) {
  const db = await getDb();
  return db.get("masterTelegram", email);
}

export async function setMasterTelegramCredentials(
  email: string,
  value: StoredCredentials,
) {
  const db = await getDb();
  await db.put("masterTelegram", { ...value, masterEmail: email }, email);
}

export async function getTelegramDraft(email: string) {
  const db = await getDb();
  return db.get("telegramDraft", email);
}

export async function setTelegramDraft(value: StoredTelegramDraft) {
  const db = await getDb();
  await db.put("telegramDraft", value, value.masterEmail);
}

export async function clearAllLocalState() {
  const db = await getDb();
  await Promise.all([
    db.delete("session", "telegram"),
    db.delete("vault", "primary"),
    db.delete("keys", "session-wrap"),
    db.delete("secondarySession", "secondary"),
  ]);
}
