"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { TelegramLoginModal } from "@/components/telegram-login-modal";
import { VaultWorkspace } from "@/components/vault-workspace";
import {
  loadTelegramFormDefaults,
  requireSignedInMaster,
  saveTelegramDraft,
  signOutMaster,
} from "@/lib/auth/master";
import { getStoredVault, type StoredVault } from "@/lib/db";
import {
  lockTelegramSession,
  restoreTelegramClient,
  type TelegramCredentials,
} from "@/lib/telegram/client";
import { getTelegramErrorMessage } from "@/lib/telegram/errors";
import { ensurePetaStoreVault } from "@/lib/telegram/vault";
import type { GramJsClient } from "@/lib/telegram/gramjs";
import {
  holdUploadWakeLock,
  registerUploadServiceWorker,
  watchUploadLifecycle,
} from "@/lib/upload/background";
import { startUploadWorker } from "@/lib/upload/controller";
import { ensureVaultIdentity } from "@/lib/upload/identity";
import { clearMediaCaches } from "@/lib/media/decrypt";
import { forgetMediaMetadata, registerStreamBridge } from "@/lib/media/stream-bridge";

type Status = "booting" | "signed-out" | "ready" | "error";

let unregisterStreamBridge: (() => void) | null = null;

export function AppShell() {
  const router = useRouter();
  const [status, setStatus] = useState<Status>("booting");
  const [loginOpen, setLoginOpen] = useState(false);
  const [vault, setVault] = useState<StoredVault | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [telegramUserId, setTelegramUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState("Restoring encrypted session…");
  const [masterEmail, setMasterEmail] = useState<string | null>(null);
  const [savedApiId, setSavedApiId] = useState("");
  const [savedApiHash, setSavedApiHash] = useState("");
  const [savedPhone, setSavedPhone] = useState("");

  async function bootstrapVault(
    client: GramJsClient,
    credentials: TelegramCredentials,
  ) {
    setBusyLabel("Preparing PetaStore Vault and Public channel…");
    const record = await ensurePetaStoreVault(client);
    setBusyLabel("Preparing zero-knowledge vault keys…");
    const { identity } = await ensureVaultIdentity(client);
    setVault(record);
    setPhone(credentials.phone);
    setTelegramUserId(identity.telegramUserId);
    startUploadWorker();
    void registerUploadServiceWorker();
    unregisterStreamBridge?.();
    unregisterStreamBridge = registerStreamBridge(identity.telegramUserId);
    watchUploadLifecycle(() => true);
    void holdUploadWakeLock();
    setStatus("ready");
    setError(null);
    setLoginOpen(false);
  }

  useEffect(() => {
    let cancelled = false;

    async function boot() {
      try {
        const master = await requireSignedInMaster();
        if (cancelled) {
          return;
        }
        if (!master) {
          router.replace("/login");
          return;
        }

        setMasterEmail(master.email);
        const defaults = await loadTelegramFormDefaults(master.email);
        if (defaults) {
          setSavedApiId(defaults.apiId);
          setSavedApiHash(defaults.apiHash);
          setSavedPhone(defaults.phone);
        }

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
  }, [router]);

  async function handleLogout() {
    setBusyLabel("Locking vault…");
    setStatus("booting");
    await lockTelegramSession();
    await signOutMaster();
    unregisterStreamBridge?.();
    unregisterStreamBridge = null;
    clearMediaCaches();
    forgetMediaMetadata();
    setVault(null);
    setPhone(null);
    setTelegramUserId(null);
    setStatus("signed-out");
    router.replace("/login");
  }

  const statusLabel =
    status === "booting"
      ? busyLabel
      : status === "error"
        ? error ?? "Could not restore the vault."
        : masterEmail
          ? `Signed in as ${masterEmail}. Connect Telegram to unlock this vault.`
          : "Connect Telegram to unlock this vault. Media stays encrypted in the browser.";

  if (status === "booting" && !masterEmail) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-text-muted">
        Checking master session…
      </div>
    );
  }

  return (
    <>
      <VaultWorkspace
        vault={vault}
        phone={phone}
        telegramUserId={telegramUserId}
        statusLabel={statusLabel}
        connected={status === "ready"}
        onLockVault={() => void handleLogout()}
        onConnect={() => setLoginOpen(true)}
      />
      <TelegramLoginModal
        open={loginOpen}
        onOpenChange={setLoginOpen}
        defaultApiId={savedApiId}
        defaultApiHash={savedApiHash}
        defaultPhone={savedPhone}
        description={
          masterEmail
            ? `Telegram credentials are saved for ${masterEmail}. They stay encrypted on this device after you lock the vault.`
            : "PetaStore talks to Telegram over MTProto in this browser. Your API credentials and encrypted session stay on this device."
        }
        onAuthorized={async ({ client, credentials }) => {
          setStatus("booting");
          try {
            if (masterEmail) {
              await saveTelegramDraft(masterEmail, {
                apiId: String(credentials.apiId),
                apiHash: credentials.apiHash,
                phone: credentials.phone,
              });
            }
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
