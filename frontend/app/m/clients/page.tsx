"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { practiceApi } from "@/modules/practice/lib/api";
import type { PracticeParty } from "@/modules/practice/lib/types";

export default function MobileClientsPage() {
  const [rows, setRows] = useState<PracticeParty[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    const pull = () => {
      void practiceApi.parties
        .list("client", false, undefined, 200)
        .then((list) => {
          if (!gone) setRows(list.filter((row) => !row.is_archived));
        })
        .catch((err: unknown) => {
          if (!gone) setError(err instanceof Error ? err.message : "Could not load clients");
        });
    };
    pull();
    window.addEventListener("flow-mobile-reload", pull);
    return () => {
      gone = true;
      window.removeEventListener("flow-mobile-reload", pull);
    };
  }, []);

  return (
    <div className="mx-auto max-w-md space-y-3">
      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-amber))]">
          Work Flow
        </p>
        <h1 className="page-title">Clients</h1>
      </header>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {rows == null && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading clients
        </p>
      ) : null}
      {rows && rows.length === 0 ? <p className="text-sm text-muted-foreground">No clients yet.</p> : null}
      <div className="grid gap-2">
        {(rows || []).map((client) => (
          <div key={client.id} className="rounded-2xl border-2 border-border bg-card px-4 py-3 text-card-foreground">
            <span className="block font-medium">{client.name}</span>
            <span className="block text-sm text-muted-foreground">
              {[client.trading_name, client.phone, client.email].filter(Boolean).join(" · ") || "No contact details"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
