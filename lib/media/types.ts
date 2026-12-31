import type { MediaShard } from "@/db/schema";

export type VaultMediaItem = {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  privacyMode: "private" | "public";
  dHash: string | null;
  createdAt: string;
  thumbMsgId: number | null;
  thumbIv: string | null;
  ownerWrappedFek: string;
  shards: MediaShard[];
  tgMessageId: number | null;
  tgTopicId?: number | null;
  thumbTopicId?: number | null;
  fileIv?: string | null;
  encryptionVersion?: number;
  blockSize?: number | null;
};

export type GalleryMediaItem = {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  privacyMode: "private" | "public";
  visibility: "aes-256" | "tg-public";
  previewUrl: string | null;
  aspectRatio: number;
  isLargeVideo: boolean;
  isVideo: boolean;
  createdAt: string;
  dHash: string | null;
  encryptionVersion: number;
};

export const GCM_TAG_BYTES = 16;
