"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

import { MaterialIcon } from "@/components/material-icon";
import { cancelUploadQueue, setUploadQueuePaused } from "@/lib/upload/controller";
import { PARALLEL_FILE_UPLOADS, UPLOAD_WORKERS } from "@/lib/upload/constants";
import { formatBytes } from "@/lib/upload/format";
import type { UploadQueueSnapshot } from "@/lib/upload/types";

type UploadDrawerProps = {
  queue: UploadQueueSnapshot;
};

const LIVE_STATUSES = [
  "preparing",
  "encrypting",
  "uploading",
  "saving",
  "paused",
  "error",
] as const;

const HIDDEN_KEY = "petastore-upload-queue-hidden";
const HIDDEN_EVENT = "petastore-upload-queue-hidden";

function subscribeQueueHidden(onStoreChange: () => void) {
  window.addEventListener(HIDDEN_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(HIDDEN_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

function readQueueOpen() {
  return localStorage.getItem(HIDDEN_KEY) === "0";
}

function writeQueueOpen(open: boolean) {
  localStorage.setItem(HIDDEN_KEY, open ? "0" : "1");
  window.dispatchEvent(new Event(HIDDEN_EVENT));
}

export function UploadDrawer({ queue }: UploadDrawerProps) {
  const open = useSyncExternalStore(subscribeQueueHidden, readQueueOpen, () => false);
  const seenJobIdsRef = useRef<Set<string>>(new Set());
  const primedRef = useRef(false);
  const mountedAtRef = useRef(0);

  const queuedFiles = queue.jobs.filter((job) => job.status === "queued");
  const activeFiles = queue.jobs.filter((job) =>
    LIVE_STATUSES.includes(job.status as (typeof LIVE_STATUSES)[number]),
  );
  const queueIdle = queuedFiles.length === 0 && activeFiles.length === 0;
  const liveJobs = [...activeFiles, ...queuedFiles];
  const sessionStart = liveJobs.reduce(
    (min, job) => Math.min(min, job.createdAt),
    Number.POSITIVE_INFINITY,
  );
  const sessionJobs = queueIdle
    ? []
    : queue.jobs.filter(
        (job) =>
          liveJobs.some((live) => live.id === job.id) ||
          (job.status === "done" && job.updatedAt >= sessionStart),
      );
  const doneCount = sessionJobs.filter((job) => job.status === "done").length;
  const totalCount = sessionJobs.length;
  const currentJob =
    queue.jobs.find((job) => job.id === queue.activeJobId) ?? activeFiles[0];
  const totalBytes = sessionJobs.reduce((sum, job) => sum + job.sizeBytes, 0);
  const uploadedBytes = sessionJobs.reduce((sum, job) => {
    if (job.status === "done") {
      return sum + job.sizeBytes;
    }
    const live = queue.uploadedBytesByFile[job.id] ?? job.uploadedBytes;
    return sum + Math.min(live, job.sizeBytes);
  }, 0);
  const progress =
    queueIdle || totalBytes <= 0
      ? 0
      : Math.round((uploadedBytes / totalBytes) * 100);
  const uploadedMB = (uploadedBytes / (1024 * 1024)).toFixed(1);
  const totalMB = (totalBytes / (1024 * 1024)).toFixed(1);
  const speedMBs = (queue.bytesPerSecond / (1024 * 1024)).toFixed(1);
  const queuePaused = queue.paused;
  const telemetry = `${doneCount}/${totalCount} files • ${uploadedMB} / ${totalMB} MB • ${speedMBs} MB/s`;
  const mobilePeek = queueIdle
    ? `Upload queue · ${UPLOAD_WORKERS} Workers`
    : `${doneCount}/${totalCount} files · ${UPLOAD_WORKERS} Workers · ${speedMBs} MB/s`;

  useEffect(() => {
    if (mountedAtRef.current === 0) {
      mountedAtRef.current = Date.now();
    }
    const jobIds = queue.jobs.map((job) => job.id);
    if (!primedRef.current) {
      seenJobIdsRef.current = new Set(jobIds);
      primedRef.current = true;
      return;
    }

    const hasNewUpload = queue.jobs.some(
      (job) =>
        !seenJobIdsRef.current.has(job.id) &&
        job.createdAt >= mountedAtRef.current - 1000,
    );
    seenJobIdsRef.current = new Set(jobIds);
    if (hasNewUpload) {
      writeQueueOpen(true);
    }
  }, [queue.jobs]);

  function hideQueue() {
    writeQueueOpen(false);
  }

  function showQueue() {
    writeQueueOpen(true);
  }

  if (!open) {
    return (
      <>
        <button
          type="button"
          aria-label="Show upload queue"
          onClick={showQueue}
          className="pointer-events-auto fixed right-14 bottom-4 z-40 hidden items-center gap-sm rounded-card border border-border-subtle bg-surface-elevated/95 px-md py-sm font-mono text-mono-sm text-text-primary shadow-lg backdrop-blur-md md:inline-flex md:right-16 md:bottom-4"
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${queueIdle ? "bg-text-muted" : "bg-electric-indigo"}`}
            aria-hidden="true"
          />
          {queueIdle ? "Upload queue" : telemetry}
        </button>
        <button
          type="button"
          aria-label="Show upload queue"
          onClick={showQueue}
          className="pointer-events-auto fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 flex items-center justify-between gap-md border-t border-border-subtle bg-surface-elevated/95 px-lg py-sm text-left backdrop-blur-md md:hidden"
        >
          <span className="truncate font-mono text-mono-sm text-text-primary tabular-nums">
            {mobilePeek}
          </span>
          <MaterialIcon name="expand_less" size={18} className="text-text-muted" />
        </button>
      </>
    );
  }

  return (
    <>
    <aside
      aria-label="Active upload queue"
      className="pointer-events-auto fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 flex flex-col gap-sm rounded-t-card border border-border-subtle bg-surface-elevated/95 p-md shadow-lg backdrop-blur-md md:hidden"
    >
      <div className="mx-auto h-1 w-10 rounded-full bg-border-subtle" aria-hidden="true" />
      <div className="flex items-center justify-between gap-md">
        <span className="truncate font-mono text-mono-sm text-text-primary tabular-nums">
          {queuePaused ? `Paused · ${mobilePeek}` : mobilePeek}
        </span>
        <div className="flex shrink-0 items-center gap-xs">
          <button
            type="button"
            aria-label={queuePaused ? "Resume upload queue" : "Pause upload queue"}
            onClick={() => void setUploadQueuePaused(!queuePaused)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-button border border-border-subtle bg-surface-hover text-text-primary"
          >
            <MaterialIcon name={queuePaused ? "play_arrow" : "pause"} size={16} />
          </button>
          <button
            type="button"
            aria-label="Hide upload queue"
            onClick={hideQueue}
            className="inline-flex h-7 w-7 items-center justify-center rounded-button border border-border-subtle bg-surface-hover text-text-primary"
          >
            <MaterialIcon name="expand_more" size={16} />
          </button>
        </div>
      </div>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-surface-hover"
        role="progressbar"
        aria-valuenow={progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Upload progress"
      >
        <div
          className="h-full rounded-full bg-electric-indigo"
          style={{ width: `${progress}%` }}
        />
      </div>
      {activeFiles.length > 0 || queuedFiles.length > 0 ? (
        <ul className="flex max-h-28 flex-col gap-xs overflow-auto">
          {liveJobs.slice(0, 6).map((job) => (
            <li
              key={job.id}
              className="flex items-center justify-between gap-sm font-mono text-mono-sm text-text-muted"
            >
              <span className="truncate text-text-primary">{job.filename}</span>
              <span className="shrink-0 tabular-nums">
                {job.status === "error" && job.error
                  ? `error · ${job.error}`
                  : `${job.status} · ${formatBytes(queue.uploadedBytesByFile[job.id] ?? job.uploadedBytes)}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </aside>
    <aside
      aria-label="Active upload queue"
      className="pointer-events-auto fixed right-4 bottom-16 z-40 hidden w-[500px] max-w-[calc(100vw-2rem)] flex-col gap-sm rounded-card border border-border-subtle bg-surface-elevated/95 p-md shadow-lg backdrop-blur-md md:flex md:right-6 md:bottom-16 md:gap-md md:p-lg"
    >
      <div className="flex items-center justify-between gap-md">
        <div className="flex min-w-0 items-center gap-sm">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${queuePaused ? "bg-text-muted" : "bg-electric-indigo"}`}
            aria-hidden="true"
          />
          <span className="truncate font-mono text-mono-sm text-text-primary tabular-nums">
            {queueIdle
              ? `Upload queue idle • ${PARALLEL_FILE_UPLOADS} files in parallel • ${UPLOAD_WORKERS} MTProto workers`
              : queuePaused
                ? `Queue paused • ${telemetry}`
                : telemetry}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-xs">
          <button
            type="button"
            aria-label={queuePaused ? "Resume upload queue" : "Pause upload queue"}
            onClick={() => void setUploadQueuePaused(!queuePaused)}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-button border border-border-subtle bg-surface-hover text-text-primary transition-colors duration-120 ease-out hover:border-electric-indigo"
          >
            <MaterialIcon name={queuePaused ? "play_arrow" : "pause"} size={16} />
          </button>
          <button
            type="button"
            aria-label="Cancel upload queue"
            disabled={queueIdle}
            onClick={() => void cancelUploadQueue()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-button border border-border-subtle bg-surface-hover text-text-primary transition-colors duration-120 ease-out hover:border-error hover:text-error disabled:opacity-40"
          >
            <MaterialIcon name="stop" size={16} />
          </button>
          <button
            type="button"
            aria-label="Hide upload queue"
            onClick={hideQueue}
            className="inline-flex h-7 items-center gap-1 rounded-button border border-border-subtle bg-surface-hover px-sm text-text-primary transition-colors duration-120 ease-out hover:border-electric-indigo"
          >
            <MaterialIcon name="visibility_off" size={16} />
            <span className="font-label text-label-sm">Hide</span>
          </button>
        </div>
      </div>

      <div
        className="h-2 w-full overflow-hidden rounded-full bg-surface-hover"
        role="progressbar"
        aria-valuenow={progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Upload progress"
      >
        <div
          className="h-full rounded-full bg-electric-indigo"
          style={{ width: `${progress}%` }}
        />
      </div>

      {activeFiles.length > 0 || queuedFiles.length > 0 ? (
        <ul className="flex max-h-36 flex-col gap-xs overflow-auto">
          {liveJobs.slice(0, 8).map((job) => (
            <li
              key={job.id}
              className="flex items-center justify-between gap-sm font-mono text-mono-sm text-text-muted"
            >
              <span className="truncate text-text-primary">{job.filename}</span>
              <span className="shrink-0 tabular-nums">
                {job.status === "error" && job.error
                  ? `error · ${job.error}`
                  : `${job.status} · ${formatBytes(queue.uploadedBytesByFile[job.id] ?? job.uploadedBytes)}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex items-center justify-between">
        <span className="font-mono text-mono-sm text-text-muted tabular-nums">
          {currentJob
            ? `${currentJob.filename} · AES-256-GCM`
            : "No files queued · AES-256-GCM"}
        </span>
        <span className="font-mono text-mono-sm text-on-primary-container tabular-nums">
          {queuePaused ? "Paused" : `${progress}%`}
        </span>
      </div>
    </aside>
    </>
  );
}
