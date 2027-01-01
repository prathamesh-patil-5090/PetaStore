import { getTelegramErrorMessage } from "@/lib/telegram/errors";

export function getFloodWaitSeconds(error: unknown): number | null {
  if (error && typeof error === "object" && "seconds" in error) {
    const seconds = Number((error as { seconds: unknown }).seconds);
    if (Number.isFinite(seconds) && seconds > 0) {
      return seconds;
    }
  }

  const message = getTelegramErrorMessage(error);
  const named = message.match(/FLOOD_WAIT[_ ]?(\d+)/i);
  if (named) {
    return Number(named[1]);
  }

  const waited = message.match(/wait of (\d+) seconds/i);
  if (waited) {
    return Number(waited[1]);
  }

  return null;
}

export function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function isTransientTelegramError(error: unknown) {
  const message = getTelegramErrorMessage(error);
  return /not connected|timeout|timed out|disconnect|network/i.test(message);
}

export async function withFloodWaitRetry<T>(
  operation: () => Promise<T>,
  options?: {
    maxAttempts?: number;
    onWait?: (seconds: number) => void;
    reconnect?: () => Promise<void>;
  },
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 8;
  let attempt = 0;

  while (true) {
    try {
      return await operation();
    } catch (error) {
      const seconds = getFloodWaitSeconds(error);
      attempt += 1;
      if (seconds != null && attempt < maxAttempts) {
        options?.onWait?.(seconds);
        await sleep((seconds + 1) * 1000);
        continue;
      }
      if (isTransientTelegramError(error) && attempt < maxAttempts) {
        await options?.reconnect?.();
        await sleep(500 * attempt);
        continue;
      }
      throw error;
    }
  }
}
