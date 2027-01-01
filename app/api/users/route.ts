import { eq } from "drizzle-orm";

import { getDb, users } from "@/db";
import { requireMasterWrite } from "@/lib/auth/session-server";
import { MAX_METADATA_JSON_BYTES } from "@/lib/upload/constants";

const KEY_WRAP_PASSPHRASE = 2;

type UserBody = {
  telegramUserId?: string;
  encryptedMasterKey?: string;
  salt?: string;
  publicKey?: string;
  encryptedPrivateKey?: string;
  keyWrapVersion?: number;
};

function tooLarge(request: Request) {
  const length = Number(request.headers.get("content-length") ?? "0");
  return Number.isFinite(length) && length > MAX_METADATA_JSON_BYTES;
}

export async function GET(request: Request) {
  const telegramUserId = new URL(request.url).searchParams.get("telegramUserId");
  if (!telegramUserId) {
    return Response.json({ error: "telegramUserId is required." }, { status: 400 });
  }

  const db = getDb();
  const [user] = await db
    .select({
      id: users.id,
      telegramUserId: users.telegramUserId,
      encryptedMasterKey: users.encryptedMasterKey,
      publicKey: users.publicKey,
      encryptedPrivateKey: users.encryptedPrivateKey,
      salt: users.salt,
      keyWrapVersion: users.keyWrapVersion,
    })
    .from(users)
    .where(eq(users.telegramUserId, telegramUserId))
    .limit(1);

  if (!user) {
    return Response.json({ error: "User not found." }, { status: 404 });
  }

  return Response.json(user);
}

export async function POST(request: Request) {
  const denied = await requireMasterWrite();
  if (denied) {
    return denied;
  }
  if (tooLarge(request)) {
    return Response.json({ error: "JSON payload exceeds 50 KB." }, { status: 413 });
  }

  const body = (await request.json()) as UserBody;
  if (
    !body.telegramUserId ||
    !body.encryptedMasterKey ||
    !body.salt ||
    !body.publicKey ||
    !body.encryptedPrivateKey
  ) {
    return Response.json(
      { error: "Missing vault identity fields." },
      { status: 400 },
    );
  }

  if (body.keyWrapVersion !== KEY_WRAP_PASSPHRASE) {
    return Response.json(
      { error: "Vault identity must be wrapped with the vault passphrase." },
      { status: 400 },
    );
  }

  const db = getDb();
  const [existing] = await db
    .select({
      id: users.id,
      publicKey: users.publicKey,
      keyWrapVersion: users.keyWrapVersion,
    })
    .from(users)
    .where(eq(users.telegramUserId, body.telegramUserId))
    .limit(1);

  if (existing) {
    if (existing.publicKey !== body.publicKey) {
      return Response.json(
        {
          error:
            "This vault already has a master key. Unlock it with the vault passphrase.",
        },
        { status: 409 },
      );
    }

    await db
      .update(users)
      .set({
        encryptedMasterKey: body.encryptedMasterKey,
        salt: body.salt,
        encryptedPrivateKey: body.encryptedPrivateKey,
        keyWrapVersion: KEY_WRAP_PASSPHRASE,
        updatedAt: new Date(),
      })
      .where(eq(users.id, existing.id));
    return Response.json({ id: existing.id });
  }

  try {
    const [created] = await db
      .insert(users)
      .values({
        telegramUserId: body.telegramUserId,
        encryptedMasterKey: body.encryptedMasterKey,
        salt: body.salt,
        publicKey: body.publicKey,
        encryptedPrivateKey: body.encryptedPrivateKey,
        keyWrapVersion: KEY_WRAP_PASSPHRASE,
      })
      .returning({ id: users.id });

    return Response.json({ id: created.id });
  } catch {
    return Response.json(
      {
        error:
          "This vault already has a master key. Unlock it with the vault passphrase.",
      },
      { status: 409 },
    );
  }
}
