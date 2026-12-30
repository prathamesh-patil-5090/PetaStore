import {
  getWrapKey,
  setWrapKey,
  type EncryptedBlob,
} from "@/lib/db";

async function getOrCreateWrapKey() {
  const existing = await getWrapKey();
  if (existing) {
    return existing;
  }

  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  await setWrapKey(key);
  return key;
}

export async function encryptSecret(plainText: string): Promise<EncryptedBlob> {
  const key = await getOrCreateWrapKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plainText);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoded,
  );

  return {
    iv: Array.from(iv),
    ciphertext: Array.from(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptSecret(payload: EncryptedBlob): Promise<string> {
  const key = await getWrapKey();
  if (!key) {
    throw new Error("Missing local session wrapping key.");
  }

  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: Uint8Array.from(payload.iv) },
    key,
    Uint8Array.from(payload.ciphertext),
  );

  return new TextDecoder().decode(plainBuffer);
}
