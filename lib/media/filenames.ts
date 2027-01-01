import { decryptMediaFilename, encryptMediaFilename, isEncryptedFilename } from "@/lib/crypto/filename";
import { unwrapMediaFek } from "@/lib/media/decrypt";
import type { VaultMediaItem } from "@/lib/media/types";

export async function decryptVaultMediaItem(
  item: VaultMediaItem,
): Promise<VaultMediaItem> {
  if (!isEncryptedFilename(item.filename)) {
    return item;
  }
  try {
    const fek = await unwrapMediaFek(item);
    return {
      ...item,
      filename: await decryptMediaFilename(item.filename, fek),
    };
  } catch {
    return {
      ...item,
      filename: "Encrypted file",
    };
  }
}

export async function decryptVaultMediaItems(items: VaultMediaItem[]) {
  const decrypted: VaultMediaItem[] = [];
  for (const item of items) {
    decrypted.push(await decryptVaultMediaItem(item));
  }
  return decrypted;
}

export async function fetchVaultMediaList(telegramUserId: string) {
  const response = await fetch(
    `/api/media?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const payload = (await response.json()) as {
    items?: VaultMediaItem[];
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error ?? "Could not load media.");
  }
  return decryptVaultMediaItems(payload.items ?? []);
}

export async function fetchVaultMediaItem(
  mediaId: string,
  telegramUserId: string,
) {
  const response = await fetch(
    `/api/media/${mediaId}?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const payload = (await response.json()) as {
    item?: VaultMediaItem;
    error?: string;
  };
  if (!response.ok || !payload.item) {
    throw new Error(payload.error ?? "Media metadata is unavailable.");
  }
  return decryptVaultMediaItem(payload.item);
}

export async function encryptStoredFilenames(telegramUserId: string) {
  const response = await fetch(
    `/api/media?telegramUserId=${encodeURIComponent(telegramUserId)}`,
  );
  const payload = (await response.json()) as { items?: VaultMediaItem[] };
  for (const item of payload.items ?? []) {
    if (isEncryptedFilename(item.filename)) {
      continue;
    }
    const fek = await unwrapMediaFek(item);
    const filename = await encryptMediaFilename(item.filename, fek);
    await fetch(`/api/media/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ telegramUserId, filename }),
    });
  }
}
