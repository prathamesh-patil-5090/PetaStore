import {
  fetchTelegramSessionBackup,
  restoreTelegramFromBackup,
  tryRestoreTelegramFromBackup,
  type TelegramSessionBackup,
} from "@/lib/auth/telegram-session-backup";
import {
  restoreTelegramClient,
  type TelegramCredentials,
} from "@/lib/telegram/client";
import type { GramJsClient } from "@/lib/telegram/gramjs";
import {
  unlockVaultIdentityWithPassphrase,
  type VaultIdentityReady,
} from "@/lib/upload/identity";

export type MasterTelegramRestore =
  | {
      status: "ready";
      client: GramJsClient;
      credentials: TelegramCredentials;
    }
  | { status: "needs-passphrase"; backup: TelegramSessionBackup }
  | { status: "needs-telegram" };

export async function restoreMasterTelegram(): Promise<MasterTelegramRestore> {
  const local = await restoreTelegramClient();
  if (local) {
    return { status: "ready", ...local };
  }

  const backup = await fetchTelegramSessionBackup();
  if (!backup) {
    return { status: "needs-telegram" };
  }

  const restored = await tryRestoreTelegramFromBackup(backup);
  if (restored) {
    return { status: "ready", ...restored };
  }

  return { status: "needs-passphrase", backup };
}

export async function unlockMasterTelegramBackup(
  backup: TelegramSessionBackup,
  passphrase: string,
): Promise<{
  client: GramJsClient;
  credentials: TelegramCredentials;
  identity: VaultIdentityReady;
}> {
  const identity = await unlockVaultIdentityWithPassphrase(
    backup.telegramUserId,
    passphrase,
  );
  const restored = await restoreTelegramFromBackup(backup, identity.masterKey);
  if (!restored) {
    throw new Error(
      "The saved Telegram session expired. Connect Telegram again to continue.",
    );
  }
  return { ...restored, identity };
}
