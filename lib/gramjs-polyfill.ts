import { Buffer } from "buffer";
import process from "process";

type BrowserGlobals = typeof globalThis & {
  Buffer?: typeof Buffer;
  process?: typeof process;
  global?: typeof globalThis;
};

export function ensureGramJsBrowserGlobals() {
  const scope = globalThis as BrowserGlobals;

  if (!scope.Buffer) {
    scope.Buffer = Buffer;
  }

  if (!scope.process) {
    scope.process = process;
  } else if (!scope.process.env) {
    scope.process.env = { NODE_ENV: process.env.NODE_ENV };
  }

  if (!scope.global) {
    scope.global = globalThis;
  }
}

ensureGramJsBrowserGlobals();
