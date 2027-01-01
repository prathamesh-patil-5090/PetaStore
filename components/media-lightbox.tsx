"use client";

import { useEffect, useState } from "react";

import { MaterialIcon } from "@/components/material-icon";
import { mediaMimeType } from "@/lib/crypto/frames";
import {
  beginMediaTransfer,
  clearMediaItemCaches,
  decryptMediaBlobUrl,
  ensureFramedPipeline,
  getCachedDecryptedBlob,
  getFramedPipelineError,
  getMediaTransferStats,
  isFramedPipelineActive,
  subscribeMediaTransfer,
  type MediaTransferStats,
} from "@/lib/media/decrypt";
import { formatPlaybackError } from "@/lib/media/playback-error";
import { reframeLegacyPrivateVideo } from "@/lib/media/reframe";
import { ensureServiceWorkerControl } from "@/lib/media/stream-bridge";
import { fetchVaultMediaItem } from "@/lib/media/filenames";
import { rebuildTelegramClient } from "@/lib/telegram/client";
import { formatBytes, formatSpeed } from "@/lib/upload/format";
import {
  DOWNLOAD_WORKERS,
  V1_DOWNLOAD_WORKERS,
} from "@/lib/upload/constants";
import type { PrivacyProgress } from "@/lib/media/privacy";
import type { GalleryMediaItem } from "@/lib/media/types";

type MediaLightboxProps = {
  item: GalleryMediaItem | null;
  telegramUserId: string | null;
  busy: boolean;
  privacyProgress?: PrivacyProgress | null;
  onClose: () => void;
  onTogglePrivacy: (item: GalleryMediaItem) => void;
  onDelete: (item: GalleryMediaItem) => void;
  readOnly?: boolean;
};

function privacyActionLabel(
  busy: boolean,
  privacyMode: GalleryMediaItem["privacyMode"],
  progress: PrivacyProgress | null | undefined,
) {
  if (!busy) {
    return privacyMode === "private"
      ? "Make public on Telegram"
      : "Move back to private vault";
  }
  if (!progress) {
    return "Starting…";
  }
  const phase =
    progress.phase === "downloading"
      ? "Downloading"
      : progress.phase === "decrypting"
        ? "Decrypting"
        : progress.phase === "uploading"
          ? "Uploading"
          : "Saving";
  return `${phase} ${progress.percent}%`;
}

function MediaLightboxInner({
  item,
  telegramUserId,
  busy,
  privacyProgress = null,
  onClose,
  onTogglePrivacy,
  onDelete,
  readOnly = false,
}: MediaLightboxProps & { item: GalleryMediaItem }) {
  const initialWorkers =
    (item.encryptionVersion ?? 1) >= 2 ? DOWNLOAD_WORKERS : V1_DOWNLOAD_WORKERS;
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoLoading, setVideoLoading] = useState(item.isVideo);
  const [panel, setPanel] = useState<"preview" | "progress">("preview");
  const [retryNonce, setRetryNonce] = useState(0);
  const [transfer, setTransfer] = useState<MediaTransferStats>({
    downloadedBytes: 0,
    decryptedBytes: 0,
    totalBytes: item.sizeBytes,
    bytesPerSecond: 0,
    workers: initialWorkers,
  });
  const mimeType = mediaMimeType(item.mimeType, item.filename) || "video/mp4";
  const streamUrl = `/stream/${item.id}`;
  const totalBytes = transfer.totalBytes || item.sizeBytes;
  const videoPercent =
    totalBytes > 0
      ? Math.min(100, Math.round((transfer.decryptedBytes / totalBytes) * 100))
      : 0;
  const downloadPercent =
    totalBytes > 0
      ? Math.min(100, Math.round((transfer.downloadedBytes / totalBytes) * 100))
      : 0;
  const transferComplete =
    totalBytes > 0 && transfer.decryptedBytes >= totalBytes;

  useEffect(() => {
    if (!item.isVideo) {
      return;
    }

    let cancelled = false;

    const unsubscribe = subscribeMediaTransfer(item.id, (stats) => {
      if (!cancelled) {
        setTransfer(stats);
      }
    });

    async function loadVideo() {
      try {
        if (!telegramUserId) {
          throw new Error("Unlock the vault to play this video.");
        }

        const loaded = await fetchVaultMediaItem(item.id, telegramUserId);
        const payload = { item: loaded };

        const encryptionVersion =
          payload.item.encryptionVersion ?? item.encryptionVersion ?? 1;
        if (encryptionVersion >= 2) {
          const existing = getMediaTransferStats(item.id);
          if (
            !isFramedPipelineActive(item.id) ||
            !existing ||
            (existing.downloadedBytes <= 0 && existing.decryptedBytes <= 0)
          ) {
            beginMediaTransfer(item.id, payload.item.sizeBytes, DOWNLOAD_WORKERS);
          } else {
            setTransfer(existing);
          }
          void ensureFramedPipeline(payload.item).catch((error) => {
            if (!cancelled) {
              setVideoError(formatPlaybackError(error));
              setVideoLoading(false);
            }
          });
          const controlled = await ensureServiceWorkerControl();
          if (controlled && !cancelled) {
            setVideoUrl(`/sw-stream/${item.id}`);
            return;
          }
        }

        const blobUrl = await decryptMediaBlobUrl(
          {
            ...payload.item,
            mimeType,
          },
          (stats) => {
            if (!cancelled) {
              setTransfer(stats);
            }
          },
        );
        if (!cancelled) {
          setVideoUrl(blobUrl);
          setVideoLoading(false);
        }
        if (
          payload.item.privacyMode === "private" &&
          (payload.item.encryptionVersion ?? 1) < 2
        ) {
          const plaintext = getCachedDecryptedBlob(payload.item.id);
          if (plaintext) {
            void reframeLegacyPrivateVideo(
              payload.item,
              plaintext,
              telegramUserId,
            ).catch((error) => {
              console.error(error);
            });
          }
        }
      } catch (error) {
        if (!cancelled) {
          setVideoError(formatPlaybackError(error));
          setVideoLoading(false);
        }
      }
    }

    void loadVideo();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [item.id, item.isVideo, item.sizeBytes, mimeType, telegramUserId, retryNonce]);

  function retryPlayback() {
    clearMediaItemCaches(item.id);
    setVideoUrl(null);
    setVideoError(null);
    setVideoLoading(true);
    setPanel("preview");
    setTransfer({
      downloadedBytes: 0,
      decryptedBytes: 0,
      totalBytes: item.sizeBytes,
      bytesPerSecond: 0,
      workers: initialWorkers,
    });
    void rebuildTelegramClient().finally(() => {
      setRetryNonce((value) => value + 1);
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-lg">
      <button
        type="button"
        className="absolute inset-0"
        aria-label="Close media viewer"
        onClick={onClose}
      />
      <div className="relative z-10 flex w-full max-w-5xl flex-col gap-md rounded-modal border border-border-subtle bg-surface-elevated p-lg">
        <div className="flex items-center justify-between gap-md">
          <div className="min-w-0">
            <h2 className="truncate font-title text-title-lg text-text-primary">
              {item.filename}
            </h2>
            <p className="font-mono text-mono-sm text-text-muted">
              {formatBytes(item.sizeBytes)} · {item.privacyMode === "private" ? "AES-256" : "TG Public"}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close media viewer"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-button text-text-muted hover:bg-surface-hover hover:text-text-primary"
          >
            <MaterialIcon name="close" size={18} />
          </button>
        </div>
        {item.isVideo ? (
          <div className="flex flex-col gap-sm">
            {videoError ? null : (
              <div className="flex flex-wrap items-center justify-between gap-sm">
                <div
                  className="inline-flex rounded-button border border-border-subtle p-xs"
                  role="tablist"
                  aria-label="Video viewer panels"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={panel === "preview"}
                    onClick={() => setPanel("preview")}
                    className={`rounded-button px-md py-xs font-label text-label-md ${
                      panel === "preview"
                        ? "bg-primary text-on-primary"
                        : "text-text-muted hover:text-text-primary"
                    }`}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={panel === "progress"}
                    onClick={() => setPanel("progress")}
                    className={`rounded-button px-md py-xs font-label text-label-md ${
                      panel === "progress"
                        ? "bg-primary text-on-primary"
                        : "text-text-muted hover:text-text-primary"
                    }`}
                  >
                    Progress
                  </button>
                </div>
                {transferComplete ? null : (
                  <p className="font-mono text-mono-sm text-text-muted">
                    Downloaded {downloadPercent}% · Decrypted {videoPercent}%
                  </p>
                )}
              </div>
            )}
            <div className="relative">
              {videoUrl && !videoError ? (
                <video
                  key={videoUrl}
                  controls
                  playsInline
                  preload="auto"
                  poster={item.previewUrl ?? undefined}
                  className="max-h-[70vh] w-full rounded-card bg-canvas"
                  onLoadedData={() => setVideoLoading(false)}
                  onCanPlay={() => setVideoLoading(false)}
                  onError={() => {
                    setVideoError(
                      getFramedPipelineError(item.id) ?? "Could not open this video.",
                    );
                    setVideoLoading(false);
                  }}
                >
                  <source src={videoUrl} type={mimeType} />
                </video>
              ) : null}
              {videoError ? (
                <div className="flex min-h-[240px] flex-col items-center justify-center gap-md rounded-card bg-canvas px-lg text-center font-mono text-mono-sm text-text-muted">
                  <p className="max-w-[28rem] text-error">{videoError}</p>
                  <button
                    type="button"
                    onClick={retryPlayback}
                    className="rounded-button bg-primary px-lg py-sm font-label text-label-lg text-on-primary"
                  >
                    Retry
                  </button>
                </div>
              ) : panel === "progress" ? (
                <div className="absolute inset-0 z-10 flex min-h-[240px] flex-col items-center justify-center gap-md rounded-card bg-canvas px-lg text-center font-mono text-mono-sm text-text-muted">
                  <TransferProgress
                    transfer={transfer}
                    totalBytes={totalBytes}
                    downloadPercent={downloadPercent}
                    decryptPercent={videoPercent}
                  />
                </div>
              ) : !videoUrl ? (
                <div className="flex min-h-[240px] flex-col items-center justify-center gap-md rounded-card bg-canvas px-lg text-center font-mono text-mono-sm text-text-muted">
                  <p>Preparing preview…</p>
                  <p>
                    Downloaded {formatBytes(transfer.downloadedBytes)} /{" "}
                    {formatBytes(totalBytes)}
                  </p>
                </div>
              ) : videoLoading ? (
                <p className="pointer-events-none absolute inset-x-0 top-md text-center font-mono text-mono-sm text-text-muted">
                  Buffering preview…
                </p>
              ) : null}
            </div>
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.previewUrl ?? streamUrl}
            alt={item.filename}
            className="max-h-[70vh] w-full rounded-card object-contain"
          />
        )}
        {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-sm">
          <button
            type="button"
            disabled={busy}
            onClick={() => onTogglePrivacy(item)}
            className="rounded-button bg-primary px-lg py-sm font-label text-label-lg text-on-primary disabled:opacity-50"
          >
            {privacyActionLabel(busy, item.privacyMode, privacyProgress)}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDelete(item)}
            className="rounded-button border border-error px-lg py-sm font-label text-label-lg text-error disabled:opacity-50"
          >
            Delete media
          </button>
        </div>
        )}
        {busy && privacyProgress ? (
          <div className="grid gap-xs">
            <p className="font-mono text-mono-sm text-text-muted tabular-nums">
              {privacyActionLabel(true, item.privacyMode, privacyProgress)} ·{" "}
              {formatBytes(privacyProgress.currentBytes)} /{" "}
              {formatBytes(privacyProgress.totalBytes)}
            </p>
            <div className="h-1.5 overflow-hidden rounded-full bg-border-subtle">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-200"
                style={{ width: `${Math.max(privacyProgress.percent, 2)}%` }}
              />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TransferProgress({
  transfer,
  totalBytes,
  downloadPercent,
  decryptPercent,
  compact = false,
}: {
  transfer: MediaTransferStats;
  totalBytes: number;
  downloadPercent: number;
  decryptPercent: number;
  compact?: boolean;
}) {
  return (
    <div className={`flex w-full flex-col ${compact ? "gap-xs" : "max-w-[28rem] gap-md"}`}>
      <p>
        Downloaded: {formatBytes(transfer.downloadedBytes)} / {formatBytes(totalBytes)}{" "}
        ({downloadPercent}% • {formatSpeed(transfer.bytesPerSecond)} • {transfer.workers}{" "}
        workers)
      </p>
      <div className="h-2 w-full overflow-hidden rounded-full bg-border-subtle">
        <div
          className="h-full rounded-full bg-sky-blue transition-[width] duration-200"
          style={{
            width: `${Math.max(downloadPercent, transfer.downloadedBytes > 0 ? 2 : 0)}%`,
          }}
        />
      </div>
      <p>
        Decrypted: {formatBytes(transfer.decryptedBytes)} / {formatBytes(totalBytes)}{" "}
        ({decryptPercent}%)
      </p>
      <div className="h-2 w-full overflow-hidden rounded-full bg-border-subtle">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-200"
          style={{
            width: `${Math.max(decryptPercent, transfer.decryptedBytes > 0 ? 2 : 0)}%`,
          }}
        />
      </div>
    </div>
  );
}

export function MediaLightbox(props: MediaLightboxProps) {
  if (!props.item) {
    return null;
  }

  return <MediaLightboxInner key={props.item.id} {...props} item={props.item} />;
}
