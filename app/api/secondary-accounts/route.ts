import { eq } from "drizzle-orm";

import { getDb, secondaryAccounts, users } from "@/db";
import { requireMasterWrite } from "@/lib/auth/session-server";
import { isMasterEmail, normalizeMasterEmail } from "@/lib/auth/constants";
import { jsonPayloadTooLarge, requireJson } from "@/lib/json-guard";

type SecondaryBody = {
  telegramUserId?: string;
  viewerEmail?: string;
  displayName?: string;
  publicKey?: string;
  wrappedSession?: string | null;
};

function accountPayload(account: {
  id: string;
  userId: string;
  telegramUserId: string | null;
  viewerEmail: string | null;
  displayName: string | null;
  publicKey: string;
  wrappedSession: string | null;
  status: "active" | "revoked";
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...account,
    enrolled: Boolean(account.publicKey && account.publicKey !== "pending"),
    granted: Boolean(account.wrappedSession),
  };
}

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
    return Response.json({ account: null });
  }

  const [account] = await db
    .select({
      id: secondaryAccounts.id,
      userId: secondaryAccounts.userId,
      telegramUserId: secondaryAccounts.telegramUserId,
      viewerEmail: secondaryAccounts.viewerEmail,
      displayName: secondaryAccounts.displayName,
      publicKey: secondaryAccounts.publicKey,
      wrappedSession: secondaryAccounts.wrappedSession,
      status: secondaryAccounts.status,
      createdAt: secondaryAccounts.createdAt,
      updatedAt: secondaryAccounts.updatedAt,
    })
    .from(secondaryAccounts)
    .where(eq(secondaryAccounts.ownerId, owner.id))
    .limit(1);

  return Response.json({
    account: account ? accountPayload(account) : null,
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
    return Response.json(
      { error: "Secondary accounts accept metadata JSON only." },
      { status: 415 },
    );
  }

  const body = (await request.json()) as SecondaryBody;
  const viewerEmail = body.viewerEmail
    ? normalizeMasterEmail(body.viewerEmail)
    : "";
  if (!body.telegramUserId || !viewerEmail) {
    return Response.json(
      { error: "telegramUserId and viewerEmail are required." },
      { status: 400 },
    );
  }
  if (isMasterEmail(viewerEmail)) {
    return Response.json(
      { error: "The viewer must be a different Gmail account." },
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

  const [existingEmailUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, viewerEmail))
    .limit(1);

  let viewerUserId = existingEmailUser?.id;
  if (existingEmailUser) {
    await db
      .update(users)
      .set({
        publicKey: body.publicKey?.trim() || "pending",
        updatedAt: new Date(),
      })
      .where(eq(users.id, existingEmailUser.id));
  } else {
    const [createdUser] = await db
      .insert(users)
      .values({
        email: viewerEmail,
        encryptedMasterKey: "gmail-viewer",
        salt: "gmail-viewer",
        publicKey: body.publicKey?.trim() || "pending",
        encryptedPrivateKey: "gmail-viewer",
      })
      .returning({ id: users.id });
    viewerUserId = createdUser.id;
  }

  const [existingAccount] = await db
    .select({ id: secondaryAccounts.id })
    .from(secondaryAccounts)
    .where(eq(secondaryAccounts.ownerId, owner.id))
    .limit(1);

  const displayName = body.displayName?.trim() || viewerEmail;
  if (existingAccount) {
    const [updated] = await db
      .update(secondaryAccounts)
      .set({
        userId: viewerUserId!,
        telegramUserId: null,
        viewerEmail,
        displayName,
        publicKey: body.publicKey?.trim() || "pending",
        wrappedSession: null,
        status: "active",
        updatedAt: new Date(),
      })
      .where(eq(secondaryAccounts.id, existingAccount.id))
      .returning();
    return Response.json({ account: updated ? accountPayload(updated) : null });
  }

  const [created] = await db
    .insert(secondaryAccounts)
    .values({
      ownerId: owner.id,
      userId: viewerUserId!,
      telegramUserId: null,
      viewerEmail,
      displayName,
      publicKey: body.publicKey?.trim() || "pending",
      status: "active",
    })
    .returning();

  return Response.json({ account: created ? accountPayload(created) : null });
}

export async function PUT(request: Request) {
  const denied = await requireMasterWrite();
  if (denied) {
    return denied;
  }
  if (jsonPayloadTooLarge(request)) {
    return Response.json({ error: "JSON payload exceeds 50 KB." }, { status: 413 });
  }
  if (!requireJson(request)) {
    return Response.json(
      { error: "Secondary accounts accept metadata JSON only." },
      { status: 415 },
    );
  }

  const body = (await request.json()) as SecondaryBody;
  if (!body.telegramUserId || !body.wrappedSession) {
    return Response.json(
      { error: "telegramUserId and wrappedSession are required." },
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

  const [account] = await db
    .select({
      id: secondaryAccounts.id,
      publicKey: secondaryAccounts.publicKey,
      status: secondaryAccounts.status,
    })
    .from(secondaryAccounts)
    .where(eq(secondaryAccounts.ownerId, owner.id))
    .limit(1);

  if (!account || account.status !== "active") {
    return Response.json({ error: "No active viewer is linked." }, { status: 404 });
  }
  if (!account.publicKey || account.publicKey === "pending") {
    return Response.json(
      { error: "The viewer must sign in with Gmail once before access can be granted." },
      { status: 409 },
    );
  }

  const [updated] = await db
    .update(secondaryAccounts)
    .set({
      wrappedSession: body.wrappedSession,
      updatedAt: new Date(),
    })
    .where(eq(secondaryAccounts.id, account.id))
    .returning();

  return Response.json({ account: updated ? accountPayload(updated) : null });
}

export async function DELETE(request: Request) {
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
    return Response.json({ error: "Unknown vault user." }, { status: 404 });
  }

  const [updated] = await db
    .update(secondaryAccounts)
    .set({
      status: "revoked",
      wrappedSession: null,
      updatedAt: new Date(),
    })
    .where(eq(secondaryAccounts.ownerId, owner.id))
    .returning();

  return Response.json({
    account: updated ? accountPayload(updated) : null,
  });
}
