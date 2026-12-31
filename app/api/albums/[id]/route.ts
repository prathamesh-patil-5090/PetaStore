import { and, eq } from "drizzle-orm";

import { albumItems, albums, getDb, mediaItems, users } from "@/db";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const telegramUserId = new URL(request.url).searchParams.get("telegramUserId");
  if (!telegramUserId) {
    return Response.json({ error: "telegramUserId is required." }, { status: 400 });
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
