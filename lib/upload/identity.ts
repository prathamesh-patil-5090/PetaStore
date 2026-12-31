import {
  getStoredIdentity,
  getVaultMasterKey,
  setStoredIdentity,
  setVaultMasterKey,
} from "@/lib/db";
import {
  bytesToBase64,
  encryptWithMasterKey,
  exportMasterKey,
  generateMasterKey,
  generateSalt,
  serializeAesGcmBlob,
} from "@/lib/crypto";
import { createEncryptedUserKeyPair } from "@/lib/crypto/sharing";
import type { StoredVaultIdentity } from "@/lib/upload/types";
import type { GramJsClient } from "@/lib/telegram/gramjs";

async function postUser(identity: Omit<StoredVaultIdentity, "userId" | "updatedAt">) {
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

export async function ensureVaultIdentity(
  client: GramJsClient,
): Promise<{ identity: StoredVaultIdentity; masterKey: CryptoKey }> {
  const me = await client.getMe();
  const telegramUserId = String(me.id);

  let masterKey = await getVaultMasterKey();
  let identity = await getStoredIdentity();

  if (!masterKey) {
    masterKey = await generateMasterKey();
    await setVaultMasterKey(masterKey);
  }

  if (!identity || identity.telegramUserId !== telegramUserId) {
    const salt = bytesToBase64(generateSalt());
    const keyPair = await createEncryptedUserKeyPair(masterKey);
    const encryptedMasterKey = serializeAesGcmBlob(
      await encryptWithMasterKey(masterKey, await exportMasterKey(masterKey)),
    );
    identity = {
      telegramUserId,
      encryptedMasterKey,
      salt,
      publicKey: keyPair.publicKey,
      encryptedPrivateKey: keyPair.encryptedPrivateKey,
      userId: "",
      updatedAt: Date.now(),
    };
  }

  const userId = await postUser({
    telegramUserId: identity.telegramUserId,
    encryptedMasterKey: identity.encryptedMasterKey,
    salt: identity.salt,
    publicKey: identity.publicKey,
    encryptedPrivateKey: identity.encryptedPrivateKey,
  });
  identity = { ...identity, userId, updatedAt: Date.now() };
  await setStoredIdentity(identity);

  return { identity, masterKey };
}

export async function loadVaultMasterKey() {
  const masterKey = await getVaultMasterKey();
  if (!masterKey) {
    throw new Error("Vault master key is missing. Reconnect Telegram first.");
  }
  return masterKey;
}
