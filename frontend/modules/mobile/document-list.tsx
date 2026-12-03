"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { formatMoney } from "@/lib/utils";
import { practiceApi } from "@/modules/practice/lib/api";
import { invoicePayLabel, type DocumentKind, type DocumentSummary } from "@/modules/practice/lib/types";
import { rememberDocuments } from "@/modules/mobile/shell";

export function MobileDocumentList({ kind, title }: { kind: DocumentKind; title: string }) {
  const [rows, setRows] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    void practiceApi.documents
      .summary(kind)
      .then((list) => {
        const live = list.filter((row) => !row.is_archived);
        rememberDocuments(live);
        if (!gone) setRows(live);
      })
      .catch((err: unknown) => {
        if (!gone) setError(err instanceof Error ? err.message : `Could not load ${title.toLowerCase()}`);
      });
    return () => {
      gone = true;
    };
  }, [kind, title]);

  return (
    <div className="mx-auto max-w-md space-y-3">
      <header className="space-y-1">
        <p
          className={`text-xs font-medium uppercase tracking-[0.2em] ${
            kind === "invoice" ? "text-[hsl(var(--neon-magenta))]" : "text-[hsl(var(--neon-lime))]"
          }`}
        >
          Work Flow
        </p>
        <h1 className="page-title">{title}</h1>
      </header>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {rows == null && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading {title.toLowerCase()}
        </p>
      ) : null}
      {rows && rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing here yet.</p> : null}
      <div className="grid gap-2">
        {(rows || []).map((row) => {
          const pay = kind === "invoice" ? invoicePayLabel(row) : null;
          return (
            <Link
              key={row.id}
              href={`/m/document?id=${row.id}`}
              className="rounded-2xl border-2 border-border bg-card px-4 py-3 text-card-foreground"
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{row.number}</span>
                <span className="text-sm">{formatMoney(row.amount)}</span>
              </span>
              <span className="block text-sm text-muted-foreground">{row.title || row.party_name || "No client"}</span>
              {pay ? <span className="mt-1 block text-xs text-muted-foreground">{pay.label}</span> : null}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
