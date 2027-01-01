import { authClient } from "@/lib/auth/client";
import { isMasterEmail, normalizeMasterEmail } from "@/lib/auth/constants";
import { signOutMaster } from "@/lib/auth/master";

export type SignedInAccount =
  | { role: "master"; email: string }
  | { role: "viewer"; email: string };

async function readSessionEmail() {
  const result = await authClient.getSession();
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

export async function resolveSignedInAccount(): Promise<SignedInAccount | null> {
  const email = await readSessionEmail();
  if (!email) {
    return null;
  }
  if (isMasterEmail(email)) {
    return { role: "master", email };
  }

  const response = await fetch("/api/viewer-access");
  if (response.ok) {
    return { role: "viewer", email };
  }

  await signOutMaster();
  return null;
}
