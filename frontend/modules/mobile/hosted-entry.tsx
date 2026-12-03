"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hostedApi } from "@/modules/mobile/api";

const BUSINESS_KEY = "flow-phone-business";

type View = "choose" | "link" | "signin";

export function HostedEntry() {
  const { onAuthenticated } = useAuth();
  const [view, setView] = useState<View>("choose");
  const [pairId, setPairId] = useState("");
  const [code, setCode] = useState("");
  const [business, setBusiness] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fromComputer, setFromComputer] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const linked = (params.get("business") || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (linked) {
      window.localStorage.setItem(BUSINESS_KEY, linked);
      setBusiness(linked);
      setFromComputer(true);
      setView("signin");
      params.delete("business");
      const query = params.toString();
      const path = window.location.pathname;
      window.history.replaceState({}, "", query ? `${path}?${query}` : path);
      return;
    }
    const saved = window.localStorage.getItem(BUSINESS_KEY) || "";
    if (saved) {
      setBusiness(saved);
      setView("signin");
    }
  }, []);

  useEffect(() => {
    if (view !== "link" || !pairId) return;
    let gone = false;
    const tick = async () => {
      try {
        const row = await hostedApi.pairStatus(pairId);
        if (gone) return;
        if (row.status === "linked" && row.business_code) {
          window.localStorage.setItem(BUSINESS_KEY, row.business_code);
          setBusiness(row.business_code);
          setBusinessName(row.business_name);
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
  }, [view, pairId]);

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
      window.localStorage.setItem(BUSINESS_KEY, signedIn.business_code || business.trim().toUpperCase());
      onAuthenticated(signedIn.token, signedIn.username);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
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
      </div>
    );
  }

  if (view === "signin") {
    return (
      <form onSubmit={(event) => void submit(event)} className="mx-auto max-w-md space-y-4 px-1">
        <div>
          <h1 className="text-xl font-semibold">Sign in</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {fromComputer
              ? "This phone is linked to the computer. Sign in with the Flow username and password."
              : businessName
                ? `${businessName} is linked. Sign in with the Flow user from the computer.`
                : "Use the business code from the meeting, then the Flow username and password."}
          </p>
        </div>
        <Input
          value={business}
          onChange={(event) => setBusiness(event.target.value)}
          placeholder="Business code"
          aria-label="Business code"
          autoCapitalize="characters"
        />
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
      <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setView("signin")}>
        I have a business code
      </Button>
    </div>
  );
}
