import {
  exportPrivateKey,
  exportPublicKey,
  generateUserKeyPair,
  importPrivateKey,
  unwrapBytesFromGrant,
} from "@/lib/crypto/sharing";
import { utf8Decode } from "@/lib/crypto/encoding";
import {
  getViewerPrivateKey,
  setStoredVault,
  setViewerPrivateKey,
  type StoredVault,
} from "@/lib/db";
import { setViewerGrantFeks } from "@/lib/media/decrypt";
import type { VaultMediaItem } from "@/lib/media/types";
import {
  connectAuthorizedTelegramClient,
  setTelegramPersistMode,
  type TelegramCredentials,
} from "@/lib/telegram/client";
import type { GramJsClient } from "@/lib/telegram/gramjs";

export type ViewerAccessPayload = {
  role: "viewer";
  email: string;
  ownerTelegramUserId: string;
  displayName: string | null;
  publicKey: string | null;
  enrolled: boolean;
  wrappedSession: string | null;
  grants: Array<{ mediaItemId: string; wrappedFek: string }>;
  items: VaultMediaItem[];
};

type ViewerSessionPayload = TelegramCredentials & {
  session: string;
  vault: StoredVault;
  ownerTelegramUserId: string;
};

function isViewerSessionPayload(value: unknown): value is ViewerSessionPayload {
  if (!value || typeof value !== "object") {
    return false;
  }
  const payload = value as ViewerSessionPayload;
  return (
    Number.isInteger(payload.apiId) &&
    typeof payload.apiHash === "string" &&
    typeof payload.phone === "string" &&
    typeof payload.session === "string" &&
    payload.session.length > 0 &&
    Boolean(payload.vault?.vaultChannelId) &&
    typeof payload.ownerTelegramUserId === "string"
  );
}

export async function fetchViewerAccess() {
  const response = await fetch("/api/viewer-access");
  const payload = (await response.json()) as ViewerAccessPayload & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error ?? "Could not load viewer access.");
  }
  return payload;
}

const VIEWER_PUBLIC_KEY = "petastore-viewer-public";

export async function ensureViewerKeyPair() {
  let privateKey = await getViewerPrivateKey();
  let publicKey = window.localStorage.getItem(VIEWER_PUBLIC_KEY);

  if (!privateKey || !publicKey) {
    const keyPair = await generateUserKeyPair();
    publicKey = await exportPublicKey(keyPair.publicKey);
    const privateKeyBytes = await exportPrivateKey(keyPair.privateKey);
    privateKey = await importPrivateKey(privateKeyBytes);
    await setViewerPrivateKey(privateKey);
    window.localStorage.setItem(VIEWER_PUBLIC_KEY, publicKey);
  }

  const response = await fetch("/api/viewer-access", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ publicKey }),
  });
  const payload = (await response.json()) as { error?: string };
  if (!response.ok) {
    throw new Error(payload.error ?? "Could not enroll this viewer device.");
  }
  return privateKey;
}

export async function restoreViewerVault(): Promise<{
  client: GramJsClient;
  credentials: TelegramCredentials;
  vault: StoredVault;
  ownerTelegramUserId: string;
  items: VaultMediaItem[];
  statusLabel: string;
}> {
  await fetchViewerAccess();
  await ensureViewerKeyPair();

  const granted = await waitForViewerGrant();
  const wrappedSession = granted.wrappedSession;
  if (!wrappedSession) {
    throw new Error(
      "Waiting for the vault owner to unlock PetaStore once so this Gmail account can view every album.",
    );
  }

  const refreshedAccess = granted;

  const privateKey = await getViewerPrivateKey();
  if (!privateKey) {
    throw new Error("Viewer keys are missing on this device.");
  }

  const plaintext = await unwrapBytesFromGrant(
    wrappedSession,
    privateKey,
  );
  const parsed = JSON.parse(utf8Decode(plaintext)) as unknown;
  if (!isViewerSessionPayload(parsed)) {
    throw new Error("The granted viewer session is invalid.");
  }

  setTelegramPersistMode("viewer");
  const restored = await connectAuthorizedTelegramClient(
    {
      apiId: parsed.apiId,
      apiHash: parsed.apiHash,
      phone: parsed.phone,
    },
    parsed.session,
  );
  if (!restored) {
    throw new Error("The granted Telegram session expired. Ask the owner to grant access again.");
  }

  await setStoredVault(parsed.vault);
  setViewerGrantFeks(refreshedAccess.grants);

  return {
    client: restored.client,
    credentials: restored.credentials,
    vault: parsed.vault,
    ownerTelegramUserId: parsed.ownerTelegramUserId,
    items: refreshedAccess.items,
    statusLabel: `Read-only viewer · ${refreshedAccess.email}`,
  };
}

async function waitForViewerGrant() {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    const access = await fetchViewerAccess();
    if (
      access.wrappedSession &&
      access.grants.length >= access.items.length
    ) {
      return access;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 2000));
  }
  return fetchViewerAccess();
}

export async function refreshViewerGrants() {
  const access = await fetchViewerAccess();
  setViewerGrantFeks(access.grants);
  return access;
}
