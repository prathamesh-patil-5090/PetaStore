import { and, eq, inArray } from "drizzle-orm";

import { albumItems, albums, getDb, mediaItems, users } from "@/db";
import { canReadVault, requireMasterWrite } from "@/lib/auth/session-server";
import { jsonPayloadTooLarge, requireJson } from "@/lib/json-guard";

type AlbumPatchBody = {
  telegramUserId?: string;
  mediaItemIds?: string[];
};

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

  const db = getDb();
  const [owner] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.telegramUserId, telegramUserId))
    .limit(1);

  if (!owner) {
    return Response.json({ error: "Unknown vault user." }, { status: 404 });
  }

  const [album] = await db
    .select({
      id: albums.id,
      title: albums.title,
    })
    .from(albums)
    .where(and(eq(albums.id, id), eq(albums.ownerId, owner.id)))
    .limit(1);

  if (!album) {
    return Response.json({ error: "Album not found." }, { status: 404 });
  }

  const items = await db
    .select({
      id: mediaItems.id,
      filename: mediaItems.filename,
      mimeType: mediaItems.mimeType,
      sizeBytes: mediaItems.sizeBytes,
      privacyMode: mediaItems.privacyMode,
      ownerWrappedFek: mediaItems.ownerWrappedFek,
      shards: mediaItems.shards,
      tgMessageId: mediaItems.tgMessageId,
      encryptionVersion: mediaItems.encryptionVersion,
      blockSize: mediaItems.blockSize,
      thumbMsgId: mediaItems.thumbMsgId,
      thumbIv: mediaItems.thumbIv,
    })
    .from(albumItems)
    .innerJoin(mediaItems, eq(albumItems.mediaItemId, mediaItems.id))
    .where(eq(albumItems.albumId, album.id));

  return Response.json({ album, items });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireMasterWrite();
  if (denied) {
    return denied;
  }
  if (jsonPayloadTooLarge(request)) {
    return Response.json({ error: "JSON payload exceeds 50 KB." }, { status: 413 });
  }
  if (!requireJson(request)) {
    return Response.json({ error: "Albums accept metadata JSON only." }, { status: 415 });
  }

  const { id } = await context.params;
  const body = (await request.json()) as AlbumPatchBody;
  if (!body.telegramUserId || !Array.isArray(body.mediaItemIds)) {
    return Response.json(
      { error: "telegramUserId and mediaItemIds are required." },
      { status: 400 },
    );
  }

  const db = getDb();
  const [owner] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.telegramUserId, body.telegramUserId))
    .limit(1);

  if (!owner) {
    return Response.json({ error: "Unknown vault user." }, { status: 404 });
  }

  const [album] = await db
    .select({
      id: albums.id,
      title: albums.title,
    })
    .from(albums)
    .where(and(eq(albums.id, id), eq(albums.ownerId, owner.id)))
    .limit(1);

  if (!album) {
    return Response.json({ error: "Album not found." }, { status: 404 });
  }

  const uniqueIds = [...new Set(body.mediaItemIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return Response.json({ error: "Select at least one media item." }, { status: 400 });
  }

  const owned = await db
    .select({ id: mediaItems.id })
    .from(mediaItems)
    .where(
      and(eq(mediaItems.ownerId, owner.id), inArray(mediaItems.id, uniqueIds)),
    );
  if (owned.length !== uniqueIds.length) {
    return Response.json({ error: "Album items must belong to this vault." }, { status: 403 });
  }

  const existing = await db
    .select({ mediaItemId: albumItems.mediaItemId })
    .from(albumItems)
    .where(eq(albumItems.albumId, album.id));
  const existingIds = new Set(existing.map((row) => row.mediaItemId));
  const toAdd = uniqueIds.filter((mediaItemId) => !existingIds.has(mediaItemId));

  if (toAdd.length > 0) {
    await db.insert(albumItems).values(
      toAdd.map((mediaItemId, index) => ({
        albumId: album.id,
        mediaItemId,
        position: existing.length + index,
      })),
    );
  }

  return Response.json({
    album: {
      ...album,
      itemCount: existing.length + toAdd.length,
    },
  });
}
