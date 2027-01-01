import {
  base64ToBytes,
  bytesToBase64,
  parseAesGcmBlob,
  serializeAesGcmBlob,
  utf8Decode,
  utf8Encode,
} from "@/lib/crypto/encoding";
import { decryptBytes, encryptBytes } from "@/lib/crypto/media";

const FILENAME_PREFIX = "enc:v1:";

export function isEncryptedFilename(filename: string) {
  return filename.startsWith(FILENAME_PREFIX);
}

export async function encryptMediaFilename(
  filename: string,
  fek: CryptoKey,
): Promise<string> {
  const encrypted = await encryptBytes(fek, utf8Encode(filename));
  return `${FILENAME_PREFIX}${serializeAesGcmBlob({
    iv: bytesToBase64(encrypted.iv),
    ciphertext: bytesToBase64(encrypted.ciphertext),
  })}`;
}

export async function decryptMediaFilename(
  stored: string,
  fek: CryptoKey,
): Promise<string> {
  if (!isEncryptedFilename(stored)) {
    return stored;
  }
  const blob = parseAesGcmBlob(stored.slice(FILENAME_PREFIX.length));
  const plaintext = await decryptBytes(fek, {
    iv: base64ToBytes(blob.iv),
    ciphertext: base64ToBytes(blob.ciphertext),
  });
  return utf8Decode(plaintext);
}
