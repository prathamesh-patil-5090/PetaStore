import { decryptThumbnail } from "@/lib/media/decrypt";
import type { GalleryMediaItem, VaultMediaItem } from "@/lib/media/types";
import { listUploadJobs } from "@/lib/db";

const ASPECT_FALLBACK = 4 / 3;
const LARGE_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;

export function toGalleryItem(
  item: VaultMediaItem,
  previewUrl: string | null,
): GalleryMediaItem {
  return {
    id: item.id,
    filename: item.filename,
    mimeType: item.mimeType,
    sizeBytes: item.sizeBytes,
    privacyMode: item.privacyMode,
    visibility: item.privacyMode === "public" ? "tg-public" : "aes-256",
    previewUrl,
    aspectRatio: ASPECT_FALLBACK,
    isLargeVideo:
      item.mimeType.startsWith("video/") &&
      (item.sizeBytes > LARGE_VIDEO_BYTES || item.shards.length > 1),
    isVideo:
      item.mimeType.startsWith("video/") ||
      /\.(mp4|m4v|mov|mkv|webm)$/i.test(item.filename),
    createdAt: item.createdAt,
    dHash: item.dHash,
    encryptionVersion: item.encryptionVersion ?? 1,
  };
}

export function vaultItemsToGallery(
  items: VaultMediaItem[],
  previewById: Record<string, string> = {},
): GalleryMediaItem[] {
  return items.map((item) => toGalleryItem(item, previewById[item.id] ?? null));
}

export async function loadUploadPreviewMap() {
  const jobs = await listUploadJobs();
  const previewByName = new Map<string, string>();
  for (const job of jobs) {
    if (job.previewBlob) {
      previewByName.set(job.filename, URL.createObjectURL(job.previewBlob));
    }
  }
  return previewByName;
}

export async function hydrateGalleryPreviews(
  items: VaultMediaItem[],
  previewById: Record<string, string>,
  jobPreviewByName?: Map<string, string>,
) {
  const next = { ...previewById };
  const jobPreviews = jobPreviewByName ?? (await loadUploadPreviewMap());

  for (const item of items) {
    if (next[item.id]) {
      continue;
    }
    const jobPreview = jobPreviews.get(item.filename) ?? null;
    if (jobPreview) {
      next[item.id] = jobPreview;
      continue;
    }
    try {
      const previewUrl = await decryptThumbnail(item);
      if (previewUrl) {
        next[item.id] = previewUrl;
      }
    } catch {
      // Keep the placeholder if a thumbnail cannot be decrypted yet.
    }
  }

  return next;
}

export async function toGalleryItems(
  items: VaultMediaItem[],
): Promise<GalleryMediaItem[]> {
  const previewById = await hydrateGalleryPreviews(items, {});
  return vaultItemsToGallery(items, previewById);
}

export type MasonryRow = {
  items: Array<GalleryMediaItem & { width: number; height: number }>;
  height: number;
};

export function buildJustifiedRows(
  items: GalleryMediaItem[],
  containerWidth: number,
  targetHeight = 220,
  gap = 16,
): MasonryRow[] {
  if (containerWidth <= 0) {
    return [];
  }

  const rows: MasonryRow[] = [];
  let current: GalleryMediaItem[] = [];
  let aspectSum = 0;

  const flush = (stretch: boolean) => {
    if (current.length === 0) {
      return;
    }
    const gaps = gap * Math.max(0, current.length - 1);
    const height = stretch
      ? Math.max(140, (containerWidth - gaps) / aspectSum)
      : targetHeight;
    rows.push({
      height,
      items: current.map((item) => ({
        ...item,
        height,
        width: item.aspectRatio * height,
      })),
    });
    current = [];
    aspectSum = 0;
  };

  for (const item of items) {
    current.push(item);
    aspectSum += item.aspectRatio || ASPECT_FALLBACK;
    const projected =
      aspectSum * targetHeight + gap * Math.max(0, current.length - 1);
    if (projected >= containerWidth) {
      flush(true);
    }
  }

  flush(false);
  return rows;
}
