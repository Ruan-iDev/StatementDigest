"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Calculator, FileText, FolderOpen, Plus, Printer, Receipt } from "lucide-react";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Modal } from "@/components/ui/modal";
import { captureElementToPages, pagesToPdf } from "@/modules/practice/lib/capture-pages";
import { practiceApi } from "@/modules/practice/lib/api";
import { tradingAsLine } from "@/modules/practice/pages/client-picker";
import { PdfPreviewModal, type PreviewPage } from "@/modules/practice/pages/pdf-preview-modal";
import { InvoiceBatchBar, InvoiceCheck } from "@/modules/practice/pages/invoice-batch";
import { InvoicePayBadge } from "@/modules/practice/pages/invoice-pay-badge";
import { ProjectFileGrid } from "@/modules/practice/pages/project-file-grid";
import { ClientStatement } from "@/modules/practice/pages/client-statement";
import { RawCostCalculator } from "@/modules/practice/pages/raw-cost-calculator";
import { PartyFormModal } from "@/modules/practice/pages/party-form";
import {
  clientFileHref,
  documentEditorHref,
  documentStatusLabel,
  invoiceBalanceOf,
  moneyNumber,
  type ClientFileTab,
  type PartyWrite,
  type PracticeDocument,
  type PracticeIssuer,
  type PracticeParty,
  type PracticeProject,
} from "@/modules/practice/lib/types";

function invoicePrefixPreview(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z][A-Z0-9]{0,11}$/.test(cleaned)) return "";
  return `${cleaned}-1`;
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function PracticeClientFilePage() {
  const router = useRouter();
  const search = useSearchParams();
  const id = Number(search.get("id") || "");
  const tabParam = search.get("tab") as ClientFileTab | null;

  const [client, setClient] = useState<PracticeParty | null>(null);
  const [quotes, setQuotes] = useState<PracticeDocument[]>([]);
  const [invoices, setInvoices] = useState<PracticeDocument[]>([]);
  const [projects, setProjects] = useState<PracticeProject[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [statementOpen, setStatementOpen] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<number | null>(null);
  const [printingId, setPrintingId] = useState<number | null>(null);
  const [printingBatch, setPrintingBatch] = useState(false);
  const [selectedInvoices, setSelectedInvoices] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState<{
    title: string;
    pages: PreviewPage[];
    pdfBlob?: Blob;
    documentId?: number;
    documentIds?: number[];
  } | null>(null);
  const [issuer, setIssuer] = useState<PracticeIssuer | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [printingRaw, setPrintingRaw] = useState(false);
  const rawPaperRef = useRef<HTMLDivElement>(null);
  const [payRow, setPayRow] = useState<PracticeDocument | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(todayIso);
  const [payMethod, setPayMethod] = useState("eft");
  const [payNote, setPayNote] = useState("");
  const [creditRow, setCreditRow] = useState<PracticeDocument | null>(null);
  const [creditDraft, setCreditDraft] = useState("");
  const [creditError, setCreditError] = useState<string | null>(null);
  const [crediting, setCrediting] = useState(false);
  const [paying, setPaying] = useState(false);
  const [prefixOn, setPrefixOn] = useState(false);
  const [prefixText, setPrefixText] = useState("");
  const [prefixNote, setPrefixNote] = useState<string | null>(null);
  const [prefixBusy, setPrefixBusy] = useState(false);

  const validId = Number.isFinite(id) && id > 0;

  const tabs: {
    id: ClientFileTab;
    label: string;
    count: number;
    icon: typeof FileText;
    active: string;
    iconOn: string;
    chipOn: string;
  }[] = [
    {
      id: "quotes",
      label: "Quotes",
      count: quotes.length,
      icon: FileText,
      active:
        "bg-[hsl(var(--neon-lime)/0.14)] text-foreground shadow-[inset_0_-3px_0_hsl(var(--neon-lime))]",
      iconOn: "text-[hsl(var(--neon-lime))]",
      chipOn: "bg-[hsl(var(--neon-lime)/0.22)] text-foreground",
    },
    {
      id: "invoices",
      label: "Invoices",
      count: invoices.length,
      icon: Receipt,
      active:
        "bg-[hsl(var(--neon-magenta)/0.14)] text-foreground shadow-[inset_0_-3px_0_hsl(var(--neon-magenta))]",
      iconOn: "text-[hsl(var(--neon-magenta))]",
      chipOn: "bg-[hsl(var(--neon-magenta)/0.22)] text-foreground",
    },
    {
      id: "projects",
      label: "Projects",
      count: projects.length,
      icon: FolderOpen,
      active:
        "bg-[hsl(var(--neon-cyan)/0.14)] text-foreground shadow-[inset_0_-3px_0_hsl(var(--neon-cyan))]",
      iconOn: "text-[hsl(var(--neon-cyan))]",
      chipOn: "bg-[hsl(var(--neon-cyan)/0.22)] text-foreground",
    },
    {
      id: "raw-cost",
      label: "Raw cost",
      count: projects.length,
      icon: Calculator,
      active:
        "bg-[hsl(var(--neon-amber)/0.14)] text-foreground shadow-[inset_0_-3px_0_hsl(var(--neon-amber))]",
      iconOn: "text-[hsl(var(--neon-amber))]",
      chipOn: "bg-[hsl(var(--neon-amber)/0.22)] text-foreground",
    },
  ];
  const tab: ClientFileTab =
    (tabParam && tabs.some((t) => t.id === tabParam) && tabParam) || "quotes";

  async function load() {
    if (!validId) return;
    const [party, quoteList, invoiceList, projectList] = await Promise.all([
      practiceApi.parties.get(id),
      practiceApi.documents.list("quote", undefined, id),
      practiceApi.documents.list("invoice", undefined, id),
      practiceApi.projects.list(false, id),
    ]);
    if (party.kind !== "client") {
      setError("This file is for clients.");
      setClient(null);
      return;
    }
    setClient(party);
    setQuotes(quoteList);
    setInvoices(invoiceList);
    setProjects(projectList);
    setSelectedInvoices((prev) => {
      const ids = new Set(invoiceList.map((row) => row.id));
      const next = new Set([...prev].filter((invoiceId) => ids.has(invoiceId)));
      return next.size === prev.size ? prev : next;
    });
  }

  useEffect(() => {
    if (!validId) return;
    load().catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to open client file"));
  }, [id, validId]);

  async function duplicateQuote(quoteId: number) {
    setDuplicatingId(quoteId);
    try {
      setError(null);
      const copy = await practiceApi.documents.duplicateQuote(quoteId);
      router.push(documentEditorHref({ kind: "quote", id: copy.id, from: clientFileHref(id, "quotes") }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not duplicate quote");
    } finally {
      setDuplicatingId(null);
    }
  }

  async function duplicateInvoice(invoiceId: number) {
    setDuplicatingId(invoiceId);
    try {
      setError(null);
      const copy = await practiceApi.documents.duplicateInvoice(invoiceId);
      router.push(documentEditorHref({ kind: "invoice", id: copy.id, from: clientFileHref(id, "invoices") }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not duplicate invoice");
    } finally {
      setDuplicatingId(null);
    }
  }

  function toggleInvoice(invoiceId: number, on: boolean) {
    setSelectedInvoices((prev) => {
      const next = new Set(prev);
      if (on) next.add(invoiceId);
      else next.delete(invoiceId);
      return next;
    });
  }

  function toggleAllInvoices(on: boolean) {
    setSelectedInvoices(on ? new Set(invoices.map((row) => row.id)) : new Set());
  }

  async function printSelectedInvoices() {
    const ids = invoices.filter((row) => selectedInvoices.has(row.id)).map((row) => row.id);
    if (ids.length === 0) return;
    setPrintingBatch(true);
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
      setPrintingBatch(false);
    }
  }

  async function printDocument(row: PracticeDocument) {
    setPrintingId(row.id);
    const unlock = window.setTimeout(() => setPrintingId(null), 20_000);
    try {
      setError(null);
      const data = await practiceApi.documents.preview(row.id);
      setPreview({
        title: `${row.kind === "invoice" ? "Invoice" : "Quote"} ${data.number}`,
        pages: data.pages,
        documentId: row.id,
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open print preview");
    } finally {
      window.clearTimeout(unlock);
      setPrintingId(null);
    }
  }

  function processQuoteToInvoice(row: PracticeDocument) {
    router.push(
      documentEditorHref({
        kind: "invoice",
        partyId: row.party_id,
        projectId: row.project_id,
        sourceQuoteId: row.id,
        from: clientFileHref(id, "invoices"),
      })
    );
  }

  function openPayment(row: PracticeDocument) {
    const due = invoiceBalanceOf(row);
    setPayRow(row);
    setPayAmount(due > 0.004 ? String(due) : String(row.amount));
    setPayDate(todayIso());
    setPayMethod("eft");
    setPayNote("");
  }

  async function submitPayment() {
    if (!payRow) return;
    const amount = Number(payAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter a payment amount greater than zero");
      return;
    }
    setPaying(true);
    try {
      setError(null);
      await practiceApi.documents.paymentReceived(payRow.id, {
        amount,
        occurred_on: payDate || todayIso(),
        method: payMethod,
        note: payNote.trim() || null,
      });
      setPayRow(null);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not record payment");
    } finally {
      setPaying(false);
    }
  }

  function openCredit(row: PracticeDocument) {
    setCreditError(null);
    setCreditDraft("");
    setCreditRow(row);
  }

  async function submitCredit() {
    if (!creditRow) return;
    const reason = creditDraft.trim();
    if (!reason) {
      setCreditError("Give a reason for this credit note.");
      return;
    }
    setCrediting(true);
    try {
      setCreditError(null);
      setError(null);
      await practiceApi.documents.creditNote(creditRow.id, reason);
      setCreditRow(null);
      setCreditDraft("");
      await load();
    } catch (e: unknown) {
      setCreditError(e instanceof Error ? e.message : "Could not credit this invoice");
    } finally {
      setCrediting(false);
    }
  }

  function setTab(next: ClientFileTab) {
    router.replace(clientFileHref(id, next));
  }

  const projectQuery = Number(search.get("project") || "");
  const rawProject =
    projects.find((row) => row.id === projectQuery) || (projects.length === 1 ? projects[0] : null);

  function selectRawProject(projectId: number) {
    const q = new URLSearchParams({ id: String(id), tab: "raw-cost", project: String(projectId) });
    router.replace(`/practice/clients/file?${q.toString()}`);
  }

  useEffect(() => {
    if (tab !== "raw-cost") return;
    let cancel = false;
    let created: string | null = null;
    practiceApi.branding
      .get()
      .then(async (brand) => {
        if (cancel) return;
        setIssuer(brand?.profile_issuer ?? null);
        if (!brand?.has_logo) return;
        created = await practiceApi.branding.logoObjectUrl();
        if (cancel) {
          if (created) URL.revokeObjectURL(created);
          return;
        }
        setLogoUrl((prev) => {
          if (prev && prev !== created) URL.revokeObjectURL(prev);
          return created;
        });
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [tab]);

  async function printRawCost() {
    const el = rawPaperRef.current;
    if (!el || !rawProject) return;
    setPrintingRaw(true);
    try {
      setError(null);
      const title = `Raw cost · ${rawProject.name}`;
      const pages = await captureElementToPages(el, "portrait");
      if (pages.length === 0) throw new Error("Nothing to print on this view.");
      const pdfBlob = await pagesToPdf(pages, title, "portrait");
      setPreview({ title, pages, pdfBlob });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open print preview");
    } finally {
      setPrintingRaw(false);
    }
  }

  useEffect(() => {
    if (!client) return;
    setPrefixOn(Boolean(client.invoice_prefix_override));
    setPrefixText(client.invoice_prefix || "");
  }, [client]);

  async function saveInvoicePrefix(override: boolean, prefix: string) {
    if (!client) return;
    setPrefixBusy(true);
    try {
      setError(null);
      const next = await practiceApi.parties.update(client.id, {
        invoice_prefix_override: override,
        invoice_prefix: prefix,
      });
      setClient(next);
      const savedPrefix = (next.invoice_prefix || "").toUpperCase();
      setPrefixNote(
        next.invoice_prefix_override && savedPrefix
          ? `Saved. New invoices for this client are numbered ${savedPrefix}-1, ${savedPrefix}-2, and so on. Invoices already issued stay as they are.`
          : "Saved. New invoices for this client use the workspace invoice numbers. Invoices already issued stay as they are."
      );
    } catch (e: unknown) {
      setPrefixOn(Boolean(client.invoice_prefix_override));
      setPrefixText(client.invoice_prefix || "");
      setError(e instanceof Error ? e.message : "Could not save the invoice prefix");
    } finally {
      setPrefixBusy(false);
    }
  }

  async function saveDetails(body: PartyWrite) {
    if (!client) return;
    const next = await practiceApi.parties.update(client.id, body);
    setClient(next);
  }

  async function newProject() {
    if (!client) return;
    try {
      setError(null);
      const created = await practiceApi.projects.create({
        name: client.name,
        client_id: client.id,
      });
      router.push(`/practice/file?id=${created.id}`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open project");
    }
  }

  if (!validId) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{error || "Open a client from the Clients library."}</p>
        <Link href="/practice/clients" className="text-sm underline">
          Back to Clients
        </Link>
      </div>
    );
  }

  if (!client) {
    return <p className="text-sm text-muted-foreground">{error || "Opening client file…"}</p>;
  }

  const ta = tradingAsLine(client.name, client.trading_name);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href="/practice/clients"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Clients
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-amber))]">
          Client file
        </p>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="page-title">{client.name}</h1>
            {ta && <p className="page-subtitle">{ta}</p>}
            <p className="text-xs text-muted-foreground">
              {[
                client.contact_name,
                client.phone,
                client.email,
                client.city,
                client.vat_number ? `VAT ${client.vat_number}` : null,
              ]
                .filter(Boolean)
                .join(" · ") || "No contact details yet"}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Button type="button" variant="outline" onClick={() => setStatementOpen(true)}>
              Statement
            </Button>
            <Button type="button" variant="outline" onClick={() => setEditOpen(true)}>
              Edit details
            </Button>
          </div>
        </div>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="rounded-xl border-2 border-[hsl(var(--neon-amber)/0.45)] bg-card px-4 py-3">
        <label className="flex cursor-pointer items-start gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[hsl(var(--neon-amber))]"
            checked={prefixOn}
            disabled={prefixBusy}
            onChange={(e) => {
              const on = e.target.checked;
              setPrefixOn(on);
              setPrefixNote(null);
              if (!on) {
                void saveInvoicePrefix(false, prefixText);
                return;
              }
              if (invoicePrefixPreview(prefixText)) void saveInvoicePrefix(true, prefixText);
            }}
          />
          <span>Override default Invoice Numbers With Custom Labels (This Client Only)</span>
        </label>
        {prefixOn && (
          <div className="mt-3 max-w-sm space-y-2 pl-6">
            <div className="space-y-1.5">
              <Label htmlFor="client-invoice-prefix">Invoice Prefix</Label>
              <Input
                id="client-invoice-prefix"
                value={prefixText}
                maxLength={20}
                disabled={prefixBusy}
                className="font-mono uppercase"
                placeholder="SITE"
                onChange={(e) => {
                  setPrefixText(e.target.value.toUpperCase());
                  setPrefixNote(null);
                }}
              />
            </div>
            <p className="text-[11px] leading-snug text-muted-foreground">
              {invoicePrefixPreview(prefixText)
                ? `A new invoice is numbered ${invoicePrefixPreview(prefixText)}, then the next number. Invoices already issued keep their numbers.`
                : "Use letters and numbers, for example SITE. The first new invoice is then SITE-1."}
            </p>
            <Button
              type="button"
              size="sm"
              disabled={prefixBusy || !invoicePrefixPreview(prefixText)}
              onClick={() => void saveInvoicePrefix(true, prefixText)}
            >
              Save invoice prefix
            </Button>
          </div>
        )}
        {prefixNote && <p className="mt-2 pl-6 text-xs text-muted-foreground">{prefixNote}</p>}
      </div>

      <table
        className="client-file-tabs w-full border-collapse overflow-hidden rounded-xl border-2 border-border/80 bg-card/70"
        role="tablist"
        aria-label="Client file sections"
      >
        <colgroup>
          <col style={{ width: "25%" }} />
          <col style={{ width: "25%" }} />
          <col style={{ width: "25%" }} />
          <col style={{ width: "25%" }} />
        </colgroup>
        <tbody>
          <tr>
            {tabs.map((opt, i) => {
              const Icon = opt.icon;
              const active = tab === opt.id;
              return (
                <td key={opt.id} className={cn("p-0 align-middle", i > 0 && "border-l border-border/80")}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(opt.id)}
                    className={cn(
                      "flex w-full flex-row flex-wrap items-center justify-center gap-2 px-3 py-3 text-center text-sm font-semibold tracking-tight",
                      active
                        ? opt.active
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", active ? opt.iconOn : "opacity-70")} />
                    {opt.label}
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                        active ? opt.chipOn : "bg-muted text-muted-foreground"
                      )}
                    >
                      {opt.count}
                    </span>
                  </button>
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>

      {tab === "quotes" && (
        <section className="space-y-2">
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              onClick={() =>
                router.push(documentEditorHref({ kind: "quote", partyId: client.id, from: clientFileHref(id, "quotes") }))
              }
            >
              <Plus className="mr-1 h-4 w-4" />
              New quote
            </Button>
          </div>
          {quotes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No quotes linked to this client yet.</p>
          ) : (
            quotes.map((row) => (
              <Card
                key={row.id}
                className="cursor-pointer transition-colors hover:border-[hsl(var(--neon-lime)/0.45)]"
                onClick={() =>
                  router.push(documentEditorHref({ kind: "quote", id: row.id, from: clientFileHref(id, "quotes") }))
                }
                onDoubleClick={() =>
                  router.push(documentEditorHref({ kind: "quote", id: row.id, from: clientFileHref(id, "quotes") }))
                }
              >
                <CardContent className="flex flex-wrap items-start justify-between gap-3 py-4">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium tabular-nums">{row.number}</span>
                      <Badge variant="outline">{documentStatusLabel(row.status)}</Badge>
                    </div>
                    <div className="text-sm">{row.title}</div>
                    <div className="text-xs text-muted-foreground">
                      {[row.project_name, formatDate(row.issued_on)].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2" onClick={(e) => e.stopPropagation()}>
                    <span className="text-sm font-semibold tabular-nums">{formatMoney(row.amount)}</span>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={duplicatingId === row.id}
                        onClick={() => void duplicateQuote(row.id)}
                      >
                        {duplicatingId === row.id ? "Copying…" : "Duplicate"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={printingId === row.id}
                        onClick={() => void printDocument(row)}
                      >
                        <Printer className="mr-1 h-3.5 w-3.5" />
                        {printingId === row.id ? "Opening…" : "Print preview"}
                      </Button>
                      {row.status !== "invoiced" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => processQuoteToInvoice(row)}
                        >
                          Process to invoice
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </section>
      )}

      {tab === "invoices" && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <InvoiceBatchBar
              total={invoices.length}
              selectedCount={selectedInvoices.size}
              allSelected={invoices.length > 0 && selectedInvoices.size === invoices.length}
              onToggleAll={toggleAllInvoices}
              onPrint={() => void printSelectedInvoices()}
              printing={printingBatch}
            />
            <Button
              type="button"
              size="sm"
              className="ml-auto"
              onClick={() =>
                router.push(
                  documentEditorHref({ kind: "invoice", partyId: client.id, from: clientFileHref(id, "invoices") })
                )
              }
            >
              <Plus className="mr-1 h-4 w-4" />
              New invoice
            </Button>
          </div>
          {invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No invoices linked to this client yet.</p>
          ) : (
            invoices.map((row) => (
              <Card
                key={row.id}
                className={cn(
                  "cursor-pointer transition-colors hover:border-[hsl(var(--neon-magenta)/0.45)]",
                  selectedInvoices.has(row.id) && "border-[hsl(var(--neon-magenta)/0.55)]"
                )}
                onClick={() =>
                  router.push(documentEditorHref({ kind: "invoice", id: row.id, from: clientFileHref(id, "invoices") }))
                }
                onDoubleClick={() =>
                  router.push(documentEditorHref({ kind: "invoice", id: row.id, from: clientFileHref(id, "invoices") }))
                }
              >
                <CardContent className="flex flex-wrap items-start justify-between gap-3 py-4">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <InvoiceCheck
                        checked={selectedInvoices.has(row.id)}
                        onChange={(on) => toggleInvoice(row.id, on)}
                        label={`Select ${row.number}`}
                      />
                      <span className="font-medium tabular-nums">{row.number}</span>
                      <InvoicePayBadge row={row} />
                      {row.source_quote_number && (
                        <span className="text-xs text-muted-foreground">from {row.source_quote_number}</span>
                      )}
                    </div>
                    <div className="text-sm">{row.title}</div>
                    {row.status === "void" && row.credit_reason && (
                      <div className="text-xs text-muted-foreground">Credit note · {row.credit_reason}</div>
                    )}
                    <div className="text-xs text-muted-foreground">
                      {[row.project_name, formatDate(row.issued_on), row.income_ledger_name]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2" onClick={(e) => e.stopPropagation()}>
                    <span className="text-sm font-semibold tabular-nums">{formatMoney(row.amount)}</span>
                    {moneyNumber(row.amount_paid) > 0.004 && invoiceBalanceOf(row) > 0.004 && (
                      <span className="text-[11px] tabular-nums text-muted-foreground">
                        {formatMoney(row.amount_paid)} paid · {formatMoney(invoiceBalanceOf(row))} due
                      </span>
                    )}
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={duplicatingId === row.id}
                        onClick={() => void duplicateInvoice(row.id)}
                      >
                        {duplicatingId === row.id ? "Copying…" : "Duplicate"}
                      </Button>
                      {row.status !== "void" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={crediting}
                          onClick={() => openCredit(row)}
                        >
                          Credit Note
                        </Button>
                      )}
                      {row.status !== "void" && (row.status !== "paid" || invoiceBalanceOf(row) > 0.004) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openPayment(row)}
                        >
                          Payment received
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={printingId === row.id}
                        onClick={() => void printDocument(row)}
                      >
                        <Printer className="mr-1 h-3.5 w-3.5" />
                        {printingId === row.id ? "Opening…" : "Print preview"}
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </section>
      )}

      {tab === "projects" && (
        <section className="space-y-2">
          <div className="flex justify-end">
            <Button type="button" size="sm" onClick={() => void newProject()}>
              <Plus className="mr-1 h-4 w-4" />
              New project
            </Button>
          </div>
          {projects.length === 0 ? (
            <p className="text-sm text-muted-foreground">No projects linked to this client yet.</p>
          ) : (
            <ProjectFileGrid projects={projects} />
          )}
        </section>
      )}

      {tab === "raw-cost" && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {projects.length === 0 ? (
                <p className="text-sm text-muted-foreground">No projects linked to this client yet.</p>
              ) : (
                projects.map((row) => {
                  const selected = rawProject?.id === row.id;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      aria-pressed={selected}
                      className={cn(
                        "rounded-full border px-3 py-1 text-sm",
                        selected
                          ? "border-foreground bg-foreground text-background"
                          : "border-border text-foreground hover:bg-muted/60"
                      )}
                      onClick={() => selectRawProject(row.id)}
                    >
                      {row.reference ? `${row.reference} · ${row.name}` : row.name}
                    </button>
                  );
                })
              )}
            </div>
            <Button type="button" variant="outline" onClick={() => void printRawCost()} disabled={!rawProject || printingRaw}>
              <Printer className="mr-1 h-4 w-4" />
              {printingRaw ? "Opening…" : "Print"}
            </Button>
          </div>
          {projects.length > 1 && !rawProject ? (
            <p className="text-sm text-muted-foreground">Choose a project to open its raw cost calculator.</p>
          ) : null}
          {rawProject ? (
            <RawCostCalculator
              projectId={rawProject.id}
              projectName={rawProject.name}
              projectReference={rawProject.reference}
              clientName={client.name}
              currency="ZAR"
              paperRef={rawPaperRef}
              logoUrl={logoUrl}
              issuer={issuer}
            />
          ) : null}
        </section>
      )}

      <PartyFormModal
        open={editOpen}
        kind="client"
        initial={client}
        onClose={() => setEditOpen(false)}
        onSave={saveDetails}
      />
      <PdfPreviewModal
        open={Boolean(preview)}
        title={preview?.title || "Preview"}
        pages={preview?.pages || []}
        documentId={preview?.documentId}
        documentIds={preview?.documentIds}
        pdfBlob={preview?.pdfBlob}
        onClose={() => setPreview(null)}
      />
      <Modal
        open={Boolean(payRow)}
        onClose={() => setPayRow(null)}
        title="Payment received"
        description={
          payRow
            ? moneyNumber(payAmount) + 0.004 >= invoiceBalanceOf(payRow) && invoiceBalanceOf(payRow) > 0
              ? `This clears ${payRow.number}. The invoice and its PDF get a Paid — Thank you stamp.`
              : `${payRow.number} stays open, so the next part payment can be allocated to it.`
            : undefined
        }
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Amount received</Label>
            {payRow && invoiceBalanceOf(payRow) > 0.004 && (
              <p className="text-[11px] text-muted-foreground">
                {formatMoney(invoiceBalanceOf(payRow))} due before this receipt.
              </p>
            )}
            <Input
              type="number"
              step="0.01"
              min="0"
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Date received</Label>
            <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Method</Label>
            <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              <option value="eft">EFT</option>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="other">Other</option>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Note</Label>
            <Input
              value={payNote}
              onChange={(e) => setPayNote(e.target.value)}
              placeholder="Deposit, progress payment, reference…"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setPayRow(null)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void submitPayment()} disabled={paying || !payAmount}>
              {paying
                ? "Saving…"
                : payRow &&
                    invoiceBalanceOf(payRow) > 0 &&
                    moneyNumber(payAmount) + 0.004 < invoiceBalanceOf(payRow)
                  ? "Record part payment"
                  : "Mark as Paid"}
            </Button>
          </div>
        </div>
      </Modal>
      {statementOpen && (
        <ClientStatement
          clientId={client.id}
          clientName={client.name}
          onClose={() => setStatementOpen(false)}
        />
      )}
      <Modal
        open={Boolean(creditRow)}
        onClose={() => {
          if (crediting) return;
          setCreditRow(null);
        }}
        title="Credit Note"
        description={
          creditRow
            ? `This cancels ${creditRow.number}. It stays in the invoice list as Cancelled and is left out of totals. Give a reason, then submit.`
            : "This cancels the invoice. It stays in the invoice list as Cancelled and is left out of totals. Give a reason, then submit."
        }
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submitCredit();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="client-credit-reason">Reason</Label>
            <textarea
              id="client-credit-reason"
              value={creditDraft}
              onChange={(e) => setCreditDraft(e.target.value)}
              rows={4}
              maxLength={500}
              required
              className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="Why is this invoice being cancelled?"
            />
          </div>
          {creditError && <p className="text-sm text-destructive">{creditError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreditRow(null)} disabled={crediting}>
              Close
            </Button>
            <Button type="submit" disabled={crediting || creditDraft.trim().length === 0}>
              {crediting ? "Submitting…" : "Submit"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
