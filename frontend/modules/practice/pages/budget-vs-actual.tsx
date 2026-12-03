"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ChevronRight } from "lucide-react";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { practiceApi } from "@/modules/practice/lib/api";
import {
  documentStatusLabel,
  expenseQuantityLabel,
  invoicePayLabel,
  formatWageDays,
  moneyNumber,
  type PracticeEntry,
  type PracticeExpense,
  type PracticeIssuer,
  type PracticeLedger,
  type PracticeTravel,
  type PracticeWage,
  type ProjectBudgetLine,
  type ProjectStatement,
} from "@/modules/practice/lib/types";
type DraftLine = {
  key: string;
  description: string;
  quantity: string;
  value: string;
  group: string;
  heading: boolean;
};

type MoneyRow = {
  key: string;
  label: string;
  detail: string;
  amount: number;
};

type ActualGroup = {
  key: string;
  label: string;
  rows: MoneyRow[];
  total: number;
};

type SheetMode = "screen" | "paper";

function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function plainNumber(value: string | number): string {
  return String(roundMoney(moneyNumber(value)));
}

/** Blank is zero. Anything else must be a non-negative amount with at most 2 decimals. */
function parseAmount(raw: string): number | null {
  const t = raw.trim().replace(/\s/g, "").replace(/,/g, "");
  if (t === "") return 0;
  if (!/^\d*\.?\d{0,2}$/.test(t) || t === ".") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function lineAmount(line: DraftLine): number | null {
  const quantity = parseAmount(line.quantity);
  const value = parseAmount(line.value);
  if (quantity == null || value == null) return null;
  return roundMoney(quantity * value);
}

function draftInvalid(rows: DraftLine[]): boolean {
  return rows.some((line) => !line.heading && lineAmount(line) == null);
}

function draftFrom(line: ProjectBudgetLine): DraftLine {
  return {
    key: `saved-${line.id}`,
    description: line.description,
    quantity: plainNumber(line.quantity),
    value: plainNumber(line.value),
    group: (line.group_label || "").trim(),
    heading: Boolean(line.is_heading),
  };
}

function blankLine(key: string, group = ""): DraftLine {
  return { key, description: "", quantity: "1", value: "", group, heading: false };
}

function blankHeading(key: string): DraftLine {
  return { key, description: "", quantity: "0", value: "0", group: "", heading: true };
}

/** Children of a heading that has no name yet. A blank group is a loose line. */
const UNNAMED_GROUP = "\u200b";

/** A subline belongs to the heading above it. A loose line does not. */
function childOf(heading: DraftLine, line: DraftLine): boolean {
  if (!heading.heading || line.heading) return false;
  const name = heading.description.trim();
  const group = line.group.trim();
  if (name === "") return group === UNNAMED_GROUP;
  return groupKey(group) === groupKey(name);
}

function headingEnd(lines: DraftLine[], headingIndex: number): number {
  const heading = lines[headingIndex];
  let end = headingIndex + 1;
  while (end < lines.length && childOf(heading, lines[end])) end += 1;
  return end;
}

function groupKey(label: string): string {
  return label.trim().toLowerCase();
}

function parentHeadingIndex(lines: DraftLine[], index: number): number {
  const line = lines[index];
  if (!line || line.heading) return -1;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (!lines[i].heading) continue;
    return childOf(lines[i], line) ? i : -1;
  }
  return -1;
}

type LineScope = "cost" | "income";
type LineFocus = { key: string; field: "heading" | "desc"; scope: LineScope };

function focusBudgetField(key: string, field: "heading" | "desc", scope: LineScope) {
  const attr =
    scope === "income"
      ? field === "heading"
        ? "data-income-heading"
        : "data-income-desc"
      : field === "heading"
        ? "data-budget-heading"
        : "data-budget-desc";
  window.setTimeout(() => {
    document.querySelector<HTMLInputElement>(`[${attr}="${CSS.escape(key)}"]`)?.focus();
  }, 0);
}

let draftSeq = 0;
function draftKey(prefix: string): string {
  draftSeq += 1;
  return `${prefix}-${Date.now()}-${draftSeq}`;
}

/** Older grouped lines have no heading row. Put a heading in front of each group. */
function withHeadings(lines: DraftLine[]): DraftLine[] {
  const out: DraftLine[] = [];
  let open: DraftLine | null = null;
  for (const line of lines) {
    if (line.heading) {
      open = line;
      out.push(line);
      continue;
    }
    if (open && childOf(open, line)) {
      out.push({ ...line, group: open.description.trim() || UNNAMED_GROUP });
      continue;
    }
    const group = line.group.trim();
    if (!group || group === UNNAMED_GROUP) {
      open = null;
      out.push({ ...line, group: "" });
      continue;
    }
    if (!open || groupKey(open.description) !== groupKey(group)) {
      open = blankHeading(`head-${line.key}`);
      open.description = group;
      out.push(open);
    }
    out.push({ ...line, group: open.description });
  }
  return out;
}

type BudgetBlock =
  | { kind: "line"; line: DraftLine }
  | { kind: "heading"; heading: DraftLine; lines: DraftLine[]; total: number };

function budgetBlocks(lines: DraftLine[]): BudgetBlock[] {
  const blocks: BudgetBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.heading) {
      blocks.push({ kind: "line", line });
      index += 1;
      continue;
    }
    const end = headingEnd(lines, index);
    const members = lines.slice(index + 1, end);
    blocks.push({
      kind: "heading",
      heading: line,
      lines: members,
      total: roundMoney(members.reduce((sum, item) => sum + (lineAmount(item) ?? 0), 0)),
    });
    index = end;
  }
  return blocks;
}

function changeLine(current: DraftLine[], key: string, patch: Partial<DraftLine>): DraftLine[] {
  const index = current.findIndex((line) => line.key === key);
  if (index < 0) return current;
  const line = current[index];
  if (line.heading && patch.description !== undefined && patch.description !== line.description) {
    const end = headingEnd(current, index);
    const name = patch.description.trim();
    const next = current.slice();
    next[index] = { ...line, description: patch.description, quantity: "0", value: "0", group: "" };
    for (let i = index + 1; i < end; i += 1) {
      next[i] = { ...next[i], group: name || UNNAMED_GROUP };
    }
    return next;
  }
  if (line.heading) {
    return current.map((item) =>
      item.key === key ? { ...item, ...patch, quantity: "0", value: "0", group: "", heading: true } : item
    );
  }
  return current.map((item) => (item.key === key ? { ...item, ...patch, heading: false } : item));
}

function addHeadingLine(current: DraftLine[], loaded: boolean, scope: LineScope): { lines: DraftLine[]; focus: LineFocus } | null {
  if (!loaded || current.length >= 199) return null;
  const headingKey = draftKey(`${scope}-head`);
  const lineKey = draftKey(`${scope}-new`);
  return {
    lines: [...current, blankHeading(headingKey), blankLine(lineKey, UNNAMED_GROUP)],
    focus: { key: headingKey, field: "heading", scope },
  };
}

function addChildLine(current: DraftLine[], headingKey: string, scope: LineScope): { lines: DraftLine[]; focus: LineFocus } | null {
  if (current.length >= 200) return null;
  const index = current.findIndex((line) => line.key === headingKey && line.heading);
  if (index < 0) return null;
  const heading = current[index];
  const created = blankLine(draftKey(`${scope}-new`), heading.description.trim() || UNNAMED_GROUP);
  const end = headingEnd(current, index);
  return {
    lines: [...current.slice(0, end), created, ...current.slice(end)],
    focus: { key: created.key, field: "desc", scope },
  };
}

function tabPastLine(
  current: DraftLine[],
  lineKey: string,
  scope: LineScope
): { kind: "focus"; key: string } | { kind: "insert"; lines: DraftLine[]; focus: LineFocus } | null {
  const index = current.findIndex((line) => line.key === lineKey);
  if (index < 0) return null;
  const next = current[index + 1];
  const headingIndex = parentHeadingIndex(current, index);
  if (headingIndex >= 0) {
    const heading = current[headingIndex];
    if (next && childOf(heading, next)) return { kind: "focus", key: next.key };
    if (current.length >= 200) return null;
    const created = blankLine(draftKey(`${scope}-new`), heading.description.trim() || UNNAMED_GROUP);
    const end = headingEnd(current, headingIndex);
    return {
      kind: "insert",
      lines: [...current.slice(0, end), created, ...current.slice(end)],
      focus: { key: created.key, field: "desc", scope },
    };
  }
  if (next && !next.heading && next.group.trim() === "") return { kind: "focus", key: next.key };
  if (current.length >= 200) return null;
  const created = blankLine(draftKey(`${scope}-new`));
  return {
    kind: "insert",
    lines: [...current.slice(0, index + 1), created, ...current.slice(index + 1)],
    focus: { key: created.key, field: "desc", scope },
  };
}

function removeLine(current: DraftLine[], key: string): DraftLine[] | "missing" | "cancel" {
  const index = current.findIndex((line) => line.key === key);
  if (index < 0) return "missing";
  const line = current[index];
  if (line.heading) {
    const end = headingEnd(current, index);
    const children = current.slice(index + 1, end);
    const filled =
      line.description.trim() !== "" ||
      children.some((child) => child.description.trim() !== "" || (lineAmount(child) ?? 0) !== 0);
    if (filled && !window.confirm("Remove this heading and its lines?")) return "cancel";
    return [...current.slice(0, index), ...current.slice(end)];
  }
  return current.filter((item) => item.key !== key);
}

function linePayload(line: DraftLine, section: LineScope) {
  if (line.heading) {
    return {
      description: line.description.trim().slice(0, 80),
      quantity: 0,
      value: 0,
      group_label: null,
      is_heading: true,
      section,
    };
  }
  const group = line.group.trim();
  return {
    description: line.description.trim(),
    quantity: section === "income" ? 1 : parseAmount(line.quantity) ?? 0,
    value: parseAmount(line.value) ?? 0,
    group_label: group || null,
    is_heading: false,
    section,
  };
}

function joined(parts: Array<string | null | undefined | false>): string {
  return parts.filter((part): part is string => Boolean(part && String(part).trim())).join(" · ");
}

function documentRows(
  rows: ProjectStatement["quotes"],
  kind: string
): MoneyRow[] {
  const live = kind === "Invoice" ? rows.filter((row) => row.status !== "void") : rows;
  return live.map((row) => ({
    key: `${kind}-${row.id}`,
    label: row.number ? `${row.number}${row.title ? ` · ${row.title}` : ""}` : row.title || kind,
    detail: joined([
      kind === "Invoice" ? invoicePayLabel(row).label : documentStatusLabel(row.status),
      row.issued_on ? formatDate(row.issued_on) : "",
    ]),
    amount: moneyNumber(row.amount),
  }));
}

function incomeSourceOf(source: string | undefined): "quotes" | "manual" | "lines" {
  if (source === "manual" || source === "lines") return source;
  return "quotes";
}

/** The previous quoted figure opens as a heading so variance orders can be added beside it. */
function seedIncome(
  source: "quotes" | "manual" | "lines",
  quoted: string | number | null | undefined,
  quotes: ProjectStatement["quotes"]
): DraftLine[] {
  if (source !== "manual" && source !== "quotes") return [];
  if (source === "manual") {
    if (quoted == null || quoted === "" || moneyNumber(quoted) === 0) return [];
    const heading = blankHeading(draftKey("income-head"));
    heading.description = "Quoted";
    const line = blankLine(draftKey("income-new"), "Quoted");
    line.description = "Quoted";
    line.value = plainNumber(quoted);
    return [heading, line];
  }
  const rows = documentRows(quotes || [], "Quote");
  if (rows.length === 0) return [];
  const heading = blankHeading(draftKey("income-head"));
  heading.description = "Quoted";
  return [
    heading,
    ...rows.map((row) => {
      const line = blankLine(draftKey("income-new"), "Quoted");
      line.description = row.label;
      line.value = plainNumber(row.amount);
      return line;
    }),
  ];
}

function expenseRows(expenses: PracticeExpense[]): MoneyRow[] {
  return expenses.map((row) => ({
    key: `expense-${row.id}`,
    label: row.description || "Expense",
    detail: joined([
      expenseQuantityLabel(row.quantity),
      row.supplier_name || row.vendor_name,
      row.ledger_name,
      row.is_refund ? "Refund" : "",
      row.incurred_on ? formatDate(row.incurred_on) : "",
    ]),
    amount: moneyNumber(row.amount),
  }));
}

function travelRows(travels: PracticeTravel[]): MoneyRow[] {
  return travels
    .filter((row) => moneyNumber(row.amount) !== 0)
    .map((row) => {
      const km = moneyNumber(row.km);
      const note = (row.notes || "").trim();
      return {
        key: `travel-${row.id}`,
        label: note || row.staff_name || "Traveling",
        detail: joined([
          note ? row.staff_name : "",
          km > 0 ? `${plainNumber(km)} km` : "",
          row.is_refund ? "Refund" : "",
          row.occurred_on ? formatDate(row.occurred_on) : "",
        ]),
        amount: moneyNumber(row.amount),
      };
    });
}

function wageRows(wages: PracticeWage[]): MoneyRow[] {
  return wages
    .filter((row) => moneyNumber(row.amount) !== 0)
    .map((row) => {
      const days = formatWageDays(row.days);
      const kind = row.kind && row.kind !== "wage" ? row.kind : "";
      return {
        key: `wage-${row.id}`,
        label: row.staff_name || "Wage",
        detail: joined([
          kind,
          days ? `${days} days` : "",
          row.ledger_name,
          row.is_refund ? "Refund" : "",
          row.occurred_on ? formatDate(row.occurred_on) : "",
        ]),
        amount: moneyNumber(row.amount),
      };
    });
}

function ledgerPaymentRows(
  payments: PracticeEntry[],
  expenseLedgerIds: Set<number>,
  ledgerNames: Map<number, string>
): MoneyRow[] {
  return payments
    .filter((row) => row.ledger_id != null && expenseLedgerIds.has(row.ledger_id) && moneyNumber(row.amount) !== 0)
    .map((row) => ({
      key: `pay-${row.id}`,
      label: row.title || "Ledger payment",
      detail: joined([
        row.ledger_id != null ? ledgerNames.get(row.ledger_id) : "",
        row.body,
        row.occurred_on ? formatDate(row.occurred_on) : "",
      ]),
      amount: roundMoney(-moneyNumber(row.amount)),
    }));
}

function sumRows(rows: MoneyRow[]): number {
  return roundMoney(rows.reduce((sum, row) => sum + row.amount, 0));
}

function actualGroups(
  data: ProjectStatement,
  expenseLedgerIds: Set<number>,
  ledgerNames: Map<number, string>
): ActualGroup[] {
  const expenses = expenseRows(data.expenses || []);
  const traveling = travelRows(data.travels || []);
  const wages = wageRows(data.wages || []);
  const credits = ledgerPaymentRows(data.payments || [], expenseLedgerIds, ledgerNames);
  const groups: ActualGroup[] = [
    { key: "expenses", label: "Expenses", rows: expenses, total: sumRows(expenses) },
    { key: "traveling", label: "Traveling", rows: traveling, total: sumRows(traveling) },
    { key: "wages", label: "Wages", rows: wages, total: sumRows(wages) },
  ];
  if (credits.length > 0) {
    groups.push({
      key: "credits",
      label: "Expense ledger payments",
      rows: credits,
      total: sumRows(credits),
    });
  }
  return groups;
}

function standingLabel(projectedCost: number, actualExpenses: number, currency: string): {
  tone: "over" | "on";
  label: string;
} {
  const diff = roundMoney(projectedCost - actualExpenses);
  if (diff < 0) {
    return { tone: "over", label: `Over budget by ${formatMoney(Math.abs(diff), currency)}` };
  }
  if (diff > 0) {
    return { tone: "on", label: `On budget · ${formatMoney(diff, currency)} under` };
  }
  return { tone: "on", label: "On budget" };
}

function MoneyLine({
  label,
  detail,
  amount,
  currency,
  strong,
  dense,
}: {
  label: string;
  detail?: string;
  amount: number;
  currency: string;
  strong?: boolean;
  dense?: boolean;
}) {
  if (dense) {
    return (
      <div
        data-pdf-keep=""
        {...(strong ? { "data-pdf-head": "" } : {})}
        className={cn("flex items-baseline justify-between gap-2 py-px", strong && "font-semibold")}
      >
        <span className="min-w-0 break-words">
          {label}
          {detail ? <span className="font-normal text-slate-500"> · {detail}</span> : null}
        </span>
        <span className={cn("shrink-0 tabular-nums", amount < 0 && "text-red-700")}>{formatMoney(amount, currency)}</span>
      </div>
    );
  }
  return (
    <div className={cn("flex items-start justify-between gap-3 py-1", strong && "font-semibold")}>
      <span className="min-w-0">
        <span className={cn("block break-words", !strong && "text-[13px] font-normal")}>{label}</span>
        {detail ? (
          <span className={cn("block", strong ? "text-[11px] font-normal text-slate-500" : "text-[13px] font-normal text-slate-600")}>
            {detail}
          </span>
        ) : null}
      </span>
      <span
        className={cn(
          "shrink-0 tabular-nums",
          strong ? "font-semibold" : "text-[13px] font-normal text-slate-900",
          amount < 0 && "text-red-700"
        )}
      >
        {formatMoney(amount, currency)}
      </span>
    </div>
  );
}

function InvoiceList({
  invoices,
  currency,
  interactive,
  dense,
  open,
  onOpen,
}: {
  invoices: MoneyRow[];
  currency: string;
  interactive: boolean;
  dense?: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const canToggle = interactive && invoices.length > 0;
  const expanded = invoices.length === 0 || open;

  return (
    <>
      {canToggle ? (
        <button
          type="button"
          className="mt-2 flex w-full items-center gap-1 text-left text-sm font-semibold"
          aria-expanded={expanded}
          onClick={() => onOpen(!open)}
        >
          <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 text-slate-500", expanded && "rotate-90")} />
          <span>Invoiced</span>
        </button>
      ) : (
        <h4
          {...(dense ? { "data-pdf-keep": "", "data-pdf-head": "" } : {})}
          className={dense ? "font-semibold" : "mt-2 text-sm font-semibold"}
        >
          Invoiced
        </h4>
      )}
      {expanded && (
        <div className={cn(dense ? "mt-0.5" : "mt-2", canToggle && "ml-5 border-l border-slate-200 pl-3")}>
          {invoices.length === 0 ? (
            <p className={dense ? "text-slate-500" : "text-sm text-slate-500"}>No invoices on this project.</p>
          ) : (
            invoices.map((row) => {
              const { key, ...rest } = row;
              return <MoneyLine key={key} {...rest} currency={currency} dense={dense} />;
            })
          )}
        </div>
      )}
    </>
  );
}

function CapturedGroups({
  groups,
  currency,
  interactive,
  dense,
  closed,
  onToggle,
}: {
  groups: ActualGroup[];
  currency: string;
  interactive: boolean;
  dense?: boolean;
  closed: Record<string, boolean>;
  onToggle: (key: string) => void;
}) {
  return (
    <div className={dense ? "space-y-0.5" : "mt-3 space-y-3"}>
      {groups.map((group) => {
        const canToggle = interactive && group.rows.length > 0;
        const open = group.rows.length === 0 || !closed[group.key];
        return (
          <div key={group.key}>
            {canToggle ? (
              <button
                type="button"
                className="flex w-full items-start justify-between gap-3 py-1 text-left font-semibold"
                aria-expanded={open}
                onClick={() => onToggle(group.key)}
              >
                <span className="flex min-w-0 items-center gap-1">
                  <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 text-slate-500", open && "rotate-90")} />
                  <span className="break-words">{group.label}</span>
                </span>
                <span className={cn("shrink-0 tabular-nums", group.total < 0 && "text-red-700")}>
                  {formatMoney(group.total, currency)}
                </span>
              </button>
            ) : (
              <MoneyLine label={group.label} amount={group.total} currency={currency} strong dense={dense} />
            )}
            {open &&
              (group.rows.length === 0 ? (
                dense ? null : <p className="text-[13px] font-normal text-slate-500">Nothing captured</p>
              ) : (
                <div className={cn("mt-0.5 border-l border-slate-200", dense ? "pl-2" : "pl-3", canToggle && "ml-5")}>
                  {group.rows.map((row) => {
                    const { key, ...rest } = row;
                    return <MoneyLine key={key} {...rest} currency={currency} dense={dense} />;
                  })}
                </div>
              ))}
          </div>
        );
      })}
    </div>
  );
}

function BudgetSheet({
  mode,
  data,
  currency,
  lines,
  groups,
  projectedIncome,
  projectedCost,
  actualIncome,
  actualExpenses,
  loaded,
  saveState,
  incomeLines,
  onIncomeChange,
  onIncomeAdd,
  onIncomeAddSubline,
  onIncomeTabPast,
  onIncomeRemove,
  incomeClosed,
  onIncomeClosed,
  onChange,
  onAdd,
  onAddSubline,
  onTabPast,
  onRemove,
  letterhead,
  invoicesOpen,
  onInvoicesOpen,
  capturedClosed,
  onCapturedToggle,
  budgetClosed,
  onBudgetClosed,
}: {
  mode: SheetMode;
  letterhead: { title: string; lines: string[]; logoUrl: string | null } | null;
  data: ProjectStatement;
  currency: string;
  lines: DraftLine[];
  incomeLines: DraftLine[];
  groups: ActualGroup[];
  projectedIncome: number;
  projectedCost: number;
  actualIncome: number;
  actualExpenses: number;
  loaded: boolean;
  saveState: "idle" | "saving" | "saved" | "error";
  onIncomeChange: (key: string, patch: Partial<DraftLine>) => void;
  onIncomeAdd: () => void;
  onIncomeAddSubline: (headingKey: string) => void;
  onIncomeTabPast: (lineKey: string) => void;
  onIncomeRemove: (key: string) => void;
  incomeClosed: Record<string, boolean>;
  onIncomeClosed: (key: string, closed: boolean) => void;
  onChange: (key: string, patch: Partial<DraftLine>) => void;
  onAdd: () => void;
  onAddSubline: (headingKey: string) => void;
  onTabPast: (lineKey: string) => void;
  onRemove: (key: string) => void;
  invoicesOpen: boolean;
  onInvoicesOpen: (open: boolean) => void;
  capturedClosed: Record<string, boolean>;
  onCapturedToggle: (key: string) => void;
  budgetClosed: Record<string, boolean>;
  onBudgetClosed: (key: string, closed: boolean) => void;
}) {
  const paper = mode === "paper";
  const invoices = documentRows(data.invoices || [], "Invoice");
  const projectedProfit = roundMoney(projectedIncome - projectedCost);
  const actualProfit = roundMoney(actualIncome - actualExpenses);
  const standing = standingLabel(projectedCost, actualExpenses, currency);
  const meta = [data.project.client_name, data.project.reference, paper && letterhead ? null : data.company_name]
    .filter(Boolean)
    .join(" · ");
  const pad = paper ? "px-2.5 py-1" : "px-4 py-4";
  const kicker = paper
    ? "text-[8px] font-semibold uppercase tracking-[0.12em] text-slate-500"
    : "text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500";
  const invalid = lines.some((line) => !line.heading && lineAmount(line) == null);
  const incomeInvalid = incomeLines.some((line) => !line.heading && lineAmount(line) == null);

  return (
    <article className={cn("bg-white text-slate-900", paper ? "text-[10px] leading-tight" : "text-[13px] leading-snug")}>
      {paper && letterhead ? (
        <header data-pdf-keep="" className="border-b-2 border-slate-900 px-2.5 pb-1 pt-1.5">
          <div className="flex items-start gap-2">
            {letterhead.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={letterhead.logoUrl} alt="" className="h-8 w-auto max-w-[84px] shrink-0 object-contain" />
            ) : null}
            <div className="min-w-0">
              {letterhead.title ? <p className="text-[12px] font-semibold leading-tight">{letterhead.title}</p> : null}
              {letterhead.lines.map((line, index) => (
                <p key={`${index}-${line}`} className="text-[8px] leading-tight text-slate-600">
                  {line}
                </p>
              ))}
            </div>
          </div>
          <div className="mt-1 h-px bg-slate-400" />
        </header>
      ) : null}
      <header
        {...(paper ? { "data-pdf-keep": "" } : {})}
        className={cn("flex items-start justify-between gap-3 border-b border-slate-300", paper ? "px-2.5 py-1" : "px-5 py-4")}
      >
        <div className="min-w-0">
          <p className={cn("font-semibold uppercase text-slate-500", paper ? "text-[8px] tracking-[0.12em]" : "text-[11px] tracking-[0.16em]")}>
            Budget vs actual
          </p>
          <h2 className={cn("font-semibold tracking-tight", paper ? "text-[12px]" : "mt-1 text-xl")}>{data.project.name}</h2>
          {meta ? <p className={cn("text-slate-500", paper ? "text-[8px]" : "mt-1 text-xs")}>{meta}</p> : null}
        </div>
        <p
          className={cn(
            "text-right font-semibold",
            paper ? "max-w-[8.5rem] text-[10px] leading-tight" : "max-w-[14rem] text-sm",
            standing.tone === "over" ? "text-red-700" : "text-emerald-800"
          )}
        >
          {standing.label}
        </p>
      </header>

      <div className={cn("grid grid-cols-2", paper ? "items-start" : "items-stretch")}>
        <div
          {...(paper ? { "data-pdf-keep": "", "data-pdf-repeat": "" } : {})}
          className={cn("border-b border-r border-slate-300 bg-slate-50 text-center font-semibold", paper ? "px-2 py-0.5" : "px-4 py-2 text-sm")}
        >
          Budget
        </div>
        <div
          {...(paper ? { "data-pdf-keep": "", "data-pdf-repeat": "" } : {})}
          className={cn("border-b border-slate-300 bg-slate-50 text-center font-semibold", paper ? "px-2 py-0.5" : "px-4 py-2 text-sm")}
        >
          Actual
        </div>

        <section className={cn("min-w-0 border-b border-r border-slate-300", pad)}>
          <div className={cn("flex items-baseline justify-between gap-2", paper ? "mb-0.5" : "mb-2")}>
            <h3 {...(paper ? { "data-pdf-keep": "", "data-pdf-head": "" } : {})} className={kicker}>
              Income
            </h3>
            {!paper && saveState !== "idle" && (
              <span className="text-[11px] text-slate-500">
                {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Could not save"}
              </span>
            )}
          </div>
          <BudgetLines
            paper={paper}
            lines={incomeLines}
            currency={currency}
            loaded={loaded}
            invalid={incomeInvalid}
            scope="income"
            amountOnly
            emptyText="No income lines yet."
            invalidText="Enter a value with up to 2 decimals."
            hint="Add a heading, then a line with a description and a value. Tab from the value to add the next line."
            onChange={onIncomeChange}
            onAdd={onIncomeAdd}
            onAddSubline={onIncomeAddSubline}
            onTabPast={onIncomeTabPast}
            onRemove={onIncomeRemove}
            closed={incomeClosed}
            onClosed={onIncomeClosed}
          />
          <div className={cn("border-t border-slate-200", paper ? "mt-1 pt-0.5" : "mt-3 pt-2")}>
            <MoneyLine label="Income" amount={projectedIncome} currency={currency} strong dense={paper} />
          </div>
        </section>

        <section className={cn("min-w-0 border-b border-slate-300", pad)}>
          <h3 {...(paper ? { "data-pdf-keep": "", "data-pdf-head": "" } : {})} className={kicker}>
            Project scope
          </h3>
          <InvoiceList
            invoices={invoices}
            currency={currency}
            interactive={!paper}
            dense={paper}
            open={invoicesOpen}
            onOpen={onInvoicesOpen}
          />
          <div className={cn("border-t border-slate-200", paper ? "mt-1 pt-0.5" : "mt-3 pt-2")}>
            <MoneyLine label="Invoiced" amount={actualIncome} currency={currency} strong dense={paper} />
          </div>
        </section>

        <section className={cn("min-w-0 border-b border-r border-slate-300", pad)}>
          <div className={cn("flex items-baseline justify-between gap-2", paper ? "mb-0.5" : "mb-2")}>
            <h3 {...(paper ? { "data-pdf-keep": "", "data-pdf-head": "" } : {})} className={kicker}>
              Project costing
            </h3>
            {!paper && (
              <span className="text-[11px] text-slate-500">
                {saveState === "saving"
                  ? "Saving…"
                  : saveState === "saved"
                    ? "Saved"
                    : saveState === "error"
                      ? "Could not save"
                      : "Qty × value"}
              </span>
            )}
          </div>
          <BudgetLines
            paper={paper}
            lines={lines}
            currency={currency}
            loaded={loaded}
            invalid={invalid}
            scope="cost"
            emptyText="No budget lines yet."
            invalidText="Enter a quantity and a value with up to 2 decimals."
            hint="Add a heading, then its lines. Tab from the value to add the next line."
            onChange={onChange}
            onAdd={onAdd}
            onAddSubline={onAddSubline}
            onTabPast={onTabPast}
            onRemove={onRemove}
            closed={budgetClosed}
            onClosed={onBudgetClosed}
          />
        </section>

        <section className={cn("min-w-0 border-b border-slate-300", pad)}>
          <h3 {...(paper ? { "data-pdf-keep": "", "data-pdf-head": "" } : {})} className={kicker}>
            Project costing
          </h3>
          <CapturedGroups
            groups={groups}
            currency={currency}
            interactive={!paper}
            dense={paper}
            closed={capturedClosed}
            onToggle={onCapturedToggle}
          />
        </section>

        <section className={cn("min-w-0 border-r border-slate-300", pad)}>
          <h3 {...(paper ? { "data-pdf-keep": "", "data-pdf-head": "" } : {})} className={kicker}>
            Totals
          </h3>
          <dl className={paper ? "mt-0.5 space-y-px" : "mt-3 space-y-1.5"}>
            <TotalRow label="Projected Income" amount={projectedIncome} currency={currency} dense={paper} />
            <TotalRow label="Projected Cost" amount={projectedCost} currency={currency} dense={paper} />
            <TotalRow label="Projected Profit" amount={projectedProfit} currency={currency} profit dense={paper} />
          </dl>
        </section>

        <section className={cn("min-w-0", pad)}>
          <h3 {...(paper ? { "data-pdf-keep": "", "data-pdf-head": "" } : {})} className={kicker}>
            Totals
          </h3>
          <dl className={paper ? "mt-0.5 space-y-px" : "mt-3 space-y-1.5"}>
            <TotalRow label="Actual Income" amount={actualIncome} currency={currency} dense={paper} />
            <TotalRow label="Actual Expenses" amount={actualExpenses} currency={currency} dense={paper} />
            <TotalRow label="Actual Profit" amount={actualProfit} currency={currency} profit dense={paper} />
          </dl>
          <p className={cn("text-slate-500", paper ? "mt-1 text-[8px] leading-tight" : "mt-3 text-[11px]")}>
            Expenses, traveling, and wages
            {groups.some((group) => group.key === "credits") ? ", less payments on an expense ledger" : ""}.
          </p>
        </section>
      </div>
    </article>
  );
}

const fieldClass =
  "h-8 w-full min-w-0 rounded border border-slate-300 bg-white px-2 text-[13px] font-normal text-slate-900 outline-none focus:border-slate-900";

function PaperBudgetLine({
  line,
  currency,
  dense,
  amountOnly,
}: {
  line: DraftLine;
  currency: string;
  dense?: boolean;
  amountOnly?: boolean;
}) {
  const total = lineAmount(line);
  return (
    <MoneyLine
      label={line.description.trim() || "—"}
      detail={amountOnly ? undefined : `${line.quantity || "0"} × ${line.value || "0"}`}
      amount={total ?? 0}
      currency={currency}
      dense={dense}
    />
  );
}

function BudgetLineEditor({
  line,
  currency,
  scope,
  amountOnly,
  onChange,
  onRemove,
  onTabPast,
}: {
  line: DraftLine;
  currency: string;
  scope: LineScope;
  amountOnly?: boolean;
  onChange: (key: string, patch: Partial<DraftLine>) => void;
  onRemove: (key: string) => void;
  onTabPast: () => void;
}) {
  const total = lineAmount(line);
  const totalText = total == null ? "—" : formatMoney(total, currency);
  const descAttr = scope === "income" ? { "data-income-desc": line.key } : { "data-budget-desc": line.key };
  const onValueKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      onTabPast();
    }
  };
  return (
    <li className="space-y-1 py-2">
      <div className="flex items-center gap-2">
        <input
          aria-label="Description"
          {...descAttr}
          className={fieldClass}
          value={line.description}
          maxLength={240}
          placeholder="Description"
          onChange={(e) => onChange(line.key, { description: e.target.value })}
        />
        <button
          type="button"
          tabIndex={-1}
          className="shrink-0 text-[11px] text-slate-500 hover:text-red-700"
          onClick={() => onRemove(line.key)}
        >
          Remove
        </button>
      </div>
      {amountOnly ? (
        <input
          aria-label="Value"
          placeholder="Value"
          inputMode="decimal"
          className={cn(fieldClass, "text-right", parseAmount(line.value) == null && "border-red-500")}
          value={line.value}
          onChange={(e) => onChange(line.key, { value: e.target.value })}
          onKeyDown={onValueKeyDown}
        />
      ) : (
        <div className="grid grid-cols-[4.25rem_minmax(0,1fr)_auto] items-center gap-2">
          <input
            aria-label="Quantity"
            placeholder="Qty"
            inputMode="decimal"
            className={cn(fieldClass, "text-right", parseAmount(line.quantity) == null && "border-red-500")}
            value={line.quantity}
            onChange={(e) => onChange(line.key, { quantity: e.target.value })}
          />
          <input
            aria-label="Value"
            placeholder="Value"
            inputMode="decimal"
            className={cn(fieldClass, "text-right", parseAmount(line.value) == null && "border-red-500")}
            value={line.value}
            onChange={(e) => onChange(line.key, { value: e.target.value })}
            onKeyDown={onValueKeyDown}
          />
          <span className="text-right text-[13px] font-normal tabular-nums text-slate-900">{totalText}</span>
        </div>
      )}
    </li>
  );
}

function BudgetLines({
  paper,
  lines,
  currency,
  loaded,
  invalid,
  scope,
  amountOnly = false,
  emptyText,
  invalidText,
  hint,
  onChange,
  onAdd,
  onAddSubline,
  onTabPast,
  onRemove,
  closed,
  onClosed,
}: {
  paper: boolean;
  lines: DraftLine[];
  currency: string;
  loaded: boolean;
  invalid: boolean;
  scope: LineScope;
  amountOnly?: boolean;
  emptyText: string;
  invalidText: string;
  hint: string;
  onChange: (key: string, patch: Partial<DraftLine>) => void;
  onAdd: () => void;
  onAddSubline: (headingKey: string) => void;
  onTabPast: (lineKey: string) => void;
  onRemove: (key: string) => void;
  closed: Record<string, boolean>;
  onClosed: (key: string, closed: boolean) => void;
}) {
  const blocks = budgetBlocks(lines);

  function openHeading(key: string) {
    onClosed(key, false);
  }

  return (
    <>
      {lines.length === 0 ? (
        <p className="py-2 text-sm text-slate-500">{loaded || paper ? emptyText : "Loading budget…"}</p>
      ) : (
        <div className={paper ? "space-y-0.5" : "space-y-3"}>
          {blocks.map((block) => {
            if (block.kind === "line") {
              if (paper) {
                return (
                  <PaperBudgetLine key={block.line.key} line={block.line} currency={currency} dense amountOnly={amountOnly} />
                );
              }
              return (
                <ul key={block.line.key} className="divide-y divide-slate-100">
                  <BudgetLineEditor
                    line={block.line}
                    currency={currency}
                    scope={scope}
                    amountOnly={amountOnly}
                    onChange={onChange}
                    onRemove={onRemove}
                    onTabPast={() => onTabPast(block.line.key)}
                  />
                </ul>
              );
            }
            const heading = block.heading;
            const open = !closed[heading.key];
            if (paper) {
              return (
                <div key={heading.key}>
                  <MoneyLine
                    label={heading.description.trim() || "Heading"}
                    amount={block.total}
                    currency={currency}
                    strong
                    dense
                  />
                  {open && block.lines.length > 0 && (
                    <div className="border-l border-slate-200 pl-2">
                      {block.lines.map((line) => (
                        <PaperBudgetLine key={line.key} line={line} currency={currency} dense amountOnly={amountOnly} />
                      ))}
                    </div>
                  )}
                </div>
              );
            }
            return (
              <div key={heading.key}>
                <div className="flex items-center gap-1 py-1">
                  <button
                    type="button"
                    className="shrink-0 rounded p-0.5 text-slate-500 hover:text-slate-900"
                    aria-expanded={open}
                    aria-label={open ? "Collapse heading" : "Expand heading"}
                    onClick={() => onClosed(heading.key, open)}
                  >
                    <ChevronRight className={cn("h-3.5 w-3.5", open && "rotate-90")} />
                  </button>
                  <input
                    aria-label="Heading"
                    {...(scope === "income"
                      ? { "data-income-heading": heading.key }
                      : { "data-budget-heading": heading.key })}
                    className={cn(fieldClass, "font-semibold")}
                    value={heading.description}
                    maxLength={80}
                    placeholder="Heading"
                    onChange={(e) => onChange(heading.key, { description: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key !== "Tab" || e.shiftKey) return;
                      const first = block.lines[0];
                      if (open && first) return;
                      e.preventDefault();
                      openHeading(heading.key);
                      if (first) focusBudgetField(first.key, "desc", scope);
                      else onAddSubline(heading.key);
                    }}
                  />
                  <span className="shrink-0 text-right text-[13px] font-semibold tabular-nums">
                    {formatMoney(block.total, currency)}
                  </span>
                  <button
                    type="button"
                    tabIndex={-1}
                    className="shrink-0 text-[11px] text-slate-500 hover:text-red-700"
                    onClick={() => onRemove(heading.key)}
                  >
                    Remove
                  </button>
                </div>
                {open && (
                  <div className="ml-5 mt-0.5 border-l border-slate-200 pl-3">
                    <ul className="divide-y divide-slate-100">
                      {block.lines.map((line) => (
                        <BudgetLineEditor
                          key={line.key}
                          line={line}
                          currency={currency}
                          scope={scope}
                          amountOnly={amountOnly}
                          onChange={onChange}
                          onRemove={onRemove}
                          onTabPast={() => onTabPast(line.key)}
                        />
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="mt-1 text-[11px] text-slate-500 hover:text-slate-900"
                      disabled={lines.length >= 200}
                      onClick={() => {
                        openHeading(heading.key);
                        onAddSubline(heading.key);
                      }}
                    >
                      New subline
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!paper && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onAdd} disabled={!loaded || lines.length >= 199}>
            Add line
          </Button>
          {invalid && <p className="text-xs text-red-700">{invalidText}</p>}
          {lines.length >= 200 && <p className="text-xs text-slate-500">200 lines is the limit.</p>}
          <p className="text-xs text-slate-500">{hint}</p>
        </div>
      )}
    </>
  );
}

function TotalRow({
  label,
  amount,
  currency,
  profit,
  dense,
}: {
  label: string;
  amount: number;
  currency: string;
  profit?: boolean;
  dense?: boolean;
}) {
  return (
    <div
      {...(dense ? { "data-pdf-keep": "" } : {})}
      className={cn(
        "flex items-baseline justify-between gap-2",
        profit && (dense ? "border-t border-slate-300 pt-px" : "border-t border-slate-300 pt-1.5")
      )}
    >
      <dt className={cn(profit ? "font-semibold" : "text-slate-600")}>{label}</dt>
      <dd
        className={cn(
          "tabular-nums",
          profit ? (dense ? "font-semibold" : "text-base font-semibold") : "font-medium",
          amount < 0 && "text-red-700"
        )}
      >
        {formatMoney(amount, currency)}
      </dd>
    </div>
  );
}

function paperLetterhead(issuer: PracticeIssuer | null | undefined, logoUrl: string | null) {
  const title = (issuer?.name || issuer?.trading_name || "").trim();
  const lines: string[] = [];
  for (const part of [issuer?.address_line1, issuer?.address_line2]) {
    if (part && part.trim()) lines.push(part.trim());
  }
  const city = [issuer?.city, issuer?.postal_code].filter((part) => part && part.trim()).join(" ");
  if (city) lines.push(city);
  if (issuer?.country && issuer.country.trim()) lines.push(issuer.country.trim());
  const contact = [issuer?.phone, issuer?.email].filter((part) => part && part.trim()).join(" · ");
  if (contact) lines.push(contact);
  if (issuer?.business_registration_number?.trim()) {
    lines.push(`Reg. no: ${issuer.business_registration_number.trim()}`);
  }
  if (issuer?.vat_number?.trim()) lines.push(`VAT no: ${issuer.vat_number.trim()}`);
  else if (issuer?.tax_number?.trim()) lines.push(`Tax ref: ${issuer.tax_number.trim()}`);
  if (!title && lines.length === 0 && !logoUrl) return null;
  return { title, lines, logoUrl };
}

export function BudgetVsActual({
  projectId,
  data,
  currency,
  paperRef,
  logoUrl,
  issuer,
}: {
  projectId: number;
  data: ProjectStatement;
  currency: string;
  paperRef: RefObject<HTMLDivElement>;
  logoUrl?: string | null;
  issuer?: PracticeIssuer | null;
}) {
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [incomeLines, setIncomeLines] = useState<DraftLine[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [incomeSource, setIncomeSource] = useState<"quotes" | "manual" | "lines">("quotes");
  const [quotedAmount, setQuotedAmount] = useState("");
  const [invoicesOpen, setInvoicesOpen] = useState(true);
  const [capturedClosed, setCapturedClosed] = useState<Record<string, boolean>>({});
  const [budgetClosed, setBudgetClosed] = useState<Record<string, boolean>>({});
  const [incomeClosed, setIncomeClosed] = useState<Record<string, boolean>>({});
  const [expenseLedgerIds, setExpenseLedgerIds] = useState<Set<number>>(new Set());
  const [ledgerNames, setLedgerNames] = useState<Map<number, string>>(new Map());
  const hydrated = useRef(false);
  const loadingRef = useRef(false);
  const linesRef = useRef(lines);
  const incomeLinesRef = useRef(incomeLines);
  const incomeSourceRef = useRef(incomeSource);
  const quotedRef = useRef(quotedAmount);
  const quotedWasNull = useRef(true);
  const incomeDirtyRef = useRef(false);
  const storedIncomeRef = useRef<DraftLine[]>([]);
  const dataRef = useRef(data);
  const focusKey = useRef<LineFocus | null>(null);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  linesRef.current = lines;
  incomeLinesRef.current = incomeLines;
  incomeSourceRef.current = incomeSource;
  quotedRef.current = quotedAmount;
  dataRef.current = data;

  useEffect(() => {
    let cancel = false;
    const id = projectId;
    hydrated.current = false;
    loadingRef.current = true;
    setLoaded(false);
    setLoadError(null);
    setLines([]);
    setIncomeLines([]);
    setIncomeSource("quotes");
    setQuotedAmount("");
    setSaveState("idle");
    setInvoicesOpen(true);
    setCapturedClosed({});
    setBudgetClosed({});
    setIncomeClosed({});
    Promise.all([
      practiceApi.projects.budget(projectId),
      practiceApi.ledgers.list("expense", true).catch(() => [] as PracticeLedger[]),
    ])
      .then(([budget, ledgers]) => {
        if (cancel) return;
        const source = incomeSourceOf(budget.income_source);
        const cost = withHeadings(
          budget.lines.filter((line) => (line.section || "cost") !== "income").map(draftFrom)
        );
        const storedIncome = withHeadings(budget.lines.filter((line) => line.section === "income").map(draftFrom));
        storedIncomeRef.current = storedIncome;
        incomeDirtyRef.current = false;
        quotedWasNull.current = budget.quoted_amount == null || budget.quoted_amount === "";
        setLines(cost);
        setIncomeSource(source);
        setQuotedAmount(
          budget.quoted_amount == null || budget.quoted_amount === "" ? "" : plainNumber(budget.quoted_amount)
        );
        setIncomeLines(
          storedIncome.length > 0 || source === "lines"
            ? storedIncome
            : seedIncome(source, budget.quoted_amount, dataRef.current.quotes)
        );
        setExpenseLedgerIds(new Set(ledgers.map((row) => row.id)));
        setLedgerNames(new Map(ledgers.map((row) => [row.id, row.name])));
        loadingRef.current = false;
        setLoaded(true);
      })
      .catch((e: unknown) => {
        if (cancel) return;
        loadingRef.current = false;
        setLoadError(e instanceof Error ? e.message : "Could not load the budget");
      });
    return () => {
      cancel = true;
      if (!hydrated.current) return;
      if (draftInvalid(linesRef.current) || draftInvalid(incomeLinesRef.current)) return;
      queueSave(id);
    };
  }, [projectId]);

  useEffect(() => {
    if (!loaded || loadingRef.current) return;
    if (!hydrated.current) {
      hydrated.current = true;
      return;
    }
    if (draftInvalid(lines) || draftInvalid(incomeLines)) return;
    const handle = window.setTimeout(() => {
      queueSave(projectId);
    }, 400);
    return () => window.clearTimeout(handle);
  }, [lines, incomeLines, loaded, projectId]);

  useEffect(() => {
    const target = focusKey.current;
    if (!target) return;
    focusKey.current = null;
    focusBudgetField(target.key, target.field, target.scope);
  }, [lines, incomeLines]);

  function queueSave(id: number) {
    const costRows = linesRef.current;
    const dirty = incomeDirtyRef.current;
    const incomeRows = dirty ? incomeLinesRef.current : storedIncomeRef.current;
    if (draftInvalid(costRows) || draftInvalid(incomeRows)) return;
    const quotedBlank = quotedRef.current.trim() === "";
    const amount = quotedWasNull.current && quotedBlank ? null : parseAmount(quotedRef.current);
    if (amount == null && !(quotedWasNull.current && quotedBlank)) return;
    const source = dirty ? "lines" : incomeSourceRef.current;
    const payload = [
      ...costRows.map((line) => linePayload(line, "cost")),
      ...incomeRows.map((line) => linePayload(line, "income")),
    ];
    saveChain.current = saveChain.current
      .catch(() => undefined)
      .then(async () => {
        setSaveState("saving");
        try {
          await practiceApi.projects.saveBudget(id, {
            lines: payload,
            income_source: source,
            quoted_amount: amount,
          });
          if (incomeDirtyRef.current) storedIncomeRef.current = incomeLinesRef.current.map((line) => ({ ...line }));
          setSaveState("saved");
        } catch {
          setSaveState("error");
        }
      });
  }

  function onChange(key: string, patch: Partial<DraftLine>) {
    setLines((current) => changeLine(current, key, patch));
  }

  function onIncomeChange(key: string, patch: Partial<DraftLine>) {
    incomeDirtyRef.current = true;
    setIncomeLines((current) => changeLine(current, key, patch));
  }

  function onAdd() {
    setLines((current) => {
      const result = addHeadingLine(current, loaded, "cost");
      if (!result) return current;
      focusKey.current = result.focus;
      return result.lines;
    });
  }

  function onIncomeAdd() {
    setIncomeLines((current) => {
      const result = addHeadingLine(current, loaded, "income");
      if (!result) return current;
      incomeDirtyRef.current = true;
      focusKey.current = result.focus;
      return result.lines;
    });
  }

  function onAddSubline(headingKey: string) {
    setLines((current) => {
      const result = addChildLine(current, headingKey, "cost");
      if (!result) return current;
      focusKey.current = result.focus;
      return result.lines;
    });
  }

  function onIncomeAddSubline(headingKey: string) {
    setIncomeLines((current) => {
      const result = addChildLine(current, headingKey, "income");
      if (!result) return current;
      incomeDirtyRef.current = true;
      focusKey.current = result.focus;
      return result.lines;
    });
  }

  function onTabPast(lineKey: string) {
    const result = tabPastLine(linesRef.current, lineKey, "cost");
    if (!result) return;
    if (result.kind === "focus") {
      focusBudgetField(result.key, "desc", "cost");
      return;
    }
    focusKey.current = result.focus;
    setLines(result.lines);
  }

  function onIncomeTabPast(lineKey: string) {
    const result = tabPastLine(incomeLinesRef.current, lineKey, "income");
    if (!result) return;
    if (result.kind === "focus") {
      focusBudgetField(result.key, "desc", "income");
      return;
    }
    incomeDirtyRef.current = true;
    focusKey.current = result.focus;
    setIncomeLines(result.lines);
  }

  function onRemove(key: string) {
    const next = removeLine(linesRef.current, key);
    if (next === "missing" || next === "cancel") return;
    setLines(next);
  }

  function onIncomeRemove(key: string) {
    const next = removeLine(incomeLinesRef.current, key);
    if (next === "missing" || next === "cancel") return;
    incomeDirtyRef.current = true;
    setIncomeLines(next);
  }

  const groups = actualGroups(data, expenseLedgerIds, ledgerNames);
  const quoteTotal = roundMoney((data.quotes || []).reduce((sum, row) => sum + moneyNumber(row.amount), 0));
  const lineIncome = roundMoney(
    incomeLines.reduce((sum, line) => {
      if (line.heading) return sum;
      return sum + (lineAmount(line) ?? 0);
    }, 0)
  );
  const projectedIncome = loaded
    ? lineIncome
    : incomeSource === "manual"
      ? roundMoney(parseAmount(quotedAmount) ?? 0)
      : quoteTotal;
  const actualIncome = roundMoney(
    (data.invoices || [])
      .filter((row) => row.status !== "void")
      .reduce((sum, row) => sum + moneyNumber(row.amount), 0)
  );
  const projectedCost = roundMoney(
    lines.reduce((sum, line) => {
      if (line.heading) return sum;
      return sum + (lineAmount(line) ?? 0);
    }, 0)
  );
  const actualExpenses = roundMoney(groups.reduce((sum, group) => sum + group.total, 0));
  const sheetProps = {
    data,
    currency,
    lines,
    incomeLines,
    groups,
    projectedIncome,
    projectedCost,
    actualIncome,
    actualExpenses,
    loaded,
    saveState,
    onIncomeChange,
    onIncomeAdd,
    onIncomeAddSubline,
    onIncomeTabPast,
    onIncomeRemove,
    incomeClosed,
    onIncomeClosed: (key: string, closed: boolean) =>
      setIncomeClosed((current) => ({ ...current, [key]: closed })),
    onChange,
    onAdd,
    onAddSubline,
    onTabPast,
    onRemove,
    invoicesOpen,
    onInvoicesOpen: setInvoicesOpen,
    capturedClosed,
    onCapturedToggle: (key: string) =>
      setCapturedClosed((current) => ({ ...current, [key]: !current[key] })),
    budgetClosed,
    onBudgetClosed: (key: string, closed: boolean) =>
      setBudgetClosed((current) => ({ ...current, [key]: closed })),
  };
  const letterhead = paperLetterhead(issuer, logoUrl || null);

  return (
    <div className="space-y-3">
      {loadError && <p className="text-sm text-red-700">{loadError}</p>}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <BudgetSheet mode="screen" letterhead={null} {...sheetProps} />
      </div>
      <div className="pointer-events-none fixed left-[-14000px] top-0 z-[-1]" aria-hidden>
        <div ref={paperRef} className="bg-white text-slate-900" style={{ width: 794 }}>
          <BudgetSheet mode="paper" letterhead={letterhead} {...sheetProps} />
        </div>
      </div>
    </div>
  );
}
