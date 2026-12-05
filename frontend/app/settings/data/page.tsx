"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  QrCode,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { api, type CloudLinkStatus, type LocalDataInfo } from "@/lib/api";
import { PhoneQrLink } from "@/components/phone-qr-link";
import { mobileApi, type LinkedDevice, type PhoneLink } from "@/modules/mobile/api";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function DatabaseSettingsPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [localData, setLocalData] = useState<LocalDataInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [openingPath, setOpeningPath] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [cloud, setCloud] = useState<CloudLinkStatus | null>(null);
  const [linking, setLinking] = useState(false);
  const [connectingDevice, setConnectingDevice] = useState(false);
  const [showPhoneCode, setShowPhoneCode] = useState(false);
  const [phoneLinked, setPhoneLinked] = useState(false);
  const [savingMode, setSavingMode] = useState(false);
  const [devices, setDevices] = useState<LinkedDevice[]>([]);
  const [waiting, setWaiting] = useState<PhoneLink[]>([]);
  const [unlinking, setUnlinking] = useState("");
  const [deciding, setDeciding] = useState("");

  async function load() {
    const [info, link, linked, pending] = await Promise.all([
      api.localData.get(),
      api.cloudLink.get(),
      mobileApi.devices().catch(() => [] as LinkedDevice[]),
      mobileApi.pendingLinks().catch(() => [] as PhoneLink[]),
    ]);
    setLocalData(info);
    setCloud(link);
    setDevices(linked);
    setWaiting(pending);
  }

  async function approveWaiting(row: PhoneLink) {
    setDeciding(row.id);
    setError(null);
    try {
      await mobileApi.approveLink(row.id);
      setMessage(`${row.device_name} is linked.`);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not approve that phone");
    } finally {
      setDeciding("");
    }
  }

  async function unlinkDevice(device: LinkedDevice) {
    const ok = window.confirm(
      `Unlink ${device.name}? That phone loses the database until this computer approves it again.`
    );
    if (!ok) return;
    setUnlinking(device.id);
    setError(null);
    try {
      await mobileApi.unlinkDevice(device.id);
      setDevices((rows) => rows.filter((row) => row.id !== device.id));
      setMessage(`${device.name} is unlinked.`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not unlink that device");
    } finally {
      setUnlinking("");
    }
  }

  useEffect(() => {
    load().catch((e: unknown) =>
      setError(e instanceof Error ? e.message : "Could not load database location")
    );
    const timer = window.setInterval(() => {
      mobileApi.pendingLinks().then(setWaiting).catch(() => {});
    }, 2000);
    const params = new URLSearchParams(window.location.search);
    if (params.get("cloud") === "join") {
      setMessage("Supabase signed in. Flow is connecting this device.");
      params.delete("cloud");
      const next = params.toString();
      window.history.replaceState({}, "", next ? `/settings/data?${next}` : "/settings/data");
    } else if (params.get("cloud") === "approved") {
      setMessage("Supabase approved Flow.");
      params.delete("cloud");
      const next = params.toString();
      window.history.replaceState({}, "", next ? `/settings/data?${next}` : "/settings/data");
    } else if (params.get("cloud") === "error") {
      setError("Supabase did not finish the approval. Press Link Supabase again.");
      params.delete("cloud");
      const next = params.toString();
      window.history.replaceState({}, "", next ? `/settings/data?${next}` : "/settings/data");
    }
    return () => window.clearInterval(timer);
  }, []);

  async function chooseMode(mode: "local" | "cloud") {
    setSavingMode(true);
    setError(null);
    try {
      const link = await api.cloudLink.setMode(mode);
      setCloud(link);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not save the database choice");
    } finally {
      setSavingMode(false);
    }
  }

  async function linkSupabase() {
    setLinking(true);
    setError(null);
    try {
      const started = await api.cloudLink.start("create");
      window.location.assign(started.authorize_url);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open Supabase");
      setLinking(false);
    }
  }

  async function connectDevice() {
    setConnectingDevice(true);
    setError(null);
    try {
      const started = await api.cloudLink.start("join");
      window.location.assign(started.authorize_url);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open Supabase");
      setConnectingDevice(false);
    }
  }

  async function openFileLocation(target: "data_dir" | "database" = "data_dir") {
    setOpeningPath(true);
    setError(null);
    try {
      const res = await api.localData.open(target);
      setMessage(res.message);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open file location");
    } finally {
      setOpeningPath(false);
    }
  }

  async function copyPath(path: string) {
    try {
      await navigator.clipboard?.writeText(path);
      setMessage("Path copied to clipboard");
    } catch {
      setError("Could not copy path");
    }
  }

  async function backup() {
    setBackingUp(true);
    setError(null);
    try {
      await api.localData.backup();
      setMessage("Backup downloaded. Keep that zip somewhere safe — it is how you move to another PC.");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not create backup");
    } finally {
      setBackingUp(false);
    }
  }

  async function restore(file: File | undefined) {
    if (!file) return;
    const ok = window.confirm(
      "Restore this backup onto this PC? It replaces the current database, uploads and logos. You cannot undo this except by restoring another backup."
    );
    if (!ok) return;
    setRestoring(true);
    setError(null);
    try {
      const res = await api.localData.restore(file);
      setMessage(res.message);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not restore backup");
    } finally {
      setRestoring(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href="/settings"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Settings
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-violet))]">
          Settings · This PC
        </p>
        <h1 className="page-title">Database</h1>
        <p className="page-subtitle max-w-2xl">
          Keep the books on this PC. When Supabase is linked, Flow copies changes in the background.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          disabled={savingMode || Boolean(cloud?.live)}
          onClick={() => void chooseMode("local")}
          className={`rounded-xl border-2 px-4 py-3 text-left ${
            cloud?.mode !== "cloud"
              ? "border-[hsl(var(--neon-lime))] bg-[hsl(var(--neon-lime)/0.08)]"
              : "border-border bg-card hover:bg-muted/40"
          }`}
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <HardDrive className="h-4 w-4" />
            Keep it local
          </span>
          <span className="mt-1 block text-xs text-muted-foreground">The database file on this PC.</span>
        </button>
        <button
          type="button"
          disabled={savingMode}
          onClick={() => void chooseMode("cloud")}
          className={`rounded-xl border-2 px-4 py-3 text-left ${
            cloud?.mode === "cloud"
              ? "border-[hsl(var(--neon-violet))] bg-[hsl(var(--neon-violet)/0.08)]"
              : "border-border bg-card hover:bg-muted/40"
          }`}
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <Cloud className="h-4 w-4" />
            Cloud storage
          </span>
          <span className="mt-1 block text-xs text-muted-foreground">A Supabase project on your own account.</span>
        </button>
      </div>

      <Card className="border-2">
        <CardHeader>
          <CardTitle>Devices</CardTitle>
          <CardDescription>
            Phones linked from this computer are listed here. Connect a new device shows a code for the phone to scan.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {waiting.length > 0 ? (
            <ul className="space-y-2">
              {waiting.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-3 py-3"
                >
                  <span>
                    <span className="block text-sm font-medium">{row.device_name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {row.username ? `${row.username} · ` : ""}
                      Waiting for approval
                    </span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    disabled={deciding === row.id}
                    onClick={() => void approveWaiting(row)}
                  >
                    {deciding === row.id ? "Approving…" : "Approve"}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {devices.length === 0 && waiting.length === 0 ? (
            <p className="text-sm text-muted-foreground">No phones are linked.</p>
          ) : null}
          {devices.length > 0 ? (
            <ul className="space-y-2">
              {devices.map((device) => (
                <li
                  key={device.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-3 py-3"
                >
                  <span>
                    <span className="block text-sm font-medium">{device.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {device.username ? `${device.username} · ` : ""}
                      {device.approved_at ? `Linked ${device.approved_at.slice(0, 10)}` : "Linked"}
                    </span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={unlinking === device.id}
                    onClick={() => void unlinkDevice(device)}
                  >
                    {unlinking === device.id ? "Unlinking…" : "Unlink"}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <Button type="button" size="sm" onClick={() => setShowPhoneCode(true)}>
            <QrCode className="mr-1.5 h-3.5 w-3.5" />
            Connect a new device
          </Button>
          {phoneLinked ? (
            <p className="text-sm">The phone is linked. Sign in on the phone with the Flow username and password.</p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            Scan the code with the phone. The window closes when the phone is linked. Sign in on the phone with
            the Flow username and password.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={connectingDevice || linking || cloud?.configured === false}
            onClick={() => void connectDevice()}
          >
            <Cloud className="mr-1.5 h-3.5 w-3.5" />
            {connectingDevice ? "Opening Supabase…" : "Connect another computer"}
          </Button>
        </CardContent>
      </Card>

      {cloud?.mode === "cloud" ? (
        <Card className="neon-violet border-2">
          <CardHeader>
            <CardTitle>Link a Supabase account</CardTitle>
            <CardDescription>
              {cloud.live
                ? "The working file stays on this PC. Changed records sync to Supabase in the background. Photos and logos stay on this PC."
                : "You create the account. Flow prepares the database after the link."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {cloud.live ? (
              <p className="rounded-xl border border-[hsl(var(--neon-lime)/0.45)] bg-[hsl(var(--neon-lime)/0.08)] px-3 py-2 text-sm">
                The working file stays on this PC. Changed records sync to Supabase about every 10 minutes.
              </p>
            ) : cloud.status === "approved" || cloud.status === "provisioning" ? (
              <p className="rounded-xl border border-[hsl(var(--neon-lime)/0.45)] bg-[hsl(var(--neon-lime)/0.08)] px-3 py-2 text-sm">
                Supabase approved Flow{cloud.approved_at ? ` on ${cloud.approved_at.slice(0, 10)}` : ""}. Flow is preparing the cloud database.
              </p>
            ) : null}
            {!cloud.live ? <ol className="space-y-3">
              <li className="rounded-xl border border-border px-3 py-3">
                <p className="text-sm font-semibold">1. Create the account</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Open Supabase and create the account with the email this company will keep.
                </p>
                <Button
                  type="button"
                  size="sm"
                  className="mt-2"
                  variant="outline"
                  onClick={() => window.open("https://supabase.com/dashboard", "_blank", "noopener,noreferrer")}
                >
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                  Open Supabase
                </Button>
              </li>
              <li className="rounded-xl border border-border px-3 py-3">
                <p className="text-sm font-semibold">2. Confirm the email</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Open the message from Supabase and confirm the address. The dashboard stays closed until this is done.
                </p>
              </li>
              <li className="rounded-xl border border-border px-3 py-3">
                <p className="text-sm font-semibold">3. Come back and link</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Stop when the Supabase dashboard is open. Return here and press Link Supabase, then approve Flow.
                </p>
                <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                  Connecting another computer to a database that already exists? Do not press Link Supabase. Press Connect another computer.
                </p>
                <Button type="button" size="sm" className="mt-2" disabled={linking || connectingDevice} onClick={() => void linkSupabase()}>
                  <Cloud className="mr-1.5 h-3.5 w-3.5" />
                  {linking ? "Opening Supabase…" : cloud.status === "approved" ? "Link Supabase again" : "Link Supabase"}
                </Button>
              </li>
            </ol> : null}
            <p className="break-all text-[11px] text-muted-foreground">
              Save this redirect on the Flow OAuth app: {cloud.redirect_uri}
            </p>
            {!cloud.configured ? (
              <p className="text-[11px] text-muted-foreground">
                This copy of Flow does not have the Supabase app connected yet. The three steps above are ready.
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <PhoneQrLink
        open={showPhoneCode}
        onClose={() => setShowPhoneCode(false)}
        ready={Boolean(cloud?.live)}
        onLinked={() => {
          setPhoneLinked(true);
          setShowPhoneCode(false);
        }}
      />

      {error && <p className="text-sm text-destructive">{error}</p>}
      {message && (
        <p className="rounded-xl border-2 border-[hsl(var(--neon-lime)/0.45)] bg-[hsl(var(--neon-lime)/0.08)] px-4 py-2 text-sm">
          {message}
        </p>
      )}

      <Card className="neon-lime border-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDrive className="h-4 w-4" />
            Your data on this PC
          </CardTitle>
          <CardDescription className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[hsl(var(--neon-lime))]" />
            <span>
              {cloud?.live
                ? "The working file stays on this PC. Changed records sync to Supabase in the background. Photos and logos stay on this PC."
                : cloud?.mode === "cloud"
                  ? "This PC still reads the local file until setup finishes."
                  : "Everything stays on this device. Nothing is uploaded to a cloud."}
            </span>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!localData && !error && (
            <p className="text-sm text-muted-foreground">Loading location…</p>
          )}
          {localData && (
            <>
              <div className="rounded-xl border border-[hsl(var(--neon-lime)/0.4)] bg-[hsl(var(--neon-lime)/0.08)] px-3 py-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                    Database file
                  </Label>
                  <Badge variant="secondary">
                    {localData.database_exists ? "On this device" : "Will be created"}
                  </Badge>
                  {localData.database_exists && (
                    <Badge variant="outline">{formatBytes(localData.database_size_bytes)}</Badge>
                  )}
                  <Badge variant="outline">
                    {localData.is_custom_location ? "Custom location" : "Documents default"}
                  </Badge>
                </div>
                <p className="break-all font-mono text-xs sm:text-sm leading-relaxed">
                  {localData.database_path}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Data folder:{" "}
                  <span className="font-mono break-all">{localData.data_dir}</span>
                </p>
                <p className="text-[11px] text-muted-foreground">{localData.privacy_note}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={() => void openFileLocation("data_dir")}
                  disabled={openingPath}
                >
                  <FolderOpen className="mr-1.5 h-4 w-4" />
                  {openingPath ? "Opening…" : "Open file location"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void openFileLocation("database")}
                  disabled={openingPath}
                >
                  <FolderOpen className="mr-1.5 h-4 w-4" />
                  Show database file
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyPath(localData.database_path)}
                >
                  <Copy className="mr-1 h-3.5 w-3.5" />
                  Copy path
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="section-panel neon-violet border-2">
        <CardHeader>
          <CardTitle>Move to another device</CardTitle>
          <CardDescription>
            Backup downloads a zip of the database, statement uploads, and logos. Restore that zip
            on the new PC (or this one after a wipe).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void backup()} disabled={backingUp || restoring}>
            <Download className="mr-1.5 h-4 w-4" />
            {backingUp ? "Preparing backup…" : "Backup database"}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => void restore(e.target.files?.[0])}
          />
          <Button
            type="button"
            variant="outline"
            disabled={backingUp || restoring}
            onClick={() => fileRef.current?.click()}
          >
            <Upload className="mr-1.5 h-4 w-4" />
            {restoring ? "Restoring…" : "Restore backup"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
