"use client";

import {
  enqueueFiles,
  pauseUploadQueue,
  resumeUploadQueue,
  snapshotUploadQueue,
} from "@/lib/upload/queue";
import {
  cancelUploadPipeline,
  retryUploadPipelineJob,
  runUploadPipeline,
  setUploadPipelineListener,
  setUploadPipelinePaused,
} from "@/lib/upload/pipeline";
import type { UploadQueueSnapshot } from "@/lib/upload/types";

type Listener = (snapshot: UploadQueueSnapshot) => void;

let started = false;
let latest: UploadQueueSnapshot = {
  jobs: [],
  paused: false,
  activeJobId: null,
  bytesPerSecond: 0,
  uploadedBytesByFile: {},
};
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) {
    listener(latest);
  }
}

async function refreshSnapshot(bytesPerSecond = latest.bytesPerSecond) {
  latest = await snapshotUploadQueue(
    bytesPerSecond,
    latest.uploadedBytesByFile,
  );
  emit();
}

function ensurePipeline() {
  if (started) {
    return;
  }

  started = true;
  setUploadPipelineListener((snapshot) => {
    latest = snapshot;
    emit();
  });
  void runUploadPipeline();
}

export function subscribeUploadQueue(listener: Listener) {
  listeners.add(listener);
  listener(latest);
  void refreshSnapshot();
  return () => {
    listeners.delete(listener);
  };
}

export function startUploadWorker() {
  ensurePipeline();
}

export async function queueUploadFiles(files: File[]) {
  const jobs = await enqueueFiles(files);
  await refreshSnapshot();
  ensurePipeline();
  void runUploadPipeline();
  return jobs;
}

export async function setUploadQueuePaused(paused: boolean) {
  if (paused) {
    await pauseUploadQueue();
    setUploadPipelinePaused(true);
    latest = { ...latest, paused: true };
    emit();
    ensurePipeline();
  } else {
    await resumeUploadQueue();
    setUploadPipelinePaused(false);
    latest = { ...latest, paused: false };
    emit();
    ensurePipeline();
    void runUploadPipeline();
  }
}

export async function cancelUploadQueue() {
  await cancelUploadPipeline();
  latest = await snapshotUploadQueue(0);
  emit();
}

export function retryUploadJob(jobId: string) {
  ensurePipeline();
  void retryUploadPipelineJob(jobId);
}

export function resumeUploadsFromSync() {
  setUploadPipelinePaused(false);
  ensurePipeline();
  void runUploadPipeline();
}
