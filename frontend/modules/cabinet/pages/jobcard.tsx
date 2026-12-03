"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronRight, GripVertical, MoreHorizontal, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { cabinetApi } from "@/modules/cabinet/lib/api";
import {
  changedSources,
  duplicateBlock,
  groupLines,
  keysToRemap,
  moveBlock,
  newGroupKey,
  pathHas,
  pathOf,
  newLineId,
  placeLabour,
  renderRows,
  toggleCollapsed,
} from "@/modules/cabinet/lib/line-layout";
import type { CabinetJob, CabinetJobLine, CabinetJobLineWrite, NestPlan, PricingResult } from "@/modules/cabinet/lib/types";
import { useJobPricing } from "@/modules/cabinet/lib/use-job-pricing";
import { AddProductDialog, type AddedProduct } from "@/modules/cabinet/pages/add-product-dialog";
import { OptimizationView } from "@/modules/cabinet/pages/optimization-view";
import { PricingSheet } from "@/modules/cabinet/pages/pricing-sheet";
import { fitsAfterTrim, sawForBoard, sheetSizeFromDetail, trimLimitText, type SawSettings } from "@/modules/cabinet/lib/beam-saw";
import { useCatalogueBoards } from "@/modules/cabinet/lib/timber-grain";
import { useAreaSawSettings, useSawSettings } from "@/modules/cabinet/lib/saw-settings";
import { measureForPrice } from "@/modules/practice/lib/price-basis";
import { practiceApi } from "@/modules/practice/lib/api";
import { cn } from "@/lib/utils";
import type { PracticeParty, PracticeProduct } from "@/modules/practice/lib/types";

function num(value: string | number | null | undefined): number {
  if (value == null || value === "") return 0;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function trimWarning(
  line: CabinetJobLine,
  detail: string | undefined,
  saw: SawSettings,
  boardFlags: { hasGrain?: boolean; allowTurn?: boolean },
): string | null {
  if (!detail || line.source_product_id != null) return null;
  const sheet = sheetSizeFromDetail(detail);
  if (!sheet) return null;
  const board = sawForBoard(saw, boardFlags);
  const length = num(line.length_mm);
  const width = num(line.width_mm);
  if (!(length > 0) || !(width > 0) || fitsAfterTrim(length, width, sheet.length, sheet.width, board)) return null;
  return trimLimitText(sheet.length, sheet.width, board.trim);
}

function dimensions(line: CabinetJobLine): string {
  const length = line.length_mm == null || line.length_mm === "" ? null : num(line.length_mm);
  const width = line.width_mm == null || line.width_mm === "" ? null : num(line.width_mm);
  if (length && width) return `${length} × ${width} mm`;
  if (length) return `${length} mm`;
  return "—";
}

function partLines(lines: CabinetJobLine[]): CabinetJobLine[] {
  return lines.filter((line) => line.source_product_id == null);
}

function sizeOrNull(value: string | number | null | undefined): number | null {
  if (value == null || value === "") return null;
  return num(value);
}

function toPartWrite(line: CabinetJobLine): CabinetJobLineWrite | null {
  if (line.source_product_id != null || !line.product_id) return null;
  return {
    product_id: line.product_id,
    quantity: num(line.quantity),
    length_mm: sizeOrNull(line.length_mm),
    width_mm: sizeOrNull(line.width_mm),
  };
}

function toSaveWrite(line: CabinetJobLine): CabinetJobLineWrite | null {
  if (!line.product_id) return null;
  const path = pathOf(line);
  return {
    product_id: line.product_id,
    quantity: num(line.quantity),
    length_mm: sizeOrNull(line.length_mm),
    width_mm: sizeOrNull(line.width_mm),
    notes: (line.notes || "").trim() || null,
    source_product_id: line.source_product_id ?? null,
    bundle_path: path.length ? path : null,
  };
}

function intersects(rect: { left: number; top: number; right: number; bottom: number }, box: DOMRect): boolean {
  return rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top;
}

function productFromLine(line: CabinetJobLine): PracticeProduct {
  const length = sizeOrNull(line.length_mm);
  const width = sizeOrNull(line.width_mm);
  const family = line.family || "quantitative";
  const area = family === "timber" || family === "square_meter";
  const hasSize = length != null && length > 0 && width != null && width > 0;
  return {
    id: line.product_id ?? 0,
    name: line.name,
    family,
    category: line.group_name ?? null,
    description: line.detail ?? null,
    supplier_stock_code: null,
    cut_and_edge: (area || family === "quantitative") && hasSize,
    price_basis: area ? (hasSize ? "square_meter" : "whole") : family === "linear_meter" ? "meter" : null,
    retail_price: line.unit_price,
    cost_price: line.unit_price,
    is_archived: false,
    created_at: "",
    updated_at: "",
  };
}

export type JobcardDesk = {
  clientsHref: string;
  clientFile: (partyId: number) => string;
  jobs: {
    get: (id: number) => Promise<CabinetJob>;
    update: (
      id: number,
      body: {
        party_id?: number;
        job_reference?: string | null;
        lines?: CabinetJobLineWrite[];
        arrange?: boolean;
      },
    ) => Promise<CabinetJob>;
    labourPreview: (lines: CabinetJobLineWrite[]) => Promise<CabinetJobLine[]>;
    pricing: (
      lines: Array<
        CabinetJobLineWrite & {
          detail?: string | null;
          name?: string | null;
          family?: string | null;
          unit_price?: number | null;
        }
      >,
    ) => Promise<PricingResult>;
    savePlan: (id: number, plan: NestPlan) => Promise<NestPlan>;
  };
  libraryTile?: { label: string; hint: string; note: string };
  /** Stone Flow export. The optimization window opens the Work Flow page preview. */
  shopPdf?: boolean;
};

const CABINET_DESK: JobcardDesk = {
  clientsHref: "/cabinet/clients",
  clientFile: (partyId) => `/cabinet/clients/file?id=${partyId}`,
  jobs: {
    get: cabinetApi.jobs.get,
    update: cabinetApi.jobs.update,
    labourPreview: cabinetApi.jobs.labourPreview,
    pricing: cabinetApi.jobs.pricing,
    savePlan: cabinetApi.jobs.savePlan,
  },
};

export function CabinetJobcardPage() {
  return <JobcardPage desk={CABINET_DESK} />;
}

export function JobcardPage({ desk }: { desk: JobcardDesk }) {
  const router = useRouter();
  const params = useSearchParams();
  const id = Number(params.get("id"));
  const validId = Number.isFinite(id) && id > 0;
  const [job, setJob] = useState<CabinetJob | null>(null);
  const [reference, setReference] = useState("");
  const [lines, setLines] = useState<CabinetJobLine[]>([]);
  const [clients, setClients] = useState<PracticeParty[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [printNote, setPrintNote] = useState<string | null>(null);
  const [stage, setStage] = useState<"products" | "pricing">("products");
  const [optimizeOpen, setOptimizeOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveClientId, setMoveClientId] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [selectedGroups, setSelectedGroups] = useState<Set<string>>(new Set());
  const [naming, setNaming] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [dropBefore, setDropBefore] = useState<number | "end" | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [editor, setEditor] = useState<{ lineId: number; draft: AddedProduct } | null>(null);
  const labourSeq = useRef(0);
  const editSeq = useRef(0);
  const lineClickRef = useRef<{ id: number; at: number } | null>(null);
  const lineOpenRef = useRef<{ id: number; at: number } | null>(null);
  const linesRef = useRef(lines);
  const dropRef = useRef<number | "end" | null>(null);
  const dragRef = useRef<{ kind: "line" | "group"; id: number | string } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const dismissedLabour = useRef(new Set<string>());
  const quietSources = useRef(new Set<number>());
  const mounted = useRef(true);
  const pricing = useJobPricing(lines, desk.jobs.pricing);
  const saw = useSawSettings();
  const areaSaw = useAreaSawSettings();
  const catalogue = useCatalogueBoards(lines.map((line) => line.product_id));
  const boards: Record<string, { grain: boolean; allowTurn: boolean }> = {};
  for (const [id, board] of Object.entries(catalogue)) {
    boards[id] = { grain: board.grain, allowTurn: board.allowTurn };
  }
  const sheetRows = (pricing.result?.rows ?? []).filter((row) => row.unit_label === "sheets");
  const areaRows = (pricing.result?.rows ?? []).filter((row) => {
    if (row.family !== "square_meter" || row.unit_label !== "m²" || row.product_id == null) return false;
    if (!catalogue[String(row.product_id)]?.cutAndEdge) return false;
    return lines.some(
      (line) =>
        line.source_product_id == null &&
        line.product_id === row.product_id &&
        num(line.length_mm) > 0 &&
        num(line.width_mm) > 0,
    );
  });
  const nestRows = [...sheetRows, ...areaRows];
  linesRef.current = lines;

  useEffect(() => {
    if (optimizeOpen && !pricing.loading && nestRows.length === 0) {
      setOptimizeOpen(false);
    }
  }, [optimizeOpen, pricing.loading, nestRows.length]);

  function setDrop(value: number | "end" | null) {
    dropRef.current = value;
    setDropBefore(value);
  }

  function clearSelection() {
    setSelectedIds(new Set());
    setSelectedGroups(new Set());
    setNaming(false);
    setNameError(null);
  }

  function lineIsChosen(line: CabinetJobLine): boolean {
    return selectedIds.has(line.id) || pathOf(line).some((node) => selectedGroups.has(node.key));
  }

  function chosenLines(source = lines): CabinetJobLine[] {
    return source.filter(
      (line) => selectedIds.has(line.id) || pathOf(line).some((node) => selectedGroups.has(node.key)),
    );
  }

  async function applyLabour(full: CabinetJobLine[], addFor: Set<number>): Promise<CabinetJobLine[] | null> {
    const seq = ++labourSeq.current;
    try {
      const parts = partLines(full);
      const labour = parts.length
        ? await desk.jobs.labourPreview(
            parts.flatMap((line) => {
              const write = toPartWrite(line);
              return write ? [write] : [];
            }),
          )
        : [];
      if (seq !== labourSeq.current || !mounted.current) return null;
      const next = placeLabour(full, labour, addFor);
      setLines(next);
      return next;
    } catch (e: unknown) {
      if (seq !== labourSeq.current) return null;
      setError(e instanceof Error ? e.message : "Could not work out the cutting labour");
      return null;
    }
  }

  function sourcesWithoutLabour(full: CabinetJobLine[]): Set<number> {
    const quiet = new Set<number>();
    for (const line of full) {
      if (line.source_product_id != null || line.product_id == null) continue;
      if (!full.some((item) => item.source_product_id === line.product_id)) quiet.add(line.product_id);
    }
    return quiet;
  }

  function forgiveDismissed(sourceIds: Set<number>) {
    for (const source of sourceIds) quietSources.current.delete(source);
    for (const key of [...dismissedLabour.current]) {
      const source = Number(key.split(":")[0]);
      if (sourceIds.has(source)) dismissedLabour.current.delete(key);
    }
  }

  function missingLabourSources(full: CabinetJobLine[]): Set<number> {
    const addFor = new Set<number>();
    const sources = new Set<number>();
    for (const line of full) {
      if (line.source_product_id == null && line.product_id != null) sources.add(line.product_id);
    }
    for (const source of sources) {
      const hasSlot = full.some((line) => line.source_product_id === source);
      const dismissed = [...dismissedLabour.current].some((key) => key.startsWith(`${source}:`));
      if (!hasSlot && !dismissed && !quietSources.current.has(source)) addFor.add(source);
    }
    return addFor;
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!validId) return;
    let cancelled = false;
    desk.jobs
      .get(id)
      .then((row) => {
        if (cancelled) return;
        setJob(row);
        setReference(row.job_reference || "");
        setLines(row.lines);
        setMoveClientId(String(row.party_id));
        clearSelection();
        dismissedLabour.current = new Set();
        quietSources.current = sourcesWithoutLabour(row.lines);
        if (partLines(row.lines).length) void applyLabour(row.lines, new Set());
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not open jobcard");
      });
    practiceApi.parties
      .list("client", false, undefined, 200)
      .then((rows) => {
        if (!cancelled) setClients(rows);
      })
      .catch(() => {
        if (!cancelled) setClients([]);
      });
    return () => {
      cancelled = true;
    };
    // applyLabour reads stable setters and the labour sequence ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk, id, validId]);

  function leave() {
    if (!job) {
      router.push(desk.clientsHref);
      return;
    }
    router.push(desk.clientFile(job.party_id));
  }

  async function saveLines(body: { party_id?: number; andClose?: boolean }) {
    if (!job) return;
    setBusy(true);
    try {
      setError(null);
      const placed = await applyLabour(lines, missingLabourSources(lines));
      if (!placed) return;
      const saved = await desk.jobs.update(job.id, {
        party_id: body.party_id,
        job_reference: reference.trim() || null,
        lines: placed.flatMap((line) => {
          const write = toSaveWrite(line);
          return write ? [write] : [];
        }),
        arrange: true,
      });
      setJob(saved);
      setReference(saved.job_reference || "");
      setLines(saved.lines);
      dismissedLabour.current = new Set();
      quietSources.current = sourcesWithoutLabour(saved.lines);
      clearSelection();
      setMoveOpen(false);
      if (body.andClose) router.push(desk.clientFile(saved.party_id));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not save jobcard");
    } finally {
      setBusy(false);
    }
  }

  function addProduct(pick: AddedProduct) {
    const family = pick.product.family || "quantitative";
    const unit = num(pick.product.retail_price);
    const vatOn = Boolean(job?.vat_enabled);
    const rate = num(job?.vat_rate);
    const measure = measureForPrice(family, pick.product.price_basis, pick.quantity, pick.lengthMm, pick.widthMm);
    if (measure == null) return;
    const ex = Math.round(measure * unit * 100) / 100;
    const vat = vatOn ? Math.round(ex * (rate / 100) * 100) / 100 : 0;
    const next: CabinetJobLine = {
      id: newLineId(),
      product_id: pick.product.id,
      sort_order: lines.length,
      quantity: pick.quantity,
      name: pick.product.name,
      family,
      group_name: pick.product.category || null,
      length_mm: pick.lengthMm,
      width_mm: pick.widthMm,
      notes: pick.notes.trim() || null,
      unit_price: unit,
      vat_rate: vatOn ? rate : 0,
      line_ex_vat: ex,
      vat_amount: vat,
      line_total: Math.round((ex + vat) * 100) / 100,
    };
    const full = [...lines, next];
    const changed = changedSources(lines, full);
    forgiveDismissed(changed);
    setLines(full);
    void applyLabour(full, changed);
  }

  function openLineEditor(line: CabinetJobLine) {
    if (busy) return;
    const now = performance.now();
    const recent = lineOpenRef.current;
    if (recent && recent.id === line.id && now - recent.at < 350) return;
    lineOpenRef.current = { id: line.id, at: now };
    const quantity = num(line.quantity);
    setEditor({
      lineId: line.id,
      draft: {
        product: productFromLine(line),
        quantity: quantity > 0 ? quantity : 1,
        lengthMm: sizeOrNull(line.length_mm),
        widthMm: sizeOrNull(line.width_mm),
        notes: line.notes || "",
      },
    });
    if (line.product_id == null) return;
    const seq = ++editSeq.current;
    const lineId = line.id;
    practiceApi.products
      .get(line.product_id)
      .then((product) => {
        if (!mounted.current || seq !== editSeq.current) return;
        setEditor((current) => {
          if (!current || current.lineId !== lineId) return current;
          return { ...current, draft: { ...current.draft, product } };
        });
      })
      .catch(() => {
        // The sizes already stored on the line are enough to edit it.
      });
  }

  function updateLine(lineId: number, pick: AddedProduct) {
    const currentLines = linesRef.current;
    const current = currentLines.find((line) => line.id === lineId);
    if (!current) return;
    const family = pick.product.family || current.family || "quantitative";
    const unit = num(pick.product.retail_price);
    const vatOn = Boolean(job?.vat_enabled);
    const rate = num(job?.vat_rate);
    const measure = measureForPrice(family, pick.product.price_basis, pick.quantity, pick.lengthMm, pick.widthMm);
    if (measure == null) return;
    const ex = Math.round(measure * unit * 100) / 100;
    const vat = vatOn ? Math.round(ex * (rate / 100) * 100) / 100 : 0;
    const nextLine: CabinetJobLine = {
      ...current,
      product_id: pick.product.id > 0 ? pick.product.id : current.product_id,
      quantity: pick.quantity,
      name: pick.product.name,
      family,
      group_name: (pick.product.category || "").trim() || null,
      length_mm: pick.lengthMm,
      width_mm: pick.widthMm,
      notes: pick.notes.trim() || null,
      unit_price: unit,
      vat_rate: vatOn ? rate : 0,
      line_ex_vat: ex,
      vat_amount: vat,
      line_total: Math.round((ex + vat) * 100) / 100,
    };
    const full = currentLines.map((line) => (line.id === lineId ? nextLine : line));
    const changed = changedSources(currentLines, full);
    forgiveDismissed(changed);
    setLines(full);
    if (current.source_product_id == null) void applyLabour(full, changed);
  }

  function removeLines(targets: CabinetJobLine[]) {
    if (!targets.length) return;
    const ids = new Set(targets.map((line) => line.id));
    for (const line of targets) {
      if (line.source_product_id != null && line.product_id != null) {
        dismissedLabour.current.add(`${line.source_product_id}:${line.product_id}`);
      }
    }
    const remaining = lines.filter((line) => !ids.has(line.id));
    const changed = changedSources(lines, remaining);
    forgiveDismissed(changed);
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const lineId of ids) next.delete(lineId);
      return next;
    });
    setSelectedGroups(new Set());
    setNaming(false);
    setLines(remaining);
    if (changed.size) void applyLabour(remaining, changed);
  }

  function deleteLine(line: CabinetJobLine) {
    if (!window.confirm(`Are you sure you want to delete ${line.name}?`)) return;
    removeLines([line]);
  }

  function deleteGroup(key: string, name: string) {
    const members = lines.filter((line) => pathHas(line, key));
    if (!members.length) return;
    if (!window.confirm(`Are you sure you want to delete ${name}?`)) return;
    removeLines(members);
  }

  function deleteSelected() {
    const targets = chosenLines();
    if (!targets.length) return;
    const question =
      targets.length === 1
        ? `Are you sure you want to delete ${targets[0].name}?`
        : `Are you sure you want to delete ${targets.length} selected items?`;
    if (!window.confirm(question)) return;
    removeLines(targets);
  }

  function duplicateSelected() {
    const targets = chosenLines();
    if (!targets.length) return;
    const ids = new Set(targets.map((line) => line.id));
    const previous = new Set(lines.map((line) => line.id));
    const next = duplicateBlock(lines, ids, keysToRemap(lines, ids, selectedGroups));
    const changed = changedSources(lines, next);
    forgiveDismissed(changed);
    setSelectedIds(new Set(next.filter((line) => !previous.has(line.id)).map((line) => line.id)));
    setSelectedGroups(new Set());
    setLines(next);
    if (changed.size) void applyLabour(next, changed);
  }

  function createGroup() {
    const name = groupName.trim();
    if (!name) {
      setNameError("Enter a group name.");
      return;
    }
    const targets = chosenLines();
    if (!targets.length) return;
    const node = { key: newGroupKey(), name: name.slice(0, 120), collapsed: false };
    setLines(groupLines(lines, targets.map((line) => line.id), node));
    setSelectedIds(new Set());
    setSelectedGroups(new Set([node.key]));
    setNaming(false);
    setGroupName("");
    setNameError(null);
  }

  function toggleLine(line: CabinetJobLine) {
    const owning = pathOf(line).filter((node) => selectedGroups.has(node.key));
    if (owning.length) {
      const nextGroups = new Set(selectedGroups);
      const nextIds = new Set(selectedIds);
      for (const node of owning) {
        nextGroups.delete(node.key);
        for (const item of lines) {
          if (item.id !== line.id && pathHas(item, node.key)) nextIds.add(item.id);
        }
      }
      nextIds.delete(line.id);
      setSelectedGroups(nextGroups);
      setSelectedIds(nextIds);
      return;
    }
    const nextIds = new Set(selectedIds);
    if (nextIds.has(line.id)) nextIds.delete(line.id);
    else nextIds.add(line.id);
    setSelectedIds(nextIds);
  }

  function toggleGroup(key: string) {
    const next = new Set(selectedGroups);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelectedGroups(next);
  }

  function startDrag(event: React.PointerEvent<HTMLElement>, kind: "line" | "group", dragId: number | string) {
    if (busy) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { kind, id: dragId };
    setDrop(null);
  }

  function onDragMove(event: React.PointerEvent<HTMLElement>) {
    if (!dragRef.current || !listRef.current) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
    if (!hit) return;
    if (hit.closest("[data-drop-end]")) {
      setDrop("end");
      return;
    }
    const row = hit.closest("[data-drop-id]") as HTMLElement | null;
    if (!row || !listRef.current.contains(row)) return;
    const dropId = Number(row.dataset.dropId);
    if (!Number.isFinite(dropId)) return;
    const rect = row.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    if (!after) {
      setDrop(dropId);
      return;
    }
    const rows = [...listRef.current.querySelectorAll<HTMLElement>("[data-drop-id]")].filter(
      (item) => item.getClientRects().length > 0,
    );
    const index = rows.indexOf(row);
    const next = rows.slice(index + 1).find((item) => Number(item.dataset.dropId) !== dropId);
    setDrop(next ? Number(next.dataset.dropId) : "end");
  }

  function onDragEnd() {
    const drag = dragRef.current;
    dragRef.current = null;
    const before = dropRef.current;
    setDrop(null);
    if (!drag || before == null || busy) return;
    const current = linesRef.current;
    const blockIds =
      drag.kind === "line"
        ? [Number(drag.id)]
        : current.filter((line) => pathHas(line, String(drag.id))).map((line) => line.id);
    if (!blockIds.length) return;
    setLines(moveBlock(current, blockIds, before === "end" ? null : before));
  }

  function onSheetPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const startTarget = event.target as HTMLElement;
    if (startTarget.closest("[data-select-ignore], button, input, textarea, select, a, label")) return;
    const sheet = event.currentTarget;
    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) {
        moved = true;
        lineClickRef.current = null;
        if (!sheet.hasPointerCapture(ev.pointerId)) {
          try {
            sheet.setPointerCapture(ev.pointerId);
          } catch {
            // The pointer can already be up.
          }
        }
      }
      const rect = {
        left: Math.min(startX, ev.clientX),
        top: Math.min(startY, ev.clientY),
        right: Math.max(startX, ev.clientX),
        bottom: Math.max(startY, ev.clientY),
      };
      setMarquee({ x: rect.left, y: rect.top, w: rect.right - rect.left, h: rect.bottom - rect.top });
      const root = listRef.current;
      if (!root) return;
      const lineIds = new Set<number>();
      const groupKeys = new Set<string>();
      root.querySelectorAll<HTMLElement>("[data-line-id]").forEach((el) => {
        const lineId = Number(el.dataset.lineId);
        if (Number.isFinite(lineId) && intersects(rect, el.getBoundingClientRect())) lineIds.add(lineId);
      });
      root.querySelectorAll<HTMLElement>("[data-group-key]").forEach((el) => {
        const key = el.dataset.groupKey;
        if (key && intersects(rect, el.getBoundingClientRect())) groupKeys.add(key);
      });
      setSelectedIds(lineIds);
      setSelectedGroups(groupKeys);
    };
    const onUp = () => {
      sheet.removeEventListener("pointermove", onMove);
      sheet.removeEventListener("pointerup", onUp);
      setMarquee(null);
      if (moved) return;
      const row = startTarget.closest("[data-line-id]") as HTMLElement | null;
      const lineId = row ? Number(row.dataset.lineId) : NaN;
      const at = performance.now();
      const last = lineClickRef.current;
      if (row && Number.isFinite(lineId) && last && last.id === lineId && at - last.at <= 500) {
        lineClickRef.current = null;
        const line = linesRef.current.find((item) => item.id === lineId);
        if (line) openLineEditor(line);
      } else if (row && Number.isFinite(lineId)) {
        lineClickRef.current = { id: lineId, at };
      } else {
        lineClickRef.current = null;
      }
      const hit = startTarget.closest("[data-line-id], [data-group-key]");
      if (!hit) clearSelection();
    };
    sheet.addEventListener("pointermove", onMove);
    sheet.addEventListener("pointerup", onUp);
  }

  if (!validId) {
    return <p className="text-sm text-muted-foreground">Open a jobcard from a client.</p>;
  }
  if (!job) {
    return <p className="text-sm text-muted-foreground">{error || "Opening jobcard…"}</p>;
  }

  const chosen = chosenLines();
  const rows = renderRows(lines);
  let dropPainted = false;
  function dropMark(dropId: number, hidden: boolean): string {
    if (hidden || dropBefore !== dropId || dropPainted) return "";
    dropPainted = true;
    return "shadow-[inset_0_2px_0_0_hsl(var(--primary))]";
  }

  return (
    <div className="-m-4 flex min-h-[calc(100vh-4rem)] md:-m-6">
      <aside className="flex w-64 shrink-0 flex-col gap-4 border-r border-border bg-card/60 p-4">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Jobcard</p>
          <p className="text-2xl font-semibold tracking-tight">{job.number}</p>
        </div>

        <div className="space-y-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-medium leading-snug">{job.client_name}</p>
            <button
              type="button"
              className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Change client"
              onClick={() => {
                setMoveClientId(String(job.party_id));
                setMoveOpen((open) => !open);
              }}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
          {moveOpen && (
            <div className="space-y-2 rounded-lg border border-border bg-background p-2">
              <Label className="text-xs">Move to client</Label>
              <Select value={moveClientId} onChange={(e) => setMoveClientId(e.target.value)}>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                  </option>
                ))}
              </Select>
              <Button
                type="button"
                size="sm"
                className="w-full"
                disabled={busy}
                onClick={() => void saveLines({ party_id: Number(moveClientId) })}
              >
                Save
              </Button>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <Label>Job reference</Label>
          <Input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Your reference"
            autoComplete="off"
          />
        </div>

        <div className="flex flex-col gap-1">
          <button
            type="button"
            className={cn(
              "rounded-md px-3 py-2 text-left text-sm",
              stage === "products" ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/50",
            )}
            onClick={() => setStage("products")}
          >
            Products
          </button>
          <button
            type="button"
            className={cn(
              "rounded-md px-3 py-2 text-left text-sm",
              stage === "pricing" ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/50",
            )}
            onClick={() => setStage("pricing")}
          >
            Pricing
          </button>
          {nestRows.length > 0 && (
            <button
              type="button"
              className="rounded-md px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent/50"
              onClick={() => setOptimizeOpen(true)}
            >
              Optimization
            </button>
          )}
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="mt-auto flex flex-col gap-2">
          <Button type="button" disabled={busy} onClick={() => void saveLines({})}>
            Save
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void saveLines({ andClose: true })}>
            Save and Close
          </Button>
          <Button type="button" variant="ghost" onClick={leave}>
            Close
          </Button>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <style>{`
          tr.jobcard-collapsed { display: none; }
          @media print {
            body * { visibility: hidden; }
            .jobcard-sheet, .jobcard-sheet * { visibility: visible; }
            .jobcard-sheet { position: absolute; left: 0; top: 0; width: 100%; background: white; color: black; }
            .no-print { display: none !important; }
            tr.jobcard-collapsed { display: table-row !important; visibility: visible !important; }
            tr.jobcard-collapsed * { visibility: visible !important; }
          }
        `}</style>
        <div className="no-print flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
          {stage === "products" && (
            <Button type="button" size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="mr-1 h-4 w-4" />
              Add
            </Button>
          )}
          <div className="relative z-30">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="bg-card text-foreground"
              onClick={() => {
                setPrintOpen((open) => !open);
                setPrintNote(null);
              }}
            >
              Print
            </Button>
            {printOpen && (
              <div className="absolute left-0 z-30 mt-1 w-56 rounded-lg border border-border bg-card p-1 text-card-foreground shadow-lg">
                <button
                  type="button"
                  className="block w-full rounded-md px-3 py-2 text-left text-sm text-card-foreground hover:bg-accent"
                  onClick={() =>
                    setPrintNote(
                      "Quote uses the Work Flow default quote template. It follows the optimizer, which only nests products ticked Cut and Edge.",
                    )
                  }
                >
                  Quote
                </button>
                <button
                  type="button"
                  className="block w-full rounded-md px-3 py-2 text-left text-sm text-card-foreground hover:bg-accent"
                  onClick={() => {
                    setPrintOpen(false);
                    setPrintNote(null);
                    window.print();
                  }}
                >
                  Jobcard
                </button>
                <button
                  type="button"
                  disabled
                  className="block w-full rounded-md px-3 py-2 text-left text-sm text-muted-foreground"
                >
                  Cutting list · Coming soon
                </button>
              </div>
            )}
          </div>
          {stage === "products" && chosen.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">{chosen.length} selected</span>
              <Button type="button" size="sm" variant="outline" className="bg-card text-foreground" onClick={duplicateSelected}>
                Duplicate selected
              </Button>
              <Button type="button" size="sm" variant="outline" className="bg-card text-foreground" onClick={deleteSelected}>
                Delete selected
              </Button>
              {naming ? (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    createGroup();
                  }}
                >
                  <Input
                    value={groupName}
                    onChange={(event) => {
                      setGroupName(event.target.value);
                      setNameError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setNaming(false);
                        setGroupName("");
                        setNameError(null);
                      }
                    }}
                    placeholder="Group name"
                    maxLength={120}
                    autoFocus
                    className="h-8 w-40"
                  />
                  <Button type="submit" size="sm">
                    Create
                  </Button>
                  {nameError && <span className="text-xs text-destructive">{nameError}</span>}
                </form>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="bg-card text-foreground"
                  onClick={() => {
                    setNaming(true);
                    setNameError(null);
                  }}
                >
                  Group selected
                </Button>
              )}
            </div>
          )}
          {printNote && <p className="max-w-md text-xs text-muted-foreground">{printNote}</p>}
        </div>

        {stage === "pricing" ? (
          <PricingSheet
            result={pricing.result}
            error={pricing.error}
            number={job.number}
            clientName={job.client_name}
            reference={reference}
          />
        ) : (
        <div
          ref={listRef}
          className="jobcard-sheet relative flex-1 select-none overflow-auto p-4"
          onPointerDown={onSheetPointerDown}
        >
          <div className="mb-4 hidden print:block">
            <p className="text-lg font-semibold">{job.number}</p>
            <p>{job.client_name}</p>
            {reference ? <p>{reference}</p> : null}
          </div>
          {lines.length === 0 ? (
            <p className="text-sm text-muted-foreground">No products on this jobcard yet.</p>
          ) : (
            <>
            <p className="no-print mb-2 text-xs text-muted-foreground">Double-click a line to change its quantity or size.</p>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  <th className="no-print w-8 py-2" />
                  <th className="no-print w-8 py-2" />
                  <th className="py-2 pr-3 font-semibold">Qty</th>
                  <th className="py-2 pr-3 font-semibold">Name</th>
                  <th className="py-2 pr-3 font-semibold">Dimensions</th>
                  <th className="no-print w-8 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  if (row.kind === "group") {
                    return (
                      <tr
                        key={`group-${row.key}-${row.anchorId}`}
                        data-group-key={row.key}
                        data-drop-id={row.anchorId}
                        className={cn(
                          "border-b border-border/70",
                          row.hidden && "jobcard-collapsed",
                          !row.hidden && selectedGroups.has(row.key) && "bg-accent/60",
                          dropMark(row.anchorId, row.hidden),
                        )}
                      >
                        <td className="no-print py-1.5">
                          <input
                            type="checkbox"
                            data-select-ignore
                            className="h-3.5 w-3.5"
                            checked={selectedGroups.has(row.key)}
                            aria-label={`Select ${row.name}`}
                            onPointerDown={(event) => event.stopPropagation()}
                            onChange={() => toggleGroup(row.key)}
                          />
                        </td>
                        <td className="no-print py-1.5">
                          <button
                            type="button"
                            data-select-ignore
                            className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:text-foreground active:cursor-grabbing"
                            aria-label={`Drag ${row.name}`}
                            onPointerDown={(event) => startDrag(event, "group", row.key)}
                            onPointerMove={onDragMove}
                            onPointerUp={onDragEnd}
                            onPointerCancel={onDragEnd}
                          >
                            <GripVertical className="h-3.5 w-3.5" />
                          </button>
                        </td>
                        <td colSpan={3} className="py-1.5 pr-3">
                          <div className="flex items-center gap-1" style={{ paddingLeft: `${row.depth * 1.25}rem` }}>
                            <button
                              type="button"
                              data-select-ignore
                              className="no-print rounded p-0.5 text-muted-foreground hover:text-foreground"
                              aria-label={row.collapsed ? `Expand ${row.name}` : `Collapse ${row.name}`}
                              aria-expanded={!row.collapsed}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={() => setLines(toggleCollapsed(lines, row.key))}
                            >
                              {row.collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                            </button>
                            <span className="font-medium">{row.name}</span>
                            <span className="text-xs text-muted-foreground">
                              {row.count} {row.count === 1 ? "item" : "items"}
                            </span>
                          </div>
                        </td>
                        <td className="no-print py-1.5 text-right">
                          <button
                            type="button"
                            data-select-ignore
                            className="rounded p-1 text-muted-foreground hover:text-foreground"
                            aria-label={`Remove ${row.name}`}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={() => deleteGroup(row.key, row.name)}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  }
                  const line = row.line;
                  const chosenLine = lineIsChosen(line);
                  const sheetDetail = line.product_id == null ? undefined : sheetRows.find((item) => item.product_id === line.product_id)?.detail;
                  const flags = boards[String(line.product_id)];
                  const overTrim = trimWarning(line, sheetDetail, line.family === "square_meter" ? areaSaw : saw, {
                    hasGrain: flags?.grain,
                    allowTurn: flags?.allowTurn,
                  });
                  return (
                    <tr
                      key={line.id}
                      data-line-id={line.id}
                      data-drop-id={line.id}
                      title={overTrim || "Double-click to edit"}
                      className={cn(
                        "border-b border-border/70",
                        line.product_id != null && "cursor-pointer",
                        row.hidden && "jobcard-collapsed",
                        overTrim ? "bg-destructive/15" : !row.hidden && chosenLine && "bg-accent/60",
                        dropMark(line.id, row.hidden),
                      )}
                      onDoubleClick={(event) => {
                        const target = event.target as HTMLElement;
                        if (target.closest("button, input, textarea, select, a, label")) return;
                        void openLineEditor(line);
                      }}
                    >
                      <td className="no-print py-2">
                        <input
                          type="checkbox"
                          data-select-ignore
                          className="h-3.5 w-3.5"
                          checked={chosenLine}
                          aria-label={`Select ${line.name}`}
                          onPointerDown={(event) => event.stopPropagation()}
                          onChange={() => toggleLine(line)}
                        />
                      </td>
                      <td className="no-print py-2">
                        <button
                          type="button"
                          data-select-ignore
                          className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:text-foreground active:cursor-grabbing"
                          aria-label={`Drag ${line.name}`}
                          onPointerDown={(event) => startDrag(event, "line", line.id)}
                          onPointerMove={onDragMove}
                          onPointerUp={onDragEnd}
                          onPointerCancel={onDragEnd}
                        >
                          <GripVertical className="h-3.5 w-3.5" />
                        </button>
                      </td>
                      <td
                        className="py-2 pr-3 tabular-nums"
                        style={{ paddingLeft: `${row.depth * 1.25 + (line.source_product_id ? 0.75 : 0)}rem` }}
                      >
                        {num(line.quantity)}
                      </td>
                      <td className="py-2 pr-3">
                        <div className={cn("font-medium", overTrim && "text-destructive")}>{line.name}</div>
                        {line.notes ? <div className="whitespace-pre-wrap text-xs text-muted-foreground">{line.notes}</div> : null}
                        {overTrim ? <div className="text-xs font-medium text-destructive">{overTrim}</div> : null}
                        {line.detail ? (
                          <div className="text-xs text-muted-foreground">{line.detail}</div>
                        ) : line.group_name ? (
                          <div className="text-xs text-muted-foreground">{line.group_name}</div>
                        ) : null}
                      </td>
                      <td className={cn("py-2 pr-3", overTrim ? "font-medium text-destructive" : "text-muted-foreground")}>{dimensions(line)}</td>
                      <td className="no-print py-2 text-right">
                        <button
                          type="button"
                          data-select-ignore
                          className="rounded p-1 text-muted-foreground hover:text-foreground"
                          aria-label={`Remove ${line.name}`}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={() => deleteLine(line)}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </>
          )}
          {lines.length > 0 && (
            <div
              data-drop-end
              className={cn("no-print mt-1 h-8 rounded-md", dropBefore === "end" && "bg-primary/15")}
            />
          )}
        </div>
        )}
      </section>

      {marquee && (
        <div
          className="pointer-events-none fixed z-40 border border-primary bg-primary/15"
          style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
        />
      )}
      <AddProductDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAdd={addProduct}
        libraryTile={desk.libraryTile}
      />
      {editor && (
        <AddProductDialog
          key={editor.lineId}
          open
          editing={editor.draft}
          onClose={() => setEditor(null)}
          onAdd={(pick) => updateLine(editor.lineId, pick)}
          libraryTile={desk.libraryTile}
        />
      )}
      {optimizeOpen && nestRows.length > 0 ? (
        <OptimizationView
          rows={nestRows}
          lines={lines}
          number={job.number}
          clientName={job.client_name}
          reference={reference}
          plan={job.nest_plan}
          onSavePlan={async (plan) => {
            const saved = await desk.jobs.savePlan(job.id, plan);
            setJob((current) => (current ? { ...current, nest_plan: saved } : current));
            return saved;
          }}
          onClose={() => setOptimizeOpen(false)}
          shopPdf={desk.shopPdf}
        />
      ) : null}
    </div>
  );
}
