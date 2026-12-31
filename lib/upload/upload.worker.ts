/// <reference lib="webworker" />

import { ensureGramJsBrowserGlobals } from "@/lib/gramjs-polyfill";
import { decryptFramedFrame, encryptFramedBlob } from "@/lib/crypto/frames";
import { encryptBlob, ivFromBase64 } from "@/lib/crypto/media";
import { readMediaExif } from "@/lib/media/exif";
import { prepareThumbnail } from "@/lib/upload/thumbnail";

ensureGramJsBrowserGlobals();

const workerScope = self as DedicatedWorkerGlobalScope;

type CpuPrepareRequest = {
  type: "prepare";
  id: string;
  file: File;
};

type CpuEncryptRequest = {
  type: "encrypt";
  id: string;
  fek: CryptoKey;
  blob: Blob;
  ivBase64: string | null;
};

type CpuEncryptFramedRequest = {
  type: "encrypt-framed";
  id: string;
  fek: CryptoKey;
  blob: Blob;
  blockSize: number;
};

type CpuDecryptFrameRequest = {
  type: "decrypt-frame";
  id: string;
  fek: CryptoKey;
  frame: Uint8Array;
};

type CpuRequest =
  | CpuPrepareRequest
  | CpuEncryptRequest
  | CpuEncryptFramedRequest
  | CpuDecryptFrameRequest;

workerScope.onmessage = (event: MessageEvent<CpuRequest>) => {
  const message = event.data;
  void (async () => {
    try {
      if (message.type === "prepare") {
        const [exif, thumbnail] = await Promise.all([
          readMediaExif(message.file).catch(() => null),
          prepareThumbnail(message.file),
        ]);
        workerScope.postMessage({
          type: "prepare-done",
          id: message.id,
          exif,
          dHash: thumbnail?.dHash ?? null,
          previewBlob: thumbnail?.blob ?? null,
        });
        return;
      }

      if (message.type === "encrypt-framed") {
        const encryptedBlob = await encryptFramedBlob(
          message.fek,
          message.blob,
          message.blockSize,
        );
        workerScope.postMessage({
          type: "encrypt-framed-done",
          id: message.id,
          encryptedBlob,
        });
        return;
      }

      if (message.type === "decrypt-frame") {
        const plaintext = await decryptFramedFrame(message.fek, message.frame);
        workerScope.postMessage(
          {
            type: "decrypt-frame-done",
            id: message.id,
            plaintext,
          },
          [plaintext.buffer],
        );
        return;
      }

      const iv = message.ivBase64 ? ivFromBase64(message.ivBase64) : undefined;
      const encrypted = await encryptBlob(message.fek, message.blob, iv);
      workerScope.postMessage(
        {
          type: "encrypt-done",
          id: message.id,
          iv: encrypted.iv,
          ciphertext: encrypted.ciphertext,
        },
        [encrypted.ciphertext.buffer],
      );
    } catch (error) {
      workerScope.postMessage({
        type: "cpu-error",
        id: message.id,
        error: error instanceof Error ? error.message : "Upload worker failed.",
      });
    }
  })();
};

workerScope.postMessage({ type: "ready" });
