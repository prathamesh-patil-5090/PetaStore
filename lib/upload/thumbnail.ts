import {
  THUMBNAIL_MAX_EDGE,
  THUMBNAIL_TARGET_BYTES,
} from "@/lib/upload/constants";

export type PreparedThumbnail = {
  blob: Blob;
  width: number;
  height: number;
  dHash: string;
};

function canvasToWebp(
  canvas: OffscreenCanvas,
  quality: number,
): Promise<Blob> {
  return canvas.convertToBlob({ type: "image/webp", quality });
}

async function blobToImageBitmap(source: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(source);
  } catch {
    return null;
  }
}

function grayscale(data: Uint8ClampedArray, index: number) {
  const offset = index * 4;
  return data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114;
}

export async function computeDHashFromBitmap(bitmap: ImageBitmap): Promise<string> {
  const canvas = new OffscreenCanvas(9, 8);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("OffscreenCanvas 2D context is unavailable.");
  }

  ctx.drawImage(bitmap, 0, 0, 9, 8);
  const { data } = ctx.getImageData(0, 0, 9, 8);
  let hex = "";
  let nibble = 0;
  let bitCount = 0;

  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      const left = grayscale(data, y * 9 + x);
      const right = grayscale(data, y * 9 + x + 1);
      nibble = (nibble << 1) | (left > right ? 1 : 0);
      bitCount += 1;
      if (bitCount === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bitCount = 0;
      }
    }
  }

  return hex.padStart(16, "0");
}

async function encodeWebpUnderTarget(canvas: OffscreenCanvas): Promise<Blob> {
  let low = 0.2;
  let high = 0.92;
  let best = await canvasToWebp(canvas, 0.72);

  if (best.size <= THUMBNAIL_TARGET_BYTES) {
    return best;
  }

  for (let i = 0; i < 7; i += 1) {
    const quality = (low + high) / 2;
    const candidate = await canvasToWebp(canvas, quality);
    if (candidate.size > THUMBNAIL_TARGET_BYTES) {
      high = quality;
    } else {
      low = quality;
      best = candidate;
    }
  }

  if (best.size <= THUMBNAIL_TARGET_BYTES) {
    return best;
  }

  const fallback = await canvasToWebp(canvas, 0.18);
  return fallback.size < best.size ? fallback : best;
}

export async function prepareThumbnail(file: Blob): Promise<PreparedThumbnail | null> {
  const bitmap = await blobToImageBitmap(file);
  if (!bitmap) {
    return null;
  }

  try {
    const scale = Math.min(
      1,
      THUMBNAIL_MAX_EDGE / Math.max(bitmap.width, bitmap.height),
    );
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("OffscreenCanvas 2D context is unavailable.");
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await encodeWebpUnderTarget(canvas);
    const dHash = await computeDHashFromBitmap(bitmap);
    return { blob, width, height, dHash };
  } finally {
    bitmap.close();
  }
}
