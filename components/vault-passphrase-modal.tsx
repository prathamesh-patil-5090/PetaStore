"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MIN_VAULT_PASSPHRASE_LENGTH } from "@/lib/upload/identity";

export type VaultPassphraseMode = "setup" | "unlock" | "original-device";

type VaultPassphraseModalProps = {
  open: boolean;
  mode: VaultPassphraseMode;
  busy: boolean;
  error: string | null;
  onSubmit: (passphrase: string) => Promise<void> | void;
};

const fieldClassName =
  "h-11 rounded-input border-border-subtle bg-canvas px-3 text-body-md text-text-primary placeholder:text-text-muted focus-visible:border-electric-indigo focus-visible:ring-electric-indigo/40";

export function VaultPassphraseModal({
  open,
  mode,
  busy,
  error,
  onSubmit,
}: VaultPassphraseModalProps) {
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const title =
    mode === "setup"
      ? "Set a vault passphrase"
      : mode === "unlock"
        ? "Unlock this vault"
        : "Original device required";

  const description =
    mode === "setup"
      ? "This passphrase wraps the vault master key so any signed-in device can decrypt your library."
      : mode === "unlock"
        ? "Enter the vault passphrase to restore Telegram and decrypt your media on this device."
        : "This browser does not have the original vault master key. Open PetaStore on the device that uploaded your media, set a vault passphrase, then unlock here.";

  async function handleSubmit() {
    setLocalError(null);
    if (mode === "original-device") {
      return;
    }
    if (passphrase.trim().length < MIN_VAULT_PASSPHRASE_LENGTH) {
      setLocalError(
        `Use at least ${MIN_VAULT_PASSPHRASE_LENGTH} characters.`,
      );
      return;
    }
    if (mode === "setup" && passphrase !== confirm) {
      setLocalError("Passphrases do not match.");
      return;
    }
    await onSubmit(passphrase);
  }

  return (
    <Dialog open={open}>
      <DialogContent
        showCloseButton={false}
        className="w-[min(28rem,calc(100vw-1.5rem))] max-w-[min(28rem,calc(100vw-1.5rem))] gap-5 rounded-modal border border-border-subtle bg-surface-elevated p-5 text-text-primary sm:max-w-[28rem] sm:p-6"
      >
        <DialogHeader className="gap-2 text-left">
          <DialogTitle className="font-headline text-[22px] leading-7 font-semibold tracking-tight text-text-primary">
            {title}
          </DialogTitle>
          <DialogDescription className="text-[14px] leading-5 text-pretty text-text-muted">
            {description}
          </DialogDescription>
        </DialogHeader>

        {mode !== "original-device" ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void handleSubmit();
            }}
          >
            <div className="flex flex-col gap-2">
              <Label
                htmlFor="vault-passphrase"
                className="text-[14px] leading-5 font-medium text-text-primary"
              >
                Vault passphrase
              </Label>
              <Input
                id="vault-passphrase"
                type="password"
                autoComplete={mode === "setup" ? "new-password" : "current-password"}
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
                disabled={busy}
                className={fieldClassName}
              />
            </div>
            {mode === "setup" ? (
              <div className="flex flex-col gap-2">
                <Label
                  htmlFor="vault-passphrase-confirm"
                  className="text-[14px] leading-5 font-medium text-text-primary"
                >
                  Confirm passphrase
                </Label>
                <Input
                  id="vault-passphrase-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  disabled={busy}
                  className={fieldClassName}
                />
              </div>
            ) : null}
            {localError || error ? (
              <p className="rounded-card border border-error/40 bg-error-container px-md py-sm text-body-sm text-on-error-container">
                {localError ?? error}
              </p>
            ) : null}
            <DialogFooter className="mx-0 mb-0 rounded-none border-0 bg-transparent p-0">
              <Button
                type="submit"
                disabled={busy}
                className="h-11 w-full bg-primary text-on-primary hover:bg-primary/90"
              >
                {busy
                  ? "Deriving vault key…"
                  : mode === "setup"
                    ? "Save passphrase"
                    : "Unlock vault"}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <p className="rounded-card border border-border-subtle bg-canvas px-md py-sm text-body-sm text-text-muted">
            Keep the original browser profile intact until that passphrase is saved.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
