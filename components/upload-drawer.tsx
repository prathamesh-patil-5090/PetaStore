"use client";

import { MaterialIcon } from "@/components/material-icon";
import { cancelUploadQueue, setUploadQueuePaused } from "@/lib/upload/controller";
import { PARALLEL_FILE_UPLOADS, UPLOAD_WORKERS } from "@/lib/upload/constants";
import { formatBytes } from "@/lib/upload/format";
import type { UploadQueueSnapshot } from "@/lib/upload/types";

type UploadDrawerProps = {
  queue: UploadQueueSnapshot;
};

export function UploadDrawer({ queue }: UploadDrawerProps) {
  const queuedFiles = queue.jobs.filter((job) => job.status === "queued");
  const activeFiles = queue.jobs.filter((job) =>
    ["preparing", "encrypting", "uploading", "saving", "paused", "error"].includes(
      job.status,
    ),
  );
  const queueIdle = queuedFiles.length === 0 && activeFiles.length === 0;
  const liveJobs = [...queuedFiles, ...activeFiles];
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

  return (
    <aside
      aria-label="Active upload queue"
      className="fixed right-4 bottom-4 z-40 flex w-[500px] max-w-[calc(100vw-2rem)] flex-col gap-sm rounded-card border border-border-subtle bg-surface-elevated p-md md:right-16 md:bottom-6 md:gap-md md:p-lg"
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
            <MaterialIcon name="close" size={16} />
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
          {[...activeFiles, ...queuedFiles].slice(0, 8).map((job) => (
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
  );
}
