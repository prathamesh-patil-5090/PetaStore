import { desc, eq } from "drizzle-orm";

import {
  albums,
  getDb,
  shareLinks,
  users,
  type WrappedSharePayload,
} from "@/db";
import { canReadVault, requireMasterWrite } from "@/lib/auth/session-server";
import { jsonPayloadTooLarge, requireJson } from "@/lib/json-guard";

type ShareBody = {
  telegramUserId?: string;
  albumId?: string;
  wrappedFeks?: WrappedSharePayload[];
  publicChannelId?: string;
  publicInviteLink?: string;
  expiresAt?: string | null;
};

export async function GET(request: Request) {
  const telegramUserId = new URL(request.url).searchParams.get("telegramUserId");
  if (telegramUserId && !(await canReadVault(telegramUserId))) {
    return Response.json({ error: "You cannot read this vault." }, { status: 403 });
  }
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
    return Response.json({ links: [] });
  }

  const links = await db
    .select({
      id: shareLinks.id,
      albumId: shareLinks.albumId,
      albumTitle: albums.title,
      expiresAt: shareLinks.expiresAt,
      createdAt: shareLinks.createdAt,
    })
    .from(shareLinks)
    .innerJoin(albums, eq(shareLinks.albumId, albums.id))
    .where(eq(shareLinks.createdBy, owner.id))
    .orderBy(desc(shareLinks.createdAt));

  return Response.json({ links });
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
    return Response.json(
      { error: "Share links accept metadata JSON only." },
      { status: 415 },
    );
  }

  const body = (await request.json()) as ShareBody;
  if (
    !body.telegramUserId ||
    !body.albumId ||
    !Array.isArray(body.wrappedFeks) ||
    body.wrappedFeks.length === 0
  ) {
    return Response.json(
      { error: "telegramUserId, albumId, and wrapped FEKs are required." },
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
    .select({ id: albums.id })
    .from(albums)
    .where(eq(albums.id, body.albumId))
    .limit(1);

  if (!album) {
    return Response.json({ error: "Album not found." }, { status: 404 });
  }

  const [created] = await db
    .insert(shareLinks)
    .values({
      albumId: body.albumId,
      createdBy: owner.id,
      wrappedFeks: body.wrappedFeks,
      publicChannelId: body.publicChannelId ?? null,
      publicInviteLink: body.publicInviteLink ?? null,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
    })
    .returning({
      id: shareLinks.id,
      albumId: shareLinks.albumId,
      expiresAt: shareLinks.expiresAt,
      createdAt: shareLinks.createdAt,
    });

  return Response.json({ link: created });
}
