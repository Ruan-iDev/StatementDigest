"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, FileText, FolderOpen, LayoutGrid, Loader2, Moon, Receipt, Sun } from "lucide-react";
import { ApiError, api, setMobileDevice } from "@/lib/api";
import { AppSplash, SPLASH_FADE_MS, SPLASH_MIN_MS } from "@/components/app-splash";
import { useAuth } from "@/components/auth-provider";
import { useTheme } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hostedApi, mobileApi, type PhoneLink } from "@/modules/mobile/api";
import {
  biometricOfferReady,
  biometricSignInReady,
  dismissBiometricOffer,
  enrollBiometric,
  signInWithBiometric,
  type StoredBiometric,
} from "@/modules/mobile/biometric";
import { MobileAdd } from "@/modules/mobile/add-menu";
import { phonePath } from "@/modules/mobile/paths";
import { HostedEntry } from "@/modules/mobile/hosted-entry";
import { HomeScreenInstall, useInstalledApp } from "@/modules/mobile/home-screen";
import { loadDevice, saveDeviceName } from "@/modules/mobile/device";

type Phase = "checking" | "ask" | "pending" | "declined" | "needs-computer" | "open";

/** Set at build time for the hosted phone site. Sign-in opens the books directly. */
const HOSTED_PHONE = process.env.NEXT_PUBLIC_FLOW_HOSTED === "1";

type MobileDbValue = {
  phase: Phase;
  markOpen: () => void;
};

const MobileDbContext = createContext<MobileDbValue | null>(null);

export function useMobileDb(): MobileDbValue {
  const value = useContext(MobileDbContext);
  if (!value) throw new Error("useMobileDb must be used inside the mobile shell");
  return value;
}

const NAV = [
  { href: "/m/quotes", label: "Quotes", icon: FileText },
  { href: "/m/invoices", label: "Invoices", icon: Receipt },
  { href: "/m/projects", label: "Projects", icon: FolderOpen },
  { href: "/m", label: "Main Menu", icon: LayoutGrid },
];

function navIsActive(href: string, pathname: string): boolean {
  const path = phonePath(pathname);
  if (href === "/m") return path === "/m";
  return path === href || path.startsWith(`${href}/`);
}

function showAddButton(pathname: string): boolean {
  const path = phonePath(pathname);
  return (
    path === "/m/clients" ||
    path === "/m/quotes" ||
    path === "/m/invoices" ||
    path === "/m/projects" ||
    path === "/m/project" ||
    path === "/m/document"
  );
}

function useClock(): string {
  const [time, setTime] = useState("");
  useEffect(() => {
    const paint = () =>
      setTime(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    paint();
    const id = window.setInterval(paint, 30_000);
    return () => window.clearInterval(id);
  }, []);
  return time;
}

function PhoneSignIn() {
  const { hasUsers, onAuthenticated } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"password" | "biometric" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedBiometric, setSavedBiometric] = useState<StoredBiometric | null>(null);

  useEffect(() => {
    let gone = false;
    void biometricSignInReady().then((saved) => {
      if (!gone) setSavedBiometric(saved);
    });
    return () => {
      gone = true;
    };
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy("password");
    setError(null);
    try {
      const signedIn = await api.auth.login({ username: username.trim(), password });
      onAuthenticated(signedIn.token, signedIn.username);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setBusy(null);
    }
  }

  async function useBiometric() {
    setBusy("biometric");
    setError(null);
    try {
      const signedIn = await signInWithBiometric();
      onAuthenticated(signedIn.token, signedIn.username);
    } catch (err: unknown) {
      setSavedBiometric(await biometricSignInReady());
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setBusy(null);
    }
  }

  if (!hasUsers) {
    return (
      <div className="space-y-3 px-1">
        <h1 className="text-xl font-semibold">Set up Flow on the computer first</h1>
        <p className="text-sm text-muted-foreground">
          This phone signs in to an account that already exists on the computer.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4 px-1">
      <div>
        <h1 className="text-xl font-semibold">Sign in</h1>
        <p className="mt-1 text-sm text-muted-foreground">Use the same Flow user as the computer.</p>
      </div>
      {savedBiometric ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Saved on this phone for {savedBiometric.username}.</p>
          <Button type="button" className="h-11 w-full" disabled={busy !== null} onClick={() => void useBiometric()}>
            {busy === "biometric" ? "Waiting for this phone…" : "Sign in with fingerprint or face"}
          </Button>
        </div>
      ) : null}
      <Input
        autoComplete="username"
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        placeholder="Username"
        aria-label="Username"
      />
      <Input
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="Password"
        aria-label="Password"
      />
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <Button
        type="submit"
        className="h-11 w-full"
        disabled={busy !== null || username.trim().length < 2 || password.length === 0}
      >
        {busy === "password" ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}

function BiometricOffer({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enable() {
    setBusy(true);
    setError(null);
    try {
      await enrollBiometric();
      onDone();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Flow could not use biometrics on this phone.");
    } finally {
      setBusy(false);
    }
  }

  function later() {
    dismissBiometricOffer();
    onDone();
  }

  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-xl font-semibold">Use fingerprint or face next time?</h1>
      <p className="text-sm text-muted-foreground">
        Flow can remember this phone. Your password is not saved. Next time you can sign in with fingerprint or
        face when this device has them.
      </p>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <Button type="button" className="h-11 w-full" disabled={busy} onClick={() => void enable()}>
        {busy ? "Waiting for this phone…" : "Use biometrics"}
      </Button>
      <Button type="button" variant="outline" className="h-11 w-full" disabled={busy} onClick={later}>
        Not now
      </Button>
    </div>
  );
}

function messageFrom(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function MobileFrame({ children }: { children: React.ReactNode }) {
  setMobileDevice(true);
  const pathname = usePathname() || "/m";
  const router = useRouter();
  const { theme, toggle } = useTheme();
  const { ready, authenticated, isGuest, logout } = useAuth();
  const time = useClock();
  const installed = useInstalledApp();
  const splashStartedAt = useRef(Date.now());
  const [splashOn, setSplashOn] = useState(true);
  const [splashExiting, setSplashExiting] = useState(false);
  const trailRef = useRef<string[]>([]);
  const skipTrail = useRef(false);
  const [canStepBack, setCanStepBack] = useState(false);
  const [phase, setPhase] = useState<Phase>("checking");
  const [offerBiometric, setOfferBiometric] = useState(false);
  const [deviceName, setDeviceName] = useState("Phone");
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => setMobileDevice(false);
  }, []);

  useEffect(() => {
    if (!ready || !splashOn || splashExiting) return;
    const elapsed = Date.now() - splashStartedAt.current;
    const wait = Math.max(0, SPLASH_MIN_MS - elapsed);
    const hold = window.setTimeout(() => {
      setSplashExiting(true);
      window.setTimeout(() => {
        setSplashOn(false);
        setSplashExiting(false);
      }, SPLASH_FADE_MS);
    }, wait);
    return () => window.clearTimeout(hold);
  }, [ready, splashOn, splashExiting]);

  useEffect(() => {
    const color = getComputedStyle(document.body).backgroundColor;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", color);
  }, [theme]);

  useEffect(() => {
    if (skipTrail.current) {
      skipTrail.current = false;
    } else if (trailRef.current[trailRef.current.length - 1] !== pathname) {
      trailRef.current.push(pathname);
    }
    setCanStepBack(phonePath(pathname) !== "/m" || trailRef.current.length > 1);
  }, [pathname]);

  function goBack() {
    const history = trailRef.current;
    if (history.length > 1) {
      history.pop();
      skipTrail.current = true;
      router.push(history[history.length - 1]);
      return;
    }
    if (phonePath(pathname) === "/m") return;
    trailRef.current = ["/m"];
    skipTrail.current = true;
    router.push("/m");
  }

  useEffect(() => {
    if (!authenticated || isGuest || HOSTED_PHONE) {
      setOfferBiometric(false);
      return;
    }
    let gone = false;
    void biometricOfferReady().then((readyToOffer) => {
      if (!gone) setOfferBiometric(readyToOffer);
    });
    return () => {
      gone = true;
    };
  }, [authenticated, isGuest]);

  useEffect(() => {
    if (!authenticated) return;
    if (HOSTED_PHONE) {
      setPhase("open");
      void hostedApi.announce().catch(() => undefined);
      return;
    }
    let gone = false;
    setPhase("checking");
    setError(null);
    void (async () => {
      const device = loadDevice();
      if (!gone) setDeviceName(device.name);
      try {
        const status = await mobileApi.session();
        if (gone) return;
        if (status.open) {
          setPhase("open");
          return;
        }
      } catch {
        /* A signed-out session falls through to the computer check. */
      }
      try {
        const link = await mobileApi.requestLink(device.id, device.name, false);
        if (gone) return;
        if (link.status === "approved") {
          setPhase("open");
          return;
        }
        setPhase("ask");
      } catch (err: unknown) {
        if (gone) return;
        setError(messageFrom(err, "This computer could not open the database."));
        setPhase("needs-computer");
      }
    })();
    return () => {
      gone = true;
    };
  }, [authenticated]);

  useEffect(() => {
    if (HOSTED_PHONE || phase !== "open" || !authenticated) return;
    let gone = false;
    const look = () => {
      void mobileApi
        .session()
        .then((status) => {
          if (gone || status.open) return;
          setError("This computer unlinked this phone. Ask for approval again.");
          setPhase("ask");
        })
        .catch(() => {
          /* The next check retries. */
        });
    };
    const timer = window.setInterval(look, 4000);
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, [phase, authenticated]);

  useEffect(() => {
    if (phase !== "pending" || !requestId) return;
    let gone = false;
    const look = () => {
      void mobileApi
        .linkStatus(requestId)
        .then((link) => {
          if (gone) return;
          applyDecision(link);
        })
        .catch((err: unknown) => {
          if (gone) return;
          if (err instanceof ApiError && err.status === 404) {
            setError("This request expired. Ask the computer again.");
            setPhase("ask");
          }
        });
    };
    look();
    const timer = window.setInterval(look, 2000);
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, [phase, requestId]);

  function applyDecision(link: PhoneLink) {
    if (link.status === "approved") {
      setPhase("open");
      return;
    }
    if (link.status === "declined") {
      setPhase("declined");
    }
  }

  async function ask(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const device = saveDeviceName(deviceName);
      setDeviceName(device.name);
      const link = await mobileApi.requestLink(device.id, device.name, true);
      if (link.status === "approved") {
        setPhase("open");
        return;
      }
      setRequestId(link.id);
      setPhase("pending");
    } catch (err: unknown) {
      setError(messageFrom(err, "The computer could not take this request."));
      setPhase("needs-computer");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      await mobileApi.closeSession();
    } catch {
      /* The server session is dropped on sign-out either way. */
    }
    await logout();
  }

  const showWork = phase === "open" && !offerBiometric;
  const signedIn = ready && authenticated;
  const showBack = signedIn && showWork && (phonePath(pathname) !== "/m" || canStepBack);
  const showAdd = signedIn && showWork && !splashOn && showAddButton(pathname);

  return (
    <MobileDbContext.Provider value={{ phase, markOpen: () => setPhase("open") }}>
      <div
        className={
          installed
            ? "fixed inset-0 z-10 flex bg-background text-foreground"
            : "fixed inset-0 z-10 flex items-center justify-center bg-background text-foreground min-[480px]:bg-muted min-[480px]:p-8"
        }
      >
      <div
        className={
          installed
            ? "relative flex h-full w-full flex-col overflow-hidden bg-background"
            : "relative flex h-full w-full flex-col overflow-hidden bg-background min-[480px]:h-[min(844px,100%)] min-[480px]:w-[390px] min-[480px]:rounded-[2.8rem] min-[480px]:border-[14px] min-[480px]:border-foreground/75 min-[480px]:shadow-2xl"
        }
      >
        <div
          className={
            installed
              ? "hidden"
              : "hidden shrink-0 items-center justify-between px-7 pb-1 pt-2 text-[12px] font-medium tabular-nums text-foreground/80 min-[480px]:flex"
          }
        >
          <span className="w-12">{time}</span>
          <span className="h-[22px] w-[92px] rounded-full bg-foreground" aria-hidden />
          <span className="w-12" />
        </div>
        <header
          className={`grid grid-cols-[6.75rem_minmax(0,1fr)_6.75rem] items-center px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] ${installed ? "" : "min-[480px]:pt-1"}`}
        >
          <div className="flex justify-start">
            {showBack ? (
              <button
                type="button"
                aria-label="Back"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-foreground"
                onClick={goBack}
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            ) : null}
          </div>
          <Link href="/m" aria-label="Flow" className="flex items-center justify-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/splash-logo.svg" alt="" className="h-8 w-8 shrink-0" />
            <span className="flow-wordmark text-[1.75rem] leading-none">Flow</span>
          </Link>
          <div className="flex items-center justify-end">
            <button
              type="button"
              aria-label={theme === "dark" ? "Light mode" : "Dark mode"}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-foreground"
              onClick={toggle}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            {signedIn ? (
              <button
                type="button"
                className="whitespace-nowrap px-1 text-xs text-muted-foreground"
                onClick={() => void signOut()}
              >
                Sign out
              </button>
            ) : null}
          </div>
        </header>
        <div className="relative z-20 min-h-0 flex-1">
        <main className={`flex h-full min-h-0 flex-col overflow-y-auto px-4 ${showAdd ? "pb-24" : "pb-4"}`}>
          {HOSTED_PHONE ? <HomeScreenInstall /> : null}
          {!ready ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Opening Flow
            </p>
          ) : null}
          {ready && !authenticated ? (HOSTED_PHONE ? <HostedEntry /> : <PhoneSignIn />) : null}
          {signedIn && offerBiometric ? <BiometricOffer onDone={() => setOfferBiometric(false)} /> : null}
          {phase === "checking" && signedIn && !offerBiometric ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Checking this phone
            </p>
          ) : null}
          {phase === "ask" && signedIn && !offerBiometric ? (
            <form onSubmit={(event) => void ask(event)} className="mx-auto max-w-md space-y-4">
              <h1 className="text-xl font-semibold">Link this phone</h1>
              <p className="text-sm text-muted-foreground">
                Name this phone. The Flow app on the computer will ask you to approve it. The database
                password stays on the computer.
              </p>
              <Input
                value={deviceName}
                onChange={(event) => setDeviceName(event.target.value)}
                placeholder="Phone name"
                aria-label="Phone name"
                maxLength={40}
              />
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <Button type="submit" className="h-11 w-full" disabled={busy || deviceName.trim().length === 0}>
                {busy ? "Asking…" : "Ask the computer to approve"}
              </Button>
            </form>
          ) : null}
          {phase === "pending" && signedIn && !offerBiometric ? (
            <div className="mx-auto max-w-md space-y-3">
              <h1 className="text-xl font-semibold">Approve this phone on the computer</h1>
              <p className="text-sm text-muted-foreground">
                Open Flow on the computer. A prompt will show {deviceName} and ask you to approve or decline.
              </p>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Waiting for the computer
              </p>
            </div>
          ) : null}
          {phase === "declined" && signedIn && !offerBiometric ? (
            <div className="mx-auto max-w-md space-y-4">
              <h1 className="text-xl font-semibold">The computer declined this phone</h1>
              <p className="text-sm text-muted-foreground">{deviceName} was not linked.</p>
              <Button type="button" className="h-11 w-full" onClick={() => setPhase("ask")}>
                Ask again
              </Button>
            </div>
          ) : null}
          {phase === "needs-computer" && signedIn && !offerBiometric ? (
            <div className="mx-auto max-w-md space-y-4">
              <h1 className="text-xl font-semibold">Link Supabase on the computer first</h1>
              <p className="text-sm text-muted-foreground">
                {error || "This phone opens the database after the computer has linked Supabase and approved this phone."}
              </p>
              <Button type="button" className="h-11 w-full" onClick={() => setPhase("ask")}>
                Try again
              </Button>
            </div>
          ) : null}
          {signedIn && showWork ? children : null}
        </main>
        {showAdd ? <MobileAdd /> : null}
        </div>
        {signedIn && showWork ? (
          <nav className="grid grid-cols-4 border-t border-border bg-background pb-[env(safe-area-inset-bottom)]">
            {NAV.map((item) => {
              const active = navIsActive(item.href, pathname);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex flex-col items-center gap-1 border-t-2 px-1 py-2 text-center text-[11px] leading-tight ${
                    active ? "border-foreground text-foreground" : "border-transparent text-muted-foreground"
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        ) : installed ? null : (
          <div className="hidden h-6 shrink-0 min-[480px]:block" aria-hidden />
        )}
        {splashOn ? <AppSplash contained exiting={splashExiting} /> : null}
      </div>
      </div>
    </MobileDbContext.Provider>
  );
}
