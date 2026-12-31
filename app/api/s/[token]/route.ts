import { eq } from "drizzle-orm";

import { albums, getDb, shareLinks } from "@/db";

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  if (!token) {
    return Response.json({ error: "Share token is required." }, { status: 400 });
  }

  const db = getDb();
  const [row] = await db
    .select({
      id: shareLinks.id,
      albumId: shareLinks.albumId,
      albumTitle: albums.title,
      wrappedFeks: shareLinks.wrappedFeks,
      publicChannelId: shareLinks.publicChannelId,
      publicInviteLink: shareLinks.publicInviteLink,
      expiresAt: shareLinks.expiresAt,
      createdAt: shareLinks.createdAt,
    })
    .from(shareLinks)
    .innerJoin(albums, eq(shareLinks.albumId, albums.id))
    .where(eq(shareLinks.id, token))
    .limit(1);

  if (!row) {
    return Response.json({ error: "Share link not found." }, { status: 404 });
  }

  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
    return Response.json({ error: "This share link has expired." }, { status: 410 });
  }

  return Response.json({
    token: row.id,
    albumId: row.albumId,
    albumTitle: row.albumTitle,
    items: row.wrappedFeks,
    publicChannelId: row.publicChannelId,
    publicInviteLink: row.publicInviteLink,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  });
}
