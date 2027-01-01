import {
  generateFileEncryptionKey,
  generateIv,
  ivFromBase64,
  ivToBase64,
  wrapFekWithMasterKey,
} from "@/lib/crypto/media";
import {
  deleteUploadJob,
  getStoredVault,
  getUploadControl,
  getUploadJob,
  listUploadJobs,
  putUploadJob,
  setUploadControl,
} from "@/lib/db";
import {
  beginTelegramUploadSession,
  endTelegramUploadSession,
  ensureTelegramConnection,
  getActiveClient,
  rebuildTelegramClient,
  restoreTelegramClient,
} from "@/lib/telegram/client";
import { clearAllCachedChannelMessages } from "@/lib/telegram/download";
import {
  sendEncryptedDocument,
  uploadEncryptedBlob,
} from "@/lib/telegram/upload";
import type { GramJsClient } from "@/lib/telegram/gramjs";
import {
  encryptUploadBlob,
  encryptUploadBlobFramed,
  prepareUploadFile,
} from "@/lib/upload/cpu";
import { encryptMediaFilename } from "@/lib/crypto/filename";
import { grantUploadedMediaToViewer } from "@/lib/access/secondary";
import { opaqueTelegramFilename } from "@/lib/telegram/opaque-filename";
import { loadVaultMasterKey } from "@/lib/upload/identity";
import {
  ENCRYPTION_VERSION_V2,
  FRAME_PLAINTEXT_BYTES,
  PARALLEL_FILE_UPLOADS,
} from "@/lib/upload/constants";
import { snapshotUploadQueue } from "@/lib/upload/queue";
import { sliceShard } from "@/lib/upload/shard";
import type { UploadJob, UploadQueueSnapshot } from "@/lib/upload/types";

type PipelineListener = (snapshot: UploadQueueSnapshot) => void;

const ACTIVE_STATUSES = [
  "queued",
  "preparing",
  "encrypting",
  "uploading",
  "saving",
  "paused",
] as const;

let paused = false;
let cancelled = false;
let running = false;
let bytesPerSecond = 0;
let lastBytes = 0;
let lastTick = Date.now();
let lastEmit = 0;
let listener: PipelineListener | null = null;
const uploadedByJob = new Map<string, number>();

export function setUploadPipelineListener(next: PipelineListener | null) {
  listener = next;
}

export function setUploadPipelinePaused(next: boolean) {
  paused = next;
}

export function isUploadPipelineCancelled() {
  return cancelled;
}

async function emitSnapshot() {
  listener?.(
    await snapshotUploadQueue(
      bytesPerSecond,
      Object.fromEntries(uploadedByJob.entries()),
    ),
  );
}

function noteProgress(jobId: string, uploadedBytes: number) {
  uploadedByJob.set(jobId, uploadedBytes);
  const totalUploaded = [...uploadedByJob.values()].reduce(
    (sum, value) => sum + value,
    0,
  );
  const now = Date.now();
  const elapsed = (now - lastTick) / 1000;
  if (elapsed >= 0.5) {
    bytesPerSecond = Math.max(0, (totalUploaded - lastBytes) / elapsed);
    lastBytes = totalUploaded;
    lastTick = now;
  }
  if (now - lastEmit >= 100 || elapsed >= 0.5) {
    lastEmit = now;
    void emitSnapshot();
  }
}

function throwIfCancelled() {
  if (cancelled) {
    throw new Error("UPLOAD_CANCELLED");
  }
}

async function saveJob(job: UploadJob, patch: Partial<UploadJob> = {}) {
  const next = { ...job, ...patch, updatedAt: Date.now() };
  await putUploadJob(next);
  await emitSnapshot();
  return next;
}

async function waitIfPaused() {
  while (!cancelled && (paused || (await getUploadControl()).paused)) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, 250));
  }
  throwIfCancelled();
}

async function requireLiveClient(): Promise<GramJsClient> {
  const active = getActiveClient();
  if (active) {
    try {
      await ensureTelegramConnection(active);
      if (await active.checkAuthorization()) {
        return active;
      }
    } catch {
      // Restore a single main-thread session below.
    }
  }

  const restored = await restoreTelegramClient();
  if (!restored) {
    throw new Error("Telegram session is locked. Reconnect to resume uploads.");
  }
  await ensureTelegramConnection(restored.client);
  return restored.client;
}

async function postMediaMetadata(
  job: UploadJob,
  telegramUserId: string,
  fek: CryptoKey,
) {
  const body = {
    telegramUserId,
    filename: await encryptMediaFilename(job.filename, fek),
    mimeType: job.mimeType,
    sizeBytes: job.sizeBytes,
    privacyMode: job.privacyMode,
    ownerWrappedFek: job.wrappedFek,
    fileIv: job.fileIv,
    encryptionVersion: ENCRYPTION_VERSION_V2,
    blockSize: FRAME_PLAINTEXT_BYTES,
    shards: job.shards.map((shard) => ({
      part: shard.part,
      tgMessageId: shard.tgMessageId,
      size: shard.encryptedSize ?? shard.size,
      plainSize: shard.size,
      iv: shard.iv ?? "framed",
    })),
    tgTopicId: job.tgTopicId,
    tgMessageId: job.tgMessageId,
    thumbTopicId: job.thumbTopicId,
    thumbMsgId: job.thumbMsgId,
    thumbIv: job.thumbIv,
    exif: job.exif,
    dHash: job.dHash,
  };

  const encoded = JSON.stringify(body);
  if (encoded.length > 50 * 1024) {
    throw new Error("Media metadata JSON exceeded the 50 KB API limit.");
  }

  const response = await fetch("/api/media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: encoded,
  });
  const payload = (await response.json()) as { id?: string; error?: string };
  if (!response.ok || !payload.id) {
    throw new Error(payload.error ?? "Could not save media metadata.");
  }
  return payload.id;
}

async function processJob(job: UploadJob) {
  throwIfCancelled();
  const client = await requireLiveClient();

  const vault = await getStoredVault();
  if (!vault) {
    throw new Error("Vault metadata is missing. Reconnect Telegram first.");
  }

  const masterKey = await loadVaultMasterKey();
  const telegramUserId = String((await client.getMe()).id);
  const identityResponse = await fetch(
    `/api/users?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const identityPayload = (await identityResponse.json()) as {
    id?: string;
    telegramUserId?: string;
    error?: string;
  };
  if (!identityResponse.ok || !identityPayload.telegramUserId) {
    throw new Error(identityPayload.error ?? "Vault identity is missing.");
  }

  job = await saveJob(job, { status: "preparing", error: null });
  throwIfCancelled();

  if (!job.exif || !job.dHash || !job.previewBlob) {
    const prepared = await prepareUploadFile(job.file);
    job = await saveJob(job, {
      exif: prepared.exif,
      dHash: prepared.dHash ?? job.dHash,
      previewBlob: prepared.previewBlob ?? job.previewBlob,
    });
  }

  job = await saveJob(job, { status: "encrypting" });
  throwIfCancelled();

  let fek = await generateFileEncryptionKey();
  if (!job.wrappedFek) {
    const wrappedFek = await wrapFekWithMasterKey(fek, masterKey);
    job = await saveJob(job, { wrappedFek });
  } else {
    const { unwrapFekWithMasterKey } = await import("@/lib/crypto/media");
    fek = await unwrapFekWithMasterKey(job.wrappedFek, masterKey);
  }

  const thumbsTopicId = vault.topics.Thumbnails;
  if (job.previewBlob && !job.thumbMsgId) {
    await waitIfPaused();
    const thumbIvBytes = job.thumbIv ? ivFromBase64(job.thumbIv) : generateIv();
    const encryptedThumb = await encryptUploadBlob(fek, job.previewBlob, thumbIvBytes);
    const thumbBlob = new Blob([encryptedThumb.ciphertext], {
      type: "application/octet-stream",
    });
    const thumbIv = ivToBase64(encryptedThumb.iv);
    job = await saveJob(job, {
      thumbIv,
      thumbTopicId: thumbsTopicId,
      status: "uploading",
      checkpoint: job.checkpoint?.kind === "thumb" ? job.checkpoint : null,
    });

    const thumbFilename = opaqueTelegramFilename();
    const uploaded = await uploadEncryptedBlob(
      client,
      thumbBlob,
      thumbFilename,
      job.checkpoint?.kind === "thumb" ? job.checkpoint : null,
      {
        isPaused: () => paused,
        isCancelled: () => cancelled,
        onCheckpoint: async (checkpoint) => {
          job = await saveJob(job, {
            checkpoint: { ...checkpoint, kind: "thumb", shardPart: 0 },
          });
        },
        onProgress: (progress) => {
          noteProgress(
            job.id,
            Math.min(job.sizeBytes, progress.uploadedBytes),
          );
        },
      },
    );

    const thumbMsgId = await sendEncryptedDocument(
      client,
      vault,
      uploaded.inputFile,
      {
        filename: thumbFilename,
        topicId: thumbsTopicId,
      },
    );
    job = await saveJob(job, {
      thumbMsgId,
      checkpoint: null,
    });
  }

  const topicId = vault.topics[job.topicTitle];
  const shards = [...job.shards];

  for (let index = 0; index < shards.length; index += 1) {
    const shard = shards[index];
    if (shard.tgMessageId) {
      continue;
    }

    await waitIfPaused();
    job = await saveJob(job, { status: "encrypting" });

    const shardBlob = sliceShard(job.file, shard);
    const encryptedBlob = await encryptUploadBlobFramed(
      fek,
      shardBlob,
      FRAME_PLAINTEXT_BYTES,
    );
    shards[index] = {
      ...shard,
      iv: "framed",
      encryptedSize: encryptedBlob.size,
    };
    job = await saveJob(job, {
      shards,
      fileIv: job.fileIv ?? "framed",
      status: "uploading",
      tgTopicId: topicId,
    });

    const shardFilename = opaqueTelegramFilename();
    const uploaded = await uploadEncryptedBlob(
      client,
      encryptedBlob,
      shardFilename,
      job.checkpoint?.kind === "shard" && job.checkpoint.shardPart === shard.part
        ? job.checkpoint
        : null,
      {
        isPaused: () => paused,
        isCancelled: () => cancelled,
        onCheckpoint: async (checkpoint) => {
          job = await saveJob(job, {
            checkpoint: { ...checkpoint, kind: "shard", shardPart: shard.part },
            uploadedBytes: job.uploadedBytes,
          });
        },
        onProgress: (progress) => {
          const shardProgress =
            progress.totalBytes > 0
              ? progress.uploadedBytes / progress.totalBytes
              : 1;
          const priorPlain = shards
            .slice(0, index)
            .reduce((sum, item) => sum + item.size, 0);
          const uploadedBytes = Math.min(
            job.sizeBytes,
            priorPlain + Math.round(shardProgress * shard.size),
          );
          noteProgress(job.id, uploadedBytes);
          job.uploadedBytes = uploadedBytes;
        },
      },
    );

    const tgMessageId = await sendEncryptedDocument(
      client,
      vault,
      uploaded.inputFile,
      {
        filename: shardFilename,
        topicId,
      },
    );

    shards[index] = { ...shards[index], tgMessageId };
    job = await saveJob(job, {
      shards,
      tgMessageId: shards[0]?.tgMessageId ?? tgMessageId,
      checkpoint: null,
      uploadedBytes: shards
        .slice(0, index + 1)
        .reduce((sum, item) => sum + (item.encryptedSize ?? item.size), 0),
    });
  }

  job = await saveJob(job, { status: "saving" });
  const mediaItemId = await postMediaMetadata(
    job,
    identityPayload.telegramUserId,
    fek,
  );
  try {
    await grantUploadedMediaToViewer(
      identityPayload.telegramUserId,
      mediaItemId,
      fek,
    );
  } catch {
    // The owner vault can grant again after the viewer enrolls.
  }
  job = await saveJob(job, {
    status: "done",
    mediaItemId,
    checkpoint: null,
    error: null,
  });
}

async function handleJobFailure(job: UploadJob, error: unknown) {
  const message = error instanceof Error ? error.message : "Upload failed.";
  if (message === "UPLOAD_CANCELLED" || cancelled) {
    return;
  }
  if (message === "UPLOAD_PAUSED" || paused) {
    await saveJob(job, { status: "paused" });
    return;
  }
  const latest = (await getUploadJob(job.id)) ?? job;
  await saveJob(latest, { status: "error", error: message });
}

export async function runUploadPipeline() {
  if (running) {
    return;
  }
  running = true;
  const inflight = new Map<string, Promise<void>>();
  let sessionStarted = false;

  try {
    while (true) {
      if (cancelled) {
        break;
      }
      await waitIfPaused();
      const jobs = await listUploadJobs();
      const ready = jobs.filter(
        (job) =>
          ACTIVE_STATUSES.includes(job.status as (typeof ACTIVE_STATUSES)[number]) &&
          !inflight.has(job.id),
      );

      while (inflight.size < PARALLEL_FILE_UPLOADS && ready.length > 0) {
        const next = ready.shift();
        if (!next) {
          break;
        }
        if (!sessionStarted) {
          beginTelegramUploadSession();
          sessionStarted = true;
        }
        const task = processJob(next)
          .catch((error) => handleJobFailure(next, error))
          .finally(() => {
            inflight.delete(next.id);
          });
        inflight.set(next.id, task);
      }

      if (inflight.size === 0) {
        bytesPerSecond = 0;
        uploadedByJob.clear();
        lastBytes = 0;
        lastTick = Date.now();
        await emitSnapshot();
        break;
      }

      await Promise.race(inflight.values());
    }
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "UPLOAD_CANCELLED") {
      throw error;
    }
  } finally {
    await Promise.allSettled(inflight.values());
    if (sessionStarted) {
      try {
        await rebuildTelegramClient();
        clearAllCachedChannelMessages();
      } catch {
        // Downloads will rebuild again if the socket is still unusable.
      }
      endTelegramUploadSession();
    }
    running = false;
  }
}

export async function cancelUploadPipeline() {
  cancelled = true;
  paused = false;
  await setUploadControl(false);

  while (running) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, 100));
  }

  const jobs = await listUploadJobs();
  for (const job of jobs) {
    if (job.status !== "done") {
      await deleteUploadJob(job.id);
    }
  }

  uploadedByJob.clear();
  bytesPerSecond = 0;
  lastBytes = 0;
  cancelled = false;
  await emitSnapshot();
}

export async function retryUploadPipelineJob(jobId: string) {
  const jobs = await listUploadJobs();
  const job = jobs.find((item) => item.id === jobId);
  if (job) {
    await saveJob(job, { status: "queued", error: null });
  }
  await runUploadPipeline();
}
