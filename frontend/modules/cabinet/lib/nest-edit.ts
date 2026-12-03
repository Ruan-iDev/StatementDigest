/**
 * Move, turn, and group parts on a sheet after the packer has placed them.
 * Other parts are pushed aside and keep a blade kerf between them.
 * A keep offcut is empty sheet, so it is not a block. Parts may move into it.
 */

import { usableBox, zeroTrim, type NestResult, type PlacedPanel, type TrimInsets } from "@/modules/cabinet/lib/beam-saw";
import type { NestCutout, NestPlan } from "@/modules/cabinet/lib/types";

const EPS = 0.05;

export type PartEdge = "lengthA" | "lengthB" | "widthA" | "widthB";
export type DrawnSide = "top" | "right" | "bottom" | "left";
export type Turn = 0 | 90 | 180 | 270;

export type Box = { id: string; x: number; y: number; w: number; h: number };
export type Bounds = { x: number; y: number; w: number; h: number };

const PART_EDGES: PartEdge[] = ["lengthA", "lengthB", "widthA", "widthB"];

const SIDE_OF: Record<Turn, Record<PartEdge, DrawnSide>> = {
  0: { lengthA: "top", lengthB: "bottom", widthA: "left", widthB: "right" },
  90: { lengthA: "left", lengthB: "right", widthA: "bottom", widthB: "top" },
  180: { lengthA: "bottom", lengthB: "top", widthA: "right", widthB: "left" },
  270: { lengthA: "right", lengthB: "left", widthA: "top", widthB: "bottom" },
};

export function pieceKey(productId: number, ordinal: number, index: number, length: number, width: number): string {
  const l = Math.round(length * 10) / 10;
  const w = Math.round(width * 10) / 10;
  return `${productId}:${ordinal}:${index}:${l}x${w}`;
}

export function asTurn(value: number | null | undefined, rotated = false): Turn {
  const quarter = ((Math.round(value ?? (rotated ? 90 : 0)) % 360) + 360) % 360;
  if (quarter === 90 || quarter === 180 || quarter === 270) return quarter;
  return 0;
}

export function placedSize(length: number, width: number, turn: Turn): { placedLength: number; placedWidth: number; rotated: boolean } {
  const swap = turn === 90 || turn === 270;
  return { placedLength: swap ? width : length, placedWidth: swap ? length : width, rotated: swap };
}

export function drawnSideOf(edge: PartEdge, turn: Turn): DrawnSide {
  return SIDE_OF[turn][edge];
}

export function partEdgeOn(side: DrawnSide, turn: Turn): PartEdge {
  const row = SIDE_OF[turn];
  const found = PART_EDGES.find((edge) => row[edge] === side);
  return found ?? "lengthA";
}

export function emptyPlan(): NestPlan {
  return { panels: {} };
}

export function normalizePlan(raw: NestPlan | null | undefined): NestPlan {
  if (!raw || typeof raw !== "object" || !raw.panels || typeof raw.panels !== "object") return emptyPlan();
  return { panels: { ...raw.panels } };
}

export function sheetBounds(length: number, width: number, trim: TrimInsets | number): Bounds {
  const insets =
    typeof trim === "number"
      ? { length1: Math.max(0, trim), length2: Math.max(0, trim), width1: Math.max(0, trim), width2: Math.max(0, trim) }
      : trim;
  const box = usableBox(length, width, insets);
  return { x: box.x, y: box.y, w: box.w, h: box.h };
}

export function panelBoxes(panels: PlacedPanel[]): Box[] {
  return panels.map((panel) => ({ id: panel.id, x: panel.x, y: panel.y, w: panel.placedLength, h: panel.placedWidth }));
}

export function panelTurns(panels: PlacedPanel[]): Record<string, Turn> {
  const turns: Record<string, Turn> = {};
  for (const panel of panels) turns[panel.id] = asTurn(panel.turn, panel.rotated);
  return turns;
}

function separated(a: Box, b: Box, kerf: number): boolean {
  const sepX = a.x <= b.x ? b.x - (a.x + a.w) : a.x - (b.x + b.w);
  const sepY = a.y <= b.y ? b.y - (a.y + a.h) : a.y - (b.y + b.h);
  return sepX >= kerf - EPS || sepY >= kerf - EPS;
}

export function clampBox(box: Box, bounds: Bounds): Box {
  const maxX = bounds.x + Math.max(0, bounds.w - box.w);
  const maxY = bounds.y + Math.max(0, bounds.h - box.h);
  return {
    ...box,
    x: Math.min(Math.max(bounds.x, box.x), maxX),
    y: Math.min(Math.max(bounds.y, box.y), maxY),
  };
}

function inside(box: Box, bounds: Bounds): boolean {
  return (
    box.x >= bounds.x - EPS &&
    box.y >= bounds.y - EPS &&
    box.x + box.w <= bounds.x + bounds.w + EPS &&
    box.y + box.h <= bounds.y + bounds.h + EPS
  );
}

function pushClear(fixed: Box, free: Box, dx: number, dy: number, bounds: Bounds, kerf: number): boolean {
  const moved = clampBox({ ...free, x: free.x + dx, y: free.y + dy }, bounds);
  if (!separated(fixed, moved, kerf)) return false;
  const changed = Math.abs(moved.x - free.x) > EPS || Math.abs(moved.y - free.y) > EPS;
  free.x = moved.x;
  free.y = moved.y;
  return changed;
}

function nudge(fixed: Box, free: Box, kerf: number, bounds: Bounds): boolean {
  if (separated(fixed, free, kerf)) return false;
  const sepX = fixed.x <= free.x ? free.x - (fixed.x + fixed.w) : fixed.x - (free.x + free.w);
  const sepY = fixed.y <= free.y ? free.y - (fixed.y + fixed.h) : fixed.y - (free.y + free.h);
  const penX = kerf - sepX;
  const penY = kerf - sepY;
  const pushX = (fixed.x + fixed.w / 2 <= free.x + free.w / 2 ? 1 : -1) * penX;
  const pushY = (fixed.y + fixed.h / 2 <= free.y + free.h / 2 ? 1 : -1) * penY;
  // The shorter push is tried first. If that side is the sheet edge, the other
  // axis slides the part into open sheet, including a keep offcut.
  const order: [number, number][] = penX <= penY ? [[pushX, 0], [0, pushY]] : [[0, pushY], [pushX, 0]];
  for (const [dx, dy] of order) {
    if (pushClear(fixed, free, dx, dy, bounds, kerf)) return true;
  }
  return false;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Pairs of parts the user is not moving that were already closer than the kerf. */
function restingOverlaps(boxes: Box[], moverIds: Set<string>, kerf: number): Set<string> {
  const found = new Set<string>();
  for (let i = 0; i < boxes.length; i++) {
    if (moverIds.has(boxes[i].id)) continue;
    for (let j = i + 1; j < boxes.length; j++) {
      if (moverIds.has(boxes[j].id)) continue;
      if (!separated(boxes[i], boxes[j], kerf)) found.add(pairKey(boxes[i].id, boxes[j].id));
    }
  }
  return found;
}

function placementOk(boxes: Box[], moverIds: Set<string>, bounds: Bounds, kerf: number, resting: Set<string>): boolean {
  for (const box of boxes) {
    if (!inside(box, bounds)) return false;
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (separated(boxes[i], boxes[j], kerf)) continue;
      const moving = moverIds.has(boxes[i].id) || moverIds.has(boxes[j].id);
      if (moving || !resting.has(pairKey(boxes[i].id, boxes[j].id))) return false;
    }
  }
  return true;
}

export function resolveBoxes(boxes: Box[], moverIds: string[], bounds: Bounds, kerf: number): Box[] | null {
  const movers = new Set(moverIds);
  const next = boxes.map((box) => ({ ...box }));
  const resting = restingOverlaps(next, movers, kerf);
  for (let pass = 0; pass < 16; pass++) {
    let changed = false;
    for (const mover of next) {
      if (!movers.has(mover.id)) continue;
      for (const other of next) {
        if (movers.has(other.id)) continue;
        if (nudge(mover, other, kerf, bounds)) changed = true;
      }
    }
    for (let i = 0; i < next.length; i++) {
      if (movers.has(next[i].id)) continue;
      for (let j = 0; j < next.length; j++) {
        if (i === j || movers.has(next[j].id)) continue;
        if (nudge(next[i], next[j], kerf, bounds)) changed = true;
      }
    }
    if (!changed) break;
  }
  if (!placementOk(next, movers, bounds, kerf, resting)) return null;
  return next;
}

/**
 * Move the selection toward the pointer.
 * The pointer delta is from where the drag started. A straight retry from that
 * start is used when it lands at least as far along the drag as the part is now.
 * Otherwise the part keeps its place and steps toward the pointer, so an open
 * keep offcut it has already entered does not throw it backward.
 */
export function dragToward(
  origin: Box[],
  current: Box[],
  moverIds: string[],
  dx: number,
  dy: number,
  bounds: Bounds,
  kerf: number,
): Box[] {
  const direct = slideSelection(origin, moverIds, dx, dy, bounds, kerf);
  const lead = moverIds[0];
  const from = origin.find((box) => box.id === lead);
  const at = current.find((box) => box.id === lead);
  const straight = direct.find((box) => box.id === lead);
  if (!from || !at || !straight) return direct;
  const along = (box: Box) => (box.x - from.x) * dx + (box.y - from.y) * dy;
  if (along(straight) + EPS >= along(at)) return direct;
  return slideSelection(current, moverIds, from.x + dx - at.x, from.y + dy - at.y, bounds, kerf);
}

export function slideSelection(start: Box[], moverIds: string[], dx: number, dy: number, bounds: Bounds, kerf: number): Box[] {
  const movers = new Set(moverIds);
  const attempt = (scale: number) => {
    const trial = start.map((box) =>
      movers.has(box.id) ? clampBox({ ...box, x: box.x + dx * scale, y: box.y + dy * scale }, bounds) : { ...box },
    );
    return resolveBoxes(trial, moverIds, bounds, kerf);
  };
  const full = attempt(1);
  if (full) return full;
  let lo = 0;
  let hi = 1;
  let best = start.map((box) => ({ ...box }));
  for (let step = 0; step < 10; step++) {
    const mid = (lo + hi) / 2;
    const placed = attempt(mid);
    if (placed) {
      best = placed;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
}

export function groupAlong(start: Box[], ids: string[], axis: "x" | "y", bounds: Bounds, kerf: number): Box[] | null {
  const chosen = start.filter((box) => ids.includes(box.id));
  if (chosen.length < 2) return null;
  const ordered = [...chosen].sort((a, b) => {
    const delta = axis === "x" ? a.x - b.x : a.y - b.y;
    if (Math.abs(delta) > EPS) return delta;
    return a.id < b.id ? -1 : 1;
  });
  const span = ordered.reduce((sum, box) => sum + (axis === "x" ? box.w : box.h), 0) + kerf * (ordered.length - 1);
  const room = axis === "x" ? bounds.w : bounds.h;
  if (span > room + EPS) return null;
  const origin = axis === "x" ? bounds.x : bounds.y;
  const limit = origin + room;
  let cursor = axis === "x" ? Math.min(...ordered.map((box) => box.x)) : Math.min(...ordered.map((box) => box.y));
  if (cursor + span > limit) cursor = limit - span;
  if (cursor < origin) cursor = origin;
  const cross = axis === "x" ? Math.min(...ordered.map((box) => box.y)) : Math.min(...ordered.map((box) => box.x));
  const placed = new Map<string, Box>();
  for (const box of ordered) {
    const next = axis === "x" ? { ...box, x: cursor, y: cross } : { ...box, x: cross, y: cursor };
    placed.set(box.id, clampBox(next, bounds));
    cursor += (axis === "x" ? box.w : box.h) + kerf;
  }
  const trial = start.map((box) => placed.get(box.id) ?? { ...box });
  return resolveBoxes(trial, ids, bounds, kerf);
}

export function turnedBox(box: Box, length: number, width: number, turn: Turn, bounds: Bounds): Box {
  const size = placedSize(length, width, turn);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return clampBox(
    { ...box, x: cx - size.placedLength / 2, y: cy - size.placedWidth / 2, w: size.placedLength, h: size.placedWidth },
    bounds,
  );
}

/** The box stays inside the usable sheet and keeps the blade kerf from every other part. */
export function boxFits(box: Box, boxes: Box[], bounds: Bounds, kerf: number): boolean {
  if (!(box.w > 0) || !(box.h > 0) || box.w > bounds.w + EPS || box.h > bounds.h + EPS) return false;
  if (!inside(box, bounds)) return false;
  for (const other of boxes) {
    if (other.id === box.id) continue;
    if (!separated(box, other, kerf)) return false;
  }
  return true;
}

/**
 * A free spot for one part. Other parts stay where they are.
 * If any spot can hold the part, one of these edge-aligned spots can too.
 */
export function openSlot(
  boxes: Box[],
  id: string,
  w: number,
  h: number,
  bounds: Bounds,
  kerf: number,
  prefer: { x: number; y: number },
): Box | null {
  if (!(w > 0) || !(h > 0) || w > bounds.w + EPS || h > bounds.h + EPS) return null;
  const others = boxes.filter((box) => box.id !== id);
  const xs = [bounds.x, bounds.x + bounds.w - w];
  const ys = [bounds.y, bounds.y + bounds.h - h];
  for (const other of others) {
    xs.push(other.x + other.w + kerf, other.x - w - kerf);
    ys.push(other.y + other.h + kerf, other.y - h - kerf);
  }
  const limitX = bounds.x + bounds.w - w;
  const limitY = bounds.y + bounds.h - h;
  let best: Box | null = null;
  let bestDist = Infinity;
  const px = prefer.x + w / 2;
  const py = prefer.y + h / 2;
  for (const x of xs) {
    if (x < bounds.x - EPS || x > limitX + EPS) continue;
    for (const y of ys) {
      if (y < bounds.y - EPS || y > limitY + EPS) continue;
      const box = { id, x, y, w, h };
      if (!boxFits(box, others, bounds, kerf)) continue;
      const dist = (x + w / 2 - px) ** 2 + (y + h / 2 - py) ** 2;
      if (dist < bestDist) {
        best = box;
        bestDist = dist;
      }
    }
  }
  return best;
}

/** Where a lifted part would sit under the pointer. It fits only when that spot is open. */
export function hoverPlacement(
  boxes: Box[],
  id: string,
  w: number,
  h: number,
  bounds: Bounds,
  kerf: number,
  point: { x: number; y: number },
): { box: Box; fits: boolean } {
  const prefer = clampBox({ id, x: point.x - w / 2, y: point.y - h / 2, w, h }, bounds);
  if (boxFits(prefer, boxes, bounds, kerf)) return { box: prefer, fits: true };
  const slot = openSlot(boxes, id, w, h, bounds, kerf, prefer);
  if (
    slot &&
    point.x >= slot.x - EPS &&
    point.y >= slot.y - EPS &&
    point.x <= slot.x + slot.w + EPS &&
    point.y <= slot.y + slot.h + EPS
  ) {
    return { box: slot, fits: true };
  }
  return { box: prefer, fits: false };
}

export function withPositions(plan: NestPlan, boxes: Box[], turns: Record<string, Turn>): NestPlan {
  const panels = { ...plan.panels };
  for (const box of boxes) {
    const prev = panels[box.id] ?? {};
    panels[box.id] = {
      ...prev,
      x: Math.round(box.x * 100) / 100,
      y: Math.round(box.y * 100) / 100,
      rotation: prev.rotation ?? turns[box.id] ?? 0,
      edges: prev.edges ?? {},
    };
  }
  return { panels };
}

export function withTurn(plan: NestPlan, id: string, box: Box, turn: Turn): NestPlan {
  const panels = { ...plan.panels };
  const prev = panels[id] ?? {};
  panels[id] = {
    ...prev,
    x: Math.round(box.x * 100) / 100,
    y: Math.round(box.y * 100) / 100,
    rotation: turn,
    edges: prev.edges ?? {},
  };
  return { panels };
}

export function withEdge(plan: NestPlan, id: string, edge: PartEdge, symbol: string, note: string): NestPlan {
  const panels = { ...plan.panels };
  const prev = panels[id] ?? {};
  panels[id] = {
    ...prev,
    edges: { ...(prev.edges ?? {}), [edge]: { symbol, note } },
  };
  return { panels };
}

export function withCutouts(plan: NestPlan, id: string, cutouts: NestCutout[]): NestPlan {
  const panels = { ...plan.panels };
  const prev = panels[id] ?? {};
  const next = { ...prev };
  if (cutouts.length) next.cutouts = cutouts.slice(0, 3);
  else delete next.cutouts;
  panels[id] = next;
  return { panels };
}

export function withoutEdge(plan: NestPlan, id: string, edge: PartEdge): NestPlan {
  const panels = { ...plan.panels };
  const prev = panels[id];
  if (!prev?.edges) return plan;
  const edges = { ...prev.edges };
  delete edges[edge];
  panels[id] = { ...prev, edges };
  return { panels };
}

function applyPanel(panel: PlacedPanel, saved: NestPlan["panels"][string] | undefined, bounds: Bounds): PlacedPanel {
  const turn = asTurn(saved?.rotation, panel.rotated);
  const size = placedSize(panel.length, panel.width, turn);
  const fits = size.placedLength <= bounds.w + EPS && size.placedWidth <= bounds.h + EPS;
  let x = saved?.x ?? panel.x;
  let y = saved?.y ?? panel.y;
  if (!fits) {
    return { ...panel, turn: asTurn(panel.turn, panel.rotated), edges: saved?.edges, cutouts: saved?.cutouts };
  }
  if (saved?.x == null || saved?.y == null) {
    x = panel.x;
    y = panel.y;
  }
  const clamped = clampBox({ id: panel.id, x, y, w: size.placedLength, h: size.placedWidth }, bounds);
  return {
    ...panel,
    x: clamped.x,
    y: clamped.y,
    placedLength: size.placedLength,
    placedWidth: size.placedWidth,
    rotated: size.rotated,
    turn,
    edges: saved?.edges,
    cutouts: saved?.cutouts,
  };
}

export function applyNestPlan(result: NestResult, plan: NestPlan): NestResult {
  const panels = plan.panels ?? {};
  const trim = result.sized ? result.trim : zeroTrim();
  const sheets = result.sheets.map((sheet) => {
    const bounds = sheetBounds(sheet.length, sheet.width, trim);
    const nextPanels = sheet.panels.map((panel) => applyPanel(panel, panels[panel.id], bounds));
    const total = sheet.length * sheet.width;
    const used = nextPanels.reduce((sum, panel) => sum + panel.placedLength * panel.placedWidth, 0);
    const wastePercent = total > 0 ? Math.max(0, ((total - used) / total) * 100) : 0;
    return { ...sheet, panels: nextPanels, wastePercent };
  });
  return { ...result, sheets };
}

export function clientToSheet(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } {
  const point = svg.createSVGPoint();
  point.x = clientX;
  point.y = clientY;
  const matrix = svg.getScreenCTM();
  if (!matrix) return { x: 0, y: 0 };
  const local = point.matrixTransform(matrix.inverse());
  return { x: local.x, y: local.y };
}

/** Sheet millimetres that match about `cssPx` on screen, using the drawing's current scale. */
export function sheetEdgeBand(svg: SVGSVGElement, cssPx = 10): number {
  const matrix = svg.getScreenCTM();
  if (!matrix) return cssPx;
  const pxPerMm = Math.min(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d));
  if (!(pxPerMm > 0)) return cssPx;
  return cssPx / pxPerMm;
}

/**
 * Hit the topmost part under the point.
 * `edgeBandMm` of 0 treats the whole face as the part, so a left-drag is never stolen by an edge.
 * A positive band marks a side only inside that strip, and never more than 12% of the short side.
 */
export function hitTest(
  panels: PlacedPanel[],
  x: number,
  y: number,
  edgeBandMm = 0,
): { id: string; side: DrawnSide | null } | null {
  for (let index = panels.length - 1; index >= 0; index--) {
    const panel = panels[index];
    const w = panel.placedLength;
    const h = panel.placedWidth;
    if (x < panel.x || y < panel.y || x > panel.x + w || y > panel.y + h) continue;
    if (!(edgeBandMm > 0)) return { id: panel.id, side: null };
    const band = Math.min(edgeBandMm, Math.min(w, h) * 0.12);
    const distances: { side: DrawnSide; distance: number }[] = [
      { side: "top", distance: y - panel.y },
      { side: "right", distance: panel.x + w - x },
      { side: "bottom", distance: panel.y + h - y },
      { side: "left", distance: x - panel.x },
    ];
    distances.sort((a, b) => a.distance - b.distance);
    const nearest = distances[0];
    return { id: panel.id, side: nearest && nearest.distance <= band ? nearest.side : null };
  }
  return null;
}
