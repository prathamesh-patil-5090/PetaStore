import {
  arrayBufferToBytes,
  base64ToBytes,
  bytesToBase64,
  getSubtle,
  randomBytes,
  toCryptoBytes,
  type Bytes,
} from "@/lib/crypto/encoding";
import { AES_GCM_IV_BYTES, AES_KEY_BITS } from "@/lib/crypto/master-key";

export type EncryptedBytes = {
  iv: Bytes;
  ciphertext: Bytes;
};

export async function generateFileEncryptionKey(): Promise<CryptoKey> {
  return getSubtle().generateKey(
    { name: "AES-GCM", length: AES_KEY_BITS },
    true,
    ["encrypt", "decrypt"],
  );
}

export async function importFileEncryptionKey(
  rawKey: Uint8Array,
): Promise<CryptoKey> {
  return getSubtle().importKey(
    "raw",
    toCryptoBytes(rawKey),
    { name: "AES-GCM", length: AES_KEY_BITS },
    true,
    ["encrypt", "decrypt"],
  );
}

export async function exportFileEncryptionKey(fek: CryptoKey): Promise<Bytes> {
  return arrayBufferToBytes(await getSubtle().exportKey("raw", fek));
}

export function generateIv(): Bytes {
  return randomBytes(AES_GCM_IV_BYTES);
}

export async function encryptBytes(
  fek: CryptoKey,
  plaintext: Uint8Array,
  iv: Uint8Array = generateIv(),
): Promise<EncryptedBytes> {
  const ivBytes = toCryptoBytes(iv);
  const ciphertext = await getSubtle().encrypt(
    { name: "AES-GCM", iv: ivBytes },
    fek,
    toCryptoBytes(plaintext),
  );

  return {
    iv: ivBytes,
    ciphertext: arrayBufferToBytes(ciphertext),
  };
}

export async function decryptBytes(
  fek: CryptoKey,
  payload: { iv: Uint8Array; ciphertext: Uint8Array },
): Promise<Bytes> {
  const plaintext = await getSubtle().decrypt(
    { name: "AES-GCM", iv: toCryptoBytes(payload.iv) },
    fek,
    toCryptoBytes(payload.ciphertext),
  );
  return arrayBufferToBytes(plaintext);
}

export async function encryptBlob(
  fek: CryptoKey,
  blob: Blob,
  iv = generateIv(),
): Promise<EncryptedBytes> {
  const plaintext = arrayBufferToBytes(await blob.arrayBuffer());
  return encryptBytes(fek, plaintext, iv);
}

export async function wrapFekWithMasterKey(
  fek: CryptoKey,
  masterKey: CryptoKey,
): Promise<string> {
  const iv = generateIv();
  const wrapped = await getSubtle().wrapKey("raw", fek, masterKey, {
    name: "AES-GCM",
    iv,
  });

  return JSON.stringify({
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(arrayBufferToBytes(wrapped)),
  });
}

export async function unwrapFekWithMasterKey(
  wrappedFek: string,
  masterKey: CryptoKey,
): Promise<CryptoKey> {
  const payload = JSON.parse(wrappedFek) as { iv: string; ciphertext: string };
  return getSubtle().unwrapKey(
    "raw",
    base64ToBytes(payload.ciphertext),
    masterKey,
    { name: "AES-GCM", iv: base64ToBytes(payload.iv) },
    { name: "AES-GCM", length: AES_KEY_BITS },
    true,
    ["encrypt", "decrypt"],
  );
}

export function ivToBase64(iv: Uint8Array): string {
  return bytesToBase64(iv);
}

export function ivFromBase64(iv: string): Bytes {
  return base64ToBytes(iv);
}
