import { desc, eq } from "drizzle-orm";

import {
  getDb,
  mediaAccessGrants,
  mediaItems,
  secondaryAccounts,
  users,
} from "@/db";
import { jsonPayloadTooLarge, requireJson } from "@/lib/json-guard";
import {
  findActiveViewerInvite,
  getAuthEmail,
} from "@/lib/auth/session-server";
import { isMasterEmail } from "@/lib/auth/constants";

type EnrollBody = {
  publicKey?: string;
  displayName?: string;
};

function isPendingPublicKey(value: string | null | undefined) {
  return !value || value === "pending" || value.length < 40;
}

export async function GET() {
  const email = await getAuthEmail();
  if (!email) {
    return Response.json({ error: "Sign in required." }, { status: 401 });
  }
  if (isMasterEmail(email)) {
    return Response.json({ role: "master", email });
  }

  const invite = await findActiveViewerInvite(email);
  if (!invite) {
    return Response.json(
      { error: "This Google account is not invited to view the vault." },
      { status: 403 },
    );
  }

  const db = getDb();
  const grants = await db
    .select({
      mediaItemId: mediaAccessGrants.mediaItemId,
      wrappedFek: mediaAccessGrants.wrappedFek,
    })
    .from(mediaAccessGrants)
    .where(eq(mediaAccessGrants.granteeId, invite.userId));

  const items = await db
    .select({
      id: mediaItems.id,
      filename: mediaItems.filename,
      mimeType: mediaItems.mimeType,
      sizeBytes: mediaItems.sizeBytes,
      privacyMode: mediaItems.privacyMode,
      dHash: mediaItems.dHash,
      createdAt: mediaItems.createdAt,
      thumbMsgId: mediaItems.thumbMsgId,
      thumbIv: mediaItems.thumbIv,
      ownerWrappedFek: mediaItems.ownerWrappedFek,
      fileIv: mediaItems.fileIv,
      shards: mediaItems.shards,
      tgMessageId: mediaItems.tgMessageId,
      encryptionVersion: mediaItems.encryptionVersion,
      blockSize: mediaItems.blockSize,
    })
    .from(mediaItems)
    .where(eq(mediaItems.ownerId, invite.ownerId))
    .orderBy(desc(mediaItems.createdAt))
    .limit(500);

  return Response.json({
    role: "viewer",
    email,
    ownerTelegramUserId: invite.ownerTelegramUserId,
    displayName: invite.displayName,
    publicKey: isPendingPublicKey(invite.publicKey) ? null : invite.publicKey,
    enrolled: !isPendingPublicKey(invite.publicKey),
    wrappedSession: invite.wrappedSession,
    grants,
    items,
  });
}

export async function PUT(request: Request) {
  if (jsonPayloadTooLarge(request)) {
    return Response.json({ error: "JSON payload exceeds 50 KB." }, { status: 413 });
  }
  if (!requireJson(request)) {
    return Response.json(
      { error: "Viewer enrollment accepts metadata JSON only." },
      { status: 415 },
    );
  }

  const email = await getAuthEmail();
  const invite = email ? await findActiveViewerInvite(email) : null;
  if (!invite) {
    return Response.json(
      { error: "This Google account is not invited to view the vault." },
      { status: 403 },
    );
  }

  const body = (await request.json()) as EnrollBody;
  if (!body.publicKey?.trim()) {
    return Response.json({ error: "publicKey is required." }, { status: 400 });
  }

  const db = getDb();
  await db
    .update(users)
    .set({
      email,
      publicKey: body.publicKey,
      updatedAt: new Date(),
    })
    .where(eq(users.id, invite.userId));

  const [updated] = await db
    .update(secondaryAccounts)
    .set({
      publicKey: body.publicKey,
      displayName: body.displayName?.trim() || invite.displayName || email,
      wrappedSession:
        invite.publicKey === body.publicKey ? invite.wrappedSession : null,
      updatedAt: new Date(),
    })
    .where(eq(secondaryAccounts.id, invite.id))
    .returning({
      id: secondaryAccounts.id,
      publicKey: secondaryAccounts.publicKey,
      displayName: secondaryAccounts.displayName,
    });

  return Response.json({ account: updated });
}
