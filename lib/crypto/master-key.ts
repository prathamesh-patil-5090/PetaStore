import {
  arrayBufferToBytes,
  base64ToBytes,
  bytesToBase64,
  getSubtle,
  parseAesGcmBlob,
  randomBytes,
  serializeAesGcmBlob,
  toCryptoBytes,
  utf8Encode,
  type AesGcmBlob,
  type Bytes,
} from "@/lib/crypto/encoding";

export const PBKDF2_ITERATIONS = 600_000;
export const MASTER_KEY_SALT_BYTES = 16;
export const AES_GCM_IV_BYTES = 12;
export const AES_KEY_BITS = 256;

export function generateSalt(length = MASTER_KEY_SALT_BYTES): Bytes {
  return randomBytes(length);
}

export async function deriveMasterKey(
  passphrase: string,
  salt: Uint8Array,
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const baseKey = await subtle.importKey(
    "raw",
    utf8Encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  return subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: toCryptoBytes(salt),
      iterations: PBKDF2_ITERATIONS,
    },
    baseKey,
    { name: "AES-GCM", length: AES_KEY_BITS },
    false,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

export async function generateMasterKey(): Promise<CryptoKey> {
  return getSubtle().generateKey(
    { name: "AES-GCM", length: AES_KEY_BITS },
    true,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

export async function importMasterKey(rawKey: Uint8Array): Promise<CryptoKey> {
  return getSubtle().importKey(
    "raw",
    toCryptoBytes(rawKey),
    { name: "AES-GCM", length: AES_KEY_BITS },
    true,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

export async function exportMasterKey(masterKey: CryptoKey): Promise<Bytes> {
  return arrayBufferToBytes(await getSubtle().exportKey("raw", masterKey));
}

export async function wrapMasterKey(
  masterKey: CryptoKey,
  wrappingKey: CryptoKey,
): Promise<string> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const wrapped = await getSubtle().wrapKey("raw", masterKey, wrappingKey, {
    name: "AES-GCM",
    iv,
  });

  return serializeAesGcmBlob({
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(arrayBufferToBytes(wrapped)),
  });
}

export async function unwrapMasterKey(
  encryptedMasterKey: string,
  wrappingKey: CryptoKey,
): Promise<CryptoKey> {
  const payload = parseAesGcmBlob(encryptedMasterKey);
  return getSubtle().unwrapKey(
    "raw",
    base64ToBytes(payload.ciphertext),
    wrappingKey,
    { name: "AES-GCM", iv: base64ToBytes(payload.iv) },
    { name: "AES-GCM", length: AES_KEY_BITS },
    true,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

export async function encryptWithMasterKey(
  masterKey: CryptoKey,
  plaintext: Uint8Array,
): Promise<AesGcmBlob> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const ciphertext = await getSubtle().encrypt(
    { name: "AES-GCM", iv },
    masterKey,
    toCryptoBytes(plaintext),
  );

  return {
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(arrayBufferToBytes(ciphertext)),
  };
}

export async function decryptWithMasterKey(
  masterKey: CryptoKey,
  payload: AesGcmBlob,
): Promise<Bytes> {
  const plaintext = await getSubtle().decrypt(
    { name: "AES-GCM", iv: base64ToBytes(payload.iv) },
    masterKey,
    base64ToBytes(payload.ciphertext),
  );
  return arrayBufferToBytes(plaintext);
}
