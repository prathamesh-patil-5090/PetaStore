import { Suspense } from "react";

import { AccessSettings } from "@/components/access-settings";

export default function AccessSettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-canvas text-text-muted">Loading access settings…</div>
      }
    >
      <AccessSettings />
    </Suspense>
  );
}
