"use client";

import { useEffect, useState } from "react";
import { mobileApi, type PhoneLink } from "@/modules/mobile/api";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

/** Shown in the computer app when a phone is waiting to open the database. */
export function PhoneLinkPrompt() {
  const { isGuest, authenticated } = useAuth();
  const [pending, setPending] = useState<PhoneLink[]>([]);
  const [dismissed, setDismissed] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated || isGuest) return;
    let gone = false;
    const look = () => {
      mobileApi
        .pendingLinks()
        .then((rows) => {
          if (!gone) setPending(rows);
        })
        .catch(() => {
          /* The next poll retries. */
        });
    };
    look();
    const timer = window.setInterval(look, 2000);
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, [authenticated, isGuest]);

  const current = pending.find((row) => row.id !== dismissed) || null;

  async function decide(kind: "approve" | "decline") {
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      if (kind === "approve") await mobileApi.approveLink(current.id);
      else await mobileApi.declineLink(current.id);
      setPending((rows) => rows.filter((row) => row.id !== current.id));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Flow could not finish this request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(current)}
      title="A new device wants to link to your database"
      description={current ? current.device_name : ""}
      hideClose
      closeOnOutside={false}
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {current?.username ? `${current.username} signed in on this phone. ` : ""}
          Approve it to open your Flow books. The database password stays on this computer.
        </p>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy} onClick={() => void decide("approve")}>
            {busy ? "Working…" : "Approve"}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void decide("decline")}>
            Decline
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy || !current}
            onClick={() => current && setDismissed(current.id)}
          >
            Not now
          </Button>
        </div>
      </div>
    </Modal>
  );
}
