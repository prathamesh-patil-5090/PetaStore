"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { MaterialIcon } from "@/components/material-icon";
import { ThemeToggle } from "@/components/theme-toggle";
import { authClient } from "@/lib/auth/client";
import {
  DEFAULT_MASTER_EMAIL,
  isMasterEmail,
  loadTelegramFormDefaults,
  signOutMaster,
} from "@/lib/auth/master";
import { resolveSignedInAccount } from "@/lib/auth/account";

function GoogleMark() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.02v3.14C3.03 21.15 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.02c-.25-.73-.39-1.52-.39-2.32s.14-1.59.39-2.32V6.24H1.02C.37 7.53 0 9 0 11.7s.37 4.17 1.02 5.46l4.01-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.03 2.85 1.02 6.86l4.01 3.14c.98-2.94 3.73-5.25 6.97-5.25Z"
      />
    </svg>
  );
}

export function LoginScreen() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [telegramLinked, setTelegramLinked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void (async () => {
        const oauthError = searchParams.get("error");
        if (oauthError) {
          setError("Google sign-in did not complete. Try again.");
        }

        const account = await resolveSignedInAccount();
        if (account) {
          router.replace("/");
          return;
        }

        const session = await authClient.getSession();
        const email = session.data?.user?.email ?? null;
        if (email && !isMasterEmail(email)) {
          await signOutMaster();
          setError("This Google account is not invited to view the vault.");
        }

        const stored = await loadTelegramFormDefaults(DEFAULT_MASTER_EMAIL);
        setTelegramLinked(Boolean(stored?.apiId && stored.apiHash && stored.phone));
      })();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [router, searchParams]);

  async function handleContinue() {
    setBusy(true);
    setError(null);
    try {
      await authClient.signIn.social({
        provider: "google",
        callbackURL: "/",
        errorCallbackURL: "/login",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start Google sign-in.");
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-screen w-full flex-col items-center justify-center bg-canvas p-xl">
      <div className="absolute top-xl right-xl">
        <ThemeToggle compact />
      </div>
      <section
        aria-labelledby="login-heading"
        className="flex w-full max-w-[28rem] flex-col gap-xl rounded-card border border-border-subtle bg-surface-elevated p-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-md">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-button bg-primary">
              <MaterialIcon
                name="enhanced_encryption"
                filled
                size={20}
                className="text-on-primary"
              />
            </div>
            <div className="flex flex-col">
              <span className="font-title text-title-lg leading-none text-text-primary">
                PetaStore
              </span>
              <span className="mt-xs font-mono text-mono-sm text-text-muted">
                v2.4 · ZK-Vault
              </span>
            </div>
          </div>

          <span
            role="status"
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald bg-emerald-container px-2.5 py-1 text-on-emerald-container"
          >
            <MaterialIcon name="lock" size={14} />
            <span className="font-mono text-mono-sm">AES-256</span>
          </span>
        </div>

        <div className="flex flex-col gap-sm">
          <h1
            id="login-heading"
            className="text-balance font-headline text-headline-lg text-text-primary"
          >
            Sign in to your vault
          </h1>
          <p className="text-pretty font-body text-body-md text-text-muted">
            Sign in with the owner Gmail account, or with a Gmail account the
            owner invited as a read-only viewer.
          </p>
        </div>

        <div className="flex flex-col gap-md">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleContinue()}
            className="inline-flex w-full items-center justify-center gap-md rounded-button bg-text-primary px-lg py-3 text-canvas transition-opacity duration-120 ease-out hover:opacity-90 focus-visible:ring-2 focus-visible:ring-electric-indigo focus-visible:ring-offset-2 focus-visible:ring-offset-surface-elevated focus-visible:outline-none disabled:opacity-60"
          >
            <GoogleMark />
            <span className="font-label text-label-lg">
              {busy ? "Redirecting to Google…" : "Continue with Google"}
            </span>
          </button>

          <p className="text-center font-mono text-mono-sm text-text-muted">
            Owner · {DEFAULT_MASTER_EMAIL}
          </p>

          <div className="flex items-center justify-center gap-sm pt-xs">
            <MaterialIcon name="verified_user" size={15} className="text-emerald" />
            <span className="font-mono text-mono-sm text-text-muted">
              OAuth 2.0 · Zero-knowledge local key derivation
            </span>
          </div>
        </div>

        {error ? (
          <p className="rounded-card border border-error/40 bg-error-container px-md py-sm text-body-sm text-on-error-container">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-md border-t border-border-subtle pt-lg">
          <span className="font-mono text-mono-sm text-text-muted">
            Telegram MTProto DC4
          </span>
          <span className="font-mono text-mono-sm text-on-emerald-container">
            {telegramLinked ? "Credentials saved" : "Nodes Online"}
          </span>
        </div>
      </section>
    </main>
  );
}
