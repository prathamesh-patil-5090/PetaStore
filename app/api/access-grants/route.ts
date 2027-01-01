import { and, desc, eq } from "drizzle-orm";

import { getDb, mediaAccessGrants, mediaItems, users } from "@/db";
import { requireMasterWrite } from "@/lib/auth/session-server";
import { jsonPayloadTooLarge, requireJson } from "@/lib/json-guard";

type GrantBody = {
  telegramUserId?: string;
  granteeId?: string;
  grants?: Array<{ mediaItemId: string; wrappedFek: string }>;
};

export async function GET(request: Request) {
  const denied = await requireMasterWrite();
  if (denied) {
    return denied;
  }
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
    return Response.json({ grants: [] });
  }

  const grants = await db
    .select({
      id: mediaAccessGrants.id,
      mediaItemId: mediaAccessGrants.mediaItemId,
      granteeId: mediaAccessGrants.granteeId,
      createdAt: mediaAccessGrants.createdAt,
    })
    .from(mediaAccessGrants)
    .where(eq(mediaAccessGrants.grantorId, owner.id))
    .orderBy(desc(mediaAccessGrants.createdAt));

  return Response.json({ grants });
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
      { error: "Access grants accept metadata JSON only." },
      { status: 415 },
    );
  }

  const body = (await request.json()) as GrantBody;
  if (!body.telegramUserId || !body.granteeId || !Array.isArray(body.grants)) {
    return Response.json(
      { error: "telegramUserId, granteeId, and grants are required." },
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

  const owned = await db
    .select({ id: mediaItems.id })
    .from(mediaItems)
    .where(eq(mediaItems.ownerId, owner.id));
  const ownedIds = new Set(owned.map((row) => row.id));

  for (const grant of body.grants) {
    if (!grant.mediaItemId || !grant.wrappedFek || !ownedIds.has(grant.mediaItemId)) {
      return Response.json(
        { error: "Each grant must wrap a FEK for media owned by this vault." },
        { status: 403 },
      );
    }

    await db
      .insert(mediaAccessGrants)
      .values({
        mediaItemId: grant.mediaItemId,
        grantorId: owner.id,
        granteeId: body.granteeId,
        wrappedFek: grant.wrappedFek,
      })
      .onConflictDoUpdate({
        target: [mediaAccessGrants.mediaItemId, mediaAccessGrants.granteeId],
        set: { wrappedFek: grant.wrappedFek },
      });
  }

  return Response.json({ count: body.grants.length });
}

export async function DELETE(request: Request) {
  const denied = await requireMasterWrite();
  if (denied) {
    return denied;
  }
  const url = new URL(request.url);
  const telegramUserId = url.searchParams.get("telegramUserId");
  const granteeId = url.searchParams.get("granteeId");
  if (!telegramUserId || !granteeId) {
    return Response.json(
      { error: "telegramUserId and granteeId are required." },
      { status: 400 },
    );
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

  const deleted = await db
    .delete(mediaAccessGrants)
    .where(
      and(
        eq(mediaAccessGrants.grantorId, owner.id),
        eq(mediaAccessGrants.granteeId, granteeId),
      ),
    )
    .returning({ id: mediaAccessGrants.id });

  return Response.json({ deleted: deleted.length });
}
