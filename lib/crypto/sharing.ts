import {
  arrayBufferToBytes,
  base64ToBytes,
  base64UrlToBytes,
  bytesToBase64,
  bytesToBase64Url,
  getSubtle,
  parseAesGcmBlob,
  serializeAesGcmBlob,
  toCryptoBytes,
  type Bytes,
} from "@/lib/crypto/encoding";
import {
  decryptWithMasterKey,
  encryptWithMasterKey,
} from "@/lib/crypto/master-key";
import {
  exportFileEncryptionKey,
  generateIv,
  importFileEncryptionKey,
} from "@/lib/crypto/media";

const RSA_MODULUS_BITS = 2048;

export type UserKeyPairRecord = {
  publicKey: string;
  encryptedPrivateKey: string;
};

export async function generateUserKeyPair(): Promise<CryptoKeyPair> {
  return getSubtle().generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: RSA_MODULUS_BITS,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

export async function exportPublicKey(publicKey: CryptoKey): Promise<string> {
  const spki = await getSubtle().exportKey("spki", publicKey);
  return bytesToBase64(new Uint8Array(spki));
}

export async function importPublicKey(publicKey: string): Promise<CryptoKey> {
  return getSubtle().importKey(
    "spki",
    base64ToBytes(publicKey),
    { name: "RSA-OAEP", hash: "SHA-256" },
    true,
    ["encrypt", "wrapKey"],
  );
}

export async function exportPrivateKey(privateKey: CryptoKey): Promise<Bytes> {
  return arrayBufferToBytes(await getSubtle().exportKey("pkcs8", privateKey));
}

export async function importPrivateKey(
  privateKey: Uint8Array,
): Promise<CryptoKey> {
  return getSubtle().importKey(
    "pkcs8",
    toCryptoBytes(privateKey),
    { name: "RSA-OAEP", hash: "SHA-256" },
    true,
    ["decrypt", "unwrapKey"],
  );
}

export async function createEncryptedUserKeyPair(
  masterKey: CryptoKey,
): Promise<UserKeyPairRecord> {
  const keyPair = await generateUserKeyPair();
  const publicKey = await exportPublicKey(keyPair.publicKey);
  const privateKey = await exportPrivateKey(keyPair.privateKey);
  const encryptedPrivateKey = serializeAesGcmBlob(
    await encryptWithMasterKey(masterKey, privateKey),
  );

  return { publicKey, encryptedPrivateKey };
}

export async function decryptUserPrivateKey(
  encryptedPrivateKey: string,
  masterKey: CryptoKey,
): Promise<CryptoKey> {
  const pkcs8 = await decryptWithMasterKey(
    masterKey,
    parseAesGcmBlob(encryptedPrivateKey),
  );
  return importPrivateKey(pkcs8);
}

export type HybridWrappedPayload = {
  wrappedKey: string;
  blob: string;
};

export async function wrapBytesForRecipient(
  plaintext: Uint8Array,
  recipientPublicKey: CryptoKey | string,
): Promise<string> {
  const publicKey =
    typeof recipientPublicKey === "string"
      ? await importPublicKey(recipientPublicKey)
      : recipientPublicKey;
  const contentKey = await getSubtle().generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const iv = generateIv();
  const ciphertext = await getSubtle().encrypt(
    { name: "AES-GCM", iv },
    contentKey,
    toCryptoBytes(plaintext),
  );
  const wrappedKey = await getSubtle().wrapKey("raw", contentKey, publicKey, {
    name: "RSA-OAEP",
  });

  return JSON.stringify({
    wrappedKey: bytesToBase64(arrayBufferToBytes(wrappedKey)),
    blob: serializeAesGcmBlob({
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(arrayBufferToBytes(ciphertext)),
    }),
  } satisfies HybridWrappedPayload);
}

export async function unwrapBytesFromGrant(
  wrappedPayload: string,
  privateKey: CryptoKey,
): Promise<Bytes> {
  const parsed = JSON.parse(wrappedPayload) as HybridWrappedPayload;
  if (!parsed?.wrappedKey || !parsed.blob) {
    throw new Error("Wrapped payload is invalid.");
  }

  const contentKey = await getSubtle().unwrapKey(
    "raw",
    base64ToBytes(parsed.wrappedKey),
    privateKey,
    { name: "RSA-OAEP" },
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const blob = parseAesGcmBlob(parsed.blob);
  const plaintext = await getSubtle().decrypt(
    { name: "AES-GCM", iv: base64ToBytes(blob.iv) },
    contentKey,
    base64ToBytes(blob.ciphertext),
  );
  return arrayBufferToBytes(plaintext);
}

export async function wrapFekForRecipient(
  fek: CryptoKey,
  recipientPublicKey: CryptoKey | string,
): Promise<string> {
  const publicKey =
    typeof recipientPublicKey === "string"
      ? await importPublicKey(recipientPublicKey)
      : recipientPublicKey;

  const wrapped = await getSubtle().wrapKey("raw", fek, publicKey, {
    name: "RSA-OAEP",
  });
  return bytesToBase64(arrayBufferToBytes(wrapped));
}

export async function unwrapFekFromGrant(
  wrappedFek: string,
  privateKey: CryptoKey,
): Promise<CryptoKey> {
  return getSubtle().unwrapKey(
    "raw",
    base64ToBytes(wrappedFek),
    privateKey,
    { name: "RSA-OAEP" },
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
}

export async function generateShareKey(): Promise<CryptoKey> {
  return getSubtle().generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

export async function exportShareKey(shareKey: CryptoKey): Promise<string> {
  const raw = arrayBufferToBytes(await getSubtle().exportKey("raw", shareKey));
  return bytesToBase64Url(raw);
}

export async function importShareKey(encodedKey: string): Promise<CryptoKey> {
  return getSubtle().importKey(
    "raw",
    base64UrlToBytes(encodedKey),
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
  );
}

export async function wrapFekWithShareKey(
  fek: CryptoKey,
  shareKey: CryptoKey,
): Promise<string> {
  const iv = generateIv();
  const wrapped = await getSubtle().wrapKey("raw", fek, shareKey, {
    name: "AES-GCM",
    iv,
  });

  return serializeAesGcmBlob({
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(arrayBufferToBytes(wrapped)),
  });
}

export async function unwrapFekWithShareKey(
  wrappedFek: string,
  shareKey: CryptoKey,
): Promise<CryptoKey> {
  const payload = parseAesGcmBlob(wrappedFek);
  return getSubtle().unwrapKey(
    "raw",
    base64ToBytes(payload.ciphertext),
    shareKey,
    { name: "AES-GCM", iv: base64ToBytes(payload.iv) },
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
}

export function buildShareFragment(encodedKey: string): string {
  return `#key=${encodedKey}`;
}

export function readShareKeyFromFragment(fragment: string): string | null {
  const hash = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  const params = new URLSearchParams(hash);
  return params.get("key");
}

export async function wrapFekBytesForShare(
  rawFek: Uint8Array,
  shareKey: CryptoKey,
): Promise<string> {
  const fek = await importFileEncryptionKey(rawFek);
  return wrapFekWithShareKey(fek, shareKey);
}

export async function unwrapFekBytesFromShare(
  wrappedFek: string,
  shareKey: CryptoKey,
): Promise<Bytes> {
  const fek = await unwrapFekWithShareKey(wrappedFek, shareKey);
  return exportFileEncryptionKey(fek);
}
