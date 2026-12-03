"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { currencySymbol } from "@/lib/currencies";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { practiceApi } from "@/modules/practice/lib/api";
import { InvoicePayBadge } from "@/modules/practice/pages/invoice-pay-badge";
import { usePdfPreview } from "@/components/pdf-preview-provider";
import {
  documentEditorHref,
  documentStatusLabel,
  type WorkflowLedgerLine,
  type WorkflowMonthLedgerRow,
  type WorkflowMonthPL,
  type WorkflowPlDetail,
  type WorkflowPlDetailLine,
  type WorkflowProjectLedgerRow,
  type WorkflowProjectPL,
  type WorkflowReport,
  type WorkflowReportLine,
  type WorkflowSupplierRow,
  type WorkflowSupplierSpend,
} from "@/modules/practice/lib/types";

type ReportView = "workflow" | "ledgers" | "pl" | "suppliers" | "projects";

function reportsPath(opts: {
  view?: ReportView;
  fy?: number | null;
  year?: number | null;
  ledger?: string | null;
  month?: string | null;
  type?: string | null;
  vendor?: string | null;
  vendorMonth?: string | null;
  vendorBlank?: boolean;
  vendorAll?: boolean;
  projLedger?: string | null;
  projType?: string | null;
  proj?: string | null;
}): string {
  const q = new URLSearchParams();
  const view = opts.view ?? "workflow";
  if (view !== "workflow") q.set("view", view);
  if (opts.fy != null) q.set("fy", String(opts.fy));
  if (view === "projects" && opts.year != null) q.set("year", String(opts.year));
  if (view === "pl" && opts.ledger && opts.month && opts.type) {
    q.set("plLedger", opts.ledger);
    q.set("plMonth", opts.month);
    q.set("plType", opts.type);
  }
  if (view === "suppliers" && opts.vendorMonth) {
    if (opts.vendorAll) q.set("vendorAll", "1");
    else if (opts.vendorBlank) q.set("vendorBlank", "1");
    else if (opts.vendor) q.set("vendor", opts.vendor);
    q.set("vendorMonth", opts.vendorMonth);
  }
  if (view === "projects" && opts.projLedger && opts.projType && opts.proj) {
    q.set("projLedger", opts.projLedger);
    q.set("projType", opts.projType);
    q.set("proj", opts.proj);
  }
  const suffix = q.toString();
  return suffix ? `/practice/reports?${suffix}` : "/practice/reports";
}

type ReportDrill =
  | { kind: "pl"; ledger: string; month: string; type: "income" | "expense" }
  | { kind: "vendor"; vendor: string; month: string; blank: boolean; all: boolean }
  | { kind: "project"; ledger: string; type: "income" | "expense"; project: string };

function readView(value: string | null): ReportView {
  if (
    value === "ledgers" ||
    value === "pl" ||
    value === "projects" ||
    value === "suppliers" ||
    value === "workflow"
  ) {
    return value;
  }
  return "workflow";
}

const CAPTURE_LABEL: Record<string, string> = {
  invoice: "Invoice",
  payment: "Payment",
  expense: "Expense",
  salary: "Salary",
  travel: "Travel",
};

function captureHref(line: WorkflowPlDetailLine, from: string): string | null {
  if (line.kind === "invoice" && line.document_id) {
    return documentEditorHref({ kind: "invoice", id: line.document_id, from });
  }
  if (line.project_id) {
    const q = new URLSearchParams();
    q.set("id", String(line.project_id));
    q.set("from", from);
    return `/practice/file?${q.toString()}`;
  }
  return null;
}

function num(v: string | number | undefined | null): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

function ReportSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardHeader className="pb-3">
        <button
          type="button"
          className="flex w-full items-center gap-2 text-left"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          <ChevronRight
            className={cn(
              "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-90"
            )}
          />
          <span className="text-sm font-semibold tracking-tight">{title}</span>
          <span className="ml-auto text-xs text-muted-foreground">{description}</span>
        </button>
      </CardHeader>
      {open ? <CardContent>{children}</CardContent> : null}
    </Card>
  );
}

function ReportTable({
  rows,
  currency,
  empty,
  hrefFor,
}: {
  rows: WorkflowReportLine[];
  currency: string;
  empty: string;
  hrefFor?: (row: WorkflowReportLine) => string | null;
}) {
  const router = useRouter();
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-border/70 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
            <th className="py-2 pr-3 font-medium">Date</th>
            <th className="py-2 pr-3 font-medium">Ref / title</th>
            <th className="py-2 pr-3 font-medium">Client</th>
            <th className="py-2 pr-3 font-medium">Project</th>
            <th className="py-2 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const href = hrefFor?.(row) ?? null;
            return (
              <tr
                key={`${row.kind}-${row.id}`}
                className={cn(
                  "border-b border-border/40 last:border-0",
                  href && "cursor-pointer hover:bg-accent/40"
                )}
                onClick={() => {
                  if (href) router.push(href);
                }}
              >
                <td className="py-2 pr-3 tabular-nums text-muted-foreground">
                  {formatDate(row.occurred_on)}
                </td>
                <td className="py-2 pr-3">
                  <span className="font-medium">{row.number || row.title}</span>
                  {row.number && row.title ? (
                    <span className="text-muted-foreground"> · {row.title}</span>
                  ) : null}
                  {row.kind === "invoice" ? (
                    <span className="ml-2 align-middle">
                      <InvoicePayBadge row={row} />
                    </span>
                  ) : row.status ? (
                    <span className="ml-2 text-[11px] uppercase text-muted-foreground">
                      {documentStatusLabel(row.status)}
                    </span>
                  ) : null}
                </td>
                <td className="py-2 pr-3 text-muted-foreground">{row.client_name || "—"}</td>
                <td className="py-2 pr-3 text-muted-foreground">{row.project_name || "—"}</td>
                <td className="py-2 text-right font-semibold tabular-nums">
                  {formatMoney(row.amount, currency)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function LedgerLines({
  rows,
  currency,
  empty,
}: {
  rows: WorkflowLedgerLine[];
  currency: string;
  empty: string;
}) {
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  const total = rows.reduce((sum, row) => sum + num(row.amount), 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] text-sm">
        <thead>
          <tr className="border-b border-border/70 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
            <th className="py-2 pr-3 font-medium">Ledger</th>
            <th className="py-2 pr-3 text-right font-medium">Entries</th>
            <th className="py-2 text-right font-medium">Captured</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.type}-${row.ledger_id ?? row.name}`} className="border-b border-border/40 last:border-0">
              <td className="py-2 pr-3">
                <span className="font-medium">{row.name}</span>
                {row.is_archived ? (
                  <span className="ml-2 text-[11px] uppercase text-muted-foreground">Archived</span>
                ) : null}
              </td>
              <td className="py-2 pr-3 text-right tabular-nums text-muted-foreground">{row.count}</td>
              <td className="py-2 text-right font-semibold tabular-nums">
                {formatMoney(row.amount, currency)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border">
            <td className="py-2 pr-3 font-semibold">Total</td>
            <td />
            <td className="py-2 text-right font-semibold tabular-nums">{formatMoney(total, currency)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function LedgerReport({
  rows,
  currency,
  yearLabel,
}: {
  rows: WorkflowLedgerLine[];
  currency: string;
  yearLabel: string;
}) {
  const income = rows.filter((row) => row.type === "income");
  const expenses = rows.filter((row) => row.type !== "income");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Work Flow ledgers for {yearLabel}. A ledger with nothing posted this year still shows as zero.
        </p>
        <Link href="/practice/configuration?panel=ledgers" className="text-sm underline-offset-2 hover:underline">
          Manage ledgers
        </Link>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Income</CardTitle>
          <CardDescription>Invoices, and payments posted to an income ledger.</CardDescription>
        </CardHeader>
        <CardContent>
          <LedgerLines rows={income} currency={currency} empty="No income ledgers yet." />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Expenses</CardTitle>
          <CardDescription>Project expenses, wages, traveling, and expense-ledger payments.</CardDescription>
        </CardHeader>
        <CardContent>
          <LedgerLines rows={expenses} currency={currency} empty="No expense ledgers yet." />
        </CardContent>
      </Card>
    </div>
  );
}

function MatrixAmount({
  value,
  currency,
  strong,
  onOpen,
}: {
  value: string | number | undefined;
  currency: string;
  strong?: boolean;
  onOpen?: () => void;
}) {
  const n = num(value);
  if (n === 0) {
    return <span className="block text-right text-muted-foreground/35">—</span>;
  }
  const figure = (
    <span
      className={cn(
        "block whitespace-nowrap text-right tabular-nums",
        strong && "font-semibold",
        n < 0 && "text-red-500"
      )}
    >
      {formatMoney(n, currency)}
    </span>
  );
  if (!onOpen) return figure;
  return (
    <button
      type="button"
      onClick={onOpen}
      title="Show the captures in this amount"
      className="block w-full rounded-sm hover:bg-muted/50 hover:underline"
    >
      {figure}
    </button>
  );
}

function projectToken(projectId: number | null | undefined): string {
  return projectId == null ? "none" : String(projectId);
}

function ProjectProfitAndLoss({
  matrix,
  currency,
  yearLabel,
  onOpen,
}: {
  matrix?: WorkflowProjectPL;
  currency: string;
  yearLabel: string;
  onOpen?: (cell: { ledger: string; type: "income" | "expense"; project: string }) => void;
}) {
  const projects = matrix?.projects || [];
  const income = matrix?.income_rows || [];
  const expenses = matrix?.expense_rows || [];
  const empty = projects.length === 0 || (income.length === 0 && expenses.length === 0);
  const span = projects.length + 2;
  const amountCount = Math.max(projects.length + 1, 1);
  const nameMm = 42;
  const minAmountMm = 28;
  const sheetMm = Math.max(297, nameMm + amountCount * minAmountMm + 16);
  const namePct = (nameMm / sheetMm) * 100;
  const amountPct = (100 - namePct) / amountCount;

  function ledgerRows(
    rows: WorkflowProjectLedgerRow[],
    totals: string[] | undefined,
    total: string | undefined,
    label: string,
    ledgerType: "income" | "expense"
  ) {
    return (
      <>
        {rows.map((row) => {
          const ledger = row.ledger_id == null ? "none" : String(row.ledger_id);
          return (
            <tr key={`${row.ledger_type}-${row.ledger_id ?? row.ledger_name}`} className="border-b border-border/50">
              <th className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-medium">{row.ledger_name}</th>
              {row.amounts.map((amount, index) => (
                <td key={`${row.ledger_id ?? row.ledger_name}-${index}`} className="px-3 py-2">
                  <MatrixAmount
                    value={amount}
                    currency={currency}
                    onOpen={
                      onOpen
                        ? () =>
                            onOpen({
                              ledger,
                              type: ledgerType,
                              project: projectToken(projects[index]?.project_id),
                            })
                        : undefined
                    }
                  />
                </td>
              ))}
              <td className="px-3 py-2">
                <MatrixAmount
                  value={row.total}
                  currency={currency}
                  strong
                  onOpen={onOpen ? () => onOpen({ ledger, type: ledgerType, project: "total" }) : undefined}
                />
              </td>
            </tr>
          );
        })}
        <tr className="border-b border-border/70 bg-muted/30">
          <th className="sticky left-0 z-10 bg-muted/30 px-3 py-2 text-left font-semibold">{label}</th>
          {(totals || []).map((amount, index) => (
            <td key={`${label}-${index}`} className="px-3 py-2">
              <MatrixAmount
                value={amount}
                currency={currency}
                strong
                onOpen={
                  onOpen
                    ? () =>
                        onOpen({
                          ledger: "all",
                          type: ledgerType,
                          project: projectToken(projects[index]?.project_id),
                        })
                    : undefined
                }
              />
            </td>
          ))}
          <td className="px-3 py-2">
            <MatrixAmount
              value={total}
              currency={currency}
              strong
              onOpen={
                onOpen ? () => onOpen({ ledger: "all", type: ledgerType, project: "total" }) : undefined
              }
            />
          </td>
        </tr>
      </>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Work Flow ledgers for {yearLabel}, January to December. Click an amount to see what
        adds up to it. The sheet is landscape paper width, with a column for each project.
        Scroll sideways to read the whole sheet. Net is income minus expenses.
      </p>
      {empty ? (
        <p className="text-sm text-muted-foreground">
          Nothing has been captured on a project for {yearLabel}.
        </p>
      ) : (
        <Card>
          <CardContent className="pt-4">
            <div className="overflow-x-auto">
            <table
              className="table-fixed border-separate border-spacing-0 text-sm [&_td]:border-b [&_th]:border-b [&_td]:border-border/50 [&_th]:border-border/50"
              style={{ width: `${sheetMm}mm`, minWidth: `${sheetMm}mm` }}
            >
              <colgroup>
                <col style={{ width: `${namePct}%` }} />
                {projects.map((project) => (
                  <col key={project.project_id ?? "none"} style={{ width: `${amountPct}%` }} />
                ))}
                <col style={{ width: `${amountPct}%` }} />
              </colgroup>
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="sticky left-0 z-20 bg-card px-3 py-2 text-left font-medium">Ledger</th>
                  {projects.map((project) => (
                    <th key={project.project_id ?? "none"} className="px-3 py-2 text-right font-medium">
                      {project.project_id != null ? (
                        <Link
                          href={`/practice/file?id=${project.project_id}`}
                          className="underline-offset-2 hover:underline"
                        >
                          {project.name}
                        </Link>
                      ) : (
                        project.name
                      )}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th colSpan={span} className="bg-muted/40 px-3 py-2 text-left text-xs uppercase tracking-wide">
                    Income
                  </th>
                </tr>
                {ledgerRows(income, matrix?.income_totals, matrix?.total_income, "Total income", "income")}
                <tr>
                  <th colSpan={span} className="bg-muted/40 px-3 py-2 text-left text-xs uppercase tracking-wide">
                    Expenses
                  </th>
                </tr>
                {ledgerRows(expenses, matrix?.expense_totals, matrix?.total_expenses, "Total expenses", "expense")}
                <tr className="bg-[hsl(var(--neon-lime)/0.12)]">
                  <th className="sticky left-0 z-10 bg-[hsl(var(--neon-lime)/0.12)] px-3 py-2 text-left font-semibold">
                    Net
                  </th>
                  {(matrix?.net_totals || []).map((amount, index) => (
                    <td key={`net-${index}`} className="px-3 py-2">
                      <MatrixAmount value={amount} currency={currency} strong />
                    </td>
                  ))}
                  <td className="px-3 py-2">
                    <MatrixAmount value={matrix?.total_net} currency={currency} strong />
                  </td>
                </tr>
              </tbody>
            </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function formatPlNumber(value: string | number): string {
  const n = num(value);
  const abs = Math.abs(n).toLocaleString("en-ZA", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `(${abs})` : abs;
}

function PlAmount({
  amount,
  symbol,
  bold,
  showZero,
  onOpen,
}: {
  amount: string | number | undefined;
  symbol: string;
  bold?: boolean;
  showZero?: boolean;
  onOpen?: () => void;
}) {
  const n = num(amount);
  const empty = !showZero && n === 0;
  const figure = (
    <span
      className={cn(
        "flex w-full min-w-0 items-baseline justify-between gap-0.5 tabular-nums text-[10px] leading-snug sm:gap-1 sm:text-[11px] lg:text-xs",
        bold && "font-semibold",
        n < 0 && "text-red-500"
      )}
    >
      <span className="shrink-0 text-muted-foreground/75">{symbol}</span>
      <span className="min-w-0 truncate text-right">{formatPlNumber(n)}</span>
    </span>
  );
  return (
    <td className={cn("min-w-0 px-1 py-1.5 align-middle sm:px-1.5", bold && "font-semibold")}>
      {empty ? (
        <span className="block h-4" />
      ) : onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          title="Show the captures in this amount"
          className="block w-full rounded-sm text-left hover:bg-muted/50 hover:underline"
        >
          {figure}
        </button>
      ) : (
        figure
      )}
    </td>
  );
}

function PlName({
  children,
  indent,
  bold,
  section,
}: {
  children: string;
  indent?: boolean;
  bold?: boolean;
  section?: boolean;
}) {
  return (
    <td
      title={children}
      className={cn(
        "sticky left-0 z-20 max-w-[9rem] truncate bg-background px-2 py-1.5 text-left text-[11px] leading-snug sm:max-w-[11rem] sm:px-2.5 sm:text-xs",
        indent && "pl-3 sm:pl-4",
        bold && "font-semibold",
        section && "bg-muted/30 font-bold uppercase tracking-wide text-[10px] text-muted-foreground sm:text-[11px]"
      )}
    >
      {children}
    </td>
  );
}

function MonthSection({
  title,
  rows,
  months,
  monthTotals,
  sectionTotal,
  monthCount,
  symbol,
  onOpen,
}: {
  title: string;
  rows: WorkflowMonthLedgerRow[];
  months: { month: string }[];
  monthTotals: string[];
  sectionTotal: string;
  monthCount: number;
  symbol: string;
  onOpen?: (row: WorkflowMonthLedgerRow, month: string) => void;
}) {
  const blanks = monthCount + 1;
  return (
    <>
      <tr className="border-t border-border/40">
        <PlName section>{title}</PlName>
        {Array.from({ length: blanks }).map((_, index) => (
          <td key={index} className="bg-muted/15 px-1 py-1.5 sm:px-1.5" />
        ))}
      </tr>
      {rows.length === 0 ? (
        <tr>
          <PlName indent>—</PlName>
          {Array.from({ length: blanks }).map((_, index) => (
            <td key={index} className="px-1 py-1.5 sm:px-1.5" />
          ))}
        </tr>
      ) : (
        rows.map((row) => (
          <tr key={`${row.ledger_type}-${row.ledger_id ?? row.ledger_name}`} className="border-t border-border/15 hover:bg-muted/10">
            <PlName indent>{row.ledger_name}</PlName>
            {row.amounts.map((amount, index) => {
              const month = months[index]?.month;
              return (
                <PlAmount
                  key={index}
                  amount={amount}
                  symbol={symbol}
                  onOpen={onOpen && month && num(amount) !== 0 ? () => onOpen(row, month) : undefined}
                />
              );
            })}
            <PlAmount
              amount={row.total}
              symbol={symbol}
              bold
              onOpen={onOpen && num(row.total) !== 0 ? () => onOpen(row, "total") : undefined}
            />
          </tr>
        ))
      )}
      <tr className="bg-muted/10 font-bold [&>td]:border-t [&>td]:border-t-foreground/70 [&>td]:border-b-[3px] [&>td]:border-b-double [&>td]:border-b-foreground/80">
        <PlName bold>{`Total ${title}`}</PlName>
        {monthTotals.map((amount, index) => (
          <PlAmount key={index} amount={amount} symbol={symbol} bold />
        ))}
        <PlAmount amount={sectionTotal} symbol={symbol} bold />
      </tr>
    </>
  );
}

function SupplierSpend({
  matrix,
  currency,
  yearLabel,
  onOpen,
}: {
  matrix?: WorkflowSupplierSpend;
  currency: string;
  yearLabel: string;
  onOpen?: (row: WorkflowSupplierRow | null, month: string) => void;
}) {
  const months = matrix?.months || [];
  const rows = matrix?.rows || [];
  const symbol = currencySymbol(currency) || currency;
  const amountColPct = months.length ? `${(100 - 22) / (months.length + 1)}%` : "6%";
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Expenses captured for {yearLabel}, one row per vendor, in the same months as profit and
        loss. Click an amount to see what adds up to it. The name is the vendor on the expense.
        The ledger it was posted to does not split the row. An expense with no vendor is listed
        as No vendor. The total row is the sum of every row.
      </p>
      <div className="w-full min-w-0 overflow-x-auto rounded-xl bg-card/30">
        <table className="w-full min-w-[960px] table-fixed border-separate border-spacing-0">
          <colgroup>
            <col style={{ width: "22%" }} />
            {months.map((month) => (
              <col key={month.month} style={{ width: amountColPct }} />
            ))}
            <col style={{ width: amountColPct }} />
          </colgroup>
          <thead>
            <tr className="border-b border-border/40">
              <th className="sticky left-0 z-30 bg-background/95 px-2 py-1.5 text-left text-[10px] font-bold uppercase tracking-wide text-muted-foreground sm:px-2.5 sm:text-[11px]">
                Vendor
              </th>
              {months.map((month) => (
                <th
                  key={month.month}
                  title={month.label}
                  className="px-1 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-muted-foreground sm:px-1.5 sm:text-[11px]"
                >
                  {month.month_name}
                </th>
              ))}
              <th className="px-1 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-foreground sm:px-1.5 sm:text-[11px]">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td className="sticky left-0 z-20 bg-background px-2 py-1.5 text-left text-[11px] text-muted-foreground sm:px-2.5 sm:text-xs">
                  No vendor spend in this year.
                </td>
                {Array.from({ length: months.length + 1 }).map((_, index) => (
                  <td key={index} className="px-1 py-1.5 sm:px-1.5" />
                ))}
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={`${row.supplier_id ?? "name"}-${row.supplier_name}`}
                  className="border-t border-border/15 hover:bg-muted/10"
                >
                  <td
                    title={row.supplier_name}
                    className="sticky left-0 z-20 max-w-[12rem] truncate bg-background px-2 py-1.5 text-left text-[11px] leading-snug sm:max-w-[16rem] sm:px-2.5 sm:text-xs"
                  >
                    {row.supplier_name}
                  </td>
                  {months.map((month, index) => (
                    <PlAmount
                      key={month.month}
                      amount={row.amounts[index]}
                      symbol={symbol}
                      onOpen={
                        onOpen && num(row.amounts[index]) !== 0
                          ? () => onOpen(row, month.month)
                          : undefined
                      }
                    />
                  ))}
                  <PlAmount
                    amount={row.total}
                    symbol={symbol}
                    bold
                    onOpen={onOpen && num(row.total) !== 0 ? () => onOpen(row, "total") : undefined}
                  />
                </tr>
              ))
            )}
            <tr className="bg-muted/10 font-bold [&>td]:border-t [&>td]:border-t-foreground/70 [&>td]:border-b-[3px] [&>td]:border-b-double [&>td]:border-b-foreground/80">
              <td className="sticky left-0 z-20 bg-muted/10 px-2 py-1.5 text-left text-[11px] font-semibold sm:px-2.5 sm:text-xs">
                Total
              </td>
              {months.map((month, index) => (
                <PlAmount
                  key={month.month}
                  amount={matrix?.month_totals?.[index]}
                  symbol={symbol}
                  bold
                  showZero
                  onOpen={
                    onOpen && num(matrix?.month_totals?.[index]) !== 0
                      ? () => onOpen(null, month.month)
                      : undefined
                  }
                />
              ))}
              <PlAmount
                amount={matrix?.total}
                symbol={symbol}
                bold
                showZero
                onOpen={onOpen && num(matrix?.total) !== 0 ? () => onOpen(null, "total") : undefined}
              />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProfitAndLoss({
  matrix,
  currency,
  yearLabel,
  onOpen,
}: {
  matrix?: WorkflowMonthPL;
  currency: string;
  yearLabel: string;
  onOpen?: (row: WorkflowMonthLedgerRow, month: string) => void;
}) {
  const months = matrix?.months || [];
  const symbol = currencySymbol(currency) || currency;
  const amountColPct = months.length ? `${(100 - 14) / (months.length + 1)}%` : "6%";
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Profit and loss for {yearLabel}, month by month, from the Work Flow ledgers that captured a
        value. Click an amount to see the captures that add up to it. Bank-statement profit and
        loss stays in Ledger Flow.
      </p>
      <div className="w-full min-w-0 overflow-x-auto rounded-xl bg-card/30">
        <table className="w-full min-w-[960px] table-fixed border-separate border-spacing-0">
          <colgroup>
            <col style={{ width: "14%" }} />
            {months.map((month) => (
              <col key={month.month} style={{ width: amountColPct }} />
            ))}
            <col style={{ width: amountColPct }} />
          </colgroup>
          <thead>
            <tr className="border-b border-border/40">
              <th className="sticky left-0 z-30 bg-background/95 px-2 py-1.5 text-left text-[10px] font-bold uppercase tracking-wide text-muted-foreground sm:px-2.5 sm:text-[11px]">
                Ledger
              </th>
              {months.map((month) => (
                <th
                  key={month.month}
                  title={month.label}
                  className="px-1 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-muted-foreground sm:px-1.5 sm:text-[11px]"
                >
                  {month.month_name}
                </th>
              ))}
              <th className="px-1 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-foreground sm:px-1.5 sm:text-[11px]">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            <MonthSection
              title="Income"
              rows={matrix?.income_rows || []}
              months={months}
              monthTotals={matrix?.month_income_totals || []}
              sectionTotal={matrix?.total_income || "0"}
              monthCount={months.length}
              symbol={symbol}
              onOpen={onOpen}
            />
            <MonthSection
              title="Expenses"
              rows={matrix?.expense_rows || []}
              months={months}
              monthTotals={matrix?.month_expense_totals || []}
              sectionTotal={matrix?.total_expenses || "0"}
              monthCount={months.length}
              symbol={symbol}
              onOpen={onOpen}
            />
            <tr className="bg-muted/15 font-bold [&>td]:border-t [&>td]:border-t-foreground/70 [&>td]:border-b-[3px] [&>td]:border-b-double [&>td]:border-b-foreground/80">
              <PlName bold section>
                Net profit / (loss)
              </PlName>
              {(matrix?.month_net_totals || []).map((amount, index) => (
                <PlAmount key={index} amount={amount} symbol={symbol} bold showZero />
              ))}
              <PlAmount amount={matrix?.net_result} symbol={symbol} bold showZero />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PracticeReportsPage() {
  const router = useRouter();
  const search = useSearchParams();
  const plLedger = search.get("plLedger");
  const plMonth = search.get("plMonth");
  const plType = search.get("plType");
  const vendorName = search.get("vendor");
  const vendorMonth = search.get("vendorMonth");
  const vendorBlank = search.get("vendorBlank") === "1";
  const vendorAll = search.get("vendorAll") === "1";
  const projLedger = search.get("projLedger");
  const projType = search.get("projType");
  const proj = search.get("proj");
  const [data, setData] = useState<WorkflowReport | null>(null);
  const [fy, setFy] = useState<number | null>(() => {
    const raw = search.get("fy");
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  });
  const [calendarYear, setCalendarYear] = useState<number | null>(() => {
    const raw = search.get("year");
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  });
  const [view, setView] = useState<ReportView>(() => readView(search.get("view")));
  const [exporting, setExporting] = useState(false);
  const { openPdf } = usePdfPreview();
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<WorkflowPlDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  async function exportPdf() {
    if (!data) return;
    setExporting(true);
    try {
      setError(null);
      const blob = await practiceApi.reportsPdf(
        view,
        data.primary_fy_start_year,
        data.calendar_year
      );
      const label =
        view === "projects"
          ? data.calendar_label || "By project"
          : view === "pl"
            ? "Profit and loss"
            : view === "suppliers"
              ? "By vendor"
              : view === "ledgers"
                ? "Ledgers"
                : "Work Flow";
      await openPdf(blob, `${label} · ${view === "projects" ? data.calendar_label : data.primary_label}`);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not export the report");
    } finally {
      setExporting(false);
    }
  }

  const load = useCallback(async () => {
    try {
      setError(null);
      const next = await practiceApi.reports(fy ?? undefined, calendarYear ?? undefined);
      setData(next);
      if (fy == null) setFy(next.primary_fy_start_year);
      if (calendarYear == null && next.calendar_year != null) setCalendarYear(next.calendar_year);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not load Work Flow reports");
    }
  }, [fy, calendarYear]);

  useEffect(() => {
    void load();
  }, [load]);

  const askedVendorSpend = useRef(false);
  useEffect(() => {
    if (view !== "suppliers" || !data || data.supplier_spend != null || askedVendorSpend.current) return;
    askedVendorSpend.current = true;
    void load();
  }, [view, data, load]);

  const years = useMemo(() => {
    if (!data) return [];
    return [...data.available_years].sort((a, b) => b.fy_start_year - a.fy_start_year);
  }, [data]);

  const calendarYears = useMemo(() => {
    if (!data?.available_calendar_years) return [];
    return [...data.available_calendar_years].sort((a, b) => a.year - b.year);
  }, [data]);

  const currency = data?.currency || "ZAR";
  const yearForDrill = fy ?? data?.primary_fy_start_year ?? null;
  const yearForProject = calendarYear ?? data?.calendar_year ?? null;

  const drill = useMemo((): ReportDrill | null => {
    if (view === "pl") {
      if (!plLedger || !plMonth) return null;
      if (plType !== "income" && plType !== "expense") return null;
      if (plLedger !== "none" && !/^\d+$/.test(plLedger)) return null;
      if (plMonth !== "total" && !/^\d{4}-\d{2}$/.test(plMonth)) return null;
      return { kind: "pl", ledger: plLedger, month: plMonth, type: plType };
    }
    if (view === "suppliers") {
      if (!vendorMonth) return null;
      if (vendorMonth !== "total" && !/^\d{4}-\d{2}$/.test(vendorMonth)) return null;
      if (vendorAll) {
        return { kind: "vendor", vendor: "", month: vendorMonth, blank: false, all: true };
      }
      if (vendorBlank) {
        return { kind: "vendor", vendor: "", month: vendorMonth, blank: true, all: false };
      }
      if (!vendorName) return null;
      return { kind: "vendor", vendor: vendorName, month: vendorMonth, blank: false, all: false };
    }
    if (view === "projects") {
      if (!projLedger || !proj || (projType !== "income" && projType !== "expense")) return null;
      if (projLedger !== "none" && projLedger !== "all" && !/^\d+$/.test(projLedger)) return null;
      if (proj !== "none" && proj !== "total" && !/^\d+$/.test(proj)) return null;
      return { kind: "project", ledger: projLedger, type: projType, project: proj };
    }
    return null;
  }, [
    view,
    plLedger,
    plMonth,
    plType,
    vendorName,
    vendorMonth,
    vendorBlank,
    vendorAll,
    projLedger,
    projType,
    proj,
  ]);

  useEffect(() => {
    const yearReady = drill?.kind === "project" ? yearForProject != null : yearForDrill != null;
    if (!drill || !yearReady) {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }
    let cancelled = false;
    setDetail(null);
    setDetailLoading(true);
    setDetailError(null);
    const request =
      drill.kind === "pl"
        ? practiceApi.reportsPlDetail({
            fyStartYear: yearForDrill ?? undefined,
            ledgerId: drill.ledger === "none" ? null : Number(drill.ledger),
            unassigned: drill.ledger === "none",
            ledgerType: drill.type,
            month: drill.month,
          })
        : drill.kind === "vendor"
          ? practiceApi.reportsSupplierDetail({
              fyStartYear: yearForDrill ?? undefined,
              vendor: drill.vendor,
              blank: drill.blank,
              allVendors: drill.all,
              month: drill.month,
            })
          : practiceApi.reportsProjectDetail({
              calendarYear: yearForProject ?? undefined,
              ledgerId:
                drill.ledger === "none" || drill.ledger === "all" ? null : Number(drill.ledger),
              unassigned: drill.ledger === "none",
              allLedgers: drill.ledger === "all",
              ledgerType: drill.type,
              project: drill.project,
            });
    request
      .then((next) => {
        if (!cancelled) setDetail(next);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setDetailError(e instanceof Error ? e.message : "Could not load these captures");
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [drill, yearForDrill, yearForProject]);

  function openCell(row: WorkflowMonthLedgerRow, month: string) {
    router.replace(
      reportsPath({
        view: "pl",
        fy: yearForDrill,
        ledger: row.ledger_id == null ? "none" : String(row.ledger_id),
        month,
        type: row.ledger_type === "expense" ? "expense" : "income",
      }),
      { scroll: false }
    );
  }

  function openVendor(row: WorkflowSupplierRow | null, month: string) {
    router.replace(
      reportsPath({
        view: "suppliers",
        fy: yearForDrill,
        vendor: row?.supplier_name,
        vendorMonth: month,
        vendorBlank: !!row?.blank,
        vendorAll: row == null,
      }),
      { scroll: false }
    );
  }

  function openProject(cell: { ledger: string; type: "income" | "expense"; project: string }) {
    router.replace(
      reportsPath({
        view: "projects",
        fy: yearForDrill,
        year: yearForProject,
        projLedger: cell.ledger,
        projType: cell.type,
        proj: cell.project,
      }),
      { scroll: false }
    );
  }

  function closeDrill() {
    if (drill?.kind === "vendor") {
      router.replace(reportsPath({ view: "suppliers", fy: yearForDrill }), { scroll: false });
      return;
    }
    if (drill?.kind === "project") {
      router.replace(
        reportsPath({ view: "projects", fy: yearForDrill, year: yearForProject }),
        { scroll: false }
      );
      return;
    }
    router.replace(reportsPath({ view: "pl", fy: yearForDrill }), { scroll: false });
  }

  const drillFrom =
    drill?.kind === "pl"
      ? reportsPath({
          view: "pl",
          fy: yearForDrill,
          ledger: drill.ledger,
          month: drill.month,
          type: drill.type,
        })
      : drill?.kind === "vendor"
        ? reportsPath({
            view: "suppliers",
            fy: yearForDrill,
            vendor: drill.vendor,
            vendorMonth: drill.month,
            vendorBlank: drill.blank,
            vendorAll: drill.all,
          })
        : drill?.kind === "project"
          ? reportsPath({
              view: "projects",
              fy: yearForDrill,
              year: yearForProject,
              projLedger: drill.ledger,
              projType: drill.type,
              proj: drill.project,
            })
          : "/practice/reports";

  const drillTitle =
    detail?.ledger_name ||
    (drill?.kind === "pl" && data?.month_pl
      ? (drill.type === "income" ? data.month_pl.income_rows : data.month_pl.expense_rows).find(
          (row) => (row.ledger_id == null ? "none" : String(row.ledger_id)) === drill.ledger
        )?.ledger_name
      : null) ||
    (drill?.kind === "vendor"
      ? drill.all
        ? "All vendors"
        : drill.blank
          ? "No vendor"
          : drill.vendor
      : null) ||
    (drill?.kind === "project" && drill.ledger === "all"
      ? drill.type === "income"
        ? "Total income"
        : "Total expenses"
      : null) ||
    "Ledger";
  const showsPlIncomePayment =
    drill?.kind === "pl" &&
    detail?.ledger_type === "income" &&
    detail.lines.some((line) => line.kind === "payment");
  const showsProjectIncomePayment =
    drill?.kind === "project" &&
    detail?.ledger_type === "income" &&
    detail.lines.some((line) => line.kind === "payment");

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href="/practice"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Work Flow
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-lime))]">
          Work Flow · Reports
        </p>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="page-title">Work Flow reports</h1>
            <p className="page-subtitle max-w-2xl">
              Quotes, invoices, payments, expenses and salaries for the financial year. Ledgers
              show what was captured on each Work Flow account. Profit and loss is the
              month-by-month grid. By vendor uses those same months, with one row per vendor. By project
              uses a calendar year, January to December, with a column for each project.
            </p>
          </div>
          <Button type="button" variant="outline" onClick={() => void exportPdf()} disabled={!data || exporting}>
            {exporting ? "Opening…" : "Export PDF"}
          </Button>
        </div>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {data && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {view === "projects"
              ? calendarYears.map((y) => {
                  const active = y.year === data.calendar_year;
                  return (
                    <button
                      key={y.year}
                      type="button"
                      onClick={() => {
                        setCalendarYear(y.year);
                        router.replace(
                          reportsPath({
                            view: "projects",
                            fy: fy ?? data.primary_fy_start_year,
                            year: y.year,
                          }),
                          { scroll: false }
                        );
                      }}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-semibold transition-all",
                        active
                          ? "border-[hsl(var(--neon-lime))] bg-[hsl(var(--neon-lime)/0.18)] text-foreground"
                          : "border-border/70 bg-muted/30 text-muted-foreground hover:border-border hover:text-foreground"
                      )}
                    >
                      {y.label}
                      {y.is_current ? " · current" : ""}
                    </button>
                  );
                })
              : years.map((y) => {
                  const active = y.fy_start_year === data.primary_fy_start_year;
                  return (
                    <button
                      key={y.fy_start_year}
                      type="button"
                      onClick={() => {
                        setFy(y.fy_start_year);
                        if (view === "pl" || view === "suppliers") {
                          router.replace(reportsPath({ view, fy: y.fy_start_year }), { scroll: false });
                        }
                      }}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-semibold transition-all",
                        active
                          ? "border-[hsl(var(--neon-lime))] bg-[hsl(var(--neon-lime)/0.18)] text-foreground"
                          : "border-border/70 bg-muted/30 text-muted-foreground hover:border-border hover:text-foreground"
                      )}
                    >
                      {y.label}
                      {y.is_current ? " · current" : ""}
                    </button>
                  );
                })}
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "workflow" as const, label: "Workflow" },
                { id: "ledgers" as const, label: "Ledgers" },
                { id: "pl" as const, label: "Profit and Loss" },
                { id: "suppliers" as const, label: "By vendor" },
                { id: "projects" as const, label: "By project" },
              ] as const
            ).map((opt) => {
              const active = view === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setView(opt.id);
                    router.replace(
                      reportsPath({ view: opt.id, fy: fy ?? data?.primary_fy_start_year ?? null }),
                      { scroll: false }
                    );
                  }}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-semibold transition-all",
                    active
                      ? "border-[hsl(var(--neon-violet))] bg-[hsl(var(--neon-violet)/0.18)] text-foreground"
                      : "border-border/70 bg-muted/30 text-muted-foreground hover:border-border hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {data && view === "workflow" && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Card className="section-panel neon-lime border-2">
            <CardHeader className="pb-2">
              <CardDescription>Quotes</CardDescription>
              <CardTitle className="text-lg tabular-nums">
                {formatMoney(num(data.totals.quotes), currency)}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="section-panel neon-magenta border-2">
            <CardHeader className="pb-2">
              <CardDescription>Invoices</CardDescription>
              <CardTitle className="text-lg tabular-nums">
                {formatMoney(num(data.totals.invoices), currency)}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="section-panel neon-cyan border-2">
            <CardHeader className="pb-2">
              <CardDescription>Payments received</CardDescription>
              <CardTitle className="text-lg tabular-nums">
                {formatMoney(num(data.totals.payments), currency)}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="section-panel neon-amber border-2">
            <CardHeader className="pb-2">
              <CardDescription>Expenses</CardDescription>
              <CardTitle className="text-lg tabular-nums">
                {formatMoney(num(data.totals.expenses), currency)}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card className="section-panel neon-cyan border-2">
            <CardHeader className="pb-2">
              <CardDescription>Salaries</CardDescription>
              <CardTitle className="text-lg tabular-nums">
                {formatMoney(num(data.totals.wages), currency)}
              </CardTitle>
            </CardHeader>
          </Card>
        </div>
      )}

      {!data && !error && <p className="text-sm text-muted-foreground">Loading report…</p>}

      {data && view === "ledgers" && (
        <LedgerReport
          rows={data.ledgers || []}
          currency={currency}
          yearLabel={data.primary_label}
        />
      )}

      {data && view === "pl" && (
        <ProfitAndLoss
          matrix={data.month_pl}
          currency={currency}
          yearLabel={data.primary_label}
          onOpen={openCell}
        />
      )}

      {data && view === "suppliers" && (
        <SupplierSpend
          matrix={data.supplier_spend}
          currency={currency}
          yearLabel={data.primary_label}
          onOpen={openVendor}
        />
      )}

      {data && view === "projects" && (
        <ProjectProfitAndLoss
          matrix={data.project_pl}
          currency={currency}
          yearLabel={data.calendar_label || `Year ${data.calendar_year ?? ""}`}
          onOpen={openProject}
        />
      )}

      {data && view === "workflow" && (
        <>
          <ReportSection title="Quotes" description={`${data.quotes.length} in ${data.primary_label}`}>
            <ReportTable
              rows={data.quotes}
              currency={currency}
              empty="No quotes in this year."
              hrefFor={(row) => documentEditorHref({ kind: "quote", id: row.id, from: "/practice/reports" })}
            />
          </ReportSection>

          <ReportSection title="Invoices" description={`${data.invoices.length} in ${data.primary_label}`}>
            <ReportTable
              rows={data.invoices}
              currency={currency}
              empty="No invoices in this year."
              hrefFor={(row) => documentEditorHref({ kind: "invoice", id: row.id, from: "/practice/reports" })}
            />
          </ReportSection>

          <ReportSection title="Payments received" description={`${data.payments.length} in ${data.primary_label}`}>
            <ReportTable
              rows={data.payments}
              currency={currency}
              empty="No payments recorded in this year."
              hrefFor={(row) => (row.project_id ? `/practice/file?id=${row.project_id}` : null)}
            />
          </ReportSection>

          <ReportSection title="Expenses" description={`${data.expenses.length} in ${data.primary_label}`}>
            <ReportTable
              rows={data.expenses}
              currency={currency}
              empty="No project expenses in this year."
              hrefFor={(row) => (row.project_id ? `/practice/file?id=${row.project_id}` : null)}
            />
          </ReportSection>

          <ReportSection title="Salaries" description={`${(data.wages || []).length} in ${data.primary_label}`}>
            <ReportTable
              rows={data.wages || []}
              currency={currency}
              empty="No salaries loaded on project files in this year."
              hrefFor={(row) => (row.project_id ? `/practice/file?id=${row.project_id}` : null)}
            />
          </ReportSection>
        </>
      )}

      <Modal
        open={drill != null}
        onClose={closeDrill}
        title={drillTitle}
        description={
          detail
            ? `${detail.month_label} · ${formatMoney(detail.amount, detail.currency || currency)}`
            : detailLoading
              ? "Loading captures…"
              : undefined
        }
        className="max-w-3xl"
      >
        {detailError && <p className="text-sm text-destructive">{detailError}</p>}
        {detailLoading && !detail && !detailError && (
          <p className="text-sm text-muted-foreground">Loading captures…</p>
        )}
        {detail && detail.lines.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {drill?.kind === "pl"
              ? "Nothing captured on this ledger for this period."
              : "Nothing captured for this amount."}
          </p>
        )}
        {detail && detail.lines.length > 0 && (
          <div className="space-y-1">
            {showsPlIncomePayment && (
              <p className="pb-2 text-sm text-muted-foreground">
                A payment on this income ledger is included here, as well as any invoice it is linked to.
              </p>
            )}
            {showsProjectIncomePayment && (
              <p className="pb-2 text-sm text-muted-foreground">
                A payment on this income ledger is listed when it is not already on an invoice.
              </p>
            )}
            <ul className="divide-y divide-border/60">
              {detail.lines.map((line) => {
                const href = captureHref(line, drillFrom);
                const body = (
                  <>
                    <span className="min-w-0">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {CAPTURE_LABEL[line.kind] || line.kind}
                      </span>
                      <span className="block truncate text-sm">
                        {line.number ? `${line.number} · ${line.title}` : line.title}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[line.occurred_on ? formatDate(line.occurred_on) : null, line.project_name]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "shrink-0 tabular-nums text-sm",
                        num(line.amount) < 0 && "text-red-500"
                      )}
                    >
                      {formatMoney(line.amount, detail.currency || currency)}
                    </span>
                  </>
                );
                return (
                  <li key={`${line.kind}-${line.id}`}>
                    {href ? (
                      <Link href={href} className="flex items-baseline justify-between gap-3 rounded-lg px-2 py-2 hover:bg-muted/40">
                        {body}
                      </Link>
                    ) : (
                      <div className="flex items-baseline justify-between gap-3 px-2 py-2">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex items-baseline justify-between border-t border-border/70 px-2 pt-3 font-semibold">
              <span>Total</span>
              <span className={cn("tabular-nums", num(detail.amount) < 0 && "text-red-500")}>
                {formatMoney(detail.amount, detail.currency || currency)}
              </span>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={closeDrill}
          className="mt-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          {drill?.kind === "vendor"
            ? "Back to by vendor"
            : drill?.kind === "project"
              ? "Back to by project"
              : "Back to profit and loss"}
        </button>
      </Modal>
    </div>
  );
}
