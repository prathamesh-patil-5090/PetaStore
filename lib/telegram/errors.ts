export function getTelegramErrorMessage(error: unknown): string {
  if (!error) {
    return "Unknown Telegram error.";
  }

  if (typeof error === "object") {
    const maybeRpc = error as {
      errorMessage?: string;
      message?: string;
    };
    if (maybeRpc.errorMessage) {
      return maybeRpc.errorMessage;
    }
    if (maybeRpc.message) {
      return maybeRpc.message;
    }
  }

  return String(error);
}

export function isSessionPasswordNeeded(error: unknown) {
  return getTelegramErrorMessage(error).includes("SESSION_PASSWORD_NEEDED");
}
