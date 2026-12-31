import { getTelegramErrorMessage } from "@/lib/telegram/errors";

export function formatPlaybackError(error: unknown) {
  if (error instanceof DOMException && error.name === "OperationError") {
    return "OperationError: Web Crypto could not decrypt this media.";
  }

  const telegramMessage = getTelegramErrorMessage(error);
  const message =
    /FLOOD_WAIT|OFFSET_INVALID|FILE_REFERENCE_EXPIRED/i.test(telegramMessage)
      ? telegramMessage
      : error instanceof Error && error.message
        ? error.message
        : telegramMessage;

  if (
    /FLOOD_WAIT|OFFSET_INVALID|FILE_REFERENCE_EXPIRED|OperationError/i.test(
      message,
    )
  ) {
    return message;
  }

  return message || "Could not open this video.";
}
