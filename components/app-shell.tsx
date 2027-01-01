"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { TelegramLoginModal } from "@/components/telegram-login-modal";
import {
  VaultPassphraseModal,
  type VaultPassphraseMode,
} from "@/components/vault-passphrase-modal";
import { VaultWorkspace } from "@/components/vault-workspace";
import { logoutVaultSession } from "@/lib/auth/logout";
import {
  loadTelegramFormDefaults,
  requireSignedInMaster,
  saveTelegramDraft,
} from "@/lib/auth/master";
import {
  syncTelegramSessionBackup,
  type TelegramSessionBackup,
} from "@/lib/auth/telegram-session-backup";
import { getStoredVault, type StoredVault } from "@/lib/db";
import { type TelegramCredentials } from "@/lib/telegram/client";
import {
  restoreMasterTelegram,
  unlockMasterTelegramBackup,
} from "@/lib/telegram/master-restore";
import { getTelegramErrorMessage } from "@/lib/telegram/errors";
import { ensurePetaStoreVault } from "@/lib/telegram/vault";
import type { GramJsClient } from "@/lib/telegram/gramjs";
import {
  holdUploadWakeLock,
  registerUploadServiceWorker,
  watchUploadLifecycle,
} from "@/lib/upload/background";
import { startUploadWorker } from "@/lib/upload/controller";
import {
  completeVaultPassphraseSetup,
  ensureVaultIdentity,
  unlockVaultWithPassphrase,
  type VaultIdentityReady,
} from "@/lib/upload/identity";
import { registerStreamBridge } from "@/lib/media/stream-bridge";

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
  const [credentialsSaved, setCredentialsSaved] = useState(false);
  const [savedApiId, setSavedApiId] = useState("");
  const [savedApiHash, setSavedApiHash] = useState("");
  const [savedPhone, setSavedPhone] = useState("");
  const [pendingClient, setPendingClient] = useState<GramJsClient | null>(null);
  const [pendingCredentials, setPendingCredentials] =
    useState<TelegramCredentials | null>(null);
  const [pendingVault, setPendingVault] = useState<StoredVault | null>(null);
  const [pendingBackup, setPendingBackup] =
    useState<TelegramSessionBackup | null>(null);
  const [passphraseMode, setPassphraseMode] =
    useState<VaultPassphraseMode | null>(null);
  const [passphraseBusy, setPassphraseBusy] = useState(false);
  const [passphraseError, setPassphraseError] = useState<string | null>(null);

  async function finishVaultReady(
    record: StoredVault,
    credentials: TelegramCredentials,
    identity: VaultIdentityReady["identity"],
  ) {
    setVault(record);
    setPhone(credentials.phone);
    setTelegramUserId(identity.telegramUserId);
    setPendingClient(null);
    setPendingCredentials(null);
    setPendingVault(null);
    setPendingBackup(null);
    setPassphraseMode(null);
    void syncTelegramSessionBackup().catch(() => {
      // The vault can still open if the encrypted backup upload fails.
    });
    setPassphraseError(null);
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

  async function bootstrapVault(
    client: GramJsClient,
    credentials: TelegramCredentials,
  ) {
    setBusyLabel("Preparing PetaStore Vault and Public channel…");
    const record = await ensurePetaStoreVault(client);
    setBusyLabel("Preparing zero-knowledge vault keys…");
    const gate = await ensureVaultIdentity(client);
    if (gate.status !== "ready") {
      setPendingClient(client);
      setPendingCredentials(credentials);
      setPendingVault(record);
      setPassphraseMode(gate.status === "setup-passphrase" ? "setup" : "unlock");
      setPassphraseError(null);
      setVault(record);
      setPhone(credentials.phone);
      setTelegramUserId(gate.telegramUserId);
      setStatus("signed-out");
      setLoginOpen(false);
      return;
    }

    await finishVaultReady(record, credentials, gate.identity);
  }

  async function handlePassphraseSubmit(passphrase: string) {
    if (!passphraseMode) {
      return;
    }
    setPassphraseBusy(true);
    setPassphraseError(null);
    try {
      if (pendingBackup) {
        setBusyLabel("Restoring Telegram from the encrypted backup…");
        setStatus("booting");
        const restored = await unlockMasterTelegramBackup(
          pendingBackup,
          passphrase,
        );
        setPendingBackup(null);
        setPassphraseMode(null);
        await bootstrapVault(restored.client, restored.credentials);
        return;
      }

      if (!pendingClient || !pendingCredentials || !pendingVault) {
        return;
      }
      const ready =
        passphraseMode === "setup"
          ? await completeVaultPassphraseSetup(pendingClient, passphrase)
          : await unlockVaultWithPassphrase(pendingClient, passphrase);
      await finishVaultReady(pendingVault, pendingCredentials, ready.identity);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not unlock the vault.";
      setStatus("signed-out");
      if (message.includes("saved Telegram session expired")) {
        setPendingBackup(null);
        setPassphraseMode(null);
        setLoginOpen(true);
        setError(message);
        return;
      }
      setPassphraseError(message);
    } finally {
      setPassphraseBusy(false);
    }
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
          setCredentialsSaved(true);
          setSavedApiId(defaults.apiId);
          setSavedApiHash(defaults.apiHash);
          setSavedPhone(defaults.phone);
        } else {
          setCredentialsSaved(false);
        }

        const restored = await restoreMasterTelegram();
        if (cancelled) {
          return;
        }
        if (restored.status === "needs-telegram") {
          setStatus("signed-out");
          setLoginOpen(true);
          return;
        }
        if (restored.status === "needs-passphrase") {
          setPendingBackup(restored.backup);
          setPassphraseMode("unlock");
          setStatus("signed-out");
          setLoginOpen(false);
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
    await logoutVaultSession();
    unregisterStreamBridge?.();
    unregisterStreamBridge = null;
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
          ? `Signed in as ${masterEmail}. Unlock the vault to restore Telegram.`
          : "Unlock the vault to restore Telegram. Media stays encrypted in the browser.";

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
      <VaultPassphraseModal
        open={passphraseMode !== null}
        mode={passphraseMode ?? "unlock"}
        busy={passphraseBusy}
        error={passphraseError}
        onSubmit={handlePassphraseSubmit}
      />
      <TelegramLoginModal
        open={loginOpen}
        onOpenChange={setLoginOpen}
        defaultApiId={savedApiId}
        defaultApiHash={savedApiHash}
        defaultPhone={savedPhone}
        description={
          masterEmail && credentialsSaved
            ? `Telegram credentials are saved for ${masterEmail}. They stay encrypted in this browser after you lock the vault.`
            : masterEmail
              ? `Connect Telegram once for ${masterEmail}. Later logins restore the encrypted session after you unlock the vault passphrase.`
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
              setCredentialsSaved(true);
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
