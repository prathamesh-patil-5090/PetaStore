import { randomBytes } from "@/lib/crypto/encoding";

const OPAQUE_FILENAME = /^[a-f0-9]{32}\.bin$/i;

export function opaqueTelegramFilename() {
  return `${Array.from(randomBytes(16), (byte) => byte.toString(16).padStart(2, "0")).join("")}.bin`;
}

export function isOpaqueTelegramFilename(filename: string | null | undefined) {
  return Boolean(filename && OPAQUE_FILENAME.test(filename));
}
