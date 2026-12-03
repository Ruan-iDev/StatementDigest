"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { cn, formatMoney, formatDate } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { practiceApi } from "@/modules/practice/lib/api";
import { PdfPreviewModal, type PreviewPage } from "@/modules/practice/pages/pdf-preview-modal";
import { InvoiceBatchBar, InvoiceCheck } from "@/modules/practice/pages/invoice-batch";
import { InvoicePayBadge } from "@/modules/practice/pages/invoice-pay-badge";
import {
  documentEditorHref,
  documentStatusLabel,
  invoiceBalanceOf,
  invoicePayLabel,
  moneyNumber,
  type DocumentKind,
  type PracticeDocument,
} from "@/modules/practice/lib/types";

type Props = {
  kind: DocumentKind;
};

export function PracticeDocumentsPage({ kind }: Props) {
  const router = useRouter();
  const title = kind === "quote" ? "Quotes" : "Invoices";
  const accent = kind === "quote" ? "text-[hsl(var(--neon-lime))]" : "text-[hsl(var(--neon-magenta))]";

  const [rows, setRows] = useState<PracticeDocument[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [printing, setPrinting] = useState(false);
  const [preview, setPreview] = useState<{
    title: string;
    pages: PreviewPage[];
    documentId?: number;
    documentIds?: number[];
  } | null>(null);
  const isInvoiceList = kind === "invoice";
  const selectedCount = selected.size;
  const allSelected = rows.length > 0 && selectedCount === rows.length;
  const listFrom = kind === "quote" ? "/practice/quotes" : "/practice/invoices";
  const unpaidInvoices = isInvoiceList ? rows.filter((row) => invoiceGroup(row) === "unpaid") : [];
  const partialInvoices = isInvoiceList ? rows.filter((row) => invoiceGroup(row) === "partial") : [];
  const paidInvoices = isInvoiceList ? rows.filter((row) => invoiceGroup(row) === "paid") : [];
  const cancelledInvoices = isInvoiceList ? rows.filter((row) => invoiceGroup(row) === "cancelled") : [];

  async function load() {
    setRows(await practiceApi.documents.list(kind));
  }

  useEffect(() => {
    load().catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, [kind]);

  useEffect(() => {
    setSelected(new Set());
  }, [kind]);

  useEffect(() => {
    const ids = new Set(rows.map((row) => row.id));
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [rows]);

  function toggleSelected(id: number, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleAll(on: boolean) {
    setSelected(on ? new Set(rows.map((row) => row.id)) : new Set());
  }

  async function printSelected() {
    const ids = rows.filter((row) => selected.has(row.id)).map((row) => row.id);
    if (ids.length === 0) return;
    setPrinting(true);
    try {
      setError(null);
      const data = await practiceApi.documents.batchPreview(ids);
      setPreview({
        title: data.title,
        pages: data.pages,
        documentIds: ids,
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open print preview");
    } finally {
      setPrinting(false);
    }
  }

  async function duplicateRow(id: number) {
    setDuplicatingId(id);
    try {
      setError(null);
      const copy =
        kind === "invoice"
          ? await practiceApi.documents.duplicateInvoice(id)
          : await practiceApi.documents.duplicateQuote(id);
      router.push(documentEditorHref({ kind, id: copy.id, from: listFrom }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not duplicate");
    } finally {
      setDuplicatingId(null);
    }
  }

  function renderDocumentRow(row: PracticeDocument) {
    return (
      <Card
        key={row.id}
        className={cn(
          "cursor-pointer transition-colors hover:border-[hsl(var(--neon-lime)/0.45)]",
          isInvoiceList && selected.has(row.id) && "border-[hsl(var(--neon-magenta)/0.55)]"
        )}
        onClick={() => router.push(documentEditorHref({ kind, id: row.id, from: listFrom }))}
      >
        <CardContent className="flex flex-wrap items-start justify-between gap-3 py-4">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              {isInvoiceList && (
                <InvoiceCheck
                  checked={selected.has(row.id)}
                  onChange={(on) => toggleSelected(row.id, on)}
                  label={`Select ${row.number}`}
                />
              )}
              <span className="font-medium tabular-nums">{row.number}</span>
              {isInvoiceList ? (
                <InvoicePayBadge row={row} />
              ) : (
                <Badge variant="outline">{documentStatusLabel(row.status)}</Badge>
              )}
              {row.source_quote_number && (
                <span className="text-xs text-muted-foreground">from {row.source_quote_number}</span>
              )}
            </div>
            <div className="text-sm">{row.title}</div>
            {isInvoiceList && row.status === "void" && row.credit_reason && (
              <div className="text-xs text-muted-foreground">Credit note · {row.credit_reason}</div>
            )}
            <div className="text-xs text-muted-foreground">
              {[row.party_name, row.project_name, formatDate(row.issued_on), row.income_ledger_name]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>
          <div className="flex flex-col items-end gap-2" onClick={(e) => e.stopPropagation()}>
            <span className="text-sm font-semibold tabular-nums">{formatMoney(row.amount)}</span>
            {isInvoiceList && row.status !== "void" && moneyNumber(row.amount_paid) > 0.004 && invoiceBalanceOf(row) > 0.004 && (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {formatMoney(row.amount_paid)} paid · {formatMoney(invoiceBalanceOf(row))} due
              </span>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {(kind === "quote" || kind === "invoice") && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={duplicatingId === row.id}
                  onClick={() => void duplicateRow(row.id)}
                >
                  {duplicatingId === row.id ? "Copying…" : "Duplicate"}
                </Button>
              )}
              {kind === "quote" && row.status !== "invoiced" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    router.push(
                      documentEditorHref({
                        kind: "invoice",
                        partyId: row.party_id,
                        projectId: row.project_id,
                        sourceQuoteId: row.id,
                        from: "/practice/invoices",
                      })
                    )
                  }
                >
                  Create invoice
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <Link
            href="/practice"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3 w-3" />
            Work Flow
          </Link>
          <p className={`text-xs font-medium uppercase tracking-[0.2em] ${accent}`}>Work Flow · {title}</p>
          <h1 className="page-title">{title}</h1>
          <p className="page-subtitle max-w-xl">
            Open a document to edit line items.
            {isInvoiceList
              ? " Tick invoices and use Print selected for a batch print."
              : ` New ${kind}s get the next number and pull company + client details.`}
          </p>
        </div>
        <Button type="button" onClick={() => router.push(documentEditorHref({ kind, from: listFrom }))}>
          New {kind}
        </Button>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {isInvoiceList && rows.length > 0 && (
        <InvoiceBatchBar
          total={rows.length}
          selectedCount={selectedCount}
          allSelected={allSelected}
          onToggleAll={toggleAll}
          onPrint={() => void printSelected()}
          printing={printing}
        />
      )}

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No {title.toLowerCase()} yet.</p>
      ) : isInvoiceList ? (
        <div className="space-y-8">
          <InvoiceStatusGroup
            title="Unpaid"
            rows={unpaidInvoices}
            empty="No unpaid invoices."
            renderRow={(row) => renderDocumentRow(row)}
          />
          {partialInvoices.length > 0 && (
            <InvoiceStatusGroup
              title="Partial Paid"
              rows={partialInvoices}
              empty="No part-paid invoices."
              renderRow={(row) => renderDocumentRow(row)}
            />
          )}
          <InvoiceStatusGroup
            title="Paid"
            rows={paidInvoices}
            empty="No paid invoices."
            renderRow={(row) => renderDocumentRow(row)}
          />
          {cancelledInvoices.length > 0 && (
            <InvoiceStatusGroup
              title="Cancelled"
              rows={cancelledInvoices}
              empty="No cancelled invoices."
              renderRow={(row) => renderDocumentRow(row)}
            />
          )}
        </div>
      ) : (
        <div className="space-y-2">{rows.map((row) => renderDocumentRow(row))}</div>
      )}
      <PdfPreviewModal
        open={Boolean(preview)}
        title={preview?.title || "Preview"}
        pages={preview?.pages || []}
        documentId={preview?.documentId}
        documentIds={preview?.documentIds}
        onClose={() => setPreview(null)}
      />
    </div>
  );
}

function invoiceMoney(rows: PracticeDocument[]): number {
  return rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
}

function invoiceGroup(row: PracticeDocument): "paid" | "partial" | "unpaid" | "cancelled" {
  const key = invoicePayLabel(row).key;
  if (key === "void") return "cancelled";
  if (key === "paid" || key === "partial") return key;
  return "unpaid";
}

function InvoiceStatusGroup({
  title,
  rows,
  empty,
  renderRow,
}: {
  title: string;
  rows: PracticeDocument[];
  empty: string;
  renderRow: (row: PracticeDocument) => ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-[0.16em]">{title}</h2>
        <p className="text-sm tabular-nums text-muted-foreground">
          {rows.length} · {formatMoney(invoiceMoney(rows))}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="space-y-2">{rows.map((row) => renderRow(row))}</div>
      )}
    </section>
  );
}
