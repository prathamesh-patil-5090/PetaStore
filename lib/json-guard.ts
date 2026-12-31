import { MAX_METADATA_JSON_BYTES } from "@/lib/upload/constants";

export function jsonPayloadTooLarge(request: Request) {
  const length = Number(request.headers.get("content-length") ?? "0");
  return Number.isFinite(length) && length > MAX_METADATA_JSON_BYTES;
}

export function requireJson(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  return contentType.includes("application/json");
}
