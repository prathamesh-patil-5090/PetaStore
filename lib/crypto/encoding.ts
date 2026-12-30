const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export type Bytes = Uint8Array<ArrayBuffer>;

export function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto API is unavailable in this environment.");
  }
  return subtle;
}

export function toCryptoBytes(bytes: Uint8Array): Bytes {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes as Bytes;
  }

  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

export function randomBytes(length: number): Bytes {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function utf8Encode(value: string): Bytes {
  return toCryptoBytes(textEncoder.encode(value));
}

export function utf8Decode(value: BufferSource): string {
  return textDecoder.decode(value);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Bytes {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(value: string): Bytes {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (padded.length % 4)) % 4;
  return base64ToBytes(padded + "=".repeat(padLength));
}

export function concatBytes(...parts: Uint8Array[]): Bytes {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

export function arrayBufferToBytes(buffer: ArrayBuffer): Bytes {
  return toCryptoBytes(new Uint8Array(buffer));
}

export type AesGcmBlob = {
  iv: string;
  ciphertext: string;
};

export function serializeAesGcmBlob(blob: AesGcmBlob): string {
  return JSON.stringify(blob);
}

export function parseAesGcmBlob(value: string): AesGcmBlob {
  const parsed = JSON.parse(value) as AesGcmBlob;
  if (!parsed?.iv || !parsed?.ciphertext) {
    throw new Error("Invalid AES-GCM payload.");
  }
  return parsed;
}
