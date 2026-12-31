import type { VaultTopicTitle } from "@/lib/db";
import { SHARD_SIZE_BYTES } from "@/lib/upload/constants";
import type { UploadShardState } from "@/lib/upload/types";

export function planShards(file: File): UploadShardState[] {
  if (file.size <= SHARD_SIZE_BYTES) {
    return [
      {
        part: 0,
        start: 0,
        end: file.size,
        size: file.size,
        iv: null,
        tgMessageId: null,
        encryptedSize: null,
      },
    ];
  }

  const shards: UploadShardState[] = [];
  let start = 0;
  let part = 0;

  while (start < file.size) {
    const end = Math.min(start + SHARD_SIZE_BYTES, file.size);
    shards.push({
      part,
      start,
      end,
      size: end - start,
      iv: null,
      tgMessageId: null,
      encryptedSize: null,
    });
    start = end;
    part += 1;
  }

  return shards;
}

export function sliceShard(file: File, shard: UploadShardState): Blob {
  return file.slice(shard.start, shard.end, file.type || "application/octet-stream");
}

export function topicForFile(file: File, shardCount: number): VaultTopicTitle {
  if (shardCount > 1) {
    return "Large Shards";
  }
  if (file.type.startsWith("image/")) {
    return "Photos";
  }
  if (file.type.startsWith("video/")) {
    return "Videos";
  }
  return "Documents";
}
