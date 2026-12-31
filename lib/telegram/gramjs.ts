import { ensureGramJsBrowserGlobals } from "@/lib/gramjs-polyfill";

export async function loadGramJs() {
  if (typeof indexedDB === "undefined") {
    throw new Error("GramJS can only run in the browser.");
  }

  ensureGramJsBrowserGlobals();

  const { Api, TelegramClient, password, sessions } = await import("telegram");

  return {
    Api,
    TelegramClient,
    password,
    StringSession: sessions.StringSession,
  };
}

export type GramJsModule = Awaited<ReturnType<typeof loadGramJs>>;
export type GramJsClient = InstanceType<GramJsModule["TelegramClient"]>;
