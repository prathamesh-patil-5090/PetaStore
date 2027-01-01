import { auth } from "@/lib/auth/server";
import { isMasterEmail, normalizeMasterEmail } from "@/lib/auth/constants";

export async function requireMasterAuthSession() {
  const result = await auth.getSession();
  const session =
    result && typeof result === "object" && "data" in result
      ? result.data
      : result;
  const user =
    session && typeof session === "object" && "user" in session
      ? (session.user as { email?: string | null } | null)
      : null;
  const email = user?.email ? normalizeMasterEmail(user.email) : "";
  if (!isMasterEmail(email)) {
    return null;
  }
  return { email };
}
