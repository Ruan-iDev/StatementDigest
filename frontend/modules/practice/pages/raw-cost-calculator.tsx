"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ChevronRight } from "lucide-react";
import { cn, formatMoney } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { practiceApi } from "@/modules/practice/lib/api";
import { moneyNumber, type PracticeIssuer, type ProjectRawCostLine } from "@/modules/practice/lib/types";

type DraftLine = {
  key: string;
  description: string;
  supplier: string;
  quantity: string;
  markup: string;
  group: string;
  heading: boolean;
};

type ShareLine = {
  key: string;
  description: string;
  percent: string;
};

type Money = { cost: number; total: number; profit: number };

type SheetMode = "screen" | "paper";

type RawBlock =
  | { kind: "line"; line: DraftLine; money: Money }
  | { kind: "heading"; heading: DraftLine; lines: DraftLine[]; money: Money };

const UNNAMED_GROUP = "\u200b";
const ZERO: Money = { cost: 0, total: 0, profit: 0 };

function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function plainNumber(value: string | number): string {
  return String(roundMoney(moneyNumber(value)));
}

function parseAmount(raw: string): number | null {
  const t = raw.trim().replace(/\s/g, "").replace(/,/g, "").replace(/%$/, "");
  if (t === "") return 0;
  if (!/^\d*\.?\d{0,2}$/.test(t) || t === ".") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function lineMoney(line: DraftLine): Money | null {
  const supplier = parseAmount(line.supplier);
  const quantity = parseAmount(line.quantity);
  const markup = parseAmount(line.markup);
  if (supplier == null || quantity == null || markup == null) return null;
  const cost = roundMoney(supplier * quantity);
  const total = roundMoney(cost * (1 + markup / 100));
  return { cost, total, profit: roundMoney(total - cost) };
}

function shareAmount(materialsCost: number, percent: string): number | null {
  const rate = parseAmount(percent);
  if (rate == null) return null;
  return roundMoney((materialsCost * rate) / 100);
}

function addMoney(left: Money, right: Money): Money {
  return {
    cost: roundMoney(left.cost + right.cost),
    total: roundMoney(left.total + right.total),
    profit: roundMoney(left.profit + right.profit),
  };
}

function draftInvalid(rows: DraftLine[]): boolean {
  return rows.some((line) => !line.heading && lineMoney(line) == null);
}

function sharesInvalid(rows: ShareLine[]): boolean {
  return rows.some((line) => shareAmount(0, line.percent) == null);
}

function draftFrom(line: ProjectRawCostLine): DraftLine {
  return {
    key: `saved-${line.id}`,
    description: line.description,
    supplier: plainNumber(line.supplier_cost),
    quantity: plainNumber(line.quantity),
    markup: plainNumber(line.markup_percent),
    group: (line.group_label || "").trim(),
    heading: Boolean(line.is_heading),
  };
}

function blankLine(key: string, group = ""): DraftLine {
  return { key, description: "", supplier: "", quantity: "1", markup: "", group, heading: false };
}

function blankHeading(key: string): DraftLine {
  return { key, description: "", supplier: "0", quantity: "0", markup: "0", group: "", heading: true };
}

function shareFrom(line: ProjectRawCostLine): ShareLine {
  return {
    key: `saved-${line.id}`,
    description: line.description,
    percent: plainNumber(line.markup_percent),
  };
}

function blankShare(key: string): ShareLine {
  return { key, description: "", percent: "" };
}

function groupKey(label: string): string {
  return label.trim().toLowerCase();
}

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

function rawBlocks(lines: DraftLine[]): RawBlock[] {
  const blocks: RawBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.heading) {
      blocks.push({ kind: "line", line, money: lineMoney(line) ?? ZERO });
      index += 1;
      continue;
    }
    const end = headingEnd(lines, index);
    const members = lines.slice(index + 1, end);
    const money = members.reduce((sum, item) => addMoney(sum, lineMoney(item) ?? ZERO), ZERO);
    blocks.push({ kind: "heading", heading: line, lines: members, money });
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
    next[index] = { ...line, description: patch.description, group: "", heading: true };
    for (let i = index + 1; i < end; i += 1) {
      next[i] = { ...next[i], group: name || UNNAMED_GROUP };
    }
    return next;
  }
  if (line.heading) {
    return current.map((item) => (item.key === key ? { ...item, ...patch, group: "", heading: true } : item));
  }
  return current.map((item) => (item.key === key ? { ...item, ...patch, heading: false } : item));
}

let draftSeq = 0;
function draftKey(prefix: string): string {
  draftSeq += 1;
  return `${prefix}-${Date.now()}-${draftSeq}`;
}

function addHeadingLine(current: DraftLine[], loaded: boolean, used: number): { lines: DraftLine[]; focus: string } | null {
  if (!loaded || used >= 199) return null;
  const headingKey = draftKey("raw-head");
  const lineKey = draftKey("raw-new");
  return {
    lines: [...current, blankHeading(headingKey), blankLine(lineKey, UNNAMED_GROUP)],
    focus: headingKey,
  };
}

function addChildLine(current: DraftLine[], headingKey: string, used: number): { lines: DraftLine[]; focus: string } | null {
  if (used >= 200) return null;
  const index = current.findIndex((line) => line.key === headingKey && line.heading);
  if (index < 0) return null;
  const heading = current[index];
  const created = blankLine(draftKey("raw-new"), heading.description.trim() || UNNAMED_GROUP);
  const end = headingEnd(current, index);
  return {
    lines: [...current.slice(0, end), created, ...current.slice(end)],
    focus: created.key,
  };
}

function tabPastLine(current: DraftLine[], lineKey: string, used: number): { kind: "focus"; key: string } | { kind: "insert"; lines: DraftLine[]; focus: string } | null {
  const index = current.findIndex((line) => line.key === lineKey);
  if (index < 0) return null;
  const next = current[index + 1];
  const headingIndex = (() => {
    const line = current[index];
    if (!line || line.heading) return -1;
    for (let i = index - 1; i >= 0; i -= 1) {
      if (!current[i].heading) continue;
      return childOf(current[i], line) ? i : -1;
    }
    return -1;
  })();
  if (headingIndex >= 0) {
    const heading = current[headingIndex];
    if (next && childOf(heading, next)) return { kind: "focus", key: next.key };
    if (used >= 200) return null;
    const created = blankLine(draftKey("raw-new"), heading.description.trim() || UNNAMED_GROUP);
    const end = headingEnd(current, headingIndex);
    return {
      kind: "insert",
      lines: [...current.slice(0, end), created, ...current.slice(end)],
      focus: created.key,
    };
  }
  if (next && !next.heading && next.group.trim() === "") return { kind: "focus", key: next.key };
  return null;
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
      children.some((child) => {
        const money = lineMoney(child);
        return child.description.trim() !== "" || (money != null && (money.cost !== 0 || money.total !== 0));
      });
    if (filled && !window.confirm("Remove this heading and its lines?")) return "cancel";
    return [...current.slice(0, index), ...current.slice(end)];
  }
  return current.filter((item) => item.key !== key);
}

function linePayload(line: DraftLine) {
  if (line.heading) {
    return {
      description: line.description.trim().slice(0, 80),
      supplier_cost: 0,
      quantity: 0,
      markup_percent: 0,
      group_label: null,
      is_heading: true,
      section: "materials" as const,
    };
  }
  const group = line.group.trim();
  return {
    description: line.description.trim(),
    supplier_cost: parseAmount(line.supplier) ?? 0,
    quantity: parseAmount(line.quantity) ?? 0,
    markup_percent: parseAmount(line.markup) ?? 0,
    group_label: group || null,
    is_heading: false,
    section: "materials" as const,
  };
}

function sharePayload(line: ShareLine) {
  return {
    description: line.description.trim(),
    supplier_cost: 0,
    quantity: 0,
    markup_percent: parseAmount(line.percent) ?? 0,
    group_label: null,
    is_heading: false,
    section: "share" as const,
  };
}

function addShareLine(current: ShareLine[], loaded: boolean, used: number): { lines: ShareLine[]; focus: string } | null {
  if (!loaded || used >= 200) return null;
  const created = blankShare(draftKey("raw-share"));
  return { lines: [...current, created], focus: created.key };
}

function tabPastShare(
  current: ShareLine[],
  lineKey: string,
  used: number,
): { kind: "focus"; key: string } | { kind: "insert"; lines: ShareLine[]; focus: string } | null {
  const index = current.findIndex((line) => line.key === lineKey);
  if (index < 0) return null;
  const next = current[index + 1];
  if (next) return { kind: "focus", key: next.key };
  if (used >= 200) return null;
  const created = blankShare(draftKey("raw-share"));
  return { kind: "insert", lines: [...current, created], focus: created.key };
}

function focusRawField(key: string, field: "heading" | "desc" | "share") {
  const attr = field === "heading" ? "data-raw-heading" : field === "share" ? "data-raw-share" : "data-raw-desc";
  window.setTimeout(() => {
    document.querySelector<HTMLInputElement>(`[${attr}="${CSS.escape(key)}"]`)?.focus();
  }, 0);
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

const fieldClass =
  "h-8 w-full min-w-0 rounded border border-slate-300 bg-white px-2 text-[13px] font-normal text-slate-900 outline-none focus:border-slate-900";

function moneyText(amount: number, currency: string): string {
  return formatMoney(amount, currency);
}

function shareMoney(materialsCost: number, line: ShareLine): Money {
  const amount = shareAmount(materialsCost, line.percent) ?? 0;
  return { cost: 0, total: amount, profit: amount };
}

function moneyTone(paper: boolean) {
  return {
    cost: cn("text-right tabular-nums font-semibold text-slate-900", paper ? "text-[9px]" : "text-[13px]"),
    line: cn("text-right tabular-nums font-semibold text-slate-900", paper ? "text-[10px]" : "text-[14px]"),
    profit: cn("text-right tabular-nums font-normal text-slate-400", paper ? "text-[7px]" : "text-[11px]"),
  };
}

function SheetCols() {
  return (
    <colgroup>
      <col style={{ width: "28%" }} />
      <col style={{ width: "14%" }} />
      <col style={{ width: "8%" }} />
      <col style={{ width: "14%" }} />
      <col style={{ width: "10%" }} />
      <col style={{ width: "13%" }} />
      <col style={{ width: "13%" }} />
    </colgroup>
  );
}

function columnHeadClass(label: string, paper: boolean): string {
  const size = paper ? "text-[8px]" : "text-[11px] uppercase tracking-wide";
  if (label === "Profit") return cn(size, "text-right font-normal text-slate-400", paper ? "text-[7px]" : "text-[10px]");
  if (label === "Total cost" || label === "Line total") return cn(size, "text-right font-semibold text-slate-900");
  if (label === "Description") return cn(size, "text-left font-semibold");
  return cn(size, "text-right font-medium text-slate-500");
}

function SheetHead({ paper, cell, repeat }: { paper: boolean; cell: string; repeat?: boolean }) {
  return (
    <tr {...(paper && repeat ? { "data-pdf-repeat": "" } : {})} className="bg-slate-50">
      {["Description", "Supplier cost", "Qty", "Total cost", "Markup", "Line total", "Profit"].map((label) => (
        <th key={label} className={cn(cell, columnHeadClass(label, paper))}>
          {label}
        </th>
      ))}
    </tr>
  );
}

function TotalRow({
  label,
  money,
  currency,
  paper,
  cell,
  strong,
}: {
  label: string;
  money: Money;
  currency: string;
  paper: boolean;
  cell: string;
  strong?: boolean;
}) {
  const tone = moneyTone(paper);
  const rule = strong ? "border-t-2 border-slate-900" : "";
  return (
    <tr {...(paper ? { "data-pdf-head": "" } : {})} className={cn(strong ? "bg-white" : "bg-slate-50")}>
      <td className={cn(cell, rule, "font-semibold")}>{label}</td>
      <td className={cn(cell, rule)} />
      <td className={cn(cell, rule)} />
      <td className={cn(cell, rule, tone.cost)}>{moneyText(money.cost, currency)}</td>
      <td className={cn(cell, rule)} />
      <td className={cn(cell, rule, tone.line)}>{moneyText(money.total, currency)}</td>
      <td className={cn(cell, rule, tone.profit)}>{moneyText(money.profit, currency)}</td>
    </tr>
  );
}

function RawCostSheet({
  mode,
  projectName,
  projectReference,
  clientName,
  currency,
  lines,
  shares,
  loaded,
  saveState,
  closed,
  onClosed,
  onChange,
  onAdd,
  onAddSubline,
  onTabPast,
  onRemove,
  onChangeShare,
  onAddShare,
  onTabShare,
  onRemoveShare,
  letterhead,
}: {
  mode: SheetMode;
  projectName: string;
  projectReference: string | null;
  clientName: string | null;
  currency: string;
  lines: DraftLine[];
  shares: ShareLine[];
  loaded: boolean;
  saveState: "idle" | "saving" | "saved" | "error";
  closed: Record<string, boolean>;
  onClosed: (key: string, closed: boolean) => void;
  onChange: (key: string, patch: Partial<DraftLine>) => void;
  onAdd: () => void;
  onAddSubline: (headingKey: string) => void;
  onTabPast: (lineKey: string) => boolean;
  onRemove: (key: string) => void;
  onChangeShare: (key: string, patch: Partial<ShareLine>) => void;
  onAddShare: () => void;
  onTabShare: (lineKey: string) => boolean;
  onRemoveShare: (key: string) => void;
  letterhead: { title: string; lines: string[]; logoUrl: string | null } | null;
}) {
  const paper = mode === "paper";
  const blocks = rawBlocks(lines);
  const materials = blocks.reduce((sum, block) => addMoney(sum, block.money), ZERO);
  const quoteHeadings = blocks.flatMap((block) => {
    if (block.kind === "heading") {
      return [{ key: block.heading.key, name: block.heading.description.trim() || "Heading", amount: block.money.total }];
    }
    return [{ key: block.line.key, name: block.line.description.trim() || "Line", amount: block.money.total }];
  });
  const labour = shares.reduce((sum, line) => addMoney(sum, shareMoney(materials.cost, line)), ZERO);
  const grand = addMoney(materials, labour);
  const used = lines.length + shares.length;
  const invalid = draftInvalid(lines) || sharesInvalid(shares);
  const meta = [projectReference, clientName].filter(Boolean).join(" · ");
  const cell = paper ? "border border-slate-300 px-1.5 py-0.5 align-top" : "border border-slate-200 px-2 py-1.5 align-middle";
  const tone = moneyTone(paper);
  const tableClass = cn("w-full border-collapse", paper ? "table-fixed" : "min-w-[52rem]");

  function onMarkupKeyDown(lineKey: string, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Tab" && !event.shiftKey && onTabPast(lineKey)) {
      event.preventDefault();
    }
  }

  function onShareKeyDown(lineKey: string, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Tab" && !event.shiftKey && onTabShare(lineKey)) {
      event.preventDefault();
    }
  }

  return (
    <article className={cn("bg-white text-slate-900", paper ? "text-[9px] leading-tight" : "text-[13px] leading-snug")}>
      {paper && letterhead ? (
        <header data-pdf-keep="" className="border-b-2 border-slate-900 px-3 pb-1.5 pt-2">
          <div className="flex items-start gap-2">
            {letterhead.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={letterhead.logoUrl} alt="" className="h-10 w-auto max-w-[96px] shrink-0 object-contain" />
            ) : null}
            <div className="min-w-0">
              {letterhead.title ? <p className="text-[13px] font-semibold leading-tight">{letterhead.title}</p> : null}
              {letterhead.lines.map((line, index) => (
                <p key={`${index}-${line}`} className="text-[8px] leading-tight text-slate-600">
                  {line}
                </p>
              ))}
            </div>
          </div>
        </header>
      ) : null}

      <header className={cn("border-b border-slate-300", paper ? "px-3 py-1.5" : "px-5 py-4")}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className={cn("font-semibold uppercase text-slate-500", paper ? "text-[8px] tracking-[0.14em]" : "text-[11px] tracking-[0.16em]")}>
              Project raw cost calculator
            </p>
            <h2 className={cn("font-semibold tracking-tight", paper ? "text-[13px]" : "mt-1 text-xl")}>{projectName}</h2>
            {meta ? <p className={cn("text-slate-600", paper ? "text-[8px]" : "mt-1 text-xs")}>{meta}</p> : null}
          </div>
          {!paper && saveState !== "idle" && (
            <p className="text-[11px] text-slate-500">
              {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Could not save"}
            </p>
          )}
        </div>
      </header>

      <div className={paper ? "px-3 py-2" : "overflow-x-auto px-4 py-4"}>
        <h3 {...(paper ? { "data-pdf-head": "" } : {})} className={cn("font-semibold uppercase text-slate-500", paper ? "mb-1 text-[8px] tracking-[0.14em]" : "mb-2 text-[11px] tracking-[0.16em]")}>
          Bill of materials
        </h3>
        <table className={tableClass}>
          <SheetCols />
          <thead>
            <SheetHead paper={paper} cell={cell} repeat />
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr>
                <td colSpan={7} className={cn(cell, "text-slate-500")}>
                  {loaded || paper ? "No headings yet." : "Loading raw cost…"}
                </td>
              </tr>
            ) : (
              blocks.map((block) => {
                if (block.kind === "line") {
                  return (
                    <LineRow
                      key={block.line.key}
                      line={block.line}
                      money={block.money}
                      currency={currency}
                      paper={paper}
                      cell={cell}
                      onChange={onChange}
                      onRemove={onRemove}
                      onMarkupKeyDown={onMarkupKeyDown}
                    />
                  );
                }
                const open = !closed[block.heading.key];
                const headingName = block.heading.description.trim() || "Heading";
                return (
                  <HeadingRows
                    key={block.heading.key}
                    block={block}
                    open={open}
                    headingName={headingName}
                    currency={currency}
                    paper={paper}
                    cell={cell}
                    onClosed={onClosed}
                    onChange={onChange}
                    onAddSubline={onAddSubline}
                    onRemove={onRemove}
                    onMarkupKeyDown={onMarkupKeyDown}
                    atLimit={used >= 200}
                  />
                );
              })
            )}
            <TotalRow label="Bill of materials total" money={materials} currency={currency} paper={paper} cell={cell} strong />
          </tbody>
        </table>

        {!paper && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onAdd} disabled={!loaded || used >= 199}>
              Add heading
            </Button>
            {invalid && <p className="text-xs text-red-700">Use a number that is zero or more, with up to 2 decimals.</p>}
            {used >= 200 && <p className="text-xs text-slate-500">200 lines is the limit.</p>}
            <p className="text-xs text-slate-500">
              Supplier cost is the price for one. Total cost is that price times the quantity. Markup is added on top. Tab from markup to add the next line.
            </p>
          </div>
        )}

        {(!paper || shares.length > 0) && (
          <section className={paper ? "mt-3" : "mt-6"}>
            <h3 {...(paper ? { "data-pdf-head": "" } : {})} className={cn("font-semibold uppercase text-slate-500", paper ? "mb-1 text-[8px] tracking-[0.14em]" : "mb-2 text-[11px] tracking-[0.16em]")}>
              Labour and consumables
            </h3>
            <p className={cn("text-slate-500", paper ? "mb-1 text-[8px]" : "mb-2 text-[11px]")}>
              Markup here is a percent of the materials cost ({moneyText(materials.cost, currency)}). 40% of that cost is {moneyText(roundMoney(materials.cost * 0.4), currency)}.
            </p>
            <table className={tableClass}>
              <SheetCols />
              <thead>
                <SheetHead paper={paper} cell={cell} />
              </thead>
              <tbody>
                {shares.length === 0 ? (
                  <tr>
                    <td colSpan={7} className={cn(cell, "text-slate-500")}>
                      No labour or consumables yet.
                    </td>
                  </tr>
                ) : (
                  shares.map((line) => {
                    const money = shareMoney(materials.cost, line);
                    const bad = shareAmount(materials.cost, line.percent) == null;
                    return (
                      <tr key={line.key}>
                        <td className={cell}>
                          {paper ? (
                            line.description.trim() || "—"
                          ) : (
                            <div className="flex items-center gap-1">
                              <input
                                aria-label="Labour or consumables"
                                data-raw-share={line.key}
                                className={fieldClass}
                                value={line.description}
                                maxLength={240}
                                placeholder="Labour"
                                onChange={(event) => onChangeShare(line.key, { description: event.target.value })}
                              />
                              <button
                                type="button"
                                tabIndex={-1}
                                className="shrink-0 text-[11px] text-slate-500 hover:text-red-700"
                                onClick={() => onRemoveShare(line.key)}
                              >
                                Remove
                              </button>
                            </div>
                          )}
                        </td>
                        <td className={cn(cell, "text-center text-slate-300")}>—</td>
                        <td className={cn(cell, "text-center text-slate-300")}>—</td>
                        <td className={cn(cell, tone.cost)}>{moneyText(money.cost, currency)}</td>
                        <td className={cn(cell, paper && "text-right")}>
                          {paper ? (
                            `${plainNumber(line.percent)}%`
                          ) : (
                            <input
                              aria-label="Percent of materials cost"
                              inputMode="decimal"
                              placeholder="%"
                              className={cn(fieldClass, "text-right", bad && "border-red-500")}
                              value={line.percent}
                              onChange={(event) => onChangeShare(line.key, { percent: event.target.value })}
                              onKeyDown={(event) => onShareKeyDown(line.key, event)}
                            />
                          )}
                        </td>
                        <td className={cn(cell, tone.line)}>{moneyText(money.total, currency)}</td>
                        <td className={cn(cell, tone.profit)}>{moneyText(money.profit, currency)}</td>
                      </tr>
                    );
                  })
                )}
                <TotalRow label="Labour and consumables total" money={labour} currency={currency} paper={paper} cell={cell} strong />
              </tbody>
            </table>
            {!paper && (
              <div className="mt-3">
                <Button type="button" variant="outline" size="sm" onClick={onAddShare} disabled={!loaded || used >= 200}>
                  Add line
                </Button>
              </div>
            )}
          </section>
        )}

        <section className={paper ? "mt-3" : "mt-6"}>
          <h3 {...(paper ? { "data-pdf-head": "" } : {})} className={cn("font-semibold uppercase text-slate-500", paper ? "mb-1 text-[8px] tracking-[0.14em]" : "mb-2 text-[11px] tracking-[0.16em]")}>
            Summary
          </h3>
          <table className={tableClass}>
            <SheetCols />
            <thead>
              <SheetHead paper={paper} cell={cell} />
            </thead>
            <tbody>
              <TotalRow label="Bill of materials" money={materials} currency={currency} paper={paper} cell={cell} />
              <TotalRow label="Labour and consumables" money={labour} currency={currency} paper={paper} cell={cell} />
              <TotalRow label="Total" money={grand} currency={currency} paper={paper} cell={cell} strong />
            </tbody>
          </table>
          <p className={cn("text-slate-500", paper ? "mt-1 text-[8px]" : "mt-2 text-[11px]")}>
            The summary uses the bill of materials total and the labour and consumables total. Profit is the quieter figure. Total cost and line total are the ones to use.
          </p>
        </section>

        <section className={cn("border-2 border-slate-900", paper ? "mt-4" : "mt-8")}>
          <h3
            {...(paper ? { "data-pdf-head": "" } : {})}
            className={cn("bg-slate-900 font-semibold text-white", paper ? "px-2 py-1 text-[9px] tracking-[0.12em]" : "px-3 py-2 text-sm tracking-wide")}
          >
            Quote to client
          </h3>
          <table className={tableClass}>
            <SheetCols />
            <thead>
              <tr className="bg-slate-50">
                <th colSpan={5} className={cn(cell, columnHeadClass("Description", paper))}>
                  Description
                </th>
                <th className={cn(cell, columnHeadClass("Line total", paper))}>Line total</th>
                <th className={cn(cell, columnHeadClass("Profit", paper))} />
              </tr>
            </thead>
            <tbody>
              {quoteHeadings.length === 0 && shares.length === 0 ? (
                <tr>
                  <td colSpan={7} className={cn(cell, "text-slate-500")}>
                    Headings and labour lines appear here once they are added.
                  </td>
                </tr>
              ) : (
                <>
                  {quoteHeadings.map((row) => (
                    <tr key={row.key}>
                      <td colSpan={5} className={cn(cell, "font-medium")}>
                        {row.name}
                      </td>
                      <td className={cn(cell, tone.line)}>{moneyText(row.amount, currency)}</td>
                      <td className={cell} />
                    </tr>
                  ))}
                  {shares.map((line) => (
                    <tr key={line.key}>
                      <td colSpan={5} className={cn(cell, "font-medium")}>
                        {line.description.trim() || "Labour and consumables"}
                      </td>
                      <td className={cn(cell, tone.line)}>{moneyText(shareMoney(materials.cost, line).total, currency)}</td>
                      <td className={cell} />
                    </tr>
                  ))}
                </>
              )}
              <tr {...(paper ? { "data-pdf-head": "" } : {})}>
                <td colSpan={5} className={cn(cell, "border-t-2 border-slate-900 font-semibold")}>
                  Total to quote
                </td>
                <td className={cn(cell, "border-t-2 border-slate-900", tone.line)}>{moneyText(grand.total, currency)}</td>
                <td className={cn(cell, "border-t-2 border-slate-900")} />
              </tr>
            </tbody>
          </table>
        </section>
      </div>
    </article>
  );
}

function HeadingRows({
  block,
  open,
  headingName,
  currency,
  paper,
  cell,
  onClosed,
  onChange,
  onAddSubline,
  onRemove,
  onMarkupKeyDown,
  atLimit,
}: {
  block: Extract<RawBlock, { kind: "heading" }>;
  open: boolean;
  headingName: string;
  currency: string;
  paper: boolean;
  cell: string;
  onClosed: (key: string, closed: boolean) => void;
  onChange: (key: string, patch: Partial<DraftLine>) => void;
  onAddSubline: (headingKey: string) => void;
  onRemove: (key: string) => void;
  onMarkupKeyDown: (lineKey: string, event: KeyboardEvent<HTMLInputElement>) => void;
  atLimit: boolean;
}) {
  const tone = moneyTone(paper);
  return (
    <>
      <tr {...(paper ? { "data-pdf-head": "" } : {})} className="bg-slate-100">
        <td className={cn(cell, "bg-slate-100")} colSpan={3}>
          {paper ? (
            <span className="font-semibold">{headingName}</span>
          ) : (
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="shrink-0 rounded p-0.5 text-slate-500 hover:text-slate-900"
                aria-expanded={open}
                aria-label={open ? "Collapse heading" : "Expand heading"}
                onClick={() => onClosed(block.heading.key, open)}
              >
                <ChevronRight className={cn("h-3.5 w-3.5", open && "rotate-90")} />
              </button>
              <input
                aria-label="Heading"
                data-raw-heading={block.heading.key}
                className={cn(fieldClass, "font-semibold")}
                value={block.heading.description}
                maxLength={80}
                placeholder="Heading"
                onChange={(event) => onChange(block.heading.key, { description: event.target.value })}
              />
              <button
                type="button"
                tabIndex={-1}
                className="shrink-0 text-[11px] text-slate-500 hover:text-red-700"
                onClick={() => onRemove(block.heading.key)}
              >
                Remove
              </button>
            </div>
          )}
        </td>
        <td className={cn(cell, tone.cost, "bg-slate-100")}>{moneyText(block.money.cost, currency)}</td>
        <td className={cn(cell, "bg-slate-100 text-center text-slate-400")}>—</td>
        <td className={cn(cell, tone.line, "bg-slate-100")}>{moneyText(block.money.total, currency)}</td>
        <td className={cn(cell, tone.profit, "bg-slate-100")}>{moneyText(block.money.profit, currency)}</td>
      </tr>
      {open &&
        block.lines.map((line) => (
          <LineRow
            key={line.key}
            line={line}
            money={lineMoney(line) ?? ZERO}
            currency={currency}
            paper={paper}
            cell={cell}
            onChange={onChange}
            onRemove={onRemove}
            onMarkupKeyDown={onMarkupKeyDown}
          />
        ))}
      {!paper && open && (
        <tr>
          <td colSpan={7} className={cn(cell, "border-0 bg-white py-1")}>
            <button
              type="button"
              className="text-[11px] text-slate-500 hover:text-slate-900"
              disabled={atLimit}
              onClick={() => onAddSubline(block.heading.key)}
            >
              New subline
            </button>
          </td>
        </tr>
      )}
    </>
  );
}

function LineRow({
  line,
  money,
  currency,
  paper,
  cell,
  onChange,
  onRemove,
  onMarkupKeyDown,
}: {
  line: DraftLine;
  money: Money;
  currency: string;
  paper: boolean;
  cell: string;
  onChange: (key: string, patch: Partial<DraftLine>) => void;
  onRemove: (key: string) => void;
  onMarkupKeyDown: (lineKey: string, event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const bad = lineMoney(line) == null;
  const tone = moneyTone(paper);
  const num = "text-right tabular-nums text-slate-500";
  if (paper) {
    return (
      <tr>
        <td className={cn(cell, "pl-3")}>{line.description.trim() || "—"}</td>
        <td className={cn(cell, num)}>{moneyText(parseAmount(line.supplier) ?? 0, currency)}</td>
        <td className={cn(cell, num)}>{line.quantity.trim() || "0"}</td>
        <td className={cn(cell, tone.cost)}>{moneyText(money.cost, currency)}</td>
        <td className={cn(cell, num)}>{`${plainNumber(line.markup)}%`}</td>
        <td className={cn(cell, tone.line)}>{moneyText(money.total, currency)}</td>
        <td className={cn(cell, tone.profit)}>{moneyText(money.profit, currency)}</td>
      </tr>
    );
  }
  return (
    <tr>
      <td className={cell}>
        <div className="flex items-center gap-1">
          <input
            aria-label="Description"
            data-raw-desc={line.key}
            className={fieldClass}
            value={line.description}
            maxLength={240}
            placeholder="Description"
            onChange={(event) => onChange(line.key, { description: event.target.value })}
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
      </td>
      <td className={cell}>
        <input
          aria-label="Supplier cost"
          inputMode="decimal"
          placeholder="Each"
          className={cn(fieldClass, "text-right", bad && "border-red-500")}
          value={line.supplier}
          onChange={(event) => onChange(line.key, { supplier: event.target.value })}
        />
      </td>
      <td className={cell}>
        <input
          aria-label="Quantity"
          inputMode="decimal"
          placeholder="Qty"
          className={cn(fieldClass, "text-right", bad && "border-red-500")}
          value={line.quantity}
          onChange={(event) => onChange(line.key, { quantity: event.target.value })}
        />
      </td>
      <td className={cn(cell, tone.cost)}>{moneyText(money.cost, currency)}</td>
      <td className={cell}>
        <input
          aria-label="Markup percent"
          inputMode="decimal"
          placeholder="%"
          className={cn(fieldClass, "text-right text-slate-500", bad && "border-red-500")}
          value={line.markup}
          onChange={(event) => onChange(line.key, { markup: event.target.value })}
          onKeyDown={(event) => onMarkupKeyDown(line.key, event)}
        />
      </td>
      <td className={cn(cell, tone.line)}>{moneyText(money.total, currency)}</td>
      <td className={cn(cell, tone.profit)}>{moneyText(money.profit, currency)}</td>
    </tr>
  );
}

export function RawCostCalculator({
  projectId,
  projectName,
  projectReference,
  clientName,
  currency,
  paperRef,
  logoUrl,
  issuer,
}: {
  projectId: number;
  projectName: string;
  projectReference?: string | null;
  clientName?: string | null;
  currency: string;
  paperRef: RefObject<HTMLDivElement>;
  logoUrl?: string | null;
  issuer?: PracticeIssuer | null;
}) {
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [shares, setShares] = useState<ShareLine[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const hydrated = useRef(false);
  const loadingRef = useRef(false);
  const linesRef = useRef(lines);
  const sharesRef = useRef(shares);
  const focusKey = useRef<{ key: string; field: "heading" | "desc" | "share" } | null>(null);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  linesRef.current = lines;
  sharesRef.current = shares;

  useEffect(() => {
    let cancel = false;
    const id = projectId;
    hydrated.current = false;
    loadingRef.current = true;
    setLoaded(false);
    setLoadError(null);
    setLines([]);
    setShares([]);
    setSaveState("idle");
    setClosed({});
    practiceApi.projects
      .rawCost(projectId)
      .then((sheet) => {
        if (cancel) return;
        const materialLines = sheet.lines.filter((line) => line.section !== "share");
        const shareLines = sheet.lines.filter((line) => line.section === "share");
        setLines(withHeadings(materialLines.map(draftFrom)));
        setShares(shareLines.map(shareFrom));
        loadingRef.current = false;
        setLoaded(true);
      })
      .catch((error: unknown) => {
        if (cancel) return;
        loadingRef.current = false;
        setLoadError(error instanceof Error ? error.message : "Could not load the raw cost");
      });
    return () => {
      cancel = true;
      if (!hydrated.current) return;
      if (draftInvalid(linesRef.current) || sharesInvalid(sharesRef.current)) return;
      queueSave(id);
    };
  }, [projectId]);

  useEffect(() => {
    if (!loaded || loadingRef.current) return;
    if (!hydrated.current) {
      hydrated.current = true;
      return;
    }
    if (draftInvalid(lines) || sharesInvalid(shares)) return;
    const handle = window.setTimeout(() => queueSave(projectId), 400);
    return () => window.clearTimeout(handle);
  }, [lines, shares, loaded, projectId]);

  useEffect(() => {
    const target = focusKey.current;
    if (!target) return;
    focusKey.current = null;
    focusRawField(target.key, target.field);
  }, [lines, shares]);

  function queueSave(id: number) {
    const rows = linesRef.current;
    const shareRows = sharesRef.current;
    if (draftInvalid(rows) || sharesInvalid(shareRows)) return;
    const payload = [...rows.map(linePayload), ...shareRows.map(sharePayload)];
    saveChain.current = saveChain.current
      .catch(() => undefined)
      .then(async () => {
        setSaveState("saving");
        try {
          await practiceApi.projects.saveRawCost(id, { lines: payload });
          setSaveState("saved");
        } catch {
          setSaveState("error");
        }
      });
  }

  function onChange(key: string, patch: Partial<DraftLine>) {
    setLines((current) => changeLine(current, key, patch));
  }

  function usedCount(materialCount: number, shareCount: number): number {
    return materialCount + shareCount;
  }

  function onAdd() {
    setLines((current) => {
      const result = addHeadingLine(current, loaded, usedCount(current.length, sharesRef.current.length));
      if (!result) return current;
      focusKey.current = { key: result.focus, field: "heading" };
      return result.lines;
    });
  }

  function onAddSubline(headingKey: string) {
    setClosed((state) => ({ ...state, [headingKey]: false }));
    setLines((current) => {
      const result = addChildLine(current, headingKey, usedCount(current.length, sharesRef.current.length));
      if (!result) return current;
      focusKey.current = { key: result.focus, field: "desc" };
      return result.lines;
    });
  }

  function onTabPast(lineKey: string): boolean {
    const result = tabPastLine(linesRef.current, lineKey, usedCount(linesRef.current.length, sharesRef.current.length));
    if (!result) return false;
    if (result.kind === "focus") {
      focusRawField(result.key, "desc");
      return true;
    }
    focusKey.current = { key: result.focus, field: "desc" };
    setLines(result.lines);
    return true;
  }

  function onRemove(key: string) {
    const next = removeLine(linesRef.current, key);
    if (next === "missing" || next === "cancel") return;
    setLines(next);
  }

  function onChangeShare(key: string, patch: Partial<ShareLine>) {
    setShares((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function onAddShare() {
    setShares((current) => {
      const result = addShareLine(current, loaded, usedCount(linesRef.current.length, current.length));
      if (!result) return current;
      focusKey.current = { key: result.focus, field: "share" };
      return result.lines;
    });
  }

  function onTabShare(lineKey: string): boolean {
    const result = tabPastShare(sharesRef.current, lineKey, usedCount(linesRef.current.length, sharesRef.current.length));
    if (!result) return false;
    if (result.kind === "focus") {
      focusRawField(result.key, "share");
      return true;
    }
    focusKey.current = { key: result.focus, field: "share" };
    setShares(result.lines);
    return true;
  }

  function onRemoveShare(key: string) {
    setShares((current) => current.filter((line) => line.key !== key));
  }

  const sheetProps = {
    projectName,
    projectReference: projectReference || null,
    clientName: clientName || null,
    currency,
    lines,
    shares,
    loaded,
    saveState,
    closed,
    onClosed: (key: string, next: boolean) => setClosed((current) => ({ ...current, [key]: next })),
    onChange,
    onAdd,
    onAddSubline,
    onTabPast,
    onRemove,
    onChangeShare,
    onAddShare,
    onTabShare,
    onRemoveShare,
  };
  const letterhead = paperLetterhead(issuer, logoUrl || null);

  return (
    <div className="space-y-3">
      {loadError && <p className="text-sm text-red-700">{loadError}</p>}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <RawCostSheet mode="screen" letterhead={null} {...sheetProps} />
      </div>
      <div className="pointer-events-none fixed left-[-14000px] top-0 z-[-1]" aria-hidden>
        <div ref={paperRef} className="bg-white text-slate-900" style={{ width: 794 }}>
          <RawCostSheet mode="paper" letterhead={letterhead} {...sheetProps} />
        </div>
      </div>
    </div>
  );
}
