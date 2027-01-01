import { desc, eq } from "drizzle-orm";

import { albumItems, albums, getDb, mediaItems, users } from "@/db";
import { canReadVault, requireMasterWrite } from "@/lib/auth/session-server";
import { jsonPayloadTooLarge, requireJson } from "@/lib/json-guard";

type AlbumBody = {
  telegramUserId?: string;
  title?: string;
  mediaItemIds?: string[];
};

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
    return Response.json({ albums: [] });
  }

  const rows = await db
    .select({
      id: albums.id,
      title: albums.title,
      createdAt: albums.createdAt,
    })
    .from(albums)
    .where(eq(albums.ownerId, owner.id))
    .orderBy(desc(albums.createdAt));

  const counts = await db
    .select({
      albumId: albumItems.albumId,
      mediaItemId: albumItems.mediaItemId,
      position: albumItems.position,
    })
    .from(albumItems);

  return Response.json({
    albums: rows.map((album) => {
      const items = counts
        .filter((row) => row.albumId === album.id)
        .sort((left, right) => left.position - right.position);
      return {
        ...album,
        itemCount: items.length,
        coverMediaId: items[0]?.mediaItemId ?? null,
      };
    }),
  });
}

export async function POST(request: Request) {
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

  const body = (await request.json()) as AlbumBody;
  if (!body.telegramUserId || !body.title?.trim() || !Array.isArray(body.mediaItemIds)) {
    return Response.json(
      { error: "telegramUserId, title, and mediaItemIds are required." },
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

  const uniqueIds = [...new Set(body.mediaItemIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return Response.json({ error: "An album needs at least one media item." }, { status: 400 });
  }

  const owned = await db
    .select({ id: mediaItems.id })
    .from(mediaItems)
    .where(eq(mediaItems.ownerId, owner.id));
  const ownedIds = new Set(owned.map((row) => row.id));
  if (uniqueIds.some((id) => !ownedIds.has(id))) {
    return Response.json({ error: "Album items must belong to this vault." }, { status: 403 });
  }

  const [created] = await db
    .insert(albums)
    .values({
      ownerId: owner.id,
      title: body.title.trim(),
    })
    .returning({ id: albums.id, title: albums.title });

  await db.insert(albumItems).values(
    uniqueIds.map((mediaItemId, position) => ({
      albumId: created.id,
      mediaItemId,
      position,
    })),
  );

  return Response.json({ album: { ...created, itemCount: uniqueIds.length } });
}
