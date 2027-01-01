import {
  clearStoredIdentity,
  clearVaultMasterKey,
  getStoredIdentity,
  getVaultMasterKey,
  setStoredIdentity,
  setVaultMasterKey,
} from "@/lib/db";
import {
  base64ToBytes,
  bytesToBase64,
  decryptUserPrivateKey,
  deriveMasterKey,
  generateMasterKey,
  generateSalt,
  unwrapMasterKey,
  wrapMasterKey,
} from "@/lib/crypto";
import { createEncryptedUserKeyPair } from "@/lib/crypto/sharing";
import type { StoredVaultIdentity } from "@/lib/upload/types";
import type { GramJsClient } from "@/lib/telegram/gramjs";

export const KEY_WRAP_PASSPHRASE = 2;
export const MIN_VAULT_PASSPHRASE_LENGTH = 8;

export type RemoteVaultIdentity = {
  id: string;
  telegramUserId: string;
  encryptedMasterKey: string;
  salt: string;
  publicKey: string;
  encryptedPrivateKey: string;
  keyWrapVersion: number;
};

export type VaultIdentityReady = {
  status: "ready";
  identity: StoredVaultIdentity;
  masterKey: CryptoKey;
};

export type VaultIdentityGate =
  | VaultIdentityReady
  | { status: "setup-passphrase"; telegramUserId: string }
  | { status: "unlock-passphrase"; telegramUserId: string; remote: RemoteVaultIdentity };

async function fetchRemoteIdentity(
  telegramUserId: string,
): Promise<RemoteVaultIdentity | null> {
  const response = await fetch(
    `/api/users?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  if (response.status === 404) {
    return null;
  }

  const payload = (await response.json()) as RemoteVaultIdentity & {
    error?: string;
  };
  if (!response.ok || !payload.id) {
    throw new Error(payload.error ?? "Could not load vault identity.");
  }
  return payload;
}

async function postUser(
  identity: Omit<StoredVaultIdentity, "userId" | "updatedAt">,
) {
  const response = await fetch("/api/users", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(identity),
  });

  const payload = (await response.json()) as { id?: string; error?: string };
  if (!response.ok || !payload.id) {
    throw new Error(payload.error ?? "Could not save vault identity.");
  }
  return payload.id;
}

function toStoredIdentity(remote: RemoteVaultIdentity): StoredVaultIdentity {
  return {
    userId: remote.id,
    telegramUserId: remote.telegramUserId ?? "",
    encryptedMasterKey: remote.encryptedMasterKey,
    salt: remote.salt,
    publicKey: remote.publicKey,
    encryptedPrivateKey: remote.encryptedPrivateKey,
    keyWrapVersion: remote.keyWrapVersion,
    updatedAt: Date.now(),
  };
}

async function persistReadyIdentity(
  identity: StoredVaultIdentity,
  masterKey: CryptoKey,
): Promise<VaultIdentityReady> {
  await setVaultMasterKey(masterKey);
  await setStoredIdentity(identity);
  return { status: "ready", identity, masterKey };
}

async function localKeyMatchesRemote(
  masterKey: CryptoKey,
  remote: RemoteVaultIdentity,
) {
  try {
    await decryptUserPrivateKey(remote.encryptedPrivateKey, masterKey);
    return true;
  } catch {
    return false;
  }
}

async function resetLocalVaultKeys() {
  await clearVaultMasterKey();
  await clearStoredIdentity();
}

async function wrapIdentityWithPassphrase(
  masterKey: CryptoKey,
  telegramUserId: string,
  passphrase: string,
): Promise<Omit<StoredVaultIdentity, "userId" | "updatedAt">> {
  const salt = generateSalt();
  const wrappingKey = await deriveMasterKey(passphrase, salt);
  const encryptedMasterKey = await wrapMasterKey(masterKey, wrappingKey);
  const keyPair = await createEncryptedUserKeyPair(masterKey);

  return {
    telegramUserId,
    encryptedMasterKey,
    salt: bytesToBase64(salt),
    publicKey: keyPair.publicKey,
    encryptedPrivateKey: keyPair.encryptedPrivateKey,
    keyWrapVersion: KEY_WRAP_PASSPHRASE,
  };
}

export async function ensureVaultIdentity(
  client: GramJsClient,
): Promise<VaultIdentityGate> {
  const me = await client.getMe();
  const telegramUserId = String(me.id);
  const remote = await fetchRemoteIdentity(telegramUserId);

  if (remote?.keyWrapVersion === KEY_WRAP_PASSPHRASE) {
    const masterKey = await getVaultMasterKey();
    const identity = await getStoredIdentity();
    if (
      masterKey &&
      identity?.telegramUserId === telegramUserId &&
      identity.publicKey === remote.publicKey &&
      (await localKeyMatchesRemote(masterKey, remote))
    ) {
      return persistReadyIdentity(toStoredIdentity(remote), masterKey);
    }

    await resetLocalVaultKeys();
    return { status: "unlock-passphrase", telegramUserId, remote };
  }

  await resetLocalVaultKeys();
  const generated = await generateMasterKey();
  await setVaultMasterKey(generated);
  return { status: "setup-passphrase", telegramUserId };
}

export async function completeVaultPassphraseSetup(
  client: GramJsClient,
  passphrase: string,
): Promise<VaultIdentityReady> {
  if (passphrase.trim().length < MIN_VAULT_PASSPHRASE_LENGTH) {
    throw new Error(
      `Use a vault passphrase with at least ${MIN_VAULT_PASSPHRASE_LENGTH} characters.`,
    );
  }

  const me = await client.getMe();
  const telegramUserId = String(me.id);
  const remote = await fetchRemoteIdentity(telegramUserId);
  if (remote?.keyWrapVersion === KEY_WRAP_PASSPHRASE) {
    throw new Error("This vault already has a passphrase. Unlock it instead.");
  }

  const masterKey = await getVaultMasterKey();
  if (!masterKey) {
    throw new Error("Vault master key is missing. Reconnect Telegram first.");
  }

  const wrapped = await wrapIdentityWithPassphrase(
    masterKey,
    telegramUserId,
    passphrase,
  );
  const userId = await postUser(wrapped);
  return persistReadyIdentity(
    { ...wrapped, userId, updatedAt: Date.now() },
    masterKey,
  );
}

export async function unlockVaultIdentityWithPassphrase(
  telegramUserId: string,
  passphrase: string,
): Promise<VaultIdentityReady> {
  const remote = await fetchRemoteIdentity(telegramUserId);
  if (!remote || remote.keyWrapVersion !== KEY_WRAP_PASSPHRASE) {
    throw new Error("This vault is not ready for passphrase unlock yet.");
  }

  try {
    const wrappingKey = await deriveMasterKey(
      passphrase,
      base64ToBytes(remote.salt),
    );
    const masterKey = await unwrapMasterKey(
      remote.encryptedMasterKey,
      wrappingKey,
    );
    await decryptUserPrivateKey(remote.encryptedPrivateKey, masterKey);
    return persistReadyIdentity(toStoredIdentity(remote), masterKey);
  } catch {
    throw new Error("That vault passphrase is incorrect.");
  }
}

export async function unlockVaultWithPassphrase(
  client: GramJsClient,
  passphrase: string,
): Promise<VaultIdentityReady> {
  const me = await client.getMe();
  return unlockVaultIdentityWithPassphrase(String(me.id), passphrase);
}

export async function loadVaultMasterKey() {
  const masterKey = await getVaultMasterKey();
  if (!masterKey) {
    throw new Error("Vault master key is missing. Reconnect Telegram first.");
  }
  return masterKey;
}
