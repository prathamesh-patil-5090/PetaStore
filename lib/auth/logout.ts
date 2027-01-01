import { signOutMaster } from "@/lib/auth/master";
import { clearMediaCaches } from "@/lib/media/decrypt";
import { forgetMediaMetadata } from "@/lib/media/stream-bridge";
import { lockTelegramSession } from "@/lib/telegram/client";

export async function logoutVaultSession() {
  await lockTelegramSession();
  await signOutMaster();
  clearMediaCaches();
  forgetMediaMetadata();
}
