import {
  getUploadJob,
  listUploadJobs,
  putUploadJob,
  setUploadControl,
  getUploadControl,
} from "@/lib/db";
import { planShards, topicForFile } from "@/lib/upload/shard";
import type { UploadJob, UploadQueueSnapshot } from "@/lib/upload/types";
import { BACKGROUND_SYNC_TAG } from "@/lib/upload/constants";

export async function enqueueFiles(files: File[]) {
  const jobs: UploadJob[] = [];

  for (const file of files) {
    const shards = planShards(file);
    const now = Date.now();
    const job: UploadJob = {
      id: crypto.randomUUID(),
      filename: file.name,
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
      lastModified: file.lastModified,
      file,
      status: "queued",
      privacyMode: "private",
      wrappedFek: null,
      fileIv: null,
      shards,
      topicTitle: topicForFile(file, shards.length),
      tgTopicId: null,
      tgMessageId: null,
      thumbTopicId: null,
      thumbMsgId: null,
      thumbIv: null,
      exif: null,
      dHash: null,
      previewBlob: null,
      checkpoint: null,
      uploadedBytes: 0,
      error: null,
      createdAt: now,
      updatedAt: now,
      mediaItemId: null,
    };
    await putUploadJob(job);
    jobs.push(job);
  }

  await registerUploadSync();
  return jobs;
}

function persistedUploadedBytes(job: {
  uploadedBytes: number;
  checkpoint: { confirmedParts: number[]; partSize: number } | null;
}) {
  const checkpointBytes = job.checkpoint
    ? job.checkpoint.confirmedParts.length * (job.checkpoint.partSize || 524288)
    : 0;
  return Math.max(job.uploadedBytes, checkpointBytes);
}

export async function snapshotUploadQueue(
  bytesPerSecond = 0,
  uploadedBytesByFile: Record<string, number> = {},
): Promise<UploadQueueSnapshot> {
  const [jobs, control] = await Promise.all([
    listUploadJobs(),
    getUploadControl(),
  ]);
  const active = jobs.find((job) =>
    ["preparing", "encrypting", "uploading", "saving"].includes(job.status),
  );
  const liveBytes = { ...uploadedBytesByFile };

  return {
    paused: control.paused,
    activeJobId: active?.id ?? null,
    bytesPerSecond,
    uploadedBytesByFile: Object.fromEntries(
      jobs.map((job) => [
        job.id,
        Math.max(liveBytes[job.id] ?? 0, persistedUploadedBytes(job)),
      ]),
    ),
    jobs: jobs.map(({ file: _file, previewBlob, ...job }) => ({
      ...job,
      uploadedBytes: Math.max(
        liveBytes[job.id] ?? 0,
        persistedUploadedBytes(job),
      ),
      hasPreview: Boolean(previewBlob),
    })),
  };
}

export async function pauseUploadQueue() {
  await setUploadControl(true);
}

export async function resumeUploadQueue() {
  await setUploadControl(false);
  await registerUploadSync();
}

export async function markJob(
  jobId: string,
  patch: Partial<UploadJob>,
) {
  const current = await getUploadJob(jobId);
  if (!current) {
    throw new Error("Upload job is missing from IndexedDB.");
  }
  const next = { ...current, ...patch, updatedAt: Date.now() };
  await putUploadJob(next);
  return next;
}

export async function registerUploadSync() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    const syncManager = (
      registration as ServiceWorkerRegistration & {
        sync?: { register: (tag: string) => Promise<void> };
      }
    ).sync;
    if (syncManager) {
      await syncManager.register(BACKGROUND_SYNC_TAG);
    }
  } catch {
    // Background Sync is unavailable on iOS; wake lock covers that path.
  }
}
