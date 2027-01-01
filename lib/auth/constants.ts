export const DEFAULT_MASTER_EMAIL = "prathampatil7798@gmail.com";

export function normalizeMasterEmail(email: string) {
  return email.trim().toLowerCase();
}

export function isMasterEmail(email: string | null | undefined) {
  return Boolean(email && normalizeMasterEmail(email) === DEFAULT_MASTER_EMAIL);
}
