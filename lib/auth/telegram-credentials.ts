import {
  getMasterTelegramCredentials,
  getStoredCredentials,
  type StoredCredentials,
} from "@/lib/db";

export async function loadTelegramCredentialsForMaster(email: string) {
  const bound = await getMasterTelegramCredentials(email);
  if (bound) {
    return bound;
  }

  const session = await getStoredCredentials();
  if (session && credentialsBelongToMaster(session, email)) {
    return session;
  }

  return null;
}

export function credentialsBelongToMaster(
  stored: StoredCredentials | undefined,
  email: string,
) {
  return !stored?.masterEmail || stored.masterEmail === email;
}
