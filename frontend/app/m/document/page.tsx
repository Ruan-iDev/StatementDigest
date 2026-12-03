"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePdfPreview } from "@/components/pdf-preview-provider";
import { formatMoney } from "@/lib/utils";
import { practiceApi } from "@/modules/practice/lib/api";
import { invoicePayLabel, type PracticeDocument } from "@/modules/practice/lib/types";
import { documentShell } from "@/modules/mobile/shell";

function DocumentScreen() {
  const params = useSearchParams();
  const documentId = Number(params.get("id"));
  const { openPdf } = usePdfPreview();
  const shell = Number.isFinite(documentId) ? documentShell(documentId) : undefined;
  const [row, setRow] = useState<PracticeDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!Number.isFinite(documentId) || documentId <= 0) {
      setError("This document is missing.");
      return;
    }
    let gone = false;
    void practiceApi.documents
      .get(documentId)
      .then((doc) => {
        if (!gone) setRow(doc);
      })
      .catch((err: unknown) => {
        if (!gone) setError(err instanceof Error ? err.message : "Could not open this document");
      });
    return () => {
      gone = true;
    };
  }, [documentId]);

  async function share() {
    if (!row) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await practiceApi.documents.pdf(row.id);
      const title = `${row.number} ${row.title}`.trim();
      await openPdf(blob, title);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not open the PDF");
    } finally {
      setBusy(false);
    }
  }

  const shown = row ?? shell ?? null;
  const pay = shown?.kind === "invoice" ? invoicePayLabel(shown) : null;
  const opening = shown?.kind === "invoice" ? "invoice" : "quote";

  return (
    <div className="mx-auto max-w-md space-y-4">
      {shown == null && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Opening the document
        </p>
      ) : null}
      {shown ? (
        <>
          <div>
            <h1 className="text-xl font-semibold">{shown.number}</h1>
            <p className="text-sm text-muted-foreground">{shown.title}</p>
            <p className="text-sm text-muted-foreground">{shown.party_name}</p>
            {pay ? <p className="mt-1 text-sm">{pay.label}</p> : null}
          </div>
          {row == null ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Opening this {opening}
            </p>
          ) : null}
          {row ? (
            <ul className="grid gap-2">
              {row.lines.map((line, index) => (
                <li key={line.id ?? index} className="rounded-2xl border border-border bg-card px-4 py-3">
                  <span className="block font-medium">{line.item || line.description}</span>
                  {line.item && line.description ? (
                    <span className="block text-sm text-muted-foreground">{line.description}</span>
                  ) : null}
                  <span className="mt-1 flex justify-between text-sm">
                    <span>
                      {line.quantity} × {formatMoney(line.unit_price)}
                    </span>
                    <span>{formatMoney(line.amount)}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-right text-base font-semibold">Total {formatMoney(shown.amount)}</p>
          <Button type="button" className="w-full" disabled={busy || row == null} onClick={() => void share()}>
            {busy ? "Opening…" : "Open and share"}
          </Button>
        </>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

export default function MobileDocumentPage() {
  return (
    <Suspense
      fallback={
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Opening the document
        </p>
      }
    >
      <DocumentScreen />
    </Suspense>
  );
}
