import {
  clearSignedInMaster,
  getTelegramDraft,
  setSignedInMaster,
  setTelegramDraft,
} from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto/session";
import {
  credentialsBelongToMaster,
  loadTelegramCredentialsForMaster,
} from "@/lib/auth/telegram-credentials";

export {
  credentialsBelongToMaster,
  loadTelegramCredentialsForMaster,
};

export const DEFAULT_MASTER_EMAIL = "prathampatil7798@gmail.com";

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export function isMasterEmail(email: string | null | undefined) {
  return Boolean(email && normalizeEmail(email) === DEFAULT_MASTER_EMAIL);
}

async function readAuthSession() {
  const { authClient } = await import("@/lib/auth/client");
  const result = await authClient.getSession();
  const session = result && typeof result === "object" && "data" in result ? result.data : result;
  const user =
    session && typeof session === "object" && "user" in session
      ? (session.user as { email?: string | null } | null)
      : null;
  return {
    email: user?.email ?? null,
    signedIn: Boolean(user?.email),
  };
}

export async function signInDefaultMaster() {
  const session = await readAuthSession();
  if (!isMasterEmail(session.email)) {
    throw new Error("Sign in with the master Google account to unlock this vault.");
  }

  const user = {
    email: DEFAULT_MASTER_EMAIL,
    signedInAt: Date.now(),
  };
  await setSignedInMaster(user);
  return user;
}

export async function signOutMaster() {
  try {
    const { authClient } = await import("@/lib/auth/client");
    await authClient.signOut();
  } catch {
    // Local vault lock should still complete if the auth cookie is already gone.
  }
  await clearSignedInMaster();
}

export async function requireSignedInMaster() {
  try {
    const session = await readAuthSession();
    if (!session.signedIn) {
      await clearSignedInMaster();
      return undefined;
    }
    if (!isMasterEmail(session.email)) {
      await signOutMaster();
      return undefined;
    }
    return signInDefaultMaster();
  } catch {
    await clearSignedInMaster();
    return undefined;
  }
}

export async function saveTelegramDraft(
  email: string,
  credentials: { apiId: string; apiHash: string; phone: string },
) {
  await setTelegramDraft({
    apiId: credentials.apiId,
    phone: credentials.phone,
    encryptedApiHash: await encryptSecret(credentials.apiHash),
    masterEmail: email,
    updatedAt: Date.now(),
  });
}

export async function loadTelegramFormDefaults(email: string) {
  const stored = await loadTelegramCredentialsForMaster(email);
  if (stored) {
    try {
      return {
        apiId: String(stored.apiId),
        apiHash: await decryptSecret(stored.encryptedApiHash),
        phone: stored.phone,
      };
    } catch {
      // Fall through to the last typed draft if the wrap key changed.
    }
  }

  const draft = await getTelegramDraft(email);
  if (!draft) {
    return null;
  }

  try {
    return {
      apiId: draft.apiId,
      apiHash: await decryptSecret(draft.encryptedApiHash),
      phone: draft.phone,
    };
  } catch {
    return {
      apiId: draft.apiId,
      apiHash: "",
      phone: draft.phone,
    };
  }
}

