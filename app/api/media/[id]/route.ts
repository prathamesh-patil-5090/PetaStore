import { and, eq } from "drizzle-orm";

import { getDb, mediaItems, users, type MediaShard } from "@/db";
import { canReadVault, requireMasterWrite } from "@/lib/auth/session-server";
import { MAX_METADATA_JSON_BYTES } from "@/lib/upload/constants";

type PatchBody = {
  telegramUserId?: string;
  filename?: string;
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
};

function tooLarge(request: Request) {
  const length = Number(request.headers.get("content-length") ?? "0");
  return Number.isFinite(length) && length > MAX_METADATA_JSON_BYTES;
}

async function loadOwnedItem(id: string, telegramUserId: string) {
  const db = getDb();
  const [owner] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.telegramUserId, telegramUserId))
    .limit(1);

  if (!owner) {
    return null;
  }

  const [item] = await db
    .select()
    .from(mediaItems)
    .where(and(eq(mediaItems.id, id), eq(mediaItems.ownerId, owner.id)))
    .limit(1);

  return item ?? null;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const telegramUserId = new URL(request.url).searchParams.get("telegramUserId");
  if (!telegramUserId) {
    return Response.json({ error: "telegramUserId is required." }, { status: 400 });
  }
  if (!(await canReadVault(telegramUserId))) {
    return Response.json({ error: "You cannot read this vault." }, { status: 403 });
  }

  const item = await loadOwnedItem(id, telegramUserId);
  if (!item) {
    return Response.json({ error: "Media item not found." }, { status: 404 });
  }

  return Response.json({ item });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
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
      { error: "Media updates accept metadata JSON only." },
      { status: 415 },
    );
  }

  const { id } = await context.params;
  const body = (await request.json()) as PatchBody;
  if (!body.telegramUserId) {
    return Response.json({ error: "telegramUserId is required." }, { status: 400 });
  }

  const item = await loadOwnedItem(id, body.telegramUserId);
  if (!item) {
    return Response.json({ error: "Media item not found." }, { status: 404 });
  }

  const db = getDb();
  const [updated] = await db
    .update(mediaItems)
    .set({
      filename: body.filename?.trim() || item.filename,
      privacyMode: body.privacyMode ?? item.privacyMode,
      ownerWrappedFek: body.ownerWrappedFek ?? item.ownerWrappedFek,
      fileIv: body.fileIv === undefined ? item.fileIv : body.fileIv,
      encryptionVersion:
        body.encryptionVersion === undefined
          ? item.encryptionVersion
          : body.encryptionVersion,
      blockSize: body.blockSize === undefined ? item.blockSize : body.blockSize,
      shards: body.shards ?? item.shards,
      tgTopicId: body.tgTopicId === undefined ? item.tgTopicId : body.tgTopicId,
      tgMessageId:
        body.tgMessageId === undefined ? item.tgMessageId : body.tgMessageId,
      thumbTopicId:
        body.thumbTopicId === undefined ? item.thumbTopicId : body.thumbTopicId,
      thumbMsgId: body.thumbMsgId === undefined ? item.thumbMsgId : body.thumbMsgId,
      thumbIv: body.thumbIv === undefined ? item.thumbIv : body.thumbIv,
      updatedAt: new Date(),
    })
    .where(eq(mediaItems.id, item.id))
    .returning();

  return Response.json({ item: updated });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireMasterWrite();
  if (denied) {
    return denied;
  }
  const { id } = await context.params;
  const telegramUserId = new URL(request.url).searchParams.get("telegramUserId");
  if (!telegramUserId) {
    return Response.json({ error: "telegramUserId is required." }, { status: 400 });
  }

  const item = await loadOwnedItem(id, telegramUserId);
  if (!item) {
    return Response.json({ error: "Media item not found." }, { status: 404 });
  }

  const db = getDb();
  await db.delete(mediaItems).where(eq(mediaItems.id, item.id));
  return Response.json({ id: item.id });
}
