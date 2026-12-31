import type { Metadata } from "next";
import { Suspense } from "react";

import { LoginScreen } from "@/components/login-screen";

export const metadata: Metadata = {
  title: "PetaStore — Login",
};

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-canvas text-text-muted">
          Loading sign-in…
        </div>
      }
    >
      <LoginScreen />
    </Suspense>
  );
}
