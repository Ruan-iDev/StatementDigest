"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { currencySymbol } from "@/lib/currencies";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { practiceApi } from "@/modules/practice/lib/api";
import { openPdfPreview } from "@/modules/practice/lib/pdf-preview";
import {
  documentEditorHref,
  documentStatusLabel,
  type WorkflowLedgerLine,
  type WorkflowMonthLedgerRow,
  type WorkflowMonthPL,
  type WorkflowProjectLedgerRow,
  type WorkflowProjectPL,
  type WorkflowReport,
  type WorkflowReportLine,
} from "@/modules/practice/lib/types";

type ReportView = "workflow" | "ledgers" | "pl" | "projects";

function num(v: string | number | undefined | null): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : 0;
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
                  {row.status ? (
                    <span
                      className={cn(
                        "ml-2 text-[11px] uppercase",
                        row.status === "paid"
                          ? "font-semibold text-red-700 dark:text-red-400"
                          : "text-muted-foreground"
                      )}
                    >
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
}: {
  value: string | number | undefined;
  currency: string;
  strong?: boolean;
}) {
  const n = num(value);
  if (n === 0) {
    return <span className="block text-right text-muted-foreground/35">—</span>;
  }
  return (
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
}

function ProjectProfitAndLoss({
  matrix,
  currency,
  yearLabel,
}: {
  matrix?: WorkflowProjectPL;
  currency: string;
  yearLabel: string;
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

  function ledgerRows(rows: WorkflowProjectLedgerRow[], totals: string[] | undefined, total: string | undefined, label: string) {
    return (
      <>
        {rows.map((row) => (
          <tr key={`${row.ledger_type}-${row.ledger_id ?? row.ledger_name}`} className="border-b border-border/50">
            <th className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-medium">{row.ledger_name}</th>
            {row.amounts.map((amount, index) => (
              <td key={`${row.ledger_id ?? row.ledger_name}-${index}`} className="px-3 py-2">
                <MatrixAmount value={amount} currency={currency} />
              </td>
            ))}
            <td className="px-3 py-2">
              <MatrixAmount value={row.total} currency={currency} strong />
            </td>
          </tr>
        ))}
        <tr className="border-b border-border/70 bg-muted/30">
          <th className="sticky left-0 z-10 bg-muted/30 px-3 py-2 text-left font-semibold">{label}</th>
          {(totals || []).map((amount, index) => (
            <td key={`${label}-${index}`} className="px-3 py-2">
              <MatrixAmount value={amount} currency={currency} strong />
            </td>
          ))}
          <td className="px-3 py-2">
            <MatrixAmount value={total} currency={currency} strong />
          </td>
        </tr>
      </>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Work Flow ledgers for {yearLabel}, January to December. The sheet is landscape paper
        width, with a column for each project. Scroll sideways to read the whole sheet.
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
                {ledgerRows(income, matrix?.income_totals, matrix?.total_income, "Total income")}
                <tr>
                  <th colSpan={span} className="bg-muted/40 px-3 py-2 text-left text-xs uppercase tracking-wide">
                    Expenses
                  </th>
                </tr>
                {ledgerRows(expenses, matrix?.expense_totals, matrix?.total_expenses, "Total expenses")}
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
}: {
  amount: string | number | undefined;
  symbol: string;
  bold?: boolean;
  showZero?: boolean;
}) {
  const n = num(amount);
  const empty = !showZero && n === 0;
  return (
    <td className={cn("min-w-0 px-1 py-1.5 align-middle sm:px-1.5", bold && "font-semibold")}>
      {empty ? (
        <span className="block h-4" />
      ) : (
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
  monthTotals,
  sectionTotal,
  monthCount,
  symbol,
}: {
  title: string;
  rows: WorkflowMonthLedgerRow[];
  monthTotals: string[];
  sectionTotal: string;
  monthCount: number;
  symbol: string;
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
            {row.amounts.map((amount, index) => (
              <PlAmount key={index} amount={amount} symbol={symbol} />
            ))}
            <PlAmount amount={row.total} symbol={symbol} bold />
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

function ProfitAndLoss({
  matrix,
  currency,
  yearLabel,
}: {
  matrix?: WorkflowMonthPL;
  currency: string;
  yearLabel: string;
}) {
  const months = matrix?.months || [];
  const symbol = currencySymbol(currency) || currency;
  const amountColPct = months.length ? `${(100 - 14) / (months.length + 1)}%` : "6%";
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Profit and loss for {yearLabel}, month by month, from the Work Flow ledgers that captured a
        value. Bank-statement profit and loss stays in Ledger Flow.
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
              monthTotals={matrix?.month_income_totals || []}
              sectionTotal={matrix?.total_income || "0"}
              monthCount={months.length}
              symbol={symbol}
            />
            <MonthSection
              title="Expenses"
              rows={matrix?.expense_rows || []}
              monthTotals={matrix?.month_expense_totals || []}
              sectionTotal={matrix?.total_expenses || "0"}
              monthCount={months.length}
              symbol={symbol}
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
  const [data, setData] = useState<WorkflowReport | null>(null);
  const [fy, setFy] = useState<number | null>(null);
  const [calendarYear, setCalendarYear] = useState<number | null>(null);
  const [view, setView] = useState<ReportView>("workflow");
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
            : view === "ledgers"
              ? "Ledgers"
              : "Work Flow";
      openPdfPreview(blob, `${label} · ${view === "projects" ? data.calendar_label : data.primary_label}`);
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

  const years = useMemo(() => {
    if (!data) return [];
    return [...data.available_years].sort((a, b) => b.fy_start_year - a.fy_start_year);
  }, [data]);

  const calendarYears = useMemo(() => {
    if (!data?.available_calendar_years) return [];
    return [...data.available_calendar_years].sort((a, b) => a.year - b.year);
  }, [data]);

  const currency = data?.currency || "ZAR";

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
              month-by-month grid. By project uses a calendar year, January to December, with a
              column for each project.
            </p>
          </div>
          <Button type="button" variant="outline" onClick={() => void exportPdf()} disabled={!data || exporting}>
            {exporting ? "Exporting…" : "Export PDF"}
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
                      onClick={() => setCalendarYear(y.year)}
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
                      onClick={() => setFy(y.fy_start_year)}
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
                { id: "projects" as const, label: "By project" },
              ] as const
            ).map((opt) => {
              const active = view === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setView(opt.id)}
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
        <ProfitAndLoss matrix={data.month_pl} currency={currency} yearLabel={data.primary_label} />
      )}

      {data && view === "projects" && (
        <ProjectProfitAndLoss
          matrix={data.project_pl}
          currency={currency}
          yearLabel={data.calendar_label || `Year ${data.calendar_year ?? ""}`}
        />
      )}

      {data && view === "workflow" && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Quotes</CardTitle>
              <CardDescription>{data.quotes.length} in {data.primary_label}</CardDescription>
            </CardHeader>
            <CardContent>
              <ReportTable
                rows={data.quotes}
                currency={currency}
                empty="No quotes in this year."
                hrefFor={(row) => documentEditorHref({ kind: "quote", id: row.id, from: "/practice/reports" })}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Invoices</CardTitle>
              <CardDescription>{data.invoices.length} in {data.primary_label}</CardDescription>
            </CardHeader>
            <CardContent>
              <ReportTable
                rows={data.invoices}
                currency={currency}
                empty="No invoices in this year."
                hrefFor={(row) => documentEditorHref({ kind: "invoice", id: row.id, from: "/practice/reports" })}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Payments received</CardTitle>
              <CardDescription>{data.payments.length} in {data.primary_label}</CardDescription>
            </CardHeader>
            <CardContent>
              <ReportTable
                rows={data.payments}
                currency={currency}
                empty="No payments recorded in this year."
                hrefFor={(row) => (row.project_id ? `/practice/file?id=${row.project_id}` : null)}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Expenses</CardTitle>
              <CardDescription>{data.expenses.length} in {data.primary_label}</CardDescription>
            </CardHeader>
            <CardContent>
              <ReportTable
                rows={data.expenses}
                currency={currency}
                empty="No project expenses in this year."
                hrefFor={(row) => (row.project_id ? `/practice/file?id=${row.project_id}` : null)}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Salaries</CardTitle>
              <CardDescription>{(data.wages || []).length} in {data.primary_label}</CardDescription>
            </CardHeader>
            <CardContent>
              <ReportTable
                rows={data.wages || []}
                currency={currency}
                empty="No salaries loaded on project files in this year."
                hrefFor={(row) => (row.project_id ? `/practice/file?id=${row.project_id}` : null)}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
