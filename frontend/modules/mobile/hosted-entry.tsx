"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hostedApi } from "@/modules/mobile/api";
import {
  cleanBusinessCode,
  loadPhoneMemory,
  readPhoneMemorySync,
  rememberPhone,
  type PhoneMemory,
} from "@/modules/mobile/phone-memory";

type View = "loading" | "choose" | "link" | "signin";

async function tellTheComputer(watch: string) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await hostedApi.noteOpened(watch);
      return;
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, 400));
    }
  }
}

function applyMemory(
  memory: PhoneMemory,
  setBusiness: (value: string) => void,
  setBusinessName: (value: string) => void,
  setUsername: (value: string | ((current: string) => string)) => void
) {
  if (!memory.businessCode) return;
  setBusiness(memory.businessCode);
  if (memory.businessName) setBusinessName(memory.businessName);
  if (memory.username) setUsername((current) => current || memory.username);
}

export function HostedEntry() {
  const { onAuthenticated } = useAuth();
  const [view, setView] = useState<View>("loading");
  const [pairId, setPairId] = useState("");
  const [code, setCode] = useState("");
  const [business, setBusiness] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fromComputer, setFromComputer] = useState(false);
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    let gone = false;
    const params = new URLSearchParams(window.location.search);
    const linked = cleanBusinessCode(params.get("business") || "");
    const watch = params.get("watch") || "";
    if (linked) {
      const saved = readPhoneMemorySync();
      setBusiness(linked);
      if (saved.username) setUsername(saved.username);
      setFromComputer(true);
      setShowCode(false);
      setView("signin");
      params.delete("business");
      params.delete("watch");
      const query = params.toString();
      const path = window.location.pathname;
      window.history.replaceState({}, "", query ? `${path}?${query}` : path);
      if (watch) void tellTheComputer(watch);
      void rememberPhone({ businessCode: linked, businessName: "", username: saved.username }).then((memory) => {
        if (!gone) applyMemory(memory, setBusiness, setBusinessName, setUsername);
      });
      return () => {
        gone = true;
      };
    }

    const saved = readPhoneMemorySync();
    if (saved.businessCode) {
      applyMemory(saved, setBusiness, setBusinessName, setUsername);
      setShowCode(false);
      setView("signin");
    }
    void loadPhoneMemory().then((memory) => {
      if (gone) return;
      if (!memory.businessCode) {
        if (!saved.businessCode) setView("choose");
        return;
      }
      applyMemory(memory, setBusiness, setBusinessName, setUsername);
      setView((current) => (current === "choose" || current === "loading" ? "signin" : current));
    });
    return () => {
      gone = true;
    };
  }, []);

  useEffect(() => {
    if (view !== "link" || !pairId) return;
    let gone = false;
    const tick = async () => {
      try {
        const row = await hostedApi.pairStatus(pairId);
        if (gone) return;
        if (row.status === "linked" && row.business_code) {
          const memory = await rememberPhone({
            businessCode: row.business_code,
            businessName: row.business_name,
            username,
          });
          if (gone) return;
          applyMemory(memory, setBusiness, setBusinessName, setUsername);
          setShowCode(false);
          setView("signin");
        }
        if (row.status === "expired") setError("This code expired. Start again.");
      } catch (err: unknown) {
        if (!gone) setError(err instanceof Error ? err.message : "The phone site did not answer.");
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      gone = true;
      window.clearInterval(id);
    };
  }, [view, pairId, username]);

  async function startLink() {
    setBusy(true);
    setError(null);
    try {
      const row = await hostedApi.startPair();
      setPairId(row.id);
      setCode(row.code);
      setView("link");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not start the link.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const signedIn = await hostedApi.login(business.trim(), username.trim(), password);
      await rememberPhone({
        businessCode: signedIn.business_code || business,
        businessName: signedIn.business_name || businessName,
        username: signedIn.username,
      });
      onAuthenticated(signedIn.token, signedIn.username);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
  }

  if (view === "loading") {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Opening this phone
      </p>
    );
  }

  if (view === "link") {
    return (
      <div className="mx-auto max-w-md space-y-4 px-1">
        <h1 className="text-xl font-semibold">Link this computer</h1>
        <p className="text-sm text-muted-foreground">
          On the computer, open Settings, then Database. Enter this code and the business name. Do this before
          he leaves the meeting.
        </p>
        <p className="text-center font-mono text-4xl tracking-[0.35em]">{code}</p>
        {error ? <p className="text-sm text-destructive">{error}</p> : (
          <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Waiting for the computer
          </p>
        )}
        <Button type="button" variant="outline" className="h-11 w-full" onClick={() => void startLink()}>
          New code
        </Button>
        {business ? (
          <button type="button" className="w-full text-sm text-muted-foreground" onClick={() => setView("signin")}>
            Keep this phone linked
          </button>
        ) : null}
      </div>
    );
  }

  if (view === "signin") {
    const linkedCopy = fromComputer
      ? "This phone is linked to the computer. Sign in with the Flow username and password."
      : businessName
        ? `${businessName} is saved on this phone. Sign in with the Flow username and password.`
        : business && !showCode
          ? "This phone is linked. Sign in with the Flow username and password."
          : "Use the business code from the meeting, then the Flow username and password.";
    return (
      <form onSubmit={(event) => void submit(event)} className="mx-auto max-w-md space-y-4 px-1">
        <div>
          <h1 className="text-xl font-semibold">Sign in</h1>
          <p className="mt-1 text-sm text-muted-foreground">{linkedCopy}</p>
        </div>
        {showCode || !business ? (
          <Input
            value={business}
            onChange={(event) => setBusiness(event.target.value)}
            placeholder="Business code"
            aria-label="Business code"
            autoCapitalize="characters"
          />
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
          disabled={busy || business.trim().length < 4 || username.trim().length < 2 || password.length === 0}
        >
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        {business && !showCode ? (
          <button
            type="button"
            className="w-full text-sm text-muted-foreground"
            onClick={() => setShowCode(true)}
          >
            Use a different business code
          </button>
        ) : null}
        <button type="button" className="w-full text-sm text-muted-foreground" onClick={() => void startLink()}>
          Link a different computer
        </button>
      </form>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-4 px-1">
      <h1 className="text-xl font-semibold">Flow on this phone</h1>
      <p className="text-sm text-muted-foreground">
        At the meeting, link his computer. After that he can leave and send quotes from here.
      </p>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <Button type="button" className="h-11 w-full" disabled={busy} onClick={() => void startLink()}>
        {busy ? "Starting…" : "Link a computer"}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full"
        onClick={() => {
          setShowCode(true);
          setView("signin");
        }}
      >
        I have a business code
      </Button>
    </div>
  );
}
