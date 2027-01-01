import { desc, eq } from "drizzle-orm";

import { getDb, mediaItems, users, type MediaExifRecord, type MediaShard } from "@/db";
import { canReadVault, requireMasterWrite } from "@/lib/auth/session-server";
import { MAX_METADATA_JSON_BYTES } from "@/lib/upload/constants";

type MediaBody = {
  telegramUserId?: string;
  filename?: string;
  mimeType?: string;
  sizeBytes?: number;
  privacyMode?: "private" | "public";
  ownerWrappedFek?: string;
  fileIv?: string | null;
  encryptionVersion?: number;
  blockSize?: number | null;
  shards?: MediaShard[];
  tgTopicId?: number | null;
  tgMessageId?: number | null;
  thumbTopicId?: number | null;
  thumbMsgId?: number | null;
  thumbIv?: string | null;
  exif?: MediaExifRecord | null;
  dHash?: string | null;
};

function tooLarge(request: Request) {
  const length = Number(request.headers.get("content-length") ?? "0");
  return Number.isFinite(length) && length > MAX_METADATA_JSON_BYTES;
}

function isShard(value: unknown): value is MediaShard {
  if (!value || typeof value !== "object") {
    return false;
  }
  const shard = value as MediaShard;
  return (
    Number.isInteger(shard.part) &&
    Number.isInteger(shard.tgMessageId) &&
    typeof shard.size === "number" &&
    typeof shard.iv === "string"
  );
}

export async function GET(request: Request) {
  const telegramUserId = new URL(request.url).searchParams.get("telegramUserId");
  if (!telegramUserId) {
    return Response.json({ error: "telegramUserId is required." }, { status: 400 });
  }
  if (!(await canReadVault(telegramUserId))) {
    return Response.json({ error: "You cannot read this vault." }, { status: 403 });
  }

  const db = getDb();
  const [owner] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.telegramUserId, telegramUserId))
    .limit(1);

  if (!owner) {
    return Response.json({ items: [] });
  }

  const items = await db
    .select({
      id: mediaItems.id,
      filename: mediaItems.filename,
      mimeType: mediaItems.mimeType,
      sizeBytes: mediaItems.sizeBytes,
      privacyMode: mediaItems.privacyMode,
      dHash: mediaItems.dHash,
      createdAt: mediaItems.createdAt,
      thumbMsgId: mediaItems.thumbMsgId,
      thumbIv: mediaItems.thumbIv,
      ownerWrappedFek: mediaItems.ownerWrappedFek,
      fileIv: mediaItems.fileIv,
      shards: mediaItems.shards,
      tgMessageId: mediaItems.tgMessageId,
      encryptionVersion: mediaItems.encryptionVersion,
      blockSize: mediaItems.blockSize,
    })
    .from(mediaItems)
    .where(eq(mediaItems.ownerId, owner.id))
    .orderBy(desc(mediaItems.createdAt))
    .limit(500);

  return Response.json({ items });
}

export async function POST(request: Request) {
  const denied = await requireMasterWrite();
  if (denied) {
    return denied;
  }
  if (tooLarge(request)) {
    return Response.json({ error: "JSON payload exceeds 50 KB." }, { status: 413 });
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return Response.json(
      { error: "Media uploads accept metadata JSON only." },
      { status: 415 },
    );
  }

  const body = (await request.json()) as MediaBody;
  if (
    !body.telegramUserId ||
    !body.filename ||
    !body.mimeType ||
    typeof body.sizeBytes !== "number" ||
    !body.ownerWrappedFek ||
    !Array.isArray(body.shards) ||
    body.shards.length === 0 ||
    !body.shards.every(isShard)
  ) {
    return Response.json(
      { error: "Missing media metadata or wrapped FEK." },
      { status: 400 },
    );
  }

  const db = getDb();
  const [owner] = await db
    .select({ id: users.id, keyWrapVersion: users.keyWrapVersion })
    .from(users)
    .where(eq(users.telegramUserId, body.telegramUserId))
    .limit(1);

  if (!owner) {
    return Response.json({ error: "Unknown vault user." }, { status: 404 });
  }

  if (owner.keyWrapVersion < 2) {
    return Response.json(
      { error: "Set the vault passphrase before uploading media." },
      { status: 409 },
    );
  }

  const [created] = await db
    .insert(mediaItems)
    .values({
      ownerId: owner.id,
      filename: body.filename,
      mimeType: body.mimeType,
      sizeBytes: body.sizeBytes,
      privacyMode: body.privacyMode === "public" ? "public" : "private",
      ownerWrappedFek: body.ownerWrappedFek,
      fileIv: body.fileIv ?? null,
      encryptionVersion: body.encryptionVersion === 2 ? 2 : 1,
      blockSize: body.encryptionVersion === 2 ? (body.blockSize ?? 1_048_576) : null,
      shards: body.shards,
      tgTopicId: body.tgTopicId ?? null,
      tgMessageId: body.tgMessageId ?? null,
      thumbTopicId: body.thumbTopicId ?? null,
      thumbMsgId: body.thumbMsgId ?? null,
      thumbIv: body.thumbIv ?? null,
      exif: body.exif ?? null,
      dHash: body.dHash ?? null,
    })
    .returning({ id: mediaItems.id });

  return Response.json({ id: created.id });
}
