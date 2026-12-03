"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { practiceApi } from "@/modules/practice/lib/api";
import {
  clientFileHref,
  documentEditorHref,
  RFQ_EXPANSION,
  supplierFileHref,
  type PartyKind,
  type PartyWrite,
  type PracticeParty,
} from "@/modules/practice/lib/types";
import { PartyFormModal, type PartyLogoChange } from "@/modules/practice/pages/party-form";
import { usePdfPreview } from "@/components/pdf-preview-provider";

function SupplierLogo({ id, hasLogo, name }: { id: number; hasLogo: boolean; name: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!hasLogo) {
      setUrl(null);
      return;
    }
    let live = true;
    let objectUrl: string | null = null;
    practiceApi.parties.logoObjectUrl(id).then((next) => {
      if (!live) {
        if (next) URL.revokeObjectURL(next);
        return;
      }
      objectUrl = next;
      setUrl(next);
    });
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, hasLogo]);
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        className="h-9 w-9 shrink-0 rounded-md border border-border bg-white object-contain"
      />
    );
  }
  const mark = (name.trim().charAt(0) || "S").toUpperCase();
  return (
    <div
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-xs font-medium text-muted-foreground"
      aria-hidden
    >
      {mark}
    </div>
  );
}

type Props = {
  kind: PartyKind;
  homeHref?: string;
  openHref?: (id: number) => string;
  moduleLabel?: string;
  blurb?: string;
  hideCommerce?: boolean;
};

export function PracticePartiesPage({
  kind,
  homeHref = "/practice",
  openHref,
  moduleLabel = "Work Flow",
  blurb,
  hideCommerce = false,
}: Props) {
  const router = useRouter();
  const { openPdf } = usePdfPreview();
  const isClient = kind === "client";
  const title = isClient ? "Clients" : "Suppliers";
  const noun = isClient ? "client" : "supplier";
  const accent = isClient ? "text-[hsl(var(--neon-amber))]" : "text-[hsl(var(--neon-violet))]";
  const openCard = (id: number) =>
    openHref ? openHref(id) : isClient ? clientFileHref(id) : supplierFileHref(id);

  const [rows, setRows] = useState<PracticeParty[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PracticeParty | null>(null);

  async function load(search = query) {
    const list = await practiceApi.parties.list(kind, false, search, 200);
    setRows(list);
  }

  useEffect(() => {
    const delay = query.trim() ? 180 : 0;
    const t = window.setTimeout(() => {
      load(query).catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load"));
    }, delay);
    return () => window.clearTimeout(t);
  }, [kind, query]);

  function openNew() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(row: PracticeParty) {
    setEditing(row);
    setFormOpen(true);
  }

  async function save(body: PartyWrite, logo?: PartyLogoChange) {
    const row = editing
      ? await practiceApi.parties.update(editing.id, body)
      : await practiceApi.parties.create(kind, body);
    if (logo?.file) await practiceApi.parties.uploadLogo(row.id, logo.file);
    else if (logo?.remove) await practiceApi.parties.deleteLogo(row.id);
    await load();
  }

  async function archive(id: number) {
    try {
      await practiceApi.parties.update(id, { is_archived: true });
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not archive");
    }
  }

  async function openStatementPdf(row: PracticeParty) {
    try {
      setError(null);
      const blob = await practiceApi.parties.statementPdf(row.id);
      await openPdf(blob, `Supplier statement · ${row.name}`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not open statement");
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <Link
            href={homeHref}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3 w-3" />
            {moduleLabel}
          </Link>
          <p className={`text-xs font-medium uppercase tracking-[0.2em] ${accent}`}>
            {moduleLabel} · {isClient ? "Debtors" : "Creditors"}
          </p>
          <h1 className="page-title">{title}</h1>
          <p className="page-subtitle max-w-xl">
            {blurb ||
              (isClient
                ? "Open a card to see this client's quotes, invoices, and projects. Edit still opens the details sheet."
                : "Open a card to see what you have spent with this supplier. Edit still opens the details sheet.")}
          </p>
        </div>
        <Button type="button" onClick={openNew}>
          Add {noun}
        </Button>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex max-w-md items-center gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={isClient ? "Search clients…" : "Search suppliers…"}
          aria-label={`Search ${title.toLowerCase()}`}
          className="min-w-0 flex-1"
          autoComplete="off"
        />
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </div>

      <div className="space-y-2">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {query.trim()
              ? `No ${title.toLowerCase()} match "${query.trim()}".`
              : `No ${title.toLowerCase()} yet.`}
          </p>
        ) : (
          rows.map((row) => (
            <Card
              key={row.id}
              className="cursor-pointer transition-colors hover:border-[hsl(var(--neon-amber)/0.45)]"
              onClick={() => {
                router.push(openCard(row.id));
              }}
              onDoubleClick={() => {
                router.push(openCard(row.id));
              }}
            >
              <CardContent className="flex flex-wrap items-start justify-between gap-3 py-4">
                <div className="flex min-w-0 items-start gap-3">
                  {!isClient && (
                    <SupplierLogo id={row.id} hasLogo={Boolean(row.has_logo)} name={row.name} />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium">{row.name}</div>
                    {row.trading_name && row.trading_name !== row.name && (
                      <div className="text-sm">t/a {row.trading_name}</div>
                    )}
                    <div className="text-xs text-muted-foreground">
                      {[
                        row.party_type === "business" ? "Business" : "Individual",
                        row.contact_name,
                        row.phone,
                        row.email,
                        row.city,
                        row.vat_number ? `VAT ${row.vat_number}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                  {isClient && !hideCommerce && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        router.push(documentEditorHref({ kind: "quote", partyId: row.id, from: "/practice/clients" }))
                      }
                    >
                      Quote
                    </Button>
                  )}
                  {isClient && !hideCommerce && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        router.push(documentEditorHref({ kind: "invoice", partyId: row.id, from: "/practice/clients" }))
                      }
                    >
                      Invoice
                    </Button>
                  )}
                  {!isClient && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      title={RFQ_EXPANSION}
                      onClick={() =>
                        router.push(documentEditorHref({ kind: "rfq", partyId: row.id, from: "/practice/suppliers" }))
                      }
                    >
                      RFQ
                      <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                        {RFQ_EXPANSION}
                      </span>
                    </Button>
                  )}
                  {!isClient && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void openStatementPdf(row)}
                    >
                      Statement
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="outline" onClick={() => openEdit(row)}>
                    Edit
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void archive(row.id)}>
                    Archive
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      <PartyFormModal
        open={formOpen}
        kind={kind}
        initial={editing}
        onClose={() => setFormOpen(false)}
        onSave={save}
      />
    </div>
  );
}
