import { eq } from "drizzle-orm";

import { getDb, masterTelegramSessions } from "@/db";
import { requireMasterAuthSession } from "@/lib/auth/require-master-server";
import { MAX_METADATA_JSON_BYTES } from "@/lib/upload/constants";

type SessionBody = {
  telegramUserId?: string;
  encryptedPayload?: string;
};

function tooLarge(request: Request) {
  const length = Number(request.headers.get("content-length") ?? "0");
  return Number.isFinite(length) && length > MAX_METADATA_JSON_BYTES;
}

function isEncryptedPayload(value: string) {
  try {
    const parsed = JSON.parse(value) as { iv?: unknown; ciphertext?: unknown };
    return typeof parsed.iv === "string" && typeof parsed.ciphertext === "string";
  } catch {
    return false;
  }
}

export async function GET() {
  const master = await requireMasterAuthSession();
  if (!master) {
    return Response.json({ error: "Sign in with the master Google account." }, { status: 401 });
  }

  const db = getDb();
  const [row] = await db
    .select({
      telegramUserId: masterTelegramSessions.telegramUserId,
      encryptedPayload: masterTelegramSessions.encryptedPayload,
      updatedAt: masterTelegramSessions.updatedAt,
    })
    .from(masterTelegramSessions)
    .where(eq(masterTelegramSessions.masterEmail, master.email))
    .limit(1);

  if (!row) {
    return Response.json({ error: "Telegram session backup not found." }, { status: 404 });
  }

  return Response.json(row);
}

export async function PUT(request: Request) {
  const master = await requireMasterAuthSession();
  if (!master) {
    return Response.json({ error: "Sign in with the master Google account." }, { status: 401 });
  }

  if (tooLarge(request)) {
    return Response.json({ error: "JSON payload exceeds 50 KB." }, { status: 413 });
  }

  const body = (await request.json()) as SessionBody;
  if (!body.telegramUserId || !body.encryptedPayload) {
    return Response.json(
      { error: "Missing Telegram session backup fields." },
      { status: 400 },
    );
  }

  if (!isEncryptedPayload(body.encryptedPayload)) {
    return Response.json(
      { error: "Telegram session backup must be an encrypted payload." },
      { status: 400 },
    );
  }

  const db = getDb();
  const [existing] = await db
    .select({ id: masterTelegramSessions.id })
    .from(masterTelegramSessions)
    .where(eq(masterTelegramSessions.masterEmail, master.email))
    .limit(1);

  if (existing) {
    await db
      .update(masterTelegramSessions)
      .set({
        telegramUserId: body.telegramUserId,
        encryptedPayload: body.encryptedPayload,
        updatedAt: new Date(),
      })
      .where(eq(masterTelegramSessions.id, existing.id));
    return Response.json({ id: existing.id });
  }

  const [created] = await db
    .insert(masterTelegramSessions)
    .values({
      masterEmail: master.email,
      telegramUserId: body.telegramUserId,
      encryptedPayload: body.encryptedPayload,
    })
    .returning({ id: masterTelegramSessions.id });

  return Response.json({ id: created.id });
}
