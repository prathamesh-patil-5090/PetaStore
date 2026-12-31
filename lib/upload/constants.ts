/** Files larger than this are sliced with File.prototype.slice(). */
export const SHARD_SIZE_BYTES = Math.floor(1.9 * 1024 * 1024 * 1024);

/** Telegram big-file part size required by PetaStore architecture. */
export const UPLOAD_PART_SIZE_BYTES = 524288;

export const TELEGRAM_BIG_FILE_THRESHOLD = 10 * 1024 * 1024;

export const UPLOAD_WORKERS = 6;

/** Concurrent 512 KB Telegram download workers for media playback. */
export const DOWNLOAD_WORKERS = 6;

/** GramJS native download workers for legacy whole-file vault media. */
export const V1_DOWNLOAD_WORKERS = 4;

/** Files at least this large download with parallel 512 KB GetFile workers. */
export const PARALLEL_DOWNLOAD_THRESHOLD_BYTES = 1024 * 1024;

/** How many files to encrypt and upload at the same time. */
export const PARALLEL_FILE_UPLOADS = 3;

/** Persist upload checkpoints every N confirmed 512 KB parts. */
export const CHECKPOINT_EVERY_PARTS = 8;

/** Encrypt blobs larger than this on the main thread to avoid cloning them into a worker. */
export const WORKER_ENCRYPT_MAX_BYTES = 8 * 1024 * 1024;

export const THUMBNAIL_TARGET_BYTES = 30 * 1024;

export const THUMBNAIL_MAX_EDGE = 320;

export const BACKGROUND_SYNC_TAG = "petastore-upload";

export const MAX_METADATA_JSON_BYTES = 50 * 1024;

export {
  ENCRYPTION_VERSION_V1,
  ENCRYPTION_VERSION_V2,
  FRAME_PLAINTEXT_BYTES,
} from "@/lib/crypto/frames";
