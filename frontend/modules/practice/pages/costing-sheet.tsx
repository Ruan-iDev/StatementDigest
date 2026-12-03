"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, GripVertical } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { formatMoney } from "@/lib/utils";
import { cabinetApi } from "@/modules/cabinet/lib/api";
import type { CabinetJob } from "@/modules/cabinet/lib/types";
import { practiceApi } from "@/modules/practice/lib/api";
import { usePdfPreview } from "@/components/pdf-preview-provider";
import type { CostingLine, CostingSheet, PracticeProduct } from "@/modules/practice/lib/types";

type DraftLine = {
  key: string;
  line_type: string;
  description: string;
  quantity: string;
  rate: string;
  markup: string;
  auto_group: boolean;
  rate_mode: "custom" | "project";
  group_label: string;
  job_id: number | null;
  job_number: string | null;
};

/** Picking a type fills this markup. The markup field stays editable after that. */
const LINE_TYPES: { type: string; markup: string }[] = [
  { type: "Material", markup: "20" },
  { type: "Hardware", markup: "30" },
  { type: "Consumables", markup: "0" },
  { type: "Glass", markup: "40" },
  { type: "Doors", markup: "10" },
  { type: "Labour", markup: "0" },
  { type: "Traveling", markup: "0" },
  { type: "StoneWorks", markup: "10" },
  { type: "Subcontractor", markup: "10" },
];

const DEFAULT_MARKUP: Record<string, string> = {
  ...Object.fromEntries(LINE_TYPES.map((row) => [row.type, row.markup])),
  JobCard: "0",
};

const PRODUCT_TYPE = "Products";

const FAMILY_LABEL: Record<string, string> = {
  timber: "Timber",
  square_meter: "Square Meter",
  linear_meter: "Linear Meter",
  quantitative: "Quantitative",
  labour: "Labour",
};

type ProductPick = { note: string; markup: string };

function isPinnedType(lineType: string): boolean {
  const key = lineType.trim().toLowerCase();
  return key === "labour" || key === "traveling";
}

function listLabel(line: DraftLine): string {
  if (isPinnedType(line.line_type) || line.auto_group) return line.line_type.trim() || "Material";
  return line.group_label.trim() || line.line_type.trim() || "Material";
}

function listKey(label: string): string {
  return label.trim().toLowerCase();
}

function placeOnList(line: DraftLine, label: string): DraftLine {
  if (isPinnedType(line.line_type)) return { ...line, auto_group: true, group_label: "" };
  const home = (line.line_type.trim() || "Material").toLowerCase();
  if (label.trim().toLowerCase() === home) return { ...line, auto_group: true, group_label: "" };
  return { ...line, auto_group: false, group_label: label };
}

function moveLine(rows: DraftLine[], fromKey: string, toKey: string, after: boolean): DraftLine[] {
  if (fromKey === toKey) return rows;
  const from = rows.find((line) => line.key === fromKey);
  const target = rows.find((line) => line.key === toKey);
  if (!from || !target) return rows;
  const targetList = listLabel(target);
  if (isPinnedType(from.line_type) && listKey(targetList) !== listKey(from.line_type)) return rows;
  if (!isPinnedType(from.line_type) && isPinnedType(targetList)) return rows;
  const placed = placeOnList(from, targetList);
  const without = rows.filter((line) => line.key !== fromKey);
  let index = without.findIndex((line) => line.key === toKey);
  if (index < 0) return rows;
  if (after) index += 1;
  without.splice(index, 0, placed);
  return without;
}

function moveToListEnd(rows: DraftLine[], fromKey: string, label: string): DraftLine[] {
  const from = rows.find((line) => line.key === fromKey);
  if (!from) return rows;
  if (isPinnedType(from.line_type) && listKey(label) !== listKey(from.line_type)) return rows;
  if (!isPinnedType(from.line_type) && isPinnedType(label)) return rows;
  const placed = placeOnList(from, label);
  const without = rows.filter((line) => line.key !== fromKey);
  const key = listKey(label);
  let insertAt = without.length;
  for (let i = without.length - 1; i >= 0; i -= 1) {
    if (listKey(listLabel(without[i])) === key) {
      insertAt = i + 1;
      break;
    }
  }
  without.splice(insertAt, 0, placed);
  return without;
}

type CostList = { id: string; label: string; lines: DraftLine[] };

function buildLists(lines: DraftLine[]): CostList[] {
  const order: string[] = [];
  const grouped = new Map<string, CostList>();
  for (const line of lines) {
    const label = listLabel(line);
    const id = listKey(label);
    const list = grouped.get(id);
    if (!list) {
      grouped.set(id, { id, label, lines: [line] });
      order.push(id);
      continue;
    }
    list.lines.push(line);
  }
  const lists = order.map((id) => grouped.get(id) as CostList);
  const body = lists.filter((list) => !isPinnedType(list.label));
  const pinned = ["labour", "traveling"]
    .map((key) => lists.find((list) => listKey(list.label) === key))
    .filter((list): list is CostList => Boolean(list));
  return [...body, ...pinned];
}

function typeChoices(line: DraftLine): string[] {
  const names = [...LINE_TYPES.map((row) => row.type), PRODUCT_TYPE];
  if (line.job_id != null || line.line_type === "JobCard") names.push("JobCard");
  if (line.line_type && !names.includes(line.line_type)) names.unshift(line.line_type);
  return names;
}

function plainNumber(value: string | number | null | undefined): string {
  if (value == null || value === "") return "";
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : "";
}

function catalogueMarkup(product: PracticeProduct, defaults: Record<string, string>): string {
  if (!product.uses_default_markup) {
    const own = plainNumber(product.markup_percent);
    if (own) return own;
  }
  const family = defaults[String(product.family || "")] || "";
  return family || "0";
}

function productDescription(name: string, note: string): string {
  const cleanName = name.trim();
  const cleanNote = note.replace(/\r\n/g, "\n").trim();
  return cleanNote ? `${cleanName}\n${cleanNote}` : cleanName;
}

function roundCents(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function asNumber(raw: string): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function projectCost(lines: DraftLine[]): number {
  return roundCents(
    lines.reduce((sum, line) => {
      if (isPinnedType(line.line_type)) return sum;
      return sum + Math.max(0, asNumber(line.quantity)) * Math.max(0, asNumber(line.rate));
    }, 0)
  );
}

function settleLine(line: DraftLine, base: number): DraftLine {
  const pinned = isPinnedType(line.line_type) ? { ...line, auto_group: true, group_label: "" } : line;
  if (listKey(line.line_type) !== "labour" || line.rate_mode !== "project") return pinned;
  return { ...pinned, quantity: "1", rate: String(roundCents(base)) };
}

function figures(line: DraftLine): { cost: number; total: number; profit: number } {
  const cost = roundCents(Math.max(0, asNumber(line.quantity)) * Math.max(0, asNumber(line.rate)));
  const total = roundCents(cost * (1 + asNumber(line.markup) / 100));
  const profit = isPinnedType(line.line_type) ? 0 : roundCents(total - cost);
  return { cost, total, profit };
}

function sumFigures(lines: DraftLine[]): { cost: number; total: number; profit: number } {
  return lines.reduce(
    (sum, line) => {
      const row = figures(line);
      return {
        cost: roundCents(sum.cost + row.cost),
        total: roundCents(sum.total + row.total),
        profit: roundCents(sum.profit + row.profit),
      };
    },
    { cost: 0, total: 0, profit: 0 }
  );
}

function toDraft(line: CostingLine): DraftLine {
  return {
    key: `id:${line.id}`,
    line_type: line.line_type,
    description: line.description,
    quantity: String(line.quantity),
    rate: String(line.rate),
    markup: String(line.markup_percent),
    auto_group: line.auto_group !== false,
    rate_mode: line.rate_mode === "project" ? "project" : "custom",
    group_label: line.group_label || "",
    job_id: line.job_id,
    job_number: line.job_number,
  };
}

function blankLine(key: string): DraftLine {
  return {
    key,
    line_type: "Material",
    description: "",
    quantity: "1",
    rate: "",
    markup: DEFAULT_MARKUP.Material,
    auto_group: true,
    rate_mode: "custom",
    group_label: "",
    job_id: null,
    job_number: null,
  };
}

export function PracticeCostingSheetPage() {
  const router = useRouter();
  const { openPdf } = usePdfPreview();
  const search = useSearchParams();
  const id = Number(search.get("id") || "");
  const from = search.get("from") || "";
  const validId = Number.isFinite(id) && id > 0;

  const [sheet, setSheet] = useState<CostingSheet | null>(null);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [occurredOn, setOccurredOn] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [groupName, setGroupName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [jobs, setJobs] = useState<CabinetJob[]>([]);
  const [jobsBusy, setJobsBusy] = useState(false);
  const [productsOpen, setProductsOpen] = useState(false);
  const [productsForKey, setProductsForKey] = useState<string | null>(null);
  const [catalogue, setCatalogue] = useState<PracticeProduct[]>([]);
  const [markupDefaults, setMarkupDefaults] = useState<Record<string, string>>({});
  const [productsBusy, setProductsBusy] = useState(false);
  const [productQuery, setProductQuery] = useState("");
  const [picks, setPicks] = useState<Record<number, ProductPick>>({});
  const [nextKey, setNextKey] = useState(1);
  const dragKey = useRef<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const [overAfter, setOverAfter] = useState(false);

  function applySheet(next: CostingSheet) {
    setSheet(next);
    setTitle(next.title);
    setNotes(next.notes || "");
    setOccurredOn(next.occurred_on || "");
    setLines(next.lines.map(toDraft));
    setSelected([]);
    setDirty(false);
  }

  useEffect(() => {
    if (!validId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    practiceApi.costing
      .get(id)
      .then((row) => {
        if (!cancelled) applySheet(row);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not open the costing sheet");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, validId]);

  const backHref = from || (sheet ? `/practice/file?id=${sheet.project_id}` : "/practice/projects");
  const costBase = useMemo(() => projectCost(lines), [lines]);
  const viewLines = useMemo(() => lines.map((line) => settleLine(line, costBase)), [lines, costBase]);
  const lists = useMemo(() => buildLists(viewLines), [viewLines]);
  const grand = useMemo(() => sumFigures(viewLines), [viewLines]);
  const visibleProducts = useMemo(() => {
    const query = productQuery.trim().toLowerCase();
    if (!query) return catalogue;
    return catalogue.filter((product) => {
      const hay = [product.name, product.category, product.stock_code, product.supplier_code, product.description]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(query);
    });
  }, [catalogue, productQuery]);
  const pickedCount = Object.keys(picks).length;

  function patchLine(key: string, patch: Partial<DraftLine>) {
    setLines((rows) => rows.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    setDirty(true);
  }

  function toggle(key: string, on: boolean) {
    setSelected((keys) => (on ? (keys.includes(key) ? keys : [...keys, key]) : keys.filter((item) => item !== key)));
  }

  function toggleGroup(groupLines: DraftLine[], on: boolean) {
    const keys = groupLines.map((line) => line.key);
    setSelected((current) => {
      const rest = current.filter((key) => !keys.includes(key));
      return on ? [...rest, ...keys] : rest;
    });
  }

  async function save(nextLines = lines): Promise<CostingSheet | null> {
    if (!sheet) return null;
    setSaving(true);
    try {
      setError(null);
      const base = projectCost(nextLines);
      const saved = await practiceApi.costing.update(sheet.id, {
        title: title.trim() || "Project costing",
        notes: notes.trim() || null,
        occurred_on: occurredOn || null,
        lines: nextLines.map((raw) => {
          const line = settleLine(raw, base);
          return {
            line_type: line.line_type.trim() || "Material",
            description: line.description.replace(/\r\n/g, "\n").trim(),
            quantity: Math.max(0, asNumber(line.quantity)),
            rate: Math.max(0, asNumber(line.rate)),
            markup_percent: asNumber(line.markup),
            auto_group: line.auto_group,
            rate_mode: listKey(line.line_type) === "labour" ? line.rate_mode : null,
            group_label: line.auto_group ? null : line.group_label.trim() || null,
            job_id: line.job_id,
            job_number: line.job_number,
          };
        }),
      });
      applySheet(saved);
      return saved;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save the costing sheet");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function openProducts(key: string) {
    setProductsForKey(key);
    setPicks({});
    setProductQuery("");
    setProductsOpen(true);
    setProductsBusy(true);
    try {
      const [rows, defaults] = await Promise.all([
        practiceApi.products.list(false, undefined, 200),
        practiceApi.products.markupDefaults().catch(() => ({} as Record<string, string | number | null>)),
      ]);
      setCatalogue(rows);
      const mapped: Record<string, string> = {};
      for (const [family, value] of Object.entries(defaults)) {
        const plain = plainNumber(value);
        if (plain) mapped[family] = plain;
      }
      setMarkupDefaults(mapped);
    } catch (err: unknown) {
      setProductsOpen(false);
      setError(err instanceof Error ? err.message : "Could not open the product catalogue");
    } finally {
      setProductsBusy(false);
    }
  }

  function toggleProduct(product: PracticeProduct, on: boolean) {
    setPicks((current) => {
      if (!on) {
        const next = { ...current };
        delete next[product.id];
        return next;
      }
      return {
        ...current,
        [product.id]: { note: "", markup: catalogueMarkup(product, markupDefaults) },
      };
    });
  }

  function addChosenProducts() {
    if (!productsForKey) return;
    const chosen = catalogue.filter((product) => picks[product.id]);
    if (chosen.length === 0) return;
    const start = nextKey;
    setNextKey(start + chosen.length);
    const additions: DraftLine[] = chosen.map((product, index) => {
      const pick = picks[product.id];
      return {
        key: `new:${start + index}`,
        line_type: PRODUCT_TYPE,
        description: productDescription(product.name, pick?.note || ""),
        quantity: "1",
        rate: plainNumber(product.cost_price) || "0",
        markup: pick?.markup || catalogueMarkup(product, markupDefaults),
        auto_group: true,
        rate_mode: "custom",
        group_label: "",
        job_id: null,
        job_number: null,
      };
    });
    setLines((rows) => {
      const index = rows.findIndex((line) => line.key === productsForKey);
      const anchor = index >= 0 ? rows[index] : null;
      const blank =
        anchor != null &&
        anchor.line_type === PRODUCT_TYPE &&
        !anchor.description.trim() &&
        !asNumber(anchor.rate);
      if (index < 0) return [...rows, ...additions];
      const next = [...rows];
      next.splice(blank ? index : index + 1, blank ? 1 : 0, ...additions);
      return next;
    });
    setDirty(true);
    setProductsOpen(false);
    setPicks({});
  }

  function addLine() {
    const key = `new:${nextKey}`;
    setNextKey((n) => n + 1);
    setLines((rows) => [...rows, blankLine(key)]);
    setDirty(true);
  }

  function removeLine(key: string) {
    setLines((rows) => rows.filter((line) => line.key !== key));
    setSelected((keys) => keys.filter((item) => item !== key));
    setDirty(true);
  }

  function groupSelected() {
    const label = groupName.trim();
    if (!label) {
      setError("Type a group label, such as Kitchen.");
      return;
    }
    if (selected.length === 0) {
      setError("Select the lines you want in this group.");
      return;
    }
    setError(null);
    setLines((rows) => rows.map((line) => (selected.includes(line.key) ? placeOnList(line, label) : line)));
    setSelected([]);
    setGroupName("");
    setDirty(true);
  }

  function ungroupSelected() {
    if (selected.length === 0) return;
    setLines((rows) =>
      rows.map((line) => (selected.includes(line.key) ? { ...line, auto_group: true, group_label: "" } : line))
    );
    setSelected([]);
    setDirty(true);
  }

  function renameGroup(fromLabel: string, nextLabel: string) {
    const label = nextLabel.trim();
    if (!label || listKey(label) === listKey(fromLabel)) return;
    setLines((rows) =>
      rows.map((line) => {
        if (line.auto_group || listKey(line.group_label) !== listKey(fromLabel)) return line;
        return placeOnList(line, label);
      })
    );
    setDirty(true);
  }

  function dropOnLine(targetKey: string, after: boolean) {
    const from = dragKey.current;
    dragKey.current = null;
    setOverKey(null);
    if (!from) return;
    setLines((rows) => moveLine(rows, from, targetKey, after));
    setDirty(true);
  }

  function dropOnList(label: string) {
    const from = dragKey.current;
    dragKey.current = null;
    setOverKey(null);
    if (!from) return;
    setLines((rows) => moveToListEnd(rows, from, label));
    setDirty(true);
  }

  async function openJobs() {
    if (!sheet) return;
    setJobsOpen(true);
    setJobsBusy(true);
    try {
      const rows = sheet.client_id
        ? await cabinetApi.jobs.list({ partyId: sheet.client_id })
        : await cabinetApi.jobs.list({ projectId: sheet.project_id });
      setJobs(rows);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not load jobcards");
      setJobs([]);
    } finally {
      setJobsBusy(false);
    }
  }

  async function addJob(job: CabinetJob) {
    if (!sheet) return;
    setSaving(true);
    try {
      setError(null);
      let current = sheet;
      if (dirty) {
        const saved = await save();
        if (!saved) return;
        current = saved;
      }
      const next = await practiceApi.costing.addJobcard(current.id, job.id);
      applySheet(next);
      setJobsOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not add the jobcard");
    } finally {
      setSaving(false);
    }
  }

  async function printSheet() {
    if (!sheet) return;
    const current = dirty ? await save() : sheet;
    if (!current) return;
    try {
      setError(null);
      const blob = await practiceApi.costing.pdf(current.id);
      await openPdf(blob, `${current.number} · ${current.title}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not open the costing sheet");
    }
  }

  async function removeSheet() {
    if (!sheet) return;
    const ok = window.confirm(
      "Delete this costing sheet? It comes off the paper trail. The quote and the jobcards stay."
    );
    if (!ok) return;
    setSaving(true);
    try {
      await practiceApi.costing.remove(sheet.id);
      router.push(backHref);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not delete the costing sheet");
      setSaving(false);
    }
  }

  if (!validId) {
    return <p className="text-sm text-muted-foreground">Open a costing sheet from a project file.</p>;
  }
  if (loading) {
    return <p className="text-sm text-muted-foreground">Opening costing sheet…</p>;
  }
  if (!sheet) {
    return <p className="text-sm text-destructive">{error || "Costing sheet not found."}</p>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={backHref} className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="mr-1 h-4 w-4" />
          Paper trail
        </Link>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void printSheet()} disabled={saving}>
            Print
          </Button>
          <Button type="button" onClick={() => void save()} disabled={saving || !dirty}>
            {saving ? "Saving…" : dirty ? "Save" : "Saved"}
          </Button>
        </div>
      </div>

      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Project costing sheet</p>
        <h1 className="text-2xl font-semibold">{sheet.number}</h1>
        <p className="text-sm text-muted-foreground">
          {[sheet.project_name, sheet.client_name].filter(Boolean).join(" · ") || "Project file"}
        </p>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Title</Label>
          <Input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Date</Label>
          <Input
            type="date"
            value={occurredOn}
            onChange={(e) => {
              setOccurredOn(e.target.value);
              setDirty(true);
            }}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>Notes for the file</Label>
        <textarea
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            setDirty(true);
          }}
          rows={2}
          className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          placeholder="What you still need to confirm before the quote…"
        />
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <Button type="button" variant="outline" onClick={addLine}>
          Add line
        </Button>
        <Button type="button" variant="outline" onClick={() => void openJobs()} disabled={saving}>
          Add jobcard
        </Button>
        <div className="space-y-1">
          <Label className="text-[11px]">Group selected</Label>
          <div className="flex gap-2">
            <Input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Material"
              className="w-40"
            />
            <Button type="button" variant="outline" onClick={groupSelected} disabled={selected.length === 0}>
              Group
            </Button>
            <Button type="button" variant="outline" onClick={ungroupSelected} disabled={selected.length === 0}>
              By type
            </Button>
          </div>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Lines of one type sit in their own list. Drag a line by its handle to reorder it, or drop it on another list.
        Only that line leaves its type. Labour and Traveling always stay at the bottom, in that order, and they have a total with no profit.
        Project costing fills the labour rate with the cost of the other lines. You can still change the markup.
        Choose Products to pull items from the Work Flow catalogue. A jobcard uses the jobcard value as the rate.
      </p>

      <div className="space-y-4">
        {lines.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No lines yet. Add a line, choose Products to pull from the catalogue, or pull in a Cabinet Flow jobcard.
          </p>
        )}
        {lists.map((list) => (
          <LineBlock
            key={list.id}
            label={list.label}
            lines={list.lines}
            selected={selected}
            overKey={overKey}
            overAfter={overAfter}
            onToggle={toggle}
            onToggleAll={toggleGroup}
            onPatch={patchLine}
            onRemove={removeLine}
            onRename={renameGroup}
            onAddProducts={(key) => void openProducts(key)}
            onDragStart={(key) => {
              dragKey.current = key;
            }}
            onDragEnd={() => {
              dragKey.current = null;
              setOverKey(null);
            }}
            onDragOverLine={(key, after) => {
              setOverKey(key);
              setOverAfter(after);
            }}
            onDropLine={dropOnLine}
            onDropList={() => dropOnList(list.label)}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-3 py-3">
        <p className="text-sm font-semibold">Sheet total</p>
        <p className="text-sm tabular-nums">
          Total {formatMoney(grand.total)}
          <span className="mx-3 text-muted-foreground">·</span>
          Profit {formatMoney(grand.profit)}
        </p>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Total = quantity × rate × (1 + markup). Profit = total − cost. Labour and Traveling show a total only. Changing the type fills its markup. You can still change that number. This is working paper, not an invoice.
      </p>

      <div>
        <Button type="button" variant="destructive" onClick={() => void removeSheet()} disabled={saving}>
          Delete sheet
        </Button>
      </div>
      <Modal
        open={jobsOpen}
        onClose={() => setJobsOpen(false)}
        title="Add a jobcard"
        description="The jobcard value becomes the rate. You can still change the quantity and the markup."
      >
        {jobsBusy ? (
          <p className="text-sm text-muted-foreground">Loading jobcards…</p>
        ) : jobs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Cabinet Flow jobcards for this client yet.</p>
        ) : (
          <ul className="max-h-80 space-y-1 overflow-y-auto">
            {jobs.map((job) => {
              const onSheet = lines.some((line) => line.job_id === job.id);
              return (
                <li key={job.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-accent disabled:opacity-50"
                    disabled={saving || onSheet}
                    onClick={() => void addJob(job)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{job.number}</span>
                      {job.job_reference ? ` · ${job.job_reference}` : ""}
                      {onSheet ? " · already on this sheet" : ""}
                    </span>
                    <span className="shrink-0 tabular-nums">{formatMoney(job.total)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Modal>

      <Modal
        open={productsOpen}
        onClose={() => setProductsOpen(false)}
        title="Add products"
        description="Tick the products to place on this sheet. Each one can have its own note and markup. The rate is the catalogue cost. This does not change the product itself."
        className="max-w-2xl"
      >
        {productsBusy ? (
          <p className="text-sm text-muted-foreground">Loading products…</p>
        ) : catalogue.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No products in the Work Flow catalogue yet.{" "}
            <Link href="/practice/products" className="underline">
              Open the catalogue
            </Link>
          </p>
        ) : (
          <div className="space-y-3">
            <Input
              value={productQuery}
              onChange={(e) => setProductQuery(e.target.value)}
              placeholder="Search name, group, or code"
              aria-label="Search products"
            />
            <ul className="max-h-80 space-y-2 overflow-y-auto">
              {visibleProducts.length === 0 ? (
                <li className="text-sm text-muted-foreground">No products match that search.</li>
              ) : (
                visibleProducts.map((product) => {
                  const pick = picks[product.id];
                  const on = Boolean(pick);
                  const family = FAMILY_LABEL[String(product.family || "")] || "";
                  return (
                    <li key={product.id} className="rounded-md border border-border px-2 py-2">
                      <label className="flex cursor-pointer items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4 accent-[hsl(var(--neon-lime))]"
                          checked={on}
                          onChange={(e) => toggleProduct(product, e.target.checked)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">{product.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {[family, product.category, product.stock_code].filter(Boolean).join(" · ")}
                            {` · cost ${formatMoney(Number(product.cost_price) || 0)} · markup ${catalogueMarkup(product, markupDefaults)}%`}
                          </span>
                        </span>
                      </label>
                      {on && pick ? (
                        <div className="mt-2 grid gap-2 pl-6 sm:grid-cols-[1fr_7rem]">
                          <textarea
                            value={pick.note}
                            onChange={(e) =>
                              setPicks((current) => ({
                                ...current,
                                [product.id]: { ...(current[product.id] || pick), note: e.target.value },
                              }))
                            }
                            rows={2}
                            placeholder="Note for this product. Enter starts a new line."
                            aria-label={`Note for ${product.name}`}
                            className="flex w-full rounded-md border border-input bg-background px-2 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                          <div className="flex items-center gap-1">
                            <Input
                              type="number"
                              step="0.01"
                              value={pick.markup}
                              onChange={(e) =>
                                setPicks((current) => ({
                                  ...current,
                                  [product.id]: { ...(current[product.id] || pick), markup: e.target.value },
                                }))
                              }
                              aria-label={`Markup for ${product.name}`}
                              className="h-8"
                            />
                            <span className="text-xs text-muted-foreground">%</span>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })
              )}
            </ul>
            <div className="flex justify-end">
              <Button type="button" onClick={addChosenProducts} disabled={pickedCount === 0}>
                Add {pickedCount === 1 ? "1 product" : `${pickedCount} products`}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function LineBlock({
  label,
  lines,
  selected,
  overKey,
  overAfter,
  onToggle,
  onToggleAll,
  onPatch,
  onRemove,
  onRename,
  onAddProducts,
  onDragStart,
  onDragEnd,
  onDragOverLine,
  onDropLine,
  onDropList,
}: {
  label: string;
  lines: DraftLine[];
  selected: string[];
  overKey: string | null;
  overAfter: boolean;
  onToggle: (key: string, on: boolean) => void;
  onToggleAll: (lines: DraftLine[], on: boolean) => void;
  onPatch: (key: string, patch: Partial<DraftLine>) => void;
  onRemove: (key: string) => void;
  onRename: (from: string, to: string) => void;
  onAddProducts: (key: string) => void;
  onDragStart: (key: string) => void;
  onDragEnd: () => void;
  onDragOverLine: (key: string, after: boolean) => void;
  onDropLine: (key: string, after: boolean) => void;
  onDropList: () => void;
}) {
  const totals = sumFigures(lines);
  const allOn = lines.length > 0 && lines.every((line) => selected.includes(line.key));
  const locked = lines.some((line) => line.auto_group && listKey(line.line_type || "Material") === listKey(label));
  const [rename, setRename] = useState(label);
  useEffect(() => setRename(label), [label]);

  return (
    <section
      className="overflow-hidden rounded-md border border-border"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        onDropList();
      }}
    >
      <header className="flex flex-wrap items-center gap-3 bg-[hsl(48_90%_48%/0.18)] px-3 py-2">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[hsl(var(--neon-lime))]"
          checked={allOn}
          onChange={(e) => onToggleAll(lines, e.target.checked)}
          aria-label={`Select ${label}`}
        />
        {locked ? (
          <p className="font-medium">
            {label}
            <span className="ml-2 text-[11px] font-normal uppercase tracking-wide text-muted-foreground">By type</span>
          </p>
        ) : (
          <Input
            value={rename}
            onChange={(e) => setRename(e.target.value)}
            onBlur={() => onRename(label, rename)}
            className="h-8 max-w-xs bg-background font-medium"
            aria-label="Group label"
          />
        )}
        <p className="ml-auto text-sm tabular-nums">
          Total {formatMoney(totals.total)}
          {isPinnedType(label) ? null : (
            <>
              <span className="mx-2 text-muted-foreground">·</span>
              Profit {formatMoney(totals.profit)}
            </>
          )}
        </p>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <th className="w-8 px-2 py-2" />
              <th className="w-8 px-2 py-2" />
              <th className="px-2 py-2">Type</th>
              <th className="px-2 py-2">Description</th>
              <th className="px-2 py-2">Qty</th>
              <th className="px-2 py-2">Rate / cost</th>
              <th className="px-2 py-2">Markup</th>
              <th className="px-2 py-2 text-right">Total</th>
              {isPinnedType(label) ? null : <th className="px-2 py-2 text-right">Profit</th>}
              <th className="w-16 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const money = figures(line);
              const over = overKey === line.key;
              return (
                <tr
                  key={line.key}
                  className={
                    over
                      ? overAfter
                        ? "border-b-2 border-b-[hsl(var(--neon-lime))] bg-accent/30"
                        : "border-t-2 border-t-[hsl(var(--neon-lime))] bg-accent/30"
                      : "border-b border-border last:border-0"
                  }
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const rect = event.currentTarget.getBoundingClientRect();
                    onDragOverLine(line.key, event.clientY > rect.top + rect.height / 2);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const rect = event.currentTarget.getBoundingClientRect();
                    onDropLine(line.key, event.clientY > rect.top + rect.height / 2);
                  }}
                >
                  <td className="px-2 py-1.5">
                    <button
                      type="button"
                      draggable
                      aria-label="Drag to move"
                      title="Drag to move"
                      className="cursor-grab text-muted-foreground active:cursor-grabbing"
                      onDragStart={(event) => {
                        onDragStart(line.key);
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", line.key);
                      }}
                      onDragEnd={onDragEnd}
                    >
                      <GripVertical className="h-4 w-4" />
                    </button>
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[hsl(var(--neon-lime))]"
                      checked={selected.includes(line.key)}
                      onChange={(e) => onToggle(line.key, e.target.checked)}
                      aria-label="Select line"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <Select
                      value={line.line_type}
                      onChange={(e) => {
                        const line_type = e.target.value;
                        const markup = DEFAULT_MARKUP[line_type];
                        const patch: Partial<DraftLine> = markup == null ? { line_type } : { line_type, markup };
                        const home = line_type.trim().toLowerCase();
                        const here = listLabel({ ...line, line_type }).trim().toLowerCase();
                        if (isPinnedType(line_type) || line.auto_group || home === here) {
                          patch.auto_group = true;
                          patch.group_label = "";
                        }
                        if (!isPinnedType(line_type)) patch.rate_mode = "custom";
                        onPatch(line.key, patch);
                      }}
                      className="h-8 min-w-[9.5rem]"
                      aria-label="Type"
                    >
                      {typeChoices(line).map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </Select>
                    {line.line_type === PRODUCT_TYPE ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="mt-1 h-7 w-full text-xs"
                        onClick={() => onAddProducts(line.key)}
                      >
                        Add
                      </Button>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5">
                    <textarea
                      value={line.description}
                      onChange={(e) => onPatch(line.key, { description: e.target.value })}
                      rows={Math.min(8, Math.max(2, line.description.split("\n").length))}
                      placeholder={
                        line.line_type === PRODUCT_TYPE
                          ? "Product name. Enter adds a note on the next line."
                          : "What this cost covers. Enter starts a new line."
                      }
                      aria-label="Description"
                      className="flex min-h-[2.5rem] w-full min-w-[16rem] resize-y rounded-md border border-input bg-background px-2 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    {line.job_number && line.line_type === "JobCard" ? (
                      <p className="mt-0.5 text-[10px] text-muted-foreground">Cabinet Flow {line.job_number}</p>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.quantity}
                      disabled={line.rate_mode === "project"}
                      onChange={(e) => onPatch(line.key, { quantity: e.target.value })}
                      className="h-8 w-20"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    {listKey(line.line_type) === "labour" ? (
                      <Select
                        value={line.rate_mode}
                        onChange={(e) => {
                          const rate_mode = e.target.value === "project" ? "project" : "custom";
                          if (rate_mode === "project") {
                            onPatch(line.key, { rate_mode, quantity: "1", auto_group: true, group_label: "" });
                            return;
                          }
                          onPatch(line.key, { rate_mode, rate: line.rate });
                        }}
                        className="mb-1 h-8 w-36"
                        aria-label="Labour amount"
                      >
                        <option value="custom">Custom amount</option>
                        <option value="project">Project costing</option>
                      </Select>
                    ) : null}
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.rate}
                      readOnly={line.rate_mode === "project"}
                      onChange={(e) => onPatch(line.key, { rate: e.target.value })}
                      className="h-8 w-28"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        step="0.01"
                        value={line.markup}
                        onChange={(e) => onPatch(line.key, { markup: e.target.value })}
                        className="h-8 w-20"
                      />
                      <span className="text-xs text-muted-foreground">%</span>
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(money.total)}</td>
                  {isPinnedType(line.line_type) ? null : (
                    <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(money.profit)}</td>
                  )}
                  <td className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      className="text-xs text-muted-foreground hover:text-destructive"
                      onClick={() => onRemove(line.key)}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
