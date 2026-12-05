"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { api, getAuthToken, isGuestMode, setAuthToken, setStoredProfileId, type CloudLinkStatus } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { AuthScreen } from "@/components/auth-screen";
import { AppSplash, SPLASH_FADE_MS, SPLASH_MIN_MS } from "@/components/app-splash";
import { FirstTimeSetup } from "@/components/first-time-setup";
import { AuthenticatedApp } from "@/components/authenticated-app";
import { DesktopTitlebar } from "@/components/desktop-titlebar";
import { getDesktopBridge, isDesktopApp } from "@/lib/desktop";
import { FORCE_FIRST_TIME_SETUP } from "@/lib/first-time-flags";
import { resetAppGuideSeenIfForced } from "@/components/first-time-app-guide";

type AuthContextValue = {
  ready: boolean;
  authenticated: boolean;
  username: string | null;
  hasUsers: boolean;
  isGuest: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  onAuthenticated: (token: string, username: string, opts?: { guest?: boolean }) => void;
};

const AuthContext = React.createContext<AuthContextValue | null>(null);



function booksAreCurrent(status: CloudLinkStatus): boolean {
  const pending = status.pending_changes ?? 0;
  const held = status.held_changes ?? 0;
  return pending === 0 && held === 0;
}

function logoutBlockCopy(status: CloudLinkStatus | null, note: string): string {
  if (note) return note;
  if (!status) return "Cloud sync did not finish. Changes stay on this PC.";
  const pending = (status.pending_changes ?? 0) + (status.held_changes ?? 0);
  const held = status.held_changes ?? 0;
  if (status.sync_error) return status.sync_error;
  if (held > 0) {
    return held === 1
      ? "One record was changed on both computers. Both copies are kept until you choose."
      : "Some records were changed on both computers. Both copies are kept until you choose.";
  }
  if (status.catchup_done === false) {
    return "Flow is still bringing the cloud books onto this PC. Log out waits until that copy is up to date.";
  }
  if (pending > 0) {
    return pending === 1
      ? "1 change is still only on this PC."
      : `${pending} changes are still only on this PC.`;
  }
  return "Cloud sync did not finish. Changes stay on this PC.";
}

function onMobilePath(): boolean {
  return typeof window !== "undefined" && window.location.pathname.startsWith("/m");
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() || "/";
  const mobileShell = pathname.startsWith("/m");
  const [ready, setReady] = React.useState(false);
  const [authenticated, setAuthenticated] = React.useState(false);
  const [username, setUsername] = React.useState<string | null>(null);
  const [hasUsers, setHasUsers] = React.useState(false);
  const [isGuest, setIsGuest] = React.useState(false);

  const [splashVisible, setSplashVisible] = React.useState(true);
  const [splashExiting, setSplashExiting] = React.useState(false);
  const splashStartedAt = React.useRef<number>(Date.now());
  const [desktop, setDesktop] = React.useState(false);
  const [logoutSync, setLogoutSync] = React.useState<"syncing" | "blocked" | null>(null);
  const [logoutStatus, setLogoutStatus] = React.useState<CloudLinkStatus | null>(null);
  const [logoutNote, setLogoutNote] = React.useState("");
  const [entrySync, setEntrySync] = React.useState(false);
  const logoutLock = React.useRef(false);

  React.useEffect(() => {
    setDesktop(isDesktopApp());
  }, []);

  const syncClosePolicy = React.useCallback((sessionLocked: boolean) => {
    if (!isDesktopApp()) return;
    // When locked, close is blocked until logout (data lock).
    void getDesktopBridge()?.setCloseAllowed?.(!sessionLocked);
  }, []);

  const syncBooksOnEntry = React.useCallback(async () => {
    if (onMobilePath()) return;
    let linked = false;
    try {
      const status = await api.cloudLink.get();
      linked = status.mode === "cloud" && Boolean(status.live);
    } catch {
      return;
    }
    if (!linked) return;
    setEntrySync(true);
    try {
      // Reserve the next numbers only. The books open on this PC either way.
      await api.cloudLink.reserve();
    } catch {
      /* offline */
    } finally {
      setEntrySync(false);
    }
  }, []);

  const refresh = React.useCallback(async () => {
    try {
      if (onMobilePath()) {
        const { restoreSessionToken } = await import("@/modules/mobile/phone-memory");
        await restoreSessionToken();
      }
      const s = await api.auth.status();
      setHasUsers(s.has_users);
      // Fresh install (or Documents\LedgerFlow wiped) — drop any leftover
      // workspace id so first-time registration cannot 404 on a ghost profile.
      if (!s.has_users) {
        setStoredProfileId(null);
      }
      const token = getAuthToken();
      if (token) {
        try {
          const me = await api.auth.me();
          await syncBooksOnEntry();
          setAuthenticated(true);
          setUsername(me.username);
          const guest = Boolean(me.is_guest) || isGuestMode();
          setIsGuest(guest);
          if (!me.is_guest) setHasUsers(true);
          // Registered sessions must log out before close
          syncClosePolicy(!guest);
        } catch {
          setAuthToken(null);
          setAuthenticated(false);
          setUsername(null);
          setIsGuest(false);
          syncClosePolicy(false);
        }
      } else {
        setAuthenticated(false);
        setUsername(null);
        setIsGuest(false);
        syncClosePolicy(false);
      }
    } catch {
      setAuthenticated(false);
      setIsGuest(false);
      syncClosePolicy(false);
    } finally {
      setReady(true);
    }
  }, [syncBooksOnEntry, syncClosePolicy]);

  React.useEffect(() => {
    const drop = () => {
      setAuthenticated(false);
      setUsername(null);
      setIsGuest(false);
      syncClosePolicy(false);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "ledgerflow-auth-token" && !event.newValue) drop();
    };
    window.addEventListener("flow-signed-out", drop);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("flow-signed-out", drop);
      window.removeEventListener("storage", onStorage);
    };
  }, [syncClosePolicy]);

  React.useEffect(() => {
    // TEMP preview: wipe saved session + guide “seen” so first-run UIs always appear
    if (FORCE_FIRST_TIME_SETUP) {
      setAuthToken(null);
    }
    resetAppGuideSeenIfForced();
    void refresh();
  }, [refresh]);

  // Fade splash out once auth status is known (and min display time elapsed)
  React.useEffect(() => {
    if (!ready || !splashVisible || splashExiting) return;

    const elapsed = Date.now() - splashStartedAt.current;
    const wait = onMobilePath() ? 0 : Math.max(0, SPLASH_MIN_MS - elapsed);

    const t = window.setTimeout(() => {
      setSplashExiting(true);
      window.setTimeout(() => {
        setSplashVisible(false);
        setSplashExiting(false);
      }, SPLASH_FADE_MS);
    }, wait);

    return () => window.clearTimeout(t);
  }, [ready, splashVisible, splashExiting]);

  const onAuthenticated = React.useCallback(
    (token: string, user: string, opts?: { guest?: boolean }) => {
      setAuthToken(token, { guest: Boolean(opts?.guest) });
      void (async () => {
        if (onMobilePath()) {
          setAuthenticated(true);
          setUsername(user);
          setIsGuest(Boolean(opts?.guest));
          if (!opts?.guest) setHasUsers(true);
          syncClosePolicy(false);
          router.replace(window.location.pathname + window.location.search);
          return;
        }
        await syncBooksOnEntry();
        setAuthenticated(true);
        setUsername(user);
        setIsGuest(Boolean(opts?.guest));
        if (!opts?.guest) setHasUsers(true);
        // Lock close for real accounts; guest may still close (nothing saved)
        syncClosePolicy(!opts?.guest);
        router.replace("/practice");
      })();
    },
    [router, syncBooksOnEntry, syncClosePolicy]
  );

  const finishLogout = React.useCallback(async () => {
    setLogoutSync(null);
    setLogoutStatus(null);
    setLogoutNote("");
    try {
      await api.auth.logout();
    } catch {
      /* ignore */
    }
    setAuthToken(null);
    // Keep profile id across logout for same install; only cleared on wipe/fresh install.
    setAuthenticated(false);
    setUsername(null);
    setIsGuest(false);
    syncClosePolicy(false);
    await refresh();
  }, [refresh, syncClosePolicy]);

  const runCloudSync = React.useCallback(async () => {
    setLogoutNote("");
    setLogoutSync("syncing");
    try {
      const status = await api.cloudLink.sync();
      if (booksAreCurrent(status)) {
        setLogoutSync(null);
        return true;
      }
      setLogoutStatus(status);
      setLogoutSync("blocked");
      return false;
    } catch {
      setLogoutStatus(null);
      setLogoutNote("This PC could not reach the cloud. Changes stay here until the next sync.");
      setLogoutSync("blocked");
      return false;
    }
  }, []);

  const logout = React.useCallback(async () => {
    if (logoutLock.current) return;
    logoutLock.current = true;
    try {
      if (onMobilePath()) {
        await finishLogout();
        return;
      }
      let linked = false;
      try {
        const status = await api.cloudLink.get();
        linked = status.mode === "cloud" && Boolean(status.live);
      } catch {
        await finishLogout();
        return;
      }
      if (!linked) {
        await finishLogout();
        return;
      }
      const readyToLeave = await runCloudSync();
      if (readyToLeave) await finishLogout();
    } finally {
      logoutLock.current = false;
    }
  }, [finishLogout, runCloudSync]);

  const value: AuthContextValue = {
    ready,
    authenticated,
    username,
    hasUsers,
    isGuest,
    refresh,
    logout,
    onAuthenticated,
  };

  return (
    <AuthContext.Provider value={value}>
      {entrySync ? (
        <div className="fixed inset-0 z-[240] flex items-center justify-center bg-black/60 p-4">
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            aria-labelledby="entry-sync-title"
            className="desktop-no-drag w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center text-card-foreground shadow-xl"
          >
            <Loader2 className="mx-auto h-10 w-10 animate-spin text-[hsl(var(--neon-cyan))]" />
            <h2 id="entry-sync-title" className="mt-4 text-base font-semibold">
              Syncing updates
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Reserving the next invoice numbers.
            </p>
          </div>
        </div>
      ) : null}
      {logoutSync ? (
        <div className="fixed inset-0 z-[240] flex items-center justify-center bg-black/60 p-4">
          <div
            role={logoutSync === "syncing" ? "status" : "dialog"}
            aria-live="polite"
            aria-busy={logoutSync === "syncing"}
            aria-labelledby="logout-sync-title"
            className="desktop-no-drag w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center text-card-foreground shadow-xl"
          >
            {logoutSync === "syncing" ? (
              <>
                <Loader2 className="mx-auto h-10 w-10 animate-spin text-[hsl(var(--neon-cyan))]" />
                <h2 id="logout-sync-title" className="mt-4 text-base font-semibold">
                  Syncing updates
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  Sending the changes saved on this PC.
                </p>
              </>
            ) : (
              <>
                <h2 id="logout-sync-title" className="text-base font-semibold">
                  Sync did not finish
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">{logoutBlockCopy(logoutStatus, logoutNote)}</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {(logoutStatus?.held_changes ?? 0) > 0 ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          void (async () => {
                            try {
                              await api.cloudLink.chooseHeld("mine");
                              const readyToLeave = await runCloudSync();
                              if (readyToLeave) await finishLogout();
                            } catch {
                              setLogoutNote("This PC could not reach the cloud. Both copies stay here.");
                            }
                          })();
                        }}
                      >
                        Keep this PC
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          void (async () => {
                            try {
                              await api.cloudLink.chooseHeld("cloud");
                              const readyToLeave = await runCloudSync();
                              if (readyToLeave) await finishLogout();
                            } catch {
                              setLogoutNote("This PC could not reach the cloud. Both copies stay here.");
                            }
                          })();
                        }}
                      >
                        Keep the cloud copy
                      </Button>
                    </>
                  ) : null}
                  <Button type="button" variant="outline" size="sm" onClick={() => setLogoutSync(null)}>
                    Stay
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      void (async () => {
                        const readyToLeave = await runCloudSync();
                        if (readyToLeave) await finishLogout();
                      })();
                    }}
                  >
                    Try again
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => void finishLogout()}>
                    Log out anyway
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
      {splashVisible && !mobileShell && <AppSplash exiting={splashExiting} />}

      {mobileShell ? (
        <div className="h-full min-h-0">{children}</div>
      ) : !ready ? (
        <div className="flex h-screen flex-col bg-black">
          {desktop && <DesktopTitlebar variant="ghost" />}
          <div className="min-h-0 flex-1 bg-black" aria-hidden />
        </div>
      ) : !authenticated ? (
        <div className="flex h-screen flex-col overflow-hidden bg-black">
          {desktop && <DesktopTitlebar variant="ghost" />}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {!hasUsers || FORCE_FIRST_TIME_SETUP ? (
              <FirstTimeSetup onAuthenticated={onAuthenticated} />
            ) : (
              <AuthScreen hasUsers={hasUsers} onAuthenticated={onAuthenticated} />
            )}
          </div>
        </div>
      ) : (
        <AuthenticatedApp>{children}</AuthenticatedApp>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
