import { and, eq } from "drizzle-orm";

import { getDb, shareLinks, users } from "@/db";
import { requireMasterWrite } from "@/lib/auth/session-server";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireMasterWrite();
  if (denied) {
    return denied;
  }
  const { id } = await context.params;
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

  const deleted = await db
    .delete(shareLinks)
    .where(and(eq(shareLinks.id, id), eq(shareLinks.createdBy, owner.id)))
    .returning({ id: shareLinks.id });

  if (deleted.length === 0) {
    return Response.json({ error: "Share link not found." }, { status: 404 });
  }

  return Response.json({ id: deleted[0].id });
}
