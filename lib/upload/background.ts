"use client";

import { BACKGROUND_SYNC_TAG } from "@/lib/upload/constants";
import { registerUploadSync } from "@/lib/upload/queue";
import { resumeUploadsFromSync } from "@/lib/upload/controller";

type WakeLockSentinelLike = {
  released: boolean;
  release: () => Promise<void>;
};

let wakeLock: WakeLockSentinelLike | null = null;
let watching = false;

async function requestWakeLock() {
  const wakeLockApi = navigator as Navigator & {
    wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
  };
  if (!wakeLockApi.wakeLock) {
    return;
  }

  try {
    wakeLock = await wakeLockApi.wakeLock.request("screen");
  } catch {
    wakeLock = null;
  }
}

export async function releaseUploadWakeLock() {
  if (wakeLock && !wakeLock.released) {
    try {
      await wakeLock.release();
    } catch {
      // Ignore release failures when the tab is already hidden.
    }
  }
  wakeLock = null;
}

export async function holdUploadWakeLock() {
  await requestWakeLock();
}

export async function registerUploadServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    return null;
  }

  const registration = await navigator.serviceWorker.register("/sw.js", {
    scope: "/",
  });

  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type === "petastore-upload-sync") {
      resumeUploadsFromSync();
    }
  });

  await registerUploadSync();
  return registration;
}

export function watchUploadLifecycle(isUploading: () => boolean) {
  if (watching || typeof document === "undefined") {
    return;
  }
  watching = true;

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && isUploading()) {
      void requestWakeLock();
      resumeUploadsFromSync();
    }
  });
}

export { BACKGROUND_SYNC_TAG };
