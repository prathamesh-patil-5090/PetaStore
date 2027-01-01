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
      ? "Master Google login opens PetaStore. This passphrase wraps the vault master key so any device with master access can decrypt your library."
      : mode === "unlock"
        ? "Enter the vault passphrase to restore the master key on this device and decrypt your media."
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
        className="max-w-[28rem] border-border-subtle bg-surface-elevated text-text-primary"
      >
        <DialogHeader>
          <DialogTitle className="font-headline text-headline-md text-text-primary">
            {title}
          </DialogTitle>
          <DialogDescription className="text-body-md text-text-muted">
            {description}
          </DialogDescription>
        </DialogHeader>

        {mode !== "original-device" ? (
          <form
            className="flex flex-col gap-md"
            onSubmit={(event) => {
              event.preventDefault();
              void handleSubmit();
            }}
          >
            <div className="flex flex-col gap-sm">
              <Label htmlFor="vault-passphrase">Vault passphrase</Label>
              <Input
                id="vault-passphrase"
                type="password"
                autoComplete={mode === "setup" ? "new-password" : "current-password"}
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
                disabled={busy}
              />
            </div>
            {mode === "setup" ? (
              <div className="flex flex-col gap-sm">
                <Label htmlFor="vault-passphrase-confirm">Confirm passphrase</Label>
                <Input
                  id="vault-passphrase-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  disabled={busy}
                />
              </div>
            ) : null}
            {localError || error ? (
              <p className="rounded-card border border-error/40 bg-error-container px-md py-sm text-body-sm text-on-error-container">
                {localError ?? error}
              </p>
            ) : null}
            <DialogFooter className="border-border-subtle bg-transparent">
              <Button type="submit" disabled={busy}>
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
