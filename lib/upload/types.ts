import type { MediaExif } from "@/lib/media/exif";
import type { VaultTopicTitle } from "@/lib/db";

export type UploadJobStatus =
  | "queued"
  | "preparing"
  | "encrypting"
  | "uploading"
  | "saving"
  | "done"
  | "error"
  | "paused";

export type UploadShardState = {
  part: number;
  start: number;
  end: number;
  size: number;
  iv: string | null;
  tgMessageId: number | null;
  encryptedSize: number | null;
};

export type UploadCheckpoint = {
  kind: "thumb" | "shard";
  shardPart: number;
  fileId: string;
  isLarge: boolean;
  partSize: number;
  partCount: number;
  confirmedParts: number[];
};

export type UploadJob = {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  lastModified: number;
  file: File;
  status: UploadJobStatus;
  privacyMode: "private" | "public";
  wrappedFek: string | null;
  fileIv: string | null;
  shards: UploadShardState[];
  topicTitle: VaultTopicTitle;
  tgTopicId: number | null;
  tgMessageId: number | null;
  thumbTopicId: number | null;
  thumbMsgId: number | null;
  thumbIv: string | null;
  exif: MediaExif | null;
  dHash: string | null;
  previewBlob: Blob | null;
  checkpoint: UploadCheckpoint | null;
  uploadedBytes: number;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  mediaItemId: string | null;
};

export type StoredVaultIdentity = {
  userId: string;
  telegramUserId: string;
  encryptedMasterKey: string;
  salt: string;
  publicKey: string;
  encryptedPrivateKey: string;
  keyWrapVersion: number;
  updatedAt: number;
};

export type UploadQueueSnapshot = {
  jobs: Array<
    Omit<UploadJob, "file" | "previewBlob"> & {
      hasPreview: boolean;
    }
  >;
  paused: boolean;
  activeJobId: string | null;
  bytesPerSecond: number;
  uploadedBytesByFile: Record<string, number>;
};

export type UploadWorkerInbound =
  | { type: "start" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "enqueue"; jobIds: string[] }
  | { type: "retry"; jobId: string };

export type UploadWorkerOutbound =
  | { type: "ready" }
  | { type: "snapshot"; snapshot: UploadQueueSnapshot }
  | { type: "job-updated"; jobId: string }
  | { type: "job-done"; jobId: string; mediaItemId: string }
  | { type: "job-error"; jobId: string; error: string }
  | { type: "idle" }
  | { type: "fatal"; error: string };
