import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";

export default function Home() {
  return (
    <Suspense
      fallback={<div className="min-h-screen bg-canvas text-text-muted">Loading vault…</div>}
    >
      <AppShell />
    </Suspense>
  );
}
