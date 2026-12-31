import {
  arrayBufferToBytes,
  getSubtle,
  toCryptoBytes,
  type Bytes,
} from "@/lib/crypto/encoding";
import { generateIv } from "@/lib/crypto/media";

export const ENCRYPTION_VERSION_V1 = 1;
export const ENCRYPTION_VERSION_V2 = 2;
export const FRAME_PLAINTEXT_BYTES = 1_048_576;
export const FRAME_IV_BYTES = 12;
export const FRAME_TAG_BYTES = 16;
export const FRAME_OVERHEAD_BYTES = FRAME_IV_BYTES + FRAME_TAG_BYTES;
export const FRAME_ENCRYPTED_BYTES =
  FRAME_IV_BYTES + FRAME_PLAINTEXT_BYTES + FRAME_TAG_BYTES;
export const TELEGRAM_DOWNLOAD_ALIGN = 4096;

export function encryptedFrameSize(plainSize: number) {
  return FRAME_IV_BYTES + plainSize + FRAME_TAG_BYTES;
}

export function framedEncryptedSize(
  plainSize: number,
  blockSize = FRAME_PLAINTEXT_BYTES,
) {
  if (plainSize <= 0) {
    return 0;
  }
  const fullFrames = Math.floor(plainSize / blockSize);
  const remainder = plainSize % blockSize;
  return (
    fullFrames * encryptedFrameSize(blockSize) +
    (remainder > 0 ? encryptedFrameSize(remainder) : 0)
  );
}

export function framedPlainSize(
  encryptedSize: number,
  blockSize = FRAME_PLAINTEXT_BYTES,
) {
  if (encryptedSize <= 0) {
    return 0;
  }
  const fullEncrypted = encryptedFrameSize(blockSize);
  const fullFrames = Math.floor(encryptedSize / fullEncrypted);
  const remainder = encryptedSize % fullEncrypted;
  if (remainder === 0) {
    return fullFrames * blockSize;
  }
  if (remainder < FRAME_OVERHEAD_BYTES) {
    throw new Error("Encrypted frame is truncated.");
  }
  return fullFrames * blockSize + (remainder - FRAME_OVERHEAD_BYTES);
}

export function framePlainLength(
  frameIndex: number,
  plainSize: number,
  blockSize = FRAME_PLAINTEXT_BYTES,
) {
  const start = frameIndex * blockSize;
  return Math.max(0, Math.min(blockSize, plainSize - start));
}

export function frameEncryptedOffset(
  frameIndex: number,
  blockSize = FRAME_PLAINTEXT_BYTES,
) {
  return frameIndex * encryptedFrameSize(blockSize);
}

export async function encryptFramedBlob(
  fek: CryptoKey,
  blob: Blob,
  blockSize = FRAME_PLAINTEXT_BYTES,
): Promise<Blob> {
  const parts: BlobPart[] = [];
  for (let offset = 0; offset < blob.size; offset += blockSize) {
    const plain = arrayBufferToBytes(
      await blob.slice(offset, offset + blockSize).arrayBuffer(),
    );
    const iv = generateIv();
    const ciphertext = arrayBufferToBytes(
      await getSubtle().encrypt(
        { name: "AES-GCM", iv: toCryptoBytes(iv) },
        fek,
        toCryptoBytes(plain),
      ),
    );
    const frame = new Uint8Array(new ArrayBuffer(iv.byteLength + ciphertext.byteLength));
    frame.set(iv, 0);
    frame.set(ciphertext, iv.byteLength);
    parts.push(frame);
  }
  return new Blob(parts, { type: "application/octet-stream" });
}

export async function decryptFramedFrame(
  fek: CryptoKey,
  frame: Uint8Array,
): Promise<Bytes> {
  if (frame.byteLength < FRAME_OVERHEAD_BYTES) {
    throw new Error("Encrypted frame is truncated.");
  }
  const iv = frame.subarray(0, FRAME_IV_BYTES);
  const ciphertext = frame.subarray(FRAME_IV_BYTES);
  const plaintext = await getSubtle().decrypt(
    { name: "AES-GCM", iv: toCryptoBytes(iv) },
    fek,
    toCryptoBytes(ciphertext),
  );
  return arrayBufferToBytes(plaintext);
}

export async function decryptFramedBlob(
  fek: CryptoKey,
  blob: Blob,
  blockSize = FRAME_PLAINTEXT_BYTES,
  onFrame?: (plain: Uint8Array) => void,
): Promise<Uint8Array> {
  const encrypted = arrayBufferToBytes(await blob.arrayBuffer());
  const plainSize = framedPlainSize(encrypted.byteLength, blockSize);
  const output = new Uint8Array(plainSize);
  let encryptedOffset = 0;
  let plainOffset = 0;
  let frameIndex = 0;

  const frames: Array<{ encryptedOffset: number; frameLength: number; plainOffset: number }> =
    [];
  while (encryptedOffset < encrypted.byteLength) {
    const plainLength = framePlainLength(frameIndex, plainSize, blockSize);
    const frameLength = encryptedFrameSize(plainLength);
    frames.push({ encryptedOffset, frameLength, plainOffset });
    encryptedOffset += frameLength;
    plainOffset += plainLength;
    frameIndex += 1;
  }

  const workers = 6;
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < frames.length) {
      const index = nextIndex;
      nextIndex += 1;
      const frameInfo = frames[index];
      if (!frameInfo) {
        return;
      }
      const frame = encrypted.subarray(
        frameInfo.encryptedOffset,
        frameInfo.encryptedOffset + frameInfo.frameLength,
      );
      const plain = await decryptFramedFrame(fek, frame);
      output.set(plain, frameInfo.plainOffset);
      onFrame?.(plain);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(workers, Math.max(1, frames.length)) }, () =>
      worker(),
    ),
  );

  return output;
}

export function mediaMimeType(mimeType: string | null | undefined, filename?: string) {
  if (mimeType && mimeType !== "application/octet-stream") {
    return mimeType;
  }
  const name = (filename ?? "").toLowerCase();
  if (name.endsWith(".mp4") || name.endsWith(".m4v")) {
    return "video/mp4";
  }
  if (name.endsWith(".webm")) {
    return "video/webm";
  }
  if (name.endsWith(".mov")) {
    return "video/quicktime";
  }
  if (name.endsWith(".mkv")) {
    return "video/x-matroska";
  }
  if (name.endsWith(".png")) {
    return "image/png";
  }
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (name.endsWith(".webp")) {
    return "image/webp";
  }
  if (name.endsWith(".gif")) {
    return "image/gif";
  }
  return mimeType || "application/octet-stream";
}
