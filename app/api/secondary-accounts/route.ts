import { eq } from "drizzle-orm";

import { getDb, secondaryAccounts, users } from "@/db";
import { jsonPayloadTooLarge, requireJson } from "@/lib/json-guard";

type SecondaryBody = {
  telegramUserId?: string;
  secondaryTelegramUserId?: string;
  displayName?: string;
  publicKey?: string;
  encryptedPrivateKey?: string;
};

export async function GET(request: Request) {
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
      displayName: secondaryAccounts.displayName,
      publicKey: secondaryAccounts.publicKey,
      status: secondaryAccounts.status,
      createdAt: secondaryAccounts.createdAt,
      updatedAt: secondaryAccounts.updatedAt,
    })
    .from(secondaryAccounts)
    .where(eq(secondaryAccounts.ownerId, owner.id))
    .limit(1);

  return Response.json({ account: account ?? null });
}

export async function POST(request: Request) {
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
  if (
    !body.telegramUserId ||
    !body.secondaryTelegramUserId ||
    !body.publicKey ||
    !body.encryptedPrivateKey
  ) {
    return Response.json(
      { error: "Secondary account identity fields are required." },
      { status: 400 },
    );
  }

  if (body.telegramUserId === body.secondaryTelegramUserId) {
    return Response.json(
      { error: "The secondary account must be a different Telegram user." },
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

  const [existingUser] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.telegramUserId, body.secondaryTelegramUserId))
    .limit(1);

  let secondaryUserId = existingUser?.id;
  if (existingUser) {
    await db
      .update(users)
      .set({
        publicKey: body.publicKey,
        encryptedPrivateKey: body.encryptedPrivateKey,
        updatedAt: new Date(),
      })
      .where(eq(users.id, existingUser.id));
  } else {
    const [createdUser] = await db
      .insert(users)
      .values({
        telegramUserId: body.secondaryTelegramUserId,
        encryptedMasterKey: "secondary-account",
        salt: "secondary-account",
        publicKey: body.publicKey,
        encryptedPrivateKey: body.encryptedPrivateKey,
      })
      .returning({ id: users.id });
    secondaryUserId = createdUser.id;
  }

  const [existingAccount] = await db
    .select({ id: secondaryAccounts.id })
    .from(secondaryAccounts)
    .where(eq(secondaryAccounts.ownerId, owner.id))
    .limit(1);

  if (existingAccount) {
    const [updated] = await db
      .update(secondaryAccounts)
      .set({
        userId: secondaryUserId!,
        telegramUserId: body.secondaryTelegramUserId,
        displayName: body.displayName ?? null,
        publicKey: body.publicKey,
        status: "active",
        updatedAt: new Date(),
      })
      .where(eq(secondaryAccounts.id, existingAccount.id))
      .returning();
    return Response.json({ account: updated });
  }

  const [created] = await db
    .insert(secondaryAccounts)
    .values({
      ownerId: owner.id,
      userId: secondaryUserId!,
      telegramUserId: body.secondaryTelegramUserId,
      displayName: body.displayName ?? null,
      publicKey: body.publicKey,
      status: "active",
    })
    .returning();

  return Response.json({ account: created });
}

export async function DELETE(request: Request) {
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
    .set({ status: "revoked", updatedAt: new Date() })
    .where(eq(secondaryAccounts.ownerId, owner.id))
    .returning({
      id: secondaryAccounts.id,
      userId: secondaryAccounts.userId,
      telegramUserId: secondaryAccounts.telegramUserId,
      status: secondaryAccounts.status,
    });

  return Response.json({ account: updated ?? null });
}
