"use client";

import { useEffect, useState } from "react";

import { TelegramLoginModal } from "@/components/telegram-login-modal";
import { VaultWorkspace } from "@/components/vault-workspace";
import { getStoredVault, type StoredVault } from "@/lib/db";
import {
  logoutTelegram,
  restoreTelegramClient,
  type TelegramCredentials,
} from "@/lib/telegram/client";
import { getTelegramErrorMessage } from "@/lib/telegram/errors";
import { ensurePetaStoreVault } from "@/lib/telegram/vault";
import type { GramJsClient } from "@/lib/telegram/gramjs";

type Status = "booting" | "signed-out" | "ready" | "error";

export function AppShell() {
  const [status, setStatus] = useState<Status>("booting");
  const [loginOpen, setLoginOpen] = useState(false);
  const [vault, setVault] = useState<StoredVault | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState("Restoring encrypted session…");

  async function bootstrapVault(
    client: GramJsClient,
    credentials: TelegramCredentials,
  ) {
    setBusyLabel("Preparing PetaStore Vault and Public channel…");
    const record = await ensurePetaStoreVault(client);
    setVault(record);
    setPhone(credentials.phone);
    setStatus("ready");
    setError(null);
  }

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        const restored = await restoreTelegramClient();
        if (cancelled) {
          return;
        }
        if (!restored) {
          setStatus("signed-out");
          setLoginOpen(true);
          return;
        }
        await bootstrapVault(restored.client, restored.credentials);
      } catch (err) {
        if (!cancelled) {
          setError(getTelegramErrorMessage(err));
          setStatus("error");
        }
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleLogout() {
    setBusyLabel("Locking vault…");
    setStatus("booting");
    await logoutTelegram();
    setVault(null);
    setPhone(null);
    setStatus("signed-out");
    setLoginOpen(true);
  }

  const statusLabel =
    status === "booting"
      ? busyLabel
      : status === "error"
        ? error ?? "Could not restore the vault."
        : "Connect Telegram to unlock this vault. Media stays encrypted in the browser.";

  return (
    <>
      <VaultWorkspace
        vault={vault}
        phone={phone}
        statusLabel={statusLabel}
        connected={status === "ready"}
        onLockVault={() => void handleLogout()}
        onConnect={() => setLoginOpen(true)}
      />
      <TelegramLoginModal
        open={loginOpen}
        onOpenChange={setLoginOpen}
        onAuthorized={async ({ client, credentials }) => {
          setStatus("booting");
          try {
            await bootstrapVault(client, credentials);
          } catch (err) {
            const cached = await getStoredVault();
            setVault(cached ?? null);
            setError(getTelegramErrorMessage(err));
            setStatus("error");
          }
        }}
      />
    </>
  );
}
