/**
 * Optimization report laid over a finished nest.
 * Part positions stay as the packer left them. This file only reads them:
 * repeated layouts collapse, keep-offcuts are measured, and beam-saw cuts are numbered.
 */

import { usableBox, zeroTrim, type NestResult, type NestSheet, type PlacedPanel, type TrimInsets, type UnfitPiece } from "./beam-saw";

export const OFFCUT_MIN_LENGTH = 300;
export const OFFCUT_MIN_WIDTH = 100;

const EPS = 0.05;

export type OffcutRect = {
  x: number;
  y: number;
  length: number;
  width: number;
  keep: boolean;
};

export type SawCut = {
  n: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  length: number;
  type: "rip" | "cross" | "trim";
};

export type LayoutReport = {
  sheet: NestSheet;
  quantity: number;
  sheetFrom: number;
  sheetTo: number;
  offcuts: OffcutRect[];
  cuts: SawCut[];
  guillotine: boolean;
  cutLength: number;
};

export type EdgingTotal = { code: string; metres: number };

export type KeepRow = {
  material: string;
  length: number;
  width: number;
  sheetFrom: number;
  sheetTo: number;
};

export type MaterialReport = {
  key: string;
  name: string;
  thickness: number | null;
  hasGrain: boolean;
  sized: boolean;
  sheetLength: number;
  sheetWidth: number;
  bladeMm: number;
  trim: TrimInsets;
  pricedSheets: number;
  /** Square Meter rows are priced by the area entered, so the sheet count is not a price. */
  areaCharge: boolean;
  imageHref: string | null;
  layouts: number;
  sheets: number;
  parts: number;
  usedMm2: number;
  sheetMm2: number;
  wastePercent: number;
  cutLength: number;
  edging: EdgingTotal[];
  unfit: UnfitPiece[];
  layoutReports: LayoutReport[];
};

export type JobReport = {
  materials: MaterialReport[];
  sheets: number;
  parts: number;
  usedMm2: number;
  sheetMm2: number;
  wastePercent: number;
  cutLength: number;
  edging: EdgingTotal[];
  keeps: KeepRow[];
  unfit: { material: string; piece: UnfitPiece }[];
};

export type MaterialInput = {
  key: string;
  name: string;
  thickness: number | null;
  hasGrain: boolean;
  pricedSheets: number;
  areaCharge?: boolean;
  imageHref?: string | null;
  result: NestResult;
};

type Rect = { x: number; y: number; w: number; h: number };
type RawCut = { type: "rip" | "cross"; x1: number; y1: number; x2: number; y2: number; length: number };

const EDGING_COLOURS = ["#1f6feb", "#c2410c", "#7c3aed", "#0f766e", "#a16207", "#be123c"];

export function partTitle(panel: { name: string; cabinetName?: string }): string {
  const name = panel.name.trim() || "Panel";
  const cabinet = panel.cabinetName?.trim() || "";
  return cabinet ? `${cabinet} · ${name}` : name;
}

export function parseEdging(code: string): { lengths: number; widths: number } | null {
  const match = code.trim().match(/^E?(\d+)L(\d+)W$/i);
  if (!match) return null;
  return { lengths: Math.min(2, Number(match[1])), widths: Math.min(2, Number(match[2])) };
}

/** Which drawn sides carry edging. Length sides turn with the part. */
export function edgingEdges(code: string, rotated: boolean): { top: boolean; right: boolean; bottom: boolean; left: boolean } {
  const parsed = parseEdging(code);
  const none = { top: false, right: false, bottom: false, left: false };
  if (!parsed) return none;
  const lengthOn = [parsed.lengths >= 1, parsed.lengths >= 2];
  const widthOn = [parsed.widths >= 1, parsed.widths >= 2];
  if (!rotated) {
    return { top: lengthOn[0], bottom: lengthOn[1], left: widthOn[0], right: widthOn[1] };
  }
  return { top: widthOn[0], right: lengthOn[0], bottom: widthOn[1], left: lengthOn[1] };
}

export function edgingMetres(panel: PlacedPanel): number {
  const parsed = parseEdging(panel.edging);
  if (!parsed) return 0;
  return (parsed.lengths * panel.length + parsed.widths * panel.width) / 1000;
}

export function edgingColour(code: string, codes: string[]): string {
  const index = Math.max(0, codes.indexOf(code));
  return EDGING_COLOURS[index % EDGING_COLOURS.length];
}

function roundKey(value: number): number {
  return Math.round(value * 10) / 10;
}

function layoutKey(sheet: NestSheet): string {
  const parts = sheet.panels
    .map((panel) =>
      [
        roundKey(panel.x),
        roundKey(panel.y),
        roundKey(panel.length),
        roundKey(panel.width),
        panel.rotated ? 1 : 0,
        panel.name,
        panel.cabinetName || "",
        panel.edging || "",
      ].join(",")
    )
    .sort()
    .join(";");
  return `${roundKey(sheet.length)}x${roundKey(sheet.width)}|${parts}`;
}

function panelArea(panel: PlacedPanel): number {
  return Math.max(0, panel.placedLength) * Math.max(0, panel.placedWidth);
}

function addEdging(target: Map<string, number>, panel: PlacedPanel, times: number) {
  const metres = edgingMetres(panel) * times;
  if (!(metres > 0)) return;
  const code = panel.edging.trim();
  target.set(code, (target.get(code) || 0) + metres);
}

function edgingList(map: Map<string, number>): EdgingTotal[] {
  return Array.from(map.entries())
    .map(([code, metres]) => ({ code, metres }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

export function keepOffcuts(sheet: NestSheet, trim: TrimInsets, blade: number): OffcutRect[] {
  const box = usableBox(sheet.length, sheet.width, trim);
  const usable: Rect = {
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
  };
  if (usable.w <= 1 || usable.h <= 1) return [];
  let free: Rect[] = [usable];
  for (const panel of sheet.panels) {
    free = subtractAll(free, { x: panel.x, y: panel.y, w: panel.placedLength, h: panel.placedWidth });
  }
  free = mergeRects(free);
  const kerf = Math.max(blade, 0) + 1;
  return free
    .filter((rect) => rect.w > kerf && rect.h > kerf)
    .map((rect) => {
      const length = Math.max(rect.w, rect.h);
      const width = Math.min(rect.w, rect.h);
      const keep = length + EPS >= OFFCUT_MIN_LENGTH && width + EPS >= OFFCUT_MIN_WIDTH;
      return { x: rect.x, y: rect.y, length: rect.w, width: rect.h, keep };
    });
}

function subtractAll(free: Rect[], block: Rect): Rect[] {
  const next: Rect[] = [];
  for (const rect of free) next.push(...subtractOne(rect, block));
  return next.filter((rect) => rect.w > 1 && rect.h > 1);
}

function subtractOne(rect: Rect, block: Rect): Rect[] {
  const x1 = Math.max(rect.x, block.x);
  const y1 = Math.max(rect.y, block.y);
  const x2 = Math.min(rect.x + rect.w, block.x + block.w);
  const y2 = Math.min(rect.y + rect.h, block.y + block.h);
  if (x2 - x1 <= EPS || y2 - y1 <= EPS) return [rect];
  const pieces: Rect[] = [];
  if (x1 - rect.x > EPS) pieces.push({ x: rect.x, y: rect.y, w: x1 - rect.x, h: rect.h });
  if (rect.x + rect.w - x2 > EPS) pieces.push({ x: x2, y: rect.y, w: rect.x + rect.w - x2, h: rect.h });
  if (y1 - rect.y > EPS) pieces.push({ x: x1, y: rect.y, w: Math.max(0, x2 - x1), h: y1 - rect.y });
  if (rect.y + rect.h - y2 > EPS) pieces.push({ x: x1, y: y2, w: Math.max(0, x2 - x1), h: rect.y + rect.h - y2 });
  return pieces;
}

function mergeRects(rects: Rect[]): Rect[] {
  const list = rects.map((rect) => ({ ...rect }));
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < list.length && !merged; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const sameRow = Math.abs(a.y - b.y) < EPS && Math.abs(a.h - b.h) < EPS;
        const sameCol = Math.abs(a.x - b.x) < EPS && Math.abs(a.w - b.w) < EPS;
        if (sameRow && Math.abs(a.x + a.w - b.x) < EPS) {
          a.w += b.w;
          list.splice(j, 1);
          merged = true;
          break;
        }
        if (sameRow && Math.abs(b.x + b.w - a.x) < EPS) {
          a.x = b.x;
          a.w += b.w;
          list.splice(j, 1);
          merged = true;
          break;
        }
        if (sameCol && Math.abs(a.y + a.h - b.y) < EPS) {
          a.h += b.h;
          list.splice(j, 1);
          merged = true;
          break;
        }
        if (sameCol && Math.abs(b.y + b.h - a.y) < EPS) {
          a.y = b.y;
          a.h += b.h;
          list.splice(j, 1);
          merged = true;
          break;
        }
      }
    }
  }
  return list;
}

type Axis = "x" | "y";

function partStart(panel: PlacedPanel, axis: Axis): number {
  return axis === "x" ? panel.x : panel.y;
}

function partSpan(panel: PlacedPanel, axis: Axis): number {
  return axis === "x" ? panel.placedLength : panel.placedWidth;
}

function separators(region: Rect, parts: PlacedPanel[], axis: Axis, blade: number): number[] {
  const origin = axis === "x" ? region.x : region.y;
  const limit = origin + (axis === "x" ? region.w : region.h);
  const edges: number[] = [];
  for (const part of parts) {
    edges.push(partStart(part, axis), partStart(part, axis) + partSpan(part, axis));
  }
  const inside = edges.filter((value) => value > origin + EPS && value < limit - EPS).sort((a, b) => a - b);
  const clustered: number[] = [];
  const gap = Math.max(blade, 0) + 2;
  for (const value of inside) {
    if (clustered.length === 0 || value - clustered[clustered.length - 1] > gap) clustered.push(value);
    else clustered[clustered.length - 1] = (clustered[clustered.length - 1] + value) / 2;
  }
  return clustered.filter((value) => splits(parts, axis, value));
}

function splits(parts: PlacedPanel[], axis: Axis, value: number): boolean {
  let before = 0;
  let after = 0;
  for (const part of parts) {
    const start = partStart(part, axis);
    const end = start + partSpan(part, axis);
    if (start < value - EPS && end > value + EPS) return false;
    if (end <= value + EPS) before += 1;
    else if (start >= value - EPS) after += 1;
    else return false;
  }
  return before > 0 && after > 0 && before + after === parts.length;
}

function collectCuts(region: Rect, parts: PlacedPanel[], blade: number, into: RawCut[], depth: number): boolean {
  if (parts.length <= 1) return true;
  if (depth > 12) return false;
  const rips = separators(region, parts, "y", blade);
  if (rips.length > 0) {
    for (const y of rips) {
      into.push({ type: "rip", x1: region.x, y1: y, x2: region.x + region.w, y2: y, length: region.w });
    }
    return bands(region, parts, rips, "y").every((band) => collectAfterRip(band.region, band.parts, blade, into, depth + 1));
  }
  const crosses = separators(region, parts, "x", blade);
  if (crosses.length > 0) {
    for (const x of crosses) {
      into.push({ type: "cross", x1: x, y1: region.y, x2: x, y2: region.y + region.h, length: region.h });
    }
    return bands(region, parts, crosses, "x").every((band) => collectCuts(band.region, band.parts, blade, into, depth + 1));
  }
  return false;
}

function collectAfterRip(region: Rect, parts: PlacedPanel[], blade: number, into: RawCut[], depth: number): boolean {
  if (parts.length <= 1) return true;
  const crosses = separators(region, parts, "x", blade);
  if (crosses.length > 0) {
    for (const x of crosses) {
      into.push({ type: "cross", x1: x, y1: region.y, x2: x, y2: region.y + region.h, length: region.h });
    }
    return bands(region, parts, crosses, "x").every((band) => collectCuts(band.region, band.parts, blade, into, depth + 1));
  }
  return collectCuts(region, parts, blade, into, depth);
}

function bands(region: Rect, parts: PlacedPanel[], lines: number[], axis: Axis): { region: Rect; parts: PlacedPanel[] }[] {
  const cuts = axis === "y" ? lines : lines;
  const edges = [axis === "y" ? region.y : region.x, ...cuts, axis === "y" ? region.y + region.h : region.x + region.w];
  const out: { region: Rect; parts: PlacedPanel[] }[] = [];
  for (let index = 0; index < edges.length - 1; index++) {
    const start = edges[index];
    const end = edges[index + 1];
    if (end - start <= EPS) continue;
    const nextRegion =
      axis === "y"
        ? { x: region.x, y: start, w: region.w, h: end - start }
        : { x: start, y: region.y, w: end - start, h: region.h };
    const group = parts.filter((part) => {
      const at = partStart(part, axis);
      const span = partSpan(part, axis);
      return at >= start - EPS && at + span <= end + EPS;
    });
    out.push({ region: nextRegion, parts: group });
  }
  return out;
}

export function sawCuts(sheet: NestSheet, trim: TrimInsets, blade: number, sized: boolean): { cuts: SawCut[]; guillotine: boolean } {
  if (!sized || sheet.panels.length === 0) return { cuts: [], guillotine: true };
  const region: Rect = { x: 0, y: 0, w: sheet.length, h: sheet.width };
  const raw: RawCut[] = [];
  const guillotine = collectCuts(region, sheet.panels, blade, raw, 0);
  if (!guillotine) return { cuts: [], guillotine: false };
  const cuts: SawCut[] = raw.map((cut) => ({ ...cut, n: 0 }));
  if (trim.width1 > EPS) {
    cuts.push({ n: 0, type: "trim", x1: 0, y1: trim.width1, x2: sheet.length, y2: trim.width1, length: sheet.length });
  }
  if (trim.width2 > EPS) {
    const y = sheet.width - trim.width2;
    cuts.push({ n: 0, type: "trim", x1: 0, y1: y, x2: sheet.length, y2: y, length: sheet.length });
  }
  if (trim.length1 > EPS) {
    cuts.push({ n: 0, type: "trim", x1: trim.length1, y1: 0, x2: trim.length1, y2: sheet.width, length: sheet.width });
  }
  if (trim.length2 > EPS) {
    const x = sheet.length - trim.length2;
    cuts.push({ n: 0, type: "trim", x1: x, y1: 0, x2: x, y2: sheet.width, length: sheet.width });
  }
  cuts.forEach((cut, index) => {
    cut.n = index + 1;
  });
  return { cuts, guillotine: true };
}

function describeSheet(sheet: NestSheet, result: NestResult, offcuts: OffcutRect[]): LayoutReport {
  const trim = result.sized ? result.trim : zeroTrim();
  const blade = result.bladeMm;
  const saw = sawCuts(sheet, trim, blade, result.sized);
  const cutLength = saw.cuts.reduce((sum, cut) => sum + cut.length, 0);
  return {
    sheet,
    quantity: 1,
    sheetFrom: 0,
    sheetTo: 0,
    offcuts,
    cuts: saw.cuts,
    guillotine: saw.guillotine,
    cutLength,
  };
}

function collapseSheets(result: NestResult, materialKey: string, held: Map<string, OffcutRect[]> | null): LayoutReport[] {
  const groups: LayoutReport[] = [];
  const indexByKey = new Map<string, number>();
  const trim = result.sized ? result.trim : zeroTrim();
  result.sheets.forEach((sheet, index) => {
    const key = layoutKey(sheet);
    const found = indexByKey.get(key);
    if (found == null) {
      const offcuts = held
        ? (held.get(`${materialKey}:${index}`) ?? [])
        : result.sized
          ? keepOffcuts(sheet, trim, result.bladeMm)
          : [];
      indexByKey.set(key, groups.length);
      groups.push(describeSheet(sheet, result, offcuts));
    } else {
      groups[found].quantity += 1;
    }
  });
  return groups;
}

/** Copy the offcuts already on screen. A drag keeps this copy until the part is set down. */
export function freezeOffcuts(report: JobReport, materials: { key: string; result: NestResult }[]): Map<string, OffcutRect[]> {
  const held = new Map<string, OffcutRect[]>();
  for (const material of materials) {
    const row = report.materials.find((item) => item.key === material.key);
    material.result.sheets.forEach((sheet, index) => {
      const key = layoutKey(sheet);
      const layout = row?.layoutReports.find((item) => layoutKey(item.sheet) === key);
      held.set(
        `${material.key}:${index}`,
        (layout?.offcuts ?? []).map((offcut) => ({ ...offcut })),
      );
    });
  }
  return held;
}

function wasteOf(used: number, sheet: number): number {
  if (!(sheet > 0)) return 0;
  return Math.max(0, (1 - used / sheet) * 100);
}

export function buildJobReport(materials: MaterialInput[], heldOffcuts?: Map<string, OffcutRect[]> | null): JobReport {
  const rows: MaterialReport[] = materials.map((material) => {
    const layouts = collapseSheets(material.result, material.key, heldOffcuts ?? null);
    const used = layouts.reduce(
      (sum, layout) => sum + layout.sheet.panels.reduce((area, panel) => area + panelArea(panel), 0) * layout.quantity,
      0
    );
    const sheetArea = layouts.reduce((sum, layout) => sum + layout.sheet.length * layout.sheet.width * layout.quantity, 0);
    const parts = layouts.reduce((sum, layout) => sum + layout.sheet.panels.length * layout.quantity, 0);
    const sheets = layouts.reduce((sum, layout) => sum + layout.quantity, 0);
    const edging = new Map<string, number>();
    for (const layout of layouts) {
      for (const panel of layout.sheet.panels) addEdging(edging, panel, layout.quantity);
    }
    return {
      key: material.key,
      name: material.name,
      thickness: material.thickness,
      hasGrain: material.hasGrain,
      sized: material.result.sized,
      sheetLength: material.result.sheetLength,
      sheetWidth: material.result.sheetWidth,
      bladeMm: material.result.bladeMm,
      trim: material.result.trim,
      pricedSheets: material.pricedSheets,
      areaCharge: Boolean(material.areaCharge),
      imageHref: material.imageHref || null,
      layouts: layouts.length,
      sheets,
      parts,
      usedMm2: used,
      sheetMm2: sheetArea,
      wastePercent: wasteOf(used, sheetArea),
      cutLength: layouts.reduce((sum, layout) => sum + (layout.guillotine ? layout.cutLength * layout.quantity : 0), 0),
      edging: edgingList(edging),
      unfit: material.result.unfit,
      layoutReports: layouts,
    };
  });

  let cursor = 1;
  for (const material of rows) {
    for (const layout of material.layoutReports) {
      layout.sheetFrom = cursor;
      layout.sheetTo = cursor + layout.quantity - 1;
      cursor += layout.quantity;
    }
  }

  const used = rows.reduce((sum, row) => sum + row.usedMm2, 0);
  const sheetArea = rows.reduce((sum, row) => sum + row.sheetMm2, 0);
  const edging = new Map<string, number>();
  for (const row of rows) {
    for (const item of row.edging) edging.set(item.code, (edging.get(item.code) || 0) + item.metres);
  }
  const keeps: KeepRow[] = [];
  for (const material of rows) {
    for (const layout of material.layoutReports) {
      for (const offcut of layout.offcuts) {
        if (!offcut.keep) continue;
        const length = Math.max(offcut.length, offcut.width);
        const width = Math.min(offcut.length, offcut.width);
        keeps.push({
          material: material.name,
          length,
          width,
          sheetFrom: layout.sheetFrom,
          sheetTo: layout.sheetTo,
        });
      }
    }
  }
  return {
    materials: rows,
    sheets: rows.reduce((sum, row) => sum + row.sheets, 0),
    parts: rows.reduce((sum, row) => sum + row.parts, 0),
    usedMm2: used,
    sheetMm2: sheetArea,
    wastePercent: wasteOf(used, sheetArea),
    cutLength: rows.reduce((sum, row) => sum + row.cutLength, 0),
    edging: edgingList(edging),
    keeps,
    unfit: rows.flatMap((row) => row.unfit.map((piece) => ({ material: row.name, piece }))),
  };
}

export function sheetRangeLabel(from: number, to: number, total: number): string {
  if (total <= 0 || from <= 0) return "Sheet";
  if (from === to) return `sheet ${from} of ${total}`;
  return `sheets ${from}–${to} of ${total}`;
}

export function layoutHeading(layoutNumber: number, layoutCount: number, from: number, to: number, total: number): string {
  return `Layout ${layoutNumber} of ${layoutCount} · ${sheetRangeLabel(from, to, total)}`;
}
