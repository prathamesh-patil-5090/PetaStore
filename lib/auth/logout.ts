import { signOutMaster } from "@/lib/auth/master";
import { clearMediaCaches, setViewerGrantFeks } from "@/lib/media/decrypt";
import { forgetMediaMetadata } from "@/lib/media/stream-bridge";
import {
  lockTelegramSession,
  setTelegramPersistMode,
} from "@/lib/telegram/client";

export async function logoutVaultSession() {
  await lockTelegramSession();
  await signOutMaster();
  setViewerGrantFeks(null);
  setTelegramPersistMode("master");
  clearMediaCaches();
  forgetMediaMetadata();
}
