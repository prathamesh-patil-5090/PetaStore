import { and, eq } from "drizzle-orm";

import { getDb, secondaryAccounts, users } from "@/db";
import { auth } from "@/lib/auth/server";
import {
  isMasterEmail,
  normalizeMasterEmail,
} from "@/lib/auth/constants";

export async function getAuthEmail() {
  const result = await auth.getSession();
  const session =
    result && typeof result === "object" && "data" in result
      ? result.data
      : result;
  const user =
    session && typeof session === "object" && "user" in session
      ? (session.user as { email?: string | null } | null)
      : null;
  return user?.email ? normalizeMasterEmail(user.email) : "";
}

export async function requireMasterAuthSession() {
  const email = await getAuthEmail();
  if (!isMasterEmail(email)) {
    return null;
  }
  return { email };
}

export async function requireMasterWrite() {
  const master = await requireMasterAuthSession();
  if (!master) {
    return Response.json(
      { error: "Only the vault owner can change this vault." },
      { status: 403 },
    );
  }
  return null;
}

export async function findActiveViewerInvite(email: string) {
  if (!email || isMasterEmail(email)) {
    return null;
  }

  const db = getDb();
  const [invite] = await db
    .select({
      id: secondaryAccounts.id,
      userId: secondaryAccounts.userId,
      ownerId: secondaryAccounts.ownerId,
      viewerEmail: secondaryAccounts.viewerEmail,
      displayName: secondaryAccounts.displayName,
      publicKey: secondaryAccounts.publicKey,
      wrappedSession: secondaryAccounts.wrappedSession,
      status: secondaryAccounts.status,
      ownerTelegramUserId: users.telegramUserId,
    })
    .from(secondaryAccounts)
    .innerJoin(users, eq(secondaryAccounts.ownerId, users.id))
    .where(
      and(
        eq(secondaryAccounts.viewerEmail, email),
        eq(secondaryAccounts.status, "active"),
      ),
    )
    .limit(1);

  if (!invite?.ownerTelegramUserId) {
    return null;
  }

  return invite;
}

export async function canReadVault(telegramUserId: string) {
  const email = await getAuthEmail();
  if (!email) {
    return false;
  }
  if (isMasterEmail(email)) {
    return true;
  }

  const invite = await findActiveViewerInvite(email);
  return invite?.ownerTelegramUserId === telegramUserId;
}
