import { encryptBlob, ivFromBase64, ivToBase64 } from "@/lib/crypto/media";
import type { Bytes } from "@/lib/crypto/encoding";
import { readMediaExif, type MediaExif } from "@/lib/media/exif";
import { WORKER_ENCRYPT_MAX_BYTES } from "@/lib/upload/constants";
import { prepareThumbnail } from "@/lib/upload/thumbnail";

type PrepareResult = {
  exif: MediaExif | null;
  dHash: string | null;
  previewBlob: Blob | null;
};

type EncryptResult = {
  iv: Bytes;
  ciphertext: Bytes;
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

let worker: Worker | null = null;
let workerFailed = false;
const pending = new Map<string, Pending>();

function failWorker(error: Error) {
  workerFailed = true;
  for (const entry of pending.values()) {
    entry.reject(error);
  }
  pending.clear();
  worker?.terminate();
  worker = null;
}

function ensureCpuWorker() {
  if (workerFailed || typeof Worker === "undefined") {
    return null;
  }
  if (worker) {
    return worker;
  }

  try {
    worker = new Worker(new URL("./upload.worker.ts", import.meta.url), {
      type: "module",
    });
  } catch {
    workerFailed = true;
    return null;
  }

  worker.onmessage = (event: MessageEvent) => {
    const message = event.data as {
      type?: string;
      id?: string;
      error?: string;
      exif?: MediaExif | null;
      dHash?: string | null;
      previewBlob?: Blob | null;
      iv?: Bytes;
      ciphertext?: Bytes;
      encryptedBlob?: Blob;
      plaintext?: Bytes;
    };
    if (message.type === "ready" || !message.id) {
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) {
      return;
    }
    pending.delete(message.id);
    if (message.type === "cpu-error") {
      entry.reject(new Error(message.error ?? "Upload worker failed."));
      return;
    }
    entry.resolve(message);
  };

  worker.onerror = () => {
    failWorker(new Error("Upload worker failed."));
  };

  return worker;
}

function requestWorker<T>(payload: Record<string, unknown>) {
  const instance = ensureCpuWorker();
  if (!instance) {
    return null;
  }

  const id = crypto.randomUUID();
  return new Promise<T>((resolve, reject) => {
    pending.set(id, {
      resolve: (value) => resolve(value as T),
      reject,
    });
    instance.postMessage({ ...payload, id });
  });
}

export async function prepareUploadFile(file: File): Promise<PrepareResult> {
  const workerResult = requestWorker<{
    exif: MediaExif | null;
    dHash: string | null;
    previewBlob: Blob | null;
  }>({ type: "prepare", file });

  if (workerResult) {
    try {
      return await workerResult;
    } catch {
      // Fall back to the main thread if the worker cannot prepare this file.
    }
  }

  const [exif, thumbnail] = await Promise.all([
    readMediaExif(file).catch(() => null),
    prepareThumbnail(file),
  ]);
  return {
    exif,
    dHash: thumbnail?.dHash ?? null,
    previewBlob: thumbnail?.blob ?? null,
  };
}

export async function encryptUploadBlob(
  fek: CryptoKey,
  blob: Blob,
  iv: Bytes,
): Promise<EncryptResult> {
  const workerResult =
    blob.size <= WORKER_ENCRYPT_MAX_BYTES
      ? requestWorker<{ iv: Bytes; ciphertext: Bytes }>({
          type: "encrypt",
          fek,
          blob,
          ivBase64: ivToBase64(iv),
        })
      : null;

  if (workerResult) {
    try {
      return await workerResult;
    } catch {
      // Fall back to the main thread if the worker cannot encrypt this blob.
    }
  }

  return encryptBlob(fek, blob, ivFromBase64(ivToBase64(iv)));
}

export async function encryptUploadBlobFramed(
  fek: CryptoKey,
  blob: Blob,
  blockSize: number,
): Promise<Blob> {
  const workerResult =
    blob.size <= WORKER_ENCRYPT_MAX_BYTES
      ? requestWorker<{ encryptedBlob: Blob }>({
          type: "encrypt-framed",
          fek,
          blob,
          blockSize,
        })
      : null;

  if (workerResult) {
    try {
      const result = await workerResult;
      if (result.encryptedBlob) {
        return result.encryptedBlob;
      }
    } catch {
      // Fall back to the main thread if the worker cannot encrypt framed blocks.
    }
  }

  const { encryptFramedBlob } = await import("@/lib/crypto/frames");
  return encryptFramedBlob(fek, blob, blockSize);
}

export async function decryptUploadFrame(
  fek: CryptoKey,
  frame: Uint8Array,
): Promise<Uint8Array> {
  const workerResult = requestWorker<{ plaintext: Uint8Array }>({
    type: "decrypt-frame",
    fek,
    frame,
  });

  if (workerResult) {
    try {
      const result = await workerResult;
      if (result.plaintext) {
        return result.plaintext;
      }
    } catch {
      // Fall back to the main thread if the worker cannot decrypt this frame.
    }
  }

  const { decryptFramedFrame } = await import("@/lib/crypto/frames");
  return decryptFramedFrame(fek, frame);
}
