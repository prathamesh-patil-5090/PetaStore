"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { MaterialIcon } from "@/components/material-icon";
import { MobileBottomNav } from "@/components/mobile-vault-chrome";
import { TelegramLoginModal } from "@/components/telegram-login-modal";
import { ThemeToggle } from "@/components/theme-toggle";
import { resolveSignedInAccount } from "@/lib/auth/account";
import {
  VaultPassphraseModal,
  type VaultPassphraseMode,
} from "@/components/vault-passphrase-modal";
import { Button } from "@/components/ui/button";
import {
  grantLibraryToSecondary,
  inviteGmailViewer,
  revokeSecondaryAccess,
  type SecondaryAccountRecord,
  syncViewerLibraryGrant,
} from "@/lib/access/secondary";
import { fetchVaultMediaList } from "@/lib/media/filenames";
import { createAlbumShareLink, ensureShareAlbum } from "@/lib/access/share";
import { logoutVaultSession } from "@/lib/auth/logout";
import {
  loadTelegramFormDefaults,
  requireSignedInMaster,
} from "@/lib/auth/master";
import { getStoredShareKey } from "@/lib/db";
import { getActiveClient, getActiveCredentials } from "@/lib/telegram/client";
import {
  restoreMasterTelegram,
  unlockMasterTelegramBackup,
} from "@/lib/telegram/master-restore";
import type { TelegramSessionBackup } from "@/lib/auth/telegram-session-backup";
import { getTelegramErrorMessage } from "@/lib/telegram/errors";
import { ensurePetaStoreVault } from "@/lib/telegram/vault";
import {
  completeVaultPassphraseSetup,
  ensureVaultIdentity,
  unlockVaultWithPassphrase,
} from "@/lib/upload/identity";
import type { GramJsClient } from "@/lib/telegram/gramjs";

type AlbumRow = { id: string; title: string; itemCount: number };
type ShareRow = {
  id: string;
  albumId: string;
  albumTitle?: string;
  createdAt: string;
  expiresAt: string | null;
};
type MediaRow = { id: string; filename: string };

export function AccessSettings() {
  const router = useRouter();
  const [booting, setBooting] = useState(true);
  const [connected, setConnected] = useState(false);
  const [telegramUserId, setTelegramUserId] = useState<string | null>(null);
  const [apiId, setApiId] = useState("");
  const [apiHash, setApiHash] = useState("");
  const [savedPhone, setSavedPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [masterLoginOpen, setMasterLoginOpen] = useState(false);
  const [account, setAccount] = useState<SecondaryAccountRecord | null>(null);
  const [viewerEmail, setViewerEmail] = useState("");
  const [grantCount, setGrantCount] = useState(0);
  const [shareProgress, setShareProgress] = useState<string | null>(null);
  const [albums, setAlbums] = useState<AlbumRow[]>([]);
  const [links, setLinks] = useState<ShareRow[]>([]);
  const [media, setMedia] = useState<MediaRow[]>([]);
  const [albumTitle, setAlbumTitle] = useState("Shared album");
  const [selectedAlbumId, setSelectedAlbumId] = useState("");
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pendingClient, setPendingClient] = useState<GramJsClient | null>(null);
  const [pendingBackup, setPendingBackup] =
    useState<TelegramSessionBackup | null>(null);
  const [passphraseMode, setPassphraseMode] =
    useState<VaultPassphraseMode | null>(null);
  const [passphraseBusy, setPassphraseBusy] = useState(false);
  const [passphraseError, setPassphraseError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const loadAccessState = useCallback(async (userId: string) => {
    const [accountPayload, grantPayload, albumPayload, linkPayload, mediaPayload] =
      await Promise.all([
        fetch(`/api/secondary-accounts?telegramUserId=${encodeURIComponent(userId)}`).then((res) =>
          res.json(),
        ),
        fetch(`/api/access-grants?telegramUserId=${encodeURIComponent(userId)}`).then((res) =>
          res.json(),
        ),
        fetch(`/api/albums?telegramUserId=${encodeURIComponent(userId)}`).then((res) => res.json()),
        fetch(`/api/share-links?telegramUserId=${encodeURIComponent(userId)}`).then((res) =>
          res.json(),
        ),
        fetchVaultMediaList(userId).then((items) => ({ items })),
      ]);

    const nextAccount = (accountPayload.account ?? null) as SecondaryAccountRecord | null;
    setAccount(nextAccount);
    setGrantCount((grantPayload.grants ?? []).length);
    setAlbums(albumPayload.albums ?? []);
    setLinks(linkPayload.links ?? []);
    setMedia(
      ((mediaPayload.items ?? []) as Array<{ id: string; filename: string }>).map((item) => ({
        id: item.id,
        filename: item.filename,
      })),
    );
    if (nextAccount?.viewerEmail) {
      setViewerEmail(nextAccount.viewerEmail);
    }
    if (!selectedAlbumId && albumPayload.albums?.[0]?.id) {
      setSelectedAlbumId(albumPayload.albums[0].id);
    }
    return nextAccount;
  }, [selectedAlbumId]);

  const bootMaster = useCallback(async () => {
    try {
      const accountSession = await resolveSignedInAccount();
      if (!accountSession) {
        router.replace("/login");
        return;
      }
      if (accountSession.role === "viewer") {
        router.replace("/");
        return;
      }
      const master = await requireSignedInMaster();
      if (!master) {
        router.replace("/login");
        return;
      }
      const defaults = await loadTelegramFormDefaults(master.email);
      if (defaults) {
        setApiId(defaults.apiId);
        setApiHash(defaults.apiHash);
        setSavedPhone(defaults.phone);
      }
      const restored = await restoreMasterTelegram();
      if (restored.status === "needs-telegram") {
        setConnected(false);
        setTelegramUserId(null);
        setMasterLoginOpen(true);
        return;
      }
      if (restored.status === "needs-passphrase") {
        setConnected(false);
        setPendingBackup(restored.backup);
        setTelegramUserId(restored.backup.telegramUserId);
        setPassphraseMode("unlock");
        setPassphraseError(null);
        return;
      }
      const credentials = getActiveCredentials();
      if (credentials) {
        setApiId(String(credentials.apiId));
        setApiHash(credentials.apiHash);
      }
      await ensurePetaStoreVault(restored.client);
      const gate = await ensureVaultIdentity(restored.client);
      if (gate.status !== "ready") {
        setPendingClient(restored.client);
        setTelegramUserId(gate.telegramUserId);
        setConnected(false);
        setPassphraseMode(
          gate.status === "setup-passphrase" ? "setup" : "unlock",
        );
        setPassphraseError(null);
        return;
      }
      setPendingClient(null);
      setPassphraseMode(null);
      setTelegramUserId(gate.identity.telegramUserId);
      setConnected(true);
      const linked = await loadAccessState(gate.identity.telegramUserId);
      if (linked?.status === "active" && linked.enrolled) {
        try {
          const count = await syncViewerLibraryGrant(gate.identity.telegramUserId);
          setNotice(`Viewer can read ${count} files across every album.`);
          await loadAccessState(gate.identity.telegramUserId);
        } catch {
          // The owner can grant again after the viewer enrolls.
        }
      }
      setError(null);
    } catch (err) {
      setError(getTelegramErrorMessage(err));
    } finally {
      setBooting(false);
    }
  }, [loadAccessState, router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void bootMaster();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [bootMaster]);

  const activeAccount = account?.status === "active" ? account : null;

  const canShare = useMemo(() => media.length > 0, [media.length]);

  async function handleLinkSecondary() {
    if (!telegramUserId) {
      return;
    }
    setBusy("link");
    setError(null);
    try {
      const linked = await inviteGmailViewer(telegramUserId, viewerEmail);
      setNotice(
        `Invited ${linked.viewerEmail ?? viewerEmail}. After they sign in once, unlock this vault to share every album as read-only.`,
      );
      await loadAccessState(telegramUserId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not invite that Gmail account.");
    } finally {
      setBusy(null);
    }
  }

  async function handleGrantLibrary() {
    if (!telegramUserId || !activeAccount) {
      return;
    }
    setBusy("grant");
    setError(null);
    try {
      const count = await grantLibraryToSecondary(telegramUserId, activeAccount);
      setNotice(`Granted read-only access for ${count} files.`);
      await loadAccessState(telegramUserId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not grant library access.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRevokeAccess() {
    if (!telegramUserId) {
      return;
    }
    setBusy("revoke");
    setError(null);
    try {
      const result = await revokeSecondaryAccess(telegramUserId);
      setNotice(
        `Revoked viewer access and deleted ${result.deletedGrants} grants.`,
      );
      await loadAccessState(telegramUserId);
    } catch (err) {
      setError(err instanceof Error ? err.message : getTelegramErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleCreateShare() {
    if (!telegramUserId) {
      return;
    }
    setBusy("share");
    setError(null);
    setCreatedUrl(null);
    try {
      let albumId = selectedAlbumId;
      if (!albumId) {
        albumId = await ensureShareAlbum(
          telegramUserId,
          albumTitle.trim() || "Shared album",
          media.map((item) => item.id),
        );
      }
      const created = await createAlbumShareLink({
        telegramUserId,
        albumId,
        onProgress: setShareProgress,
      });
      setCreatedUrl(created.url);
      setNotice("Share link created. The decryption key stays in the URL fragment.");
      await loadAccessState(telegramUserId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create share link.");
    } finally {
      setShareProgress(null);
      setBusy(null);
    }
  }

  async function handleCopyLink(token: string) {
    const stored = await getStoredShareKey(token);
    const url = stored?.url ?? `${window.location.origin}/s/${token}`;
    await navigator.clipboard.writeText(url);
    setNotice(
      stored
        ? "Share URL copied, including the #key fragment."
        : "Copied the share path. The original #key fragment is only stored in this browser after creation.",
    );
  }

  async function handleRevokeLink(token: string) {
    if (!telegramUserId) {
      return;
    }
    setBusy(token);
    setError(null);
    try {
      const response = await fetch(
        `/api/share-links/${token}?telegramUserId=${encodeURIComponent(telegramUserId)}`,
        { method: "DELETE" },
      );
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error ?? "Could not revoke share link.");
      }
      setNotice("Share link revoked.");
      await loadAccessState(telegramUserId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke share link.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePassphraseSubmit(passphrase: string) {
    if (!passphraseMode || passphraseMode === "original-device") {
      return;
    }
    setPassphraseBusy(true);
    setPassphraseError(null);
    try {
      if (pendingBackup) {
        await unlockMasterTelegramBackup(pendingBackup, passphrase);
        const telegramUserId = pendingBackup.telegramUserId;
        setPendingBackup(null);
        setPendingClient(null);
        setPassphraseMode(null);
        setTelegramUserId(telegramUserId);
        setConnected(true);
        await loadAccessState(telegramUserId);
        setError(null);
        return;
      }

      if (!pendingClient) {
        return;
      }
      const ready =
        passphraseMode === "setup"
          ? await completeVaultPassphraseSetup(pendingClient, passphrase)
          : await unlockVaultWithPassphrase(pendingClient, passphrase);
      setPendingClient(null);
      setPassphraseMode(null);
      setTelegramUserId(ready.identity.telegramUserId);
      setConnected(true);
      await loadAccessState(ready.identity.telegramUserId);
      setError(null);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not unlock the vault.";
      if (message.includes("saved Telegram session expired")) {
        setPendingBackup(null);
        setPassphraseMode(null);
        setMasterLoginOpen(true);
        setError(message);
        return;
      }
      setPassphraseError(message);
    } finally {
      setPassphraseBusy(false);
    }
  }

  async function handleLogout() {
    setLoggingOut(true);
    setError(null);
    try {
      await logoutVaultSession();
      router.replace("/login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log out.");
      setLoggingOut(false);
    }
  }

  const vaultReady = Boolean(getActiveClient()) && Boolean(telegramUserId);

  return (
    <div className="flex min-h-screen bg-canvas text-text-primary">
      <AppSidebar
        active="access-control"
        connected={connected}
        mobileOpen={mobileNavOpen}
        onMobileOpenChange={setMobileNavOpen}
      />
      <div className="flex min-w-0 flex-1 flex-col">
      <header className="border-b border-border-subtle bg-surface-elevated">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-md px-lg py-md">
          <div className="flex min-w-0 items-center gap-md">
            <div className="min-w-0">
              <p className="font-mono text-mono-sm text-text-muted">PetaStore</p>
              <h1 className="truncate font-headline text-headline-md">
                <span className="min-[480px]:hidden">Settings</span>
                <span className="hidden min-[480px]:inline">Access settings</span>
              </h1>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-sm">
            <ThemeToggle compact />
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-sm rounded-button border border-border-subtle px-md py-sm font-label text-label-lg text-text-primary hover:bg-surface-hover"
            >
              <MaterialIcon name="arrow_back" size={18} />
              <span className="hidden sm:inline">Back to vault</span>
              <span className="sm:hidden">Vault</span>
            </Link>
            <button
              type="button"
              disabled={loggingOut}
              aria-label={loggingOut ? "Logging out" : "Log out"}
              onClick={() => void handleLogout()}
              className="hidden shrink-0 items-center gap-sm rounded-button bg-error px-md py-sm font-label text-label-lg text-on-error transition-opacity duration-120 ease-out hover:opacity-90 disabled:opacity-60 min-[480px]:inline-flex"
            >
              <MaterialIcon name="logout" size={18} />
              <span className="hidden md:inline">
                {loggingOut ? "Logging out…" : "Log out"}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-5xl gap-lg px-lg py-xl pb-28 md:pb-xl">
        {booting ? (
          <p className="text-body-md text-text-muted">Restoring master Telegram session…</p>
        ) : null}

        {!connected && !booting ? (
          <section className="rounded-card border border-border-subtle bg-surface-elevated p-xl">
            <h2 className="font-title text-title-lg">Master session required</h2>
            <p className="mt-sm text-body-md text-text-muted">
              Connect the master Telegram account to manage secondary access and share links.
            </p>
            <Button className="mt-lg" onClick={() => setMasterLoginOpen(true)}>
              Connect master account
            </Button>
          </section>
        ) : null}

        {error ? (
          <p className="rounded-card border border-error/40 bg-error-container px-lg py-md text-body-md text-on-error-container">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="rounded-card border border-border-subtle bg-surface-elevated px-lg py-md text-body-md">
            {notice}
          </p>
        ) : null}

        {connected ? (
          <>
            <section className="rounded-card border border-border-subtle bg-surface-elevated p-xl">
              <h2 className="font-title text-title-lg">Secondary account</h2>
              <p className="mt-sm text-body-md text-text-muted">
                Invite a Gmail account as a read-only viewer. After they sign in
                and you unlock this vault, they can see every album. They cannot
                upload, change, or delete files.
              </p>
              <label className="mt-lg grid gap-1.5">
                <span className="font-label text-label-md">Viewer Gmail</span>
                <input
                  className="h-10 rounded-input border border-border-subtle bg-canvas px-md text-body-md"
                  type="email"
                  value={viewerEmail}
                  onChange={(event) => setViewerEmail(event.target.value)}
                  placeholder="friend@gmail.com"
                />
              </label>
              <dl className="mt-lg grid gap-sm font-mono text-mono-sm">
                <div>Status: {activeAccount ? "active" : "not linked"}</div>
                <div>Viewer Gmail: {activeAccount?.viewerEmail ?? "—"}</div>
                <div>Display name: {activeAccount?.displayName ?? "—"}</div>
                <div>
                  Viewer device: {activeAccount?.enrolled ? "signed in once" : "waiting for first login"}
                </div>
                <div>Access grant: {activeAccount?.granted ? "ready" : "not granted"}</div>
                <div>Active grants: {grantCount}</div>
              </dl>
              <div className="mt-lg flex flex-wrap gap-sm">
                <Button
                  disabled={!vaultReady || busy !== null || !viewerEmail.trim()}
                  onClick={() => void handleLinkSecondary()}
                >
                  {activeAccount ? "Update viewer Gmail" : "Link Gmail viewer"}
                </Button>
                <Button
                  variant="outline"
                  disabled={!activeAccount || busy !== null}
                  onClick={() => void handleGrantLibrary()}
                >
                  Grant all albums
                </Button>
                <Button
                  variant="destructive"
                  disabled={!activeAccount || busy !== null}
                  onClick={() => void handleRevokeAccess()}
                >
                  Revoke Access
                </Button>
              </div>
            </section>

            <section className="rounded-card border border-border-subtle bg-surface-elevated p-xl">
              <h2 className="font-title text-title-lg">#fragment share links</h2>
              <p className="mt-sm text-body-md text-text-muted">
                Album keys are wrapped with a random K_share that lives only in the URL hash.
                Encrypted copies are published to the public channel so friends can download
                ciphertext without the vault session.
              </p>
              <div className="mt-lg grid gap-md md:grid-cols-[1fr_auto]">
                <label className="grid gap-1.5">
                  <span className="font-label text-label-md">Album</span>
                  <select
                    className="h-10 rounded-input border border-border-subtle bg-canvas px-md text-body-md"
                    value={selectedAlbumId}
                    onChange={(event) => setSelectedAlbumId(event.target.value)}
                  >
                    <option value="">Entire library</option>
                    {albums.map((album) => (
                      <option key={album.id} value={album.id}>
                        {album.title} · {album.itemCount} items
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1.5">
                  <span className="font-label text-label-md">New album title</span>
                  <input
                    className="h-10 rounded-input border border-border-subtle bg-canvas px-md text-body-md"
                    value={albumTitle}
                    onChange={(event) => setAlbumTitle(event.target.value)}
                  />
                </label>
              </div>
              <Button
                className="mt-lg"
                disabled={!canShare || busy !== null}
                onClick={() => void handleCreateShare()}
              >
                {busy === "share" ? "Creating share link…" : "Create share link"}
              </Button>
              {shareProgress ? (
                <p className="mt-md text-body-md text-text-muted">{shareProgress}</p>
              ) : null}
              {createdUrl ? (
                <p className="mt-md break-all font-mono text-mono-sm text-text-muted">{createdUrl}</p>
              ) : null}

              <ul className="mt-xl grid gap-sm">
                {links.length === 0 ? (
                  <li className="text-body-md text-text-muted">No active share links.</li>
                ) : (
                  links.map((link) => (
                    <li
                      key={link.id}
                      className="flex flex-wrap items-center justify-between gap-sm rounded-button border border-border-subtle px-md py-sm"
                    >
                      <div>
                        <p className="font-label text-label-lg">
                          {link.albumTitle ?? "Shared album"}
                        </p>
                        <p className="font-mono text-mono-sm text-text-muted">/s/{link.id}</p>
                      </div>
                      <div className="flex gap-sm">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleCopyLink(link.id)}
                        >
                          Copy
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={busy !== null}
                          onClick={() => void handleRevokeLink(link.id)}
                        >
                          Revoke link
                        </Button>
                      </div>
                    </li>
                  ))
                )}
              </ul>
            </section>
          </>
        ) : null}

        <section className="rounded-card border border-border-subtle bg-surface-elevated p-xl">
          <h2 className="font-title text-title-lg">Account</h2>
          <p className="mt-sm text-body-md text-text-muted">
            Log out of this browser. Google sign-in is required to open the vault
            again. The encrypted Telegram session restores after you unlock the
            vault passphrase.
          </p>
          <button
            type="button"
            disabled={loggingOut}
            onClick={() => void handleLogout()}
            className="mt-lg inline-flex items-center gap-sm rounded-button bg-error px-lg py-sm font-label text-label-lg text-on-error transition-opacity duration-120 ease-out hover:opacity-90 disabled:opacity-60"
          >
            <MaterialIcon name="logout" size={18} />
            <span>{loggingOut ? "Logging out…" : "Log out"}</span>
          </button>
        </section>
      </main>

      <VaultPassphraseModal
        open={passphraseMode !== null}
        mode={passphraseMode ?? "unlock"}
        busy={passphraseBusy}
        error={passphraseError}
        onSubmit={handlePassphraseSubmit}
      />
      <TelegramLoginModal
        open={masterLoginOpen}
        onOpenChange={setMasterLoginOpen}
        defaultApiId={apiId}
        defaultApiHash={apiHash}
        defaultPhone={savedPhone}
        description="Telegram credentials for the signed-in master user stay encrypted on this device after you lock the vault."
        onAuthorized={async () => {
          setBooting(true);
          setError(null);
          await bootMaster();
        }}
      />
      </div>
      <MobileBottomNav active="access-control" />
    </div>
  );
}
