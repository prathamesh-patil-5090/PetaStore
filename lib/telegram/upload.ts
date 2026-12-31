import { Buffer } from "buffer";
import { generateRandomBigInt, returnBigInt } from "telegram/Helpers";

import {
  TELEGRAM_BIG_FILE_THRESHOLD,
  UPLOAD_PART_SIZE_BYTES,
  UPLOAD_WORKERS,
} from "@/lib/upload/constants";
import type { UploadCheckpoint } from "@/lib/upload/types";
import type { StoredVault } from "@/lib/db";
import { ensureTelegramConnection } from "@/lib/telegram/client";
import { withFloodWaitRetry } from "@/lib/telegram/flood";
import { loadGramJs, type GramJsClient } from "@/lib/telegram/gramjs";
import { CHECKPOINT_EVERY_PARTS } from "@/lib/upload/constants";

export type UploadProgress = {
  uploadedBytes: number;
  totalBytes: number;
  part: number;
  partCount: number;
};

type UploadControl = {
  isPaused: () => boolean;
  isCancelled?: () => boolean;
  onCheckpoint: (checkpoint: UploadCheckpoint) => Promise<void>;
  onProgress?: (progress: UploadProgress) => void;
};

function partSizeFor(totalBytes: number) {
  if (totalBytes > TELEGRAM_BIG_FILE_THRESHOLD) {
    return UPLOAD_PART_SIZE_BYTES;
  }
  return Math.min(UPLOAD_PART_SIZE_BYTES, Math.max(totalBytes, 1));
}

function throwIfStopped(control: UploadControl) {
  if (control.isCancelled?.()) {
    throw new Error("UPLOAD_CANCELLED");
  }
  if (control.isPaused()) {
    throw new Error("UPLOAD_PAUSED");
  }
}

export async function resolveVaultPeer(client: GramJsClient, vault: StoredVault) {
  const { Api } = await loadGramJs();
  return client.getInputEntity(
    new Api.InputPeerChannel({
      channelId: returnBigInt(vault.vaultChannelId),
      accessHash: returnBigInt(vault.vaultAccessHash),
    }),
  );
}

async function readPart(blob: Blob, start: number, end: number) {
  const buffer = await blob.slice(start, end).arrayBuffer();
  return Buffer.from(buffer);
}

export async function uploadEncryptedBlob(
  client: GramJsClient,
  blob: Blob,
  filename: string,
  checkpoint: UploadCheckpoint | null,
  control: UploadControl,
): Promise<{
  inputFile: unknown;
  checkpoint: UploadCheckpoint;
}> {
  const { Api } = await loadGramJs();
  const totalBytes = blob.size;
  const resume = checkpoint?.fileId ? checkpoint : null;
  const isLarge = totalBytes > TELEGRAM_BIG_FILE_THRESHOLD;
  const partSize = resume?.partSize || partSizeFor(totalBytes);
  const partCount = Math.max(1, Math.ceil(totalBytes / partSize));
  const fileId = resume?.fileId
    ? returnBigInt(resume.fileId)
    : generateRandomBigInt();
  const confirmed = new Set(resume?.confirmedParts ?? []);

  const nextCheckpoint = (): UploadCheckpoint => ({
    kind: resume?.kind ?? checkpoint?.kind ?? "shard",
    shardPart: resume?.shardPart ?? checkpoint?.shardPart ?? 0,
    fileId: fileId.toString(),
    isLarge,
    partSize,
    partCount,
    confirmedParts: [...confirmed].sort((a, b) => a - b),
  });

  await ensureTelegramConnection(client);
  await client.getSender(client.session.dcId);

  const pending: number[] = [];
  for (let part = 0; part < partCount; part += 1) {
    if (!confirmed.has(part)) {
      pending.push(part);
    }
  }

  let uploadedParts = confirmed.size;
  let partsSinceCheckpoint = 0;

  for (let index = 0; index < pending.length; index += UPLOAD_WORKERS) {
    throwIfStopped(control);

    const batch = pending.slice(index, index + UPLOAD_WORKERS);
    await Promise.all(
      batch.map(async (part) => {
        throwIfStopped(control);
        const start = part * partSize;
        const end = Math.min(start + partSize, totalBytes);
        const bytes = await readPart(blob, start, end);

        await withFloodWaitRetry(
          async () => {
            await ensureTelegramConnection(client);
            const sender = await client.getSender(client.session.dcId);
            if (isLarge) {
              await sender.send(
                new Api.upload.SaveBigFilePart({
                  fileId,
                  filePart: part,
                  fileTotalParts: partCount,
                  bytes,
                }),
              );
            } else {
              await sender.send(
                new Api.upload.SaveFilePart({
                  fileId,
                  filePart: part,
                  bytes,
                }),
              );
            }
          },
          {
            reconnect: async () => {
              await ensureTelegramConnection(client);
            },
          },
        );

        confirmed.add(part);
        uploadedParts += 1;
        partsSinceCheckpoint += 1;
        const progress = partCount > 0 ? uploadedParts / partCount : 1;
        control.onProgress?.({
          uploadedBytes: Math.min(
            Math.round(progress * totalBytes),
            totalBytes,
          ),
          totalBytes,
          part: uploadedParts,
          partCount,
        });
        if (
          partsSinceCheckpoint >= CHECKPOINT_EVERY_PARTS ||
          uploadedParts === partCount
        ) {
          partsSinceCheckpoint = 0;
          await control.onCheckpoint(nextCheckpoint());
        }
      }),
    );
  }

  const inputFile = isLarge
    ? new Api.InputFileBig({
        id: fileId,
        parts: partCount,
        name: filename,
      })
    : new Api.InputFile({
        id: fileId,
        parts: partCount,
        name: filename,
        md5Checksum: "",
      });

  return { inputFile, checkpoint: nextCheckpoint() };
}

export async function sendEncryptedDocument(
  client: GramJsClient,
  vault: StoredVault,
  inputFile: unknown,
  options: {
    filename: string;
    topicId: number;
    caption?: string;
  },
) {
  const { Api } = await loadGramJs();
  const peer = await resolveVaultPeer(client, vault);

  const message = await withFloodWaitRetry(
    async () => {
      await ensureTelegramConnection(client);
      return client.sendFile(peer, {
        file: inputFile as never,
        caption: options.caption ?? "",
        forceDocument: true,
        workers: UPLOAD_WORKERS,
        replyTo: options.topicId,
        attributes: [
          new Api.DocumentAttributeFilename({ fileName: options.filename }),
        ],
      });
    },
    {
      reconnect: async () => {
        await ensureTelegramConnection(client);
      },
    },
  );

  return message.id;
}
