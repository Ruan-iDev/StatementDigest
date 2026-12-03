"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { formatDate, formatMoney } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { practiceApi } from "@/modules/practice/lib/api";
import { InvoicePayBadge } from "@/modules/practice/pages/invoice-pay-badge";
import { moneyNumber, type ClientStatement } from "@/modules/practice/lib/types";

type Line = {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
};

function invoiceColour(index: number): string {
  const hue = Math.round((index * 137.508) % 360);
  return `hsl(${hue} 70% 62%)`;
}

function rangeLabel(opened: string | null, closed: string | null): string {
  if (opened && closed && opened !== closed) {
    return `From ${formatDate(opened)} to ${formatDate(closed)}`;
  }
  if (opened) return `On ${formatDate(opened)}`;
  return "Invoices and the payments linked to them";
}

export function ClientStatement({
  clientId,
  clientName,
  onClose,
}: {
  clientId: number;
  clientName: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<ClientStatement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const frameRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const signature = useRef("");
  const colourRef = useRef<Map<number, string>>(new Map());

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    practiceApi.parties
      .accountStatement(clientId)
      .then((row) => {
        if (live) setData(row);
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : "Could not open the statement");
      });
    return () => {
      live = false;
    };
  }, [clientId]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const colours = new Map<number, string>();
  if (data) {
    let index = 0;
    for (const invoice of data.invoices) {
      if (invoice.cancelled) continue;
      colours.set(invoice.id, invoiceColour(index));
      index += 1;
    }
  }
  colourRef.current = colours;

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || !data) {
      setLines([]);
      return;
    }
    const measure = () => {
      const wide = window.matchMedia("(min-width: 768px)").matches;
      const next: Line[] = [];
      if (wide) {
        const box = frame.getBoundingClientRect();
        for (const payment of data.payments) {
          for (const slice of payment.allocations) {
            const colour = colourRef.current.get(slice.invoice_id);
            const invoice = frame.querySelector<HTMLElement>(
              `[data-statement-invoice="${slice.invoice_id}"]`
            );
            const alloc = frame.querySelector<HTMLElement>(
              `[data-statement-alloc="${payment.id}-${slice.invoice_id}"]`
            );
            if (!colour || !invoice || !alloc) continue;
            const from = invoice.getBoundingClientRect();
            const to = alloc.getBoundingClientRect();
            next.push({
              key: `${payment.id}-${slice.invoice_id}`,
              x1: Math.round(from.left + from.width / 2 - box.left),
              y1: Math.round(from.top + from.height / 2 - box.top),
              x2: Math.round(to.left - box.left),
              y2: Math.round(to.top + to.height / 2 - box.top),
              color: colour,
            });
          }
        }
      }
      const sig = next.map((line) => `${line.key}:${line.x1},${line.y1},${line.x2},${line.y2}`).join("|");
      if (sig === signature.current) return;
      signature.current = sig;
      setLines(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [data]);

  return (
    <div
      className="fixed inset-0 z-[70] overflow-y-auto bg-background"
      role="dialog"
      aria-modal="true"
      aria-label={`Statement for ${clientName}`}
    >
      <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-3 w-3" />
              Client file
            </button>
            <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-amber))]">
              Statement
            </p>
            <h1 className="page-title">{data?.client_name || clientName}</h1>
            <p className="text-sm text-muted-foreground">
              {data ? rangeLabel(data.opened_on, data.closed_on) : "Opening statement…"}
            </p>
            <p className="max-w-xl text-xs text-muted-foreground">
              Invoices run from the first captured to the last. A thin line uses that invoice&apos;s colour
              and shows how much of a payment is allocated to it.
            </p>
          </div>
          <Button ref={closeRef} type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        {data && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <Total label="Invoiced" value={data.totals.invoiced} hint="Cancelled invoices left out" />
              <Total label="Paid" value={data.totals.paid} hint="Allocated to these invoices" />
              <Total label="Outstanding" value={data.totals.balance} hint="Still open on these invoices" />
            </div>

            {data.invoices.length === 0 ? (
              <p className="text-sm text-muted-foreground">No invoices captured for this client yet.</p>
            ) : (
              <div
                ref={frameRef}
                className="relative grid grid-cols-1 items-start gap-6 md:grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1fr)] md:gap-0"
              >
                <svg className="pointer-events-none absolute inset-0 hidden h-full w-full md:block" aria-hidden>
                  {lines.map((line) => {
                    const bend = (line.x1 + line.x2) / 2;
                    return (
                      <path
                        key={line.key}
                        d={`M ${line.x1} ${line.y1} C ${bend} ${line.y1}, ${bend} ${line.y2}, ${line.x2} ${line.y2}`}
                        fill="none"
                        stroke={line.color}
                        strokeWidth={1.25}
                        strokeLinecap="round"
                      />
                    );
                  })}
                </svg>

                <ol className="space-y-2">
                  <li className="px-1 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                    Invoices
                  </li>
                  {data.invoices.map((invoice) => {
                    const colour = colours.get(invoice.id);
                    return (
                      <li
                        key={invoice.id}
                        className="relative rounded-lg border border-border/80 bg-card/80 px-3 py-2.5"
                        style={
                          invoice.cancelled
                            ? { borderLeftWidth: 3, borderLeftColor: "hsl(var(--muted-foreground))" }
                            : { borderLeftWidth: 3, borderLeftColor: colour }
                        }
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium">{invoice.number}</span>
                              <InvoicePayBadge row={invoice} />
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {[formatDate(invoice.issued_on), invoice.project_name].filter(Boolean).join(" · ") ||
                                "No date"}
                            </p>
                            {invoice.title && (
                              <p className="truncate text-xs text-foreground/80">{invoice.title}</p>
                            )}
                            {invoice.marked_paid && (
                              <p className="text-[11px] text-muted-foreground">Paid, with no receipt on file</p>
                            )}
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="tabular-nums">{formatMoney(invoice.amount)}</p>
                            {!invoice.cancelled && (
                              <p className="text-[11px] tabular-nums text-muted-foreground">
                                {moneyNumber(invoice.balance) > 0.004
                                  ? `Balance ${formatMoney(invoice.balance)}`
                                  : "Settled"}
                              </p>
                            )}
                          </div>
                        </div>
                        {colour && (
                          <span
                            data-statement-invoice={invoice.id}
                            className="absolute right-0 top-1/2 hidden h-2 w-2 -translate-y-1/2 translate-x-1/2 rounded-full md:block"
                            style={{ background: colour }}
                          />
                        )}
                      </li>
                    );
                  })}
                </ol>

                <div className="hidden md:block" />

                <ol className="space-y-2">
                  <li className="px-1 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
                    Payments
                  </li>
                  {data.payments.length === 0 && (
                    <li className="rounded-lg border border-dashed border-border/80 px-3 py-4 text-sm text-muted-foreground">
                      No payments linked to these invoices yet.
                    </li>
                  )}
                  {data.payments.map((payment) => (
                    <li key={payment.id} className="rounded-lg border border-border/80 bg-card/80 px-3 py-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium">{formatDate(payment.occurred_on)}</p>
                          <p className="truncate text-xs text-foreground/80">{payment.title}</p>
                          {payment.project_name && (
                            <p className="text-xs text-muted-foreground">{payment.project_name}</p>
                          )}
                        </div>
                        <p className="shrink-0 tabular-nums">{formatMoney(payment.amount)}</p>
                      </div>
                      {payment.allocations.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {payment.allocations.map((slice) => (
                            <li
                              key={slice.invoice_id}
                              data-statement-alloc={`${payment.id}-${slice.invoice_id}`}
                              className="flex items-center justify-between gap-2 border-l-2 pl-2 text-xs"
                              style={{ borderLeftColor: colours.get(slice.invoice_id) }}
                            >
                              <span>{slice.invoice_number}</span>
                              <span className="tabular-nums">{formatMoney(slice.amount)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {moneyNumber(payment.elsewhere) > 0.004 && (
                        <p className="mt-1.5 text-[11px] text-muted-foreground">
                          {formatMoney(payment.elsewhere)} of this receipt is not applied to these invoices
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Total({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-border/80 bg-card/70 px-3 py-3">
      <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg tabular-nums">{formatMoney(value)}</p>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}
