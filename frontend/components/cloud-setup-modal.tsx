"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Cloud, ExternalLink, Loader2 } from "lucide-react";
import { api, type CloudLinkStatus } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";

function isJoin(cloud: CloudLinkStatus): boolean {
  return cloud.phase === "join" || cloud.status === "joining";
}

function stepState(cloud: CloudLinkStatus, step: 1 | 2 | 3): "done" | "current" | "wait" {
  const linked = cloud.status === "approved" || cloud.status === "provisioning" || cloud.status === "joining" || cloud.status === "live" || cloud.status === "error";
  if (step === 1) return linked ? "done" : "current";
  if (step === 3) return cloud.live ? "done" : "wait";
  if (cloud.live) return "done";
  if (linked) return "current";
  return "wait";
}

export function CloudSetupModal() {
  const { isGuest } = useAuth();
  const [cloud, setCloud] = useState<CloudLinkStatus | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [linking, setLinking] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const sawSetup = useRef(false);
  const preparing = useRef<string | false>(false);

  useEffect(() => {
    if (isGuest) return;
    let stopped = false;
    const tick = () => {
      api.cloudLink
        .get()
        .then((next) => {
          if (!stopped) setCloud(next);
        })
        .catch(() => {
          /* The next poll retries. A logged-out session is handled by the API client. */
        });
    };
    tick();
    const timer = window.setInterval(tick, 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [isGuest]);

  useEffect(() => {
    if (cloud && cloud.mode === "cloud" && !cloud.live) sawSetup.current = true;
  }, [cloud]);

  useEffect(() => {
    if (!cloud?.live || !sawSetup.current) return;
    const timer = window.setTimeout(() => setDismissed(true), 1600);
    return () => window.clearTimeout(timer);
  }, [cloud?.live]);

  useEffect(() => {
    if (!cloud || cloud.mode !== "cloud" || cloud.live || cloud.needs_organization) return;
    const joining = cloud.status === "joining";
    if (!joining && cloud.status !== "approved") return;
    const key = joining ? "join" : "prepare";
    if (preparing.current === key) return;
    preparing.current = key;
    setLocalError(null);
    const run = joining ? api.cloudLink.join() : api.cloudLink.prepare();
    run
      .then(setCloud)
      .catch((e: unknown) => {
        preparing.current = false;
        setLocalError(e instanceof Error ? e.message : "Flow could not start the cloud database.");
      });
  }, [cloud]);

  if (isGuest || dismissed || !cloud || cloud.mode !== "cloud") return null;
  if (cloud.live && !sawSetup.current) return null;

  const error = localError || cloud.error || null;
  const joining = isJoin(cloud);
  const steps: { n: 1 | 2 | 3; title: string; body: string }[] = joining
    ? [
        { n: 1, title: "Sign in", body: "Approve Flow on the same Supabase account." },
        {
          n: 2,
          title: "Find",
          body: !error && cloud.detail ? cloud.detail : "Flow looks for the database that is already there.",
        },
        { n: 3, title: "Continue", body: "Flow copies the books onto this PC and then syncs changes in the background. Photos and logos stay on the computer that added them." },
      ]
    : [
        { n: 1, title: "Link", body: "Approve Flow on your Supabase account." },
        {
          n: 2,
          title: "Prepare",
          body:
            !error && cloud.detail
              ? cloud.detail
              : "Copy the books on this PC, or create an empty database if this PC is blank.",
        },
        { n: 3, title: "Continue", body: "The working file stays on this PC. Changed records sync to Supabase in the background. Photos and logos stay on this PC." },
      ];

  async function link() {
    setLinking(true);
    setLocalError(null);
    try {
      const startedLink = await api.cloudLink.start();
      window.location.assign(startedLink.authorize_url);
    } catch (e: unknown) {
      setLocalError(e instanceof Error ? e.message : "Could not open Supabase");
      setLinking(false);
    }
  }

  async function retry(slug?: string) {
    setLocalError(null);
    try {
      setCloud(joining ? await api.cloudLink.join() : await api.cloudLink.prepare(slug));
    } catch (e: unknown) {
      setLocalError(e instanceof Error ? e.message : "Flow could not start the cloud database.");
    }
  }

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-md rounded-2xl border-2 border-[hsl(var(--neon-violet))] bg-card p-5 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-setup-title"
      >
        <div className="flex items-center gap-2">
          <Cloud className="h-4 w-4" />
          <h2 id="cloud-setup-title" className="text-base font-semibold">
            {joining ? "Connect this device" : "Set up Supabase"}
          </h2>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">Flow stays on this screen until the cloud database is ready.</p>
        <ol className="mt-4 space-y-3">
          {steps.map((step) => {
            const state = stepState(cloud, step.n);
            return (
              <li key={step.n} className="flex gap-3 rounded-xl border border-border px-3 py-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs">
                  {state === "done" ? <Check className="h-3.5 w-3.5" /> : state === "current" && step.n === 2 && !error ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : step.n}
                </span>
                <span>
                  <span className="block text-sm font-semibold">{step.n}. {step.title}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{step.body}</span>
                </span>
              </li>
            );
          })}
        </ol>
        {cloud.needs_organization ? (
          <div className="mt-4 space-y-2">
            <p className="text-xs text-muted-foreground">Choose the Supabase organization for the Flow database.</p>
            {(cloud.organizations || []).map((org) => (
              <Button key={org.slug} type="button" size="sm" variant="outline" className="w-full justify-start" onClick={() => void retry(org.slug)}>
                {org.name}
              </Button>
            ))}
          </div>
        ) : null}
        {error ? <p className="mt-4 text-sm text-destructive">{error}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          {stepState(cloud, 1) === "current" ? (
            <>
              <Button type="button" size="sm" variant="outline" onClick={() => window.open("https://supabase.com/dashboard", "_blank", "noopener,noreferrer")}>
                <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                Open Supabase
              </Button>
              <Button type="button" size="sm" disabled={linking || !cloud.configured} onClick={() => void link()}>
                <Cloud className="mr-1.5 h-3.5 w-3.5" />
                {linking ? "Opening Supabase…" : "Link Supabase"}
              </Button>
            </>
          ) : null}
          {error ? (
            <Button type="button" size="sm" onClick={() => void retry()}>
              Try again
            </Button>
          ) : null}
        </div>
        {!cloud.configured ? (
          <p className="mt-3 break-all text-[11px] text-muted-foreground">
            Save this redirect on the Flow OAuth app: {cloud.redirect_uri}
          </p>
        ) : null}
      </div>
    </div>
  );
}
