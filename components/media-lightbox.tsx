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
  subscribeMediaTransfer,
  type MediaTransferStats,
} from "@/lib/media/decrypt";
import { formatPlaybackError } from "@/lib/media/playback-error";
import { reframeLegacyPrivateVideo } from "@/lib/media/reframe";
import { ensureServiceWorkerControl } from "@/lib/media/stream-bridge";
import { rebuildTelegramClient } from "@/lib/telegram/client";
import { formatBytes } from "@/lib/upload/format";
import {
  DOWNLOAD_WORKERS,
  V1_DOWNLOAD_WORKERS,
} from "@/lib/upload/constants";
import type { GalleryMediaItem, VaultMediaItem } from "@/lib/media/types";

type MediaLightboxProps = {
  item: GalleryMediaItem | null;
  telegramUserId: string | null;
  busy: boolean;
  onClose: () => void;
  onTogglePrivacy: (item: GalleryMediaItem) => void;
  onDelete: (item: GalleryMediaItem) => void;
};

function MediaLightboxInner({
  item,
  telegramUserId,
  busy,
  onClose,
  onTogglePrivacy,
  onDelete,
}: MediaLightboxProps & { item: GalleryMediaItem }) {
  const initialWorkers =
    (item.encryptionVersion ?? 1) >= 2 ? DOWNLOAD_WORKERS : V1_DOWNLOAD_WORKERS;
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoLoading, setVideoLoading] = useState(item.isVideo);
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
  const downloadedMB = (transfer.downloadedBytes / (1024 * 1024)).toFixed(1);
  const decryptedMB = (transfer.decryptedBytes / (1024 * 1024)).toFixed(1);
  const totalMB = (
    (transfer.totalBytes || item.sizeBytes) /
    (1024 * 1024)
  ).toFixed(1);
  const speedMBs = (transfer.bytesPerSecond / (1024 * 1024)).toFixed(1);
  const videoPercent =
    transfer.totalBytes > 0
      ? Math.min(
          100,
          Math.round((transfer.decryptedBytes / transfer.totalBytes) * 100),
        )
      : 0;
  const downloadPercent =
    transfer.totalBytes > 0
      ? Math.min(
          100,
          Math.round((transfer.downloadedBytes / transfer.totalBytes) * 100),
        )
      : 0;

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

        const response = await fetch(
          `/api/media/${item.id}?telegramUserId=${encodeURIComponent(telegramUserId)}`,
        );
        const payload = (await response.json()) as {
          item?: VaultMediaItem;
          error?: string;
        };
        if (!response.ok || !payload.item) {
          throw new Error(payload.error ?? "Could not load video metadata.");
        }

        const encryptionVersion =
          payload.item.encryptionVersion ?? item.encryptionVersion ?? 1;
        if (encryptionVersion >= 2) {
          beginMediaTransfer(item.id, payload.item.sizeBytes, DOWNLOAD_WORKERS);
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
          <div className="relative">
            {videoUrl ? (
              <video
                key={videoUrl}
                controls
                playsInline
                preload="metadata"
                className={`max-h-[70vh] w-full rounded-card bg-canvas ${videoLoading ? "invisible absolute inset-0" : ""}`}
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
            {videoLoading || videoError || !videoUrl ? (
              <div className="flex min-h-[240px] flex-col items-center justify-center gap-md rounded-card bg-canvas px-lg text-center font-mono text-mono-sm text-text-muted">
                {videoError ? (
                  <>
                    <p className="max-w-[28rem] text-error">{videoError}</p>
                    <button
                      type="button"
                      onClick={retryPlayback}
                      className="rounded-button bg-primary px-lg py-sm font-label text-label-lg text-on-primary"
                    >
                      Retry
                    </button>
                  </>
                ) : (
                  <>
                    <p>
                      Downloaded: {downloadedMB} / {totalMB} MB ({speedMBs} MB/s •{" "}
                      {transfer.workers} workers)
                    </p>
                    <p>
                      Decrypted: {decryptedMB} / {totalMB} MB ({videoPercent}%)
                    </p>
                    <div className="h-2 w-full max-w-[28rem] overflow-hidden rounded-full bg-border-subtle">
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-200"
                        style={{
                          width: `${Math.max(
                            videoPercent,
                            downloadPercent,
                            transfer.downloadedBytes > 0 ? 2 : 0,
                          )}%`,
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.previewUrl ?? streamUrl}
            alt={item.filename}
            className="max-h-[70vh] w-full rounded-card object-contain"
          />
        )}
        <div className="flex flex-wrap items-center gap-sm">
          <button
            type="button"
            disabled={busy}
            onClick={() => onTogglePrivacy(item)}
            className="rounded-button bg-primary px-lg py-sm font-label text-label-lg text-on-primary disabled:opacity-50"
          >
            {busy
              ? "Working…"
              : item.privacyMode === "private"
                ? "Make public on Telegram"
                : "Move back to private vault"}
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
