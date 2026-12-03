/**
 * Cut-outs drawn on a part face. Positions are in the part's own edges,
 * before the part is turned on the sheet. Width A is the left edge at
 * turn 0. Length A is the top edge at turn 0.
 */

import type { PlacedPanel } from "@/modules/cabinet/lib/beam-saw";
import { asTurn, type PartEdge, type Turn } from "@/modules/cabinet/lib/nest-edit";
import type { NestCutout } from "@/modules/cabinet/lib/types";

const EPS = 0.05;

export type BlockShape = "rectangle" | "square";
export type RowAxis = "length" | "width";

export type BlockDraft = {
  shape: BlockShape;
  length: number;
  width: number;
};

export type RowSolve = {
  ok: true;
  cutouts: NestCutout[];
  start: number;
  end: number;
  crossA: number[];
  crossB: number[];
};

export type SolveFail = { ok: false; message: string };

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function margins(
  room: number,
  used: number,
  fromStart: number | null,
  fromEnd: number | null,
): { start: number; end: number } | SolveFail {
  const remainder = room - used;
  if (remainder < -EPS) return { ok: false, message: "These blocks do not fit on the part." };
  if (fromStart != null && fromStart < -EPS) return { ok: false, message: "A spacing cannot be negative." };
  if (fromEnd != null && fromEnd < -EPS) return { ok: false, message: "A spacing cannot be negative." };
  if (fromStart != null && fromEnd != null) {
    if (Math.abs(fromStart + fromEnd - remainder) > EPS) {
      return { ok: false, message: `These two edge spaces must add up to ${round2(Math.max(0, remainder))} mm.` };
    }
    return { start: fromStart, end: fromEnd };
  }
  if (fromStart != null) {
    const end = remainder - fromStart;
    if (end < -EPS) return { ok: false, message: "That spacing leaves no room on the opposite edge." };
    return { start: fromStart, end };
  }
  if (fromEnd != null) {
    const start = remainder - fromEnd;
    if (start < -EPS) return { ok: false, message: "That spacing leaves no room on the opposite edge." };
    return { start, end: fromEnd };
  }
  return { start: remainder / 2, end: remainder / 2 };
}

export function solveRow(input: {
  partLength: number;
  partWidth: number;
  along: RowAxis;
  blocks: BlockDraft[];
  gaps: Array<number | null>;
  fromStart: number | null;
  fromEnd: number | null;
  fromCrossA: number | null;
  fromCrossB: number | null;
}): RowSolve | SolveFail {
  const blocks = input.blocks;
  if (blocks.length < 1 || blocks.length > 3) return { ok: false, message: "Add 1, 2, or 3 blocks." };
  const rowSize = (block: BlockDraft) => (input.along === "length" ? block.length : block.width);
  const crossSize = (block: BlockDraft) => (input.along === "length" ? block.width : block.length);
  const partRow = input.along === "length" ? input.partLength : input.partWidth;
  const partCross = input.along === "length" ? input.partWidth : input.partLength;
  for (const block of blocks) {
    if (!(block.length > 0) || !(block.width > 0)) return { ok: false, message: "Enter a length and a width greater than zero." };
    if (block.shape === "square" && Math.abs(block.length - block.width) > EPS) {
      return { ok: false, message: "A square uses one side for both directions." };
    }
  }
  const gaps: number[] = [];
  for (let index = 0; index < blocks.length - 1; index++) {
    const gap = input.gaps[index];
    if (gap == null) return { ok: false, message: "Enter the spacing between the blocks." };
    if (gap < -EPS) return { ok: false, message: "The spacing between the blocks cannot be negative." };
    gaps.push(gap);
  }
  const used = blocks.reduce((sum, block) => sum + rowSize(block), 0) + gaps.reduce((sum, gap) => sum + gap, 0);
  const row = margins(partRow, used, input.fromStart, input.fromEnd);
  if ("ok" in row) return row;
  const crossA: number[] = [];
  const crossB: number[] = [];
  for (const block of blocks) {
    const cross = margins(partCross, crossSize(block), input.fromCrossA, input.fromCrossB);
    if ("ok" in cross) return cross;
    crossA.push(cross.start);
    crossB.push(cross.end);
  }
  let cursor = row.start;
  const cutouts: NestCutout[] = blocks.map((block, index) => {
    const along = cursor;
    const cross = crossA[index];
    cursor += rowSize(block) + (gaps[index] ?? 0);
    const x = input.along === "length" ? along : cross;
    const y = input.along === "length" ? cross : along;
    return {
      shape: block.shape,
      length: round2(block.length),
      width: round2(block.width),
      x: round2(x),
      y: round2(y),
    };
  });
  return {
    ok: true,
    cutouts,
    start: round2(row.start),
    end: round2(row.end),
    crossA: crossA.map(round2),
    crossB: crossB.map(round2),
  };
}

export function solveCircle(
  partLength: number,
  partWidth: number,
  centerL: number | null,
  centerW: number | null,
  radius: number | null,
): { ok: true; cutout: NestCutout; toWidthB: number; toLengthB: number } | SolveFail {
  if (centerL == null || centerW == null) return { ok: false, message: "Enter the center along the length and along the width." };
  if (radius == null) return { ok: false, message: "Enter the radius." };
  if (centerL < -EPS || centerW < -EPS || radius <= 0) return { ok: false, message: "The center and the radius must sit on the part." };
  if (centerL - radius < -EPS || centerL + radius > partLength + EPS) {
    return { ok: false, message: "The circle crosses a length edge. Move the center or use a smaller radius." };
  }
  if (centerW - radius < -EPS || centerW + radius > partWidth + EPS) {
    return { ok: false, message: "The circle crosses a width edge. Move the center or use a smaller radius." };
  }
  return {
    ok: true,
    cutout: { shape: "circle", x: round2(centerL), y: round2(centerW), radius: round2(radius) },
    toWidthB: round2(partLength - centerL),
    toLengthB: round2(partWidth - centerW),
  };
}

export function blockCutouts(cutouts: NestCutout[] | undefined): NestCutout[] {
  return (cutouts ?? []).filter((cutout) => cutout.shape === "rectangle" || cutout.shape === "square");
}

export function circleCutouts(cutouts: NestCutout[] | undefined): NestCutout[] {
  return (cutouts ?? []).filter((cutout) => cutout.shape === "circle");
}

function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= 0.51;
}

/** Read a saved row back into the spacing fields. Centered edges stay blank so they stay calculated. */
export function draftRow(cutouts: NestCutout[], partLength: number, partWidth: number): {
  along: RowAxis;
  blocks: BlockDraft[];
  gaps: number[];
  fromStart: number | null;
  fromEnd: number | null;
  fromCrossA: number | null;
  fromCrossB: number | null;
} {
  const blocks = blockCutouts(cutouts);
  const sameX = blocks.length > 0 && blocks.every((block) => close(block.x, blocks[0].x));
  const sameY = blocks.length > 0 && blocks.every((block) => close(block.y, blocks[0].y));
  const along: RowAxis = blocks.length > 1 && sameX && !sameY ? "width" : "length";
  const ordered = blocks.slice().sort((a, b) => (along === "length" ? a.x - b.x : a.y - b.y));
  const rowPos = (cutout: NestCutout) => (along === "length" ? cutout.x : cutout.y);
  const rowSpan = (cutout: NestCutout) => (along === "length" ? cutout.length ?? 0 : cutout.width ?? 0);
  const crossPos = (cutout: NestCutout) => (along === "length" ? cutout.y : cutout.x);
  const crossSpan = (cutout: NestCutout) => (along === "length" ? cutout.width ?? 0 : cutout.length ?? 0);
  const partRow = along === "length" ? partLength : partWidth;
  const gaps = ordered.slice(0, -1).map((cutout, index) => {
    const next = ordered[index + 1];
    return round2(rowPos(next) - (rowPos(cutout) + rowSpan(cutout)));
  });
  const start = ordered.length ? rowPos(ordered[0]) : 0;
  const last = ordered[ordered.length - 1];
  const end = last ? partRow - (rowPos(last) + rowSpan(last)) : 0;
  const crossA = ordered.map(crossPos);
  const crossB = ordered.map((cutout) => (along === "length" ? partWidth : partLength) - (crossPos(cutout) + crossSpan(cutout)));
  const sharedA = crossA.length > 0 && crossA.every((value) => close(value, crossA[0]));
  const centered = ordered.every((cutout, index) => close(crossA[index], crossB[index]));
  return {
    along,
    blocks: ordered.map((cutout) => ({
      shape: cutout.shape === "square" ? "square" : "rectangle",
      length: cutout.length ?? 0,
      width: cutout.width ?? 0,
    })),
    gaps,
    fromStart: close(start, end) ? null : round2(start),
    fromEnd: null,
    fromCrossA: centered || !sharedA ? null : round2(crossA[0]),
    fromCrossB: null,
  };
}

type Point = { u: number; v: number };

function sheetPoint(panel: PlacedPanel, turn: Turn, point: Point): { x: number; y: number } {
  const length = panel.length;
  const width = panel.width;
  if (turn === 90) return { x: panel.x + point.v, y: panel.y + (length - point.u) };
  if (turn === 180) return { x: panel.x + (length - point.u), y: panel.y + (width - point.v) };
  if (turn === 270) return { x: panel.x + (width - point.v), y: panel.y + point.u };
  return { x: panel.x + point.u, y: panel.y + point.v };
}

export type DrawnCutout =
  | { kind: "rect"; x: number; y: number; w: number; h: number; label: string }
  | { kind: "circle"; cx: number; cy: number; r: number; label: string };

export type CutoutGuide = {
  edge: PartEdge;
  label: "A" | "B";
  title: string;
  /** Dimension line in sheet millimetres. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Chip span in sheet millimetres. This stays out of the hole. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
};

function guide(
  panel: PlacedPanel,
  turn: Turn,
  edge: PartEdge,
  label: "A" | "B",
  title: string,
  line: [number, number, number, number],
  chip: [number, number, number, number],
): CutoutGuide {
  const start = sheetPoint(panel, turn, { u: line[0], v: line[1] });
  const end = sheetPoint(panel, turn, { u: line[2], v: line[3] });
  const chipStart = sheetPoint(panel, turn, { u: chip[0], v: chip[1] });
  const chipEnd = sheetPoint(panel, turn, { u: chip[2], v: chip[3] });
  return {
    edge,
    label,
    title,
    x1: start.x,
    y1: start.y,
    x2: end.x,
    y2: end.y,
    ax: chipStart.x,
    ay: chipStart.y,
    bx: chipEnd.x,
    by: chipEnd.y,
  };
}

/** A and B distances for the cut-out being typed, in the same space as the sheet drawing. */
export function cutoutGuides(panel: PlacedPanel, cutout: NestCutout | null): CutoutGuide[] {
  const turn = asTurn(panel.turn, panel.rotated);
  const length = panel.length;
  const width = panel.width;
  if (!cutout) {
    return [
      guide(panel, turn, "widthA", "A", "From Width A", [0, width / 2, 0, width / 2], [0, width / 2, 0, width / 2]),
      guide(panel, turn, "widthB", "B", "From Width B", [length, width / 2, length, width / 2], [length, width / 2, length, width / 2]),
      guide(panel, turn, "lengthA", "A", "From Length A", [length / 2, 0, length / 2, 0], [length / 2, 0, length / 2, 0]),
      guide(panel, turn, "lengthB", "B", "From Length B", [length / 2, width, length / 2, width], [length / 2, width, length / 2, width]),
    ];
  }
  if (cutout.shape === "circle") {
    const cx = cutout.x;
    const cy = cutout.y;
    const radius = Math.max(0, cutout.radius ?? 0);
    const rimL = Math.max(0, Math.min(length, cx - radius));
    const rimR = Math.max(0, Math.min(length, cx + radius));
    const rimT = Math.max(0, Math.min(width, cy - radius));
    const rimB = Math.max(0, Math.min(width, cy + radius));
    return [
      guide(panel, turn, "widthA", "A", "Center from Width A", [0, cy, cx, cy], [0, cy, rimL, cy]),
      guide(panel, turn, "widthB", "B", "Center to Width B", [cx, cy, length, cy], [rimR, cy, length, cy]),
      guide(panel, turn, "lengthA", "A", "Center from Length A", [cx, 0, cx, cy], [cx, 0, cx, rimT]),
      guide(panel, turn, "lengthB", "B", "Center to Length B", [cx, cy, cx, width], [cx, rimB, cx, width]),
    ];
  }
  const x = cutout.x;
  const y = cutout.y;
  const w = cutout.length ?? 0;
  const h = cutout.width ?? 0;
  const midU = x + w / 2;
  const midV = y + h / 2;
  return [
    guide(panel, turn, "widthA", "A", "From Width A", [0, midV, x, midV], [0, midV, x, midV]),
    guide(panel, turn, "widthB", "B", "From Width B", [x + w, midV, length, midV], [x + w, midV, length, midV]),
    guide(panel, turn, "lengthA", "A", "From Length A", [midU, 0, midU, y], [midU, 0, midU, y]),
    guide(panel, turn, "lengthB", "B", "From Length B", [midU, y + h, midU, width], [midU, y + h, midU, width]),
  ];
}

export function cutoutOnSheet(panel: PlacedPanel, cutout: NestCutout): DrawnCutout | null {
  const turn = asTurn(panel.turn, panel.rotated);
  if (cutout.shape === "circle") {
    const radius = cutout.radius ?? 0;
    if (!(radius > 0)) return null;
    const center = sheetPoint(panel, turn, { u: cutout.x, v: cutout.y });
    return { kind: "circle", cx: center.x, cy: center.y, r: radius, label: `Ø ${Math.round(radius * 2)}` };
  }
  const length = cutout.length ?? 0;
  const width = cutout.width ?? 0;
  if (!(length > 0) || !(width > 0)) return null;
  const a = sheetPoint(panel, turn, { u: cutout.x, v: cutout.y });
  const b = sheetPoint(panel, turn, { u: cutout.x + length, v: cutout.y + width });
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const mark = cutout.shape === "square" ? `${Math.round(length)} sq` : `${Math.round(length)}×${Math.round(width)}`;
  return { kind: "rect", x, y, w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y), label: mark };
}

export function cutoutNote(panel: { length: number; width: number }, cutout: NestCutout, index: number): string {
  const n = index + 1;
  if (cutout.shape === "circle") {
    const radius = cutout.radius ?? 0;
    const toWidthB = round2(panel.length - cutout.x);
    const toLengthB = round2(panel.width - cutout.y);
    return `Circle ${n} · radius ${round2(radius)} mm · center L ${round2(cutout.x)} mm from Width A · center W ${round2(cutout.y)} mm from Length A · ${toWidthB} mm to Width B · ${toLengthB} mm to Length B`;
  }
  const length = cutout.length ?? 0;
  const width = cutout.width ?? 0;
  const fromWidthB = round2(panel.length - cutout.x - length);
  const fromLengthB = round2(panel.width - cutout.y - width);
  const name = cutout.shape === "square" ? "Square" : "Rectangle";
  return `${name} ${n} · ${round2(length)} × ${round2(width)} mm · ${round2(cutout.x)} mm from Width A · ${round2(cutout.y)} mm from Length A · ${fromWidthB} mm from Width B · ${fromLengthB} mm from Length B`;
}
