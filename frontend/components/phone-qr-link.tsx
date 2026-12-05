"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { mobileApi } from "@/modules/mobile/api";

type LinkedPhone = { business_code: string; business_name: string };

type Props = {
  open: boolean;
  onClose: () => void;
  onLinked: (row: LinkedPhone) => void;
  ready: boolean;
};

export function PhoneQrLink({ open, onClose, onLinked, ready }: Props) {
  const [scanUrl, setScanUrl] = useState("");
  const [watch, setWatch] = useState("");
  const [code, setCode] = useState("");
  const onLinkedRef = useRef(onLinked);
  onLinkedRef.current = onLinked;
  const [image, setImage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [needName, setNeedName] = useState(false);
  const [name, setName] = useState("");

  useEffect(() => {
    if (!open) {
      setScanUrl("");
      setWatch("");
      setCode("");
      setImage("");
      setError(null);
      setBusy(false);
      setNeedName(false);
      setName("");
      return;
    }
    if (!ready) return;
    let gone = false;
    setBusy(true);
    setError(null);
    void mobileApi
      .inviteHost()
      .then((row) => {
        if (gone) return;
        setCode(row.business_code);
        setWatch(row.watch);
        setScanUrl(row.scan_url);
      })
      .catch((err: unknown) => {
        if (gone) return;
        const message = err instanceof Error ? err.message : "Could not start the phone link.";
        if (message.toLowerCase().includes("business name")) setNeedName(true);
        else setError(message);
      })
      .finally(() => {
        if (!gone) setBusy(false);
      });
    return () => {
      gone = true;
    };
  }, [open, ready]);

  useEffect(() => {
    if (!scanUrl) return;
    let gone = false;
    void import("qrcode")
      .then((QR) =>
        QR.toDataURL(scanUrl, {
          margin: 1,
          width: 280,
          errorCorrectionLevel: "M",
          color: { dark: "#111111", light: "#ffffff" },
        })
      )
      .then((data) => {
        if (!gone) setImage(data);
      })
      .catch(() => {
        if (!gone) setError("Could not draw the code.");
      });
    return () => {
      gone = true;
    };
  }, [scanUrl]);

  useEffect(() => {
    if (!open || !watch) return;
    let gone = false;
    let told = false;
    const tick = async () => {
      try {
        const row = await mobileApi.inviteStatus(watch);
        if (gone || told) return;
        if (row.expired) {
          setError("The phone did not connect. Show the code again.");
          return;
        }
        if (row.opened) {
          told = true;
          onLinkedRef.current({
            business_code: row.business_code || code,
            business_name: row.business_name,
          });
        }
      } catch {
        // The phone site can blip. The next check asks again.
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      gone = true;
      window.clearInterval(id);
    };
  }, [open, watch, code]);

  async function useName(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const row = await mobileApi.inviteHost(name.trim());
      setNeedName(false);
      setCode(row.business_code);
      setWatch(row.watch);
      setScanUrl(row.scan_url);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not start the phone link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Scan this QR Code with your Phone" className="max-w-md">
      {!ready ? (
        <p className="text-sm text-muted-foreground">
          Link Supabase on this computer first. The phone uses that database.
        </p>
      ) : null}
      {ready && !needName && !image && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Preparing the code
        </p>
      ) : null}
      {needName ? (
        <form onSubmit={(event) => void useName(event)} className="space-y-3">
          <p className="text-sm text-muted-foreground">Enter the business name. It is stored with this computer.</p>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Business name"
            aria-label="Business name"
            autoFocus
          />
          <Button type="submit" className="w-full" disabled={busy || name.trim().length === 0}>
            {busy ? "Preparing…" : "Show the code"}
          </Button>
        </form>
      ) : null}
      {image ? (
        <div className="space-y-3 text-center">
          <div className="mx-auto w-fit rounded-2xl bg-white p-3">
            {/* The code is drawn here so the phone camera can open it. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image} alt="QR code that opens Flow on the phone" width={280} height={280} />
          </div>
          <p className="text-sm text-muted-foreground">
            Point the phone camera at this code. This window closes when the phone is linked.
          </p>
          <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Waiting for the phone
          </p>
          {code ? (
            <p className="text-sm">
              Business code <span className="font-mono tracking-widest">{code}</span>
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}
    </Modal>
  );
}
