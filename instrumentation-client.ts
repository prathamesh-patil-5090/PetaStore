import { ensureGramJsBrowserGlobals } from "@/lib/gramjs-polyfill";

ensureGramJsBrowserGlobals();

if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  const register = () => {
    void navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registration) => {
        if (!navigator.serviceWorker.controller) {
          registration.active?.postMessage({ type: "petastore-claim" });
        }
      });
  };

  if (document.readyState === "complete") {
    register();
  } else {
    window.addEventListener("load", register);
  }
}
