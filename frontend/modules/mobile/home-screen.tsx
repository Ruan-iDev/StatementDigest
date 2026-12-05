"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

const DISMISS_KEY = "flow-phone-homescreen-dismissed";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function useInstalledApp(): boolean {
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    const query = window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)");
    const read = () => setInstalled(query.matches || nav.standalone === true);
    read();
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);
  return installed;
}

function isIos(): boolean {
  const nav = window.navigator as Navigator & { maxTouchPoints?: number };
  const ua = nav.userAgent || "";
  if (/iphone|ipad|ipod/i.test(ua)) return true;
  return nav.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1;
}

/** Asks the phone browser to add Flow to the home screen. Hosted site only. */
export function HomeScreenInstall() {
  const installed = useInstalledApp();
  const [dismissed, setDismissed] = useState(true);
  const [ios, setIos] = useState(false);
  const [hint, setHint] = useState(false);
  const [promptEvent, setPromptEvent] = useState<InstallPrompt | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDismissed(window.localStorage.getItem(DISMISS_KEY) === "1");
    setIos(isIos());
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/flow-phone-sw.js", { scope: "/" }).catch(() => undefined);
    const id = window.setTimeout(() => setHint(true), 8000);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPrompt);
    };
    const onInstalled = () => {
      setPromptEvent(null);
      setDismissed(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed || dismissed) return null;
  if (!ios && !promptEvent && !hint) return null;

  function dismiss() {
    window.localStorage.setItem(DISMISS_KEY, "1");
    setDismissed(true);
  }

  async function install() {
    if (!promptEvent) return;
    setBusy(true);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      setPromptEvent(null);
      if (choice.outcome === "accepted") setDismissed(true);
    } catch {
      setPromptEvent(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mb-4 rounded-2xl border border-border bg-card p-4">
      <h2 className="text-base font-semibold">Add Flow to your home screen</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {ios
          ? "Tap Share, then Add to Home Screen. Flow then opens full screen, without the browser bar."
          : promptEvent
            ? "Flow then opens full screen, without the browser bar."
            : "Open the browser menu and choose Install app or Add to Home screen. Flow then opens full screen, without the browser bar."}
      </p>
      {promptEvent ? (
        <Button type="button" className="mt-3 h-11 w-full" disabled={busy} onClick={() => void install()}>
          {busy ? "Opening…" : "Add to home screen"}
        </Button>
      ) : null}
      <button type="button" className="mt-2 w-full text-center text-xs text-muted-foreground" onClick={dismiss}>
        Not now
      </button>
    </section>
  );
}
