"use client";

import { useMemo, useState } from "react";
import { LoaderCircleIcon, ShieldCheckIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";
import {
  beginTelegramLogin,
  submitTelegramCode,
  submitTelegramPassword,
  type LoginChallenge,
} from "@/lib/telegram/auth";
import { getTelegramErrorMessage } from "@/lib/telegram/errors";
import type { TelegramCredentials } from "@/lib/telegram/client";

type Step = "credentials" | "otp" | "password";

type TelegramLoginModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAuthorized: (payload: {
    credentials: TelegramCredentials;
    client: LoginChallenge["client"];
  }) => Promise<void> | void;
};

export function TelegramLoginModal({
  open,
  onOpenChange,
  onAuthorized,
}: TelegramLoginModalProps) {
  const [step, setStep] = useState<Step>("credentials");
  const [apiId, setApiId] = useState("");
  const [apiHash, setApiHash] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmitCredentials = useMemo(() => {
    return Boolean(apiId.trim() && apiHash.trim() && phone.trim());
  }, [apiHash, apiId, phone]);

  function resetFlow() {
    setStep("credentials");
    setOtp("");
    setPassword("");
    setChallenge(null);
    setBusy(false);
    setError(null);
  }

  async function handleSendCode() {
    setBusy(true);
    setError(null);
    try {
      const nextChallenge = await beginTelegramLogin({
        apiId: Number(apiId.trim()),
        apiHash: apiHash.trim(),
        phone: phone.trim(),
      });
      setChallenge(nextChallenge);
      setStep("otp");
    } catch (err) {
      setError(getTelegramErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function finishLogin(nextChallenge: LoginChallenge) {
    await onAuthorized({
      credentials: nextChallenge.credentials,
      client: nextChallenge.client,
    });
    resetFlow();
    onOpenChange(false);
  }

  async function handleSubmitOtp() {
    if (!challenge) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await submitTelegramCode(challenge, otp.trim());
      if (result === "password-required") {
        setStep("password");
        return;
      }
      await finishLogin(challenge);
    } catch (err) {
      setError(getTelegramErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitPassword() {
    if (!challenge) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await submitTelegramPassword(challenge, password);
      await finishLogin(challenge);
    } catch (err) {
      setError(getTelegramErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          resetFlow();
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        className="rounded-modal border border-border-subtle bg-surface-elevated p-lg text-text-primary sm:max-w-[28rem]"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle className="font-title text-title-lg text-text-primary">
            Connect Telegram
          </DialogTitle>
          <DialogDescription className="text-body-md text-text-muted">
            PetaStore talks to Telegram over MTProto in this browser. Your API
            credentials and encrypted session stay on this device.
          </DialogDescription>
        </DialogHeader>

        {step === "credentials" ? (
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="api-id" className="font-label text-label-md text-text-primary">
                API ID
              </Label>
              <Input
                id="api-id"
                inputMode="numeric"
                placeholder="12345678"
                value={apiId}
                onChange={(event) => setApiId(event.target.value)}
                className="h-10 rounded-input border-border-subtle bg-canvas text-body-md text-text-primary placeholder:text-text-muted focus-visible:border-electric-indigo focus-visible:ring-electric-indigo/40"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="api-hash" className="font-label text-label-md text-text-primary">
                API Hash
              </Label>
              <Input
                id="api-hash"
                placeholder="0123456789abcdef0123456789abcdef"
                value={apiHash}
                onChange={(event) => setApiHash(event.target.value)}
                className="h-10 rounded-input border-border-subtle bg-canvas font-mono text-mono-sm text-text-primary placeholder:text-text-muted focus-visible:border-electric-indigo focus-visible:ring-electric-indigo/40"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="phone" className="font-label text-label-md text-text-primary">
                Phone
              </Label>
              <Input
                id="phone"
                type="tel"
                placeholder="+15551234567"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                className="h-10 rounded-input border-border-subtle bg-canvas text-body-md text-text-primary placeholder:text-text-muted focus-visible:border-electric-indigo focus-visible:ring-electric-indigo/40"
              />
            </div>
            <p className="text-body-sm text-text-muted">
              Create an app at{" "}
              <a
                className="underline underline-offset-2"
                href="https://my.telegram.org/apps"
                target="_blank"
                rel="noreferrer"
              >
                my.telegram.org/apps
              </a>{" "}
              to get an API ID and hash.
            </p>
          </div>
        ) : null}

        {step === "otp" ? (
          <div className="grid gap-3">
            <p className="text-body-md text-text-muted">
              Enter the login code Telegram sent
              {challenge?.isCodeViaApp ? " to your Telegram app" : " by SMS"}.
            </p>
            <InputOTP
              maxLength={challenge?.codeLength ?? 6}
              value={otp}
              onChange={setOtp}
              inputMode="numeric"
              autoComplete="one-time-code"
              containerClassName="justify-center"
            >
              <InputOTPGroup>
                {Array.from({ length: challenge?.codeLength ?? 6 }, (_, index) => (
                  <InputOTPSlot key={index} index={index} />
                ))}
              </InputOTPGroup>
            </InputOTP>
          </div>
        ) : null}

        {step === "password" ? (
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="two-factor" className="font-label text-label-md text-text-primary">
                Two-factor password
              </Label>
              <Input
                id="two-factor"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-10 rounded-input border-border-subtle bg-canvas text-body-md text-text-primary placeholder:text-text-muted focus-visible:border-electric-indigo focus-visible:ring-electric-indigo/40"
              />
            </div>
          </div>
        ) : null}

        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Could not continue</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter>
          {step !== "credentials" ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setError(null);
                setStep(step === "password" ? "otp" : "credentials");
              }}
            >
              Back
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={
              busy ||
              (step === "credentials" && !canSubmitCredentials) ||
              (step === "otp" &&
                otp.trim().length !== (challenge?.codeLength ?? 6)) ||
              (step === "password" && !password)
            }
            className="bg-primary text-on-primary hover:bg-primary/90"
            onClick={() => {
              if (step === "credentials") {
                void handleSendCode();
              } else if (step === "otp") {
                void handleSubmitOtp();
              } else {
                void handleSubmitPassword();
              }
            }}
          >
            {busy ? <LoaderCircleIcon className="animate-spin" /> : <ShieldCheckIcon />}
            {step === "credentials"
              ? "Send code"
              : step === "otp"
                ? "Verify code"
                : "Unlock account"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
