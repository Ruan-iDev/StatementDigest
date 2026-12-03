/**
 * Beam-saw nest for the jobcard drawing.
 *
 * A beam saw only makes through-cuts. The first cut rips a strip, the second
 * crosscuts that strip, and a third cut may reclaim the offcut. Patterns stop
 * at three stages. The blade gap sits between parts. Trim is four insets:
 * length 1 and 2 along the sheet length, width 1 and 2 along the sheet width.
 * A side can be 0. Turning is chosen on each timber and square meter product.
 * Grain locks that product to the entered orientation. Counted sheets may still turn.
 *
 * This does not change the priced sheet count. Pricing still ignores kerf and trim.
 * Blade, the four trims, and cut stages come from Optimizer settings. The defaults
 * are a 3.2 mm blade, 10 mm on each side, and 3 cut stages.
 */

export const BLADE_MM = 3.2;
export const TRIM_MM = 10;

export type TrimInsets = {
  /** Inset at the start of the sheet length. */
  length1: number;
  /** Inset at the other end of the sheet length. */
  length2: number;
  /** Inset at the start of the sheet width. */
  width1: number;
  /** Inset at the other end of the sheet width. */
  width2: number;
};

function clampTrim(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) return fallback;
  return Math.round(n * 10) / 10;
}

export function evenTrim(mm: number): TrimInsets {
  const side = clampTrim(mm, TRIM_MM);
  return { length1: side, length2: side, width1: side, width2: side };
}

export function zeroTrim(): TrimInsets {
  return { length1: 0, length2: 0, width1: 0, width2: 0 };
}

export function normalizeTrim(input?: Partial<TrimInsets> | number | null, fallback = TRIM_MM): TrimInsets {
  if (typeof input === "number" || input == null) return evenTrim(clampTrim(input, fallback));
  return {
    length1: clampTrim(input.length1, fallback),
    length2: clampTrim(input.length2, fallback),
    width1: clampTrim(input.width1, fallback),
    width2: clampTrim(input.width2, fallback),
  };
}

export function usableBox(sheetL: number, sheetW: number, trim: TrimInsets) {
  const x = Math.max(0, trim.length1);
  const y = Math.max(0, trim.width1);
  const right = sheetL - Math.max(0, trim.length2);
  const bottom = sheetW - Math.max(0, trim.width2);
  return { x, y, right, bottom, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
}

export type SawSettings = {
  bladeMm: number;
  trim: TrimInsets;
  /** Set at pack time from the product. Optimizer settings do not store this. */
  allowRotation: boolean;
  /** 2 is a rip then a crosscut. 3 may also cut the offcut. */
  maxStages: 2 | 3;
};

export const DEFAULT_SAW: SawSettings = {
  bladeMm: BLADE_MM,
  trim: evenTrim(TRIM_MM),
  allowRotation: true,
  maxStages: 3,
};

type SawInput = Partial<Omit<SawSettings, "trim">> & {
  trim?: Partial<TrimInsets> | null;
  trimMm?: number;
};

export function normalizeSaw(input?: SawInput | null): SawSettings {
  const blade = Number(input?.bladeMm);
  const trim = input?.trim != null ? normalizeTrim(input.trim) : input?.trimMm != null ? normalizeTrim(input.trimMm) : evenTrim(TRIM_MM);
  return {
    bladeMm: Number.isFinite(blade) && blade >= 0 && blade <= 30 ? Math.round(blade * 10) / 10 : DEFAULT_SAW.bladeMm,
    trim,
    allowRotation: input?.allowRotation !== false,
    maxStages: input?.maxStages === 2 ? 2 : 3,
  };
}

/** Grain, or a product set not to turn, keeps the entered orientation. */
export function sawForBoard(saw: SawSettings, board: { hasGrain?: boolean; allowTurn?: boolean } = {}): SawSettings {
  const allow = !board.hasGrain && board.allowTurn !== false;
  if (saw.allowRotation === allow) return saw;
  return { ...saw, allowRotation: allow };
}

const EPS = 0.05;
const PIECE_LIMIT = 500;
const ALIGN = 500_000;

export type NestPiece = {
  id: string;
  name: string;
  length: number;
  width: number;
  /** Empty until the line stores edging. Shown as 1L2W once it does. */
  edging: string;
  /** Innermost jobcard group, when the line sits in one. */
  cabinetName?: string;
};

export type UnfitPiece = NestPiece & {
  reason: string;
  /** True when the part is larger than the board once trim is inset. */
  oversize: boolean;
};

export type PlacedPanel = {
  id: string;
  name: string;
  length: number;
  width: number;
  edging: string;
  x: number;
  y: number;
  /** Size along the sheet length (x). */
  placedLength: number;
  /** Size along the sheet width (y). */
  placedWidth: number;
  rotated: boolean;
  letter: string;
  /** Innermost jobcard group. Blank when the line is not grouped. */
  cabinetName: string;
  /** Quarter turns clockwise. The packer leaves this unset and uses `rotated`. */
  turn?: 0 | 90 | 180 | 270;
  /** Edge marks in the part's own orientation, before it is turned on the sheet. */
  edges?: Partial<Record<"lengthA" | "lengthB" | "widthA" | "widthB", { symbol: string; note: string }>>;
  /** Cut-outs in the part's own orientation, before it is turned on the sheet. */
  cutouts?: import("@/modules/cabinet/lib/types").NestCutout[];
};

export type NestSheet = {
  index: number;
  length: number;
  width: number;
  panels: PlacedPanel[];
  wastePercent: number;
};

export type SheetSize = {
  length: number;
  width: number;
};

export type NestResult = {
  sheets: NestSheet[];
  unfit: UnfitPiece[];
  bladeMm: number;
  trim: TrimInsets;
  sized: boolean;
  sheetLength: number;
  sheetWidth: number;
};

type Orientation = { pw: number; ph: number; rotated: boolean };
type PanelDraft = Omit<PlacedPanel, "letter">;
type FreeRect = { x: number; y: number; w: number; h: number; depth: number };
type Spot = Orientation & { score: number; x: number; y: number; index: number };

export function letterOf(index: number): string {
  let n = index;
  let label = "";
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

export function formatMm(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Length sides, then width sides. 1 and 2 is "1L2W". Both zero stays blank. */
export function formatEdging(lengthSides: number, widthSides: number): string {
  const lengths = Math.max(0, Math.floor(lengthSides));
  const widths = Math.max(0, Math.floor(widthSides));
  if (lengths === 0 && widths === 0) return "";
  return `${lengths}L${widths}W`;
}

function orientations(piece: NestPiece, allowRotation = true): Orientation[] {
  const normal = { pw: piece.length, ph: piece.width, rotated: false };
  if (!allowRotation || Math.abs(piece.length - piece.width) < EPS) return [normal];
  return [normal, { pw: piece.width, ph: piece.length, rotated: true }];
}

function fitsOnSheet(piece: NestPiece, sheetL: number, sheetW: number, trim: TrimInsets, allowRotation = true): boolean {
  const box = usableBox(sheetL, sheetW, trim);
  if (box.w <= EPS || box.h <= EPS) return false;
  return orientations(piece, allowRotation).some((opt) => opt.pw <= box.w + EPS && opt.ph <= box.h + EPS);
}

/** Sheet size written on a pricing row, for example "2750 × 1830 mm sheet". */
export function sheetSizeFromDetail(detail: string): SheetSize | null {
  const match = detail.match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)\s*mm sheet/i);
  if (!match) return null;
  const length = Number(match[1]);
  const width = Number(match[2]);
  if (!(length > 0) || !(width > 0)) return null;
  return { length, width };
}

/** Largest cut that still fits after trim. Turning is used only when the settings allow it. */
export function fitsAfterTrim(
  partLength: number,
  partWidth: number,
  sheetLength: number,
  sheetWidth: number,
  saw: SawSettings = DEFAULT_SAW
): boolean {
  if (!(partLength > 0) || !(partWidth > 0)) return false;
  return fitsOnSheet(
    { id: "_", name: "", length: partLength, width: partWidth, edging: "" },
    sheetLength,
    sheetWidth,
    saw.trim,
    saw.allowRotation
  );
}

function trimPhrase(trim: TrimInsets): string {
  const even = trim.length1 === trim.length2 && trim.width1 === trim.width2 && trim.length1 === trim.width1;
  if (even) return `after ${formatMm(trim.length1)} mm trim on each side`;
  return `after trim length 1 ${formatMm(trim.length1)} mm, length 2 ${formatMm(trim.length2)} mm, width 1 ${formatMm(trim.width1)} mm, width 2 ${formatMm(trim.width2)} mm`;
}

/** Red list copy: the largest length and width this board can take. */
export function trimLimitText(sheetLength: number, sheetWidth: number, trim: TrimInsets = evenTrim(TRIM_MM)): string {
  const box = usableBox(sheetLength, sheetWidth, trim);
  if (box.w <= EPS || box.h <= EPS) return "This part is larger than the sheet after trim.";
  return `Max length ${formatMm(box.w)} mm · max width ${formatMm(box.h)} mm on this product, ${trimPhrase(trim)}`;
}

function wastePercent(sheetL: number, sheetW: number, panels: PanelDraft[]): number {
  const total = sheetL * sheetW;
  if (total <= 0) return 0;
  const used = panels.reduce((sum, panel) => sum + panel.placedLength * panel.placedWidth, 0);
  return Math.max(0, ((total - used) / total) * 100);
}

function bySawOrder(a: PanelDraft, b: PanelDraft): number {
  if (Math.abs(a.y - b.y) > 0.1) return a.y - b.y;
  if (Math.abs(a.x - b.x) > 0.1) return a.x - b.x;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function finishSheets(drafts: PanelDraft[][], sheetL: number, sheetW: number): NestSheet[] {
  return drafts.map((panels, index) => {
    const ordered = panels.slice().sort(bySawOrder);
    return {
      index,
      length: sheetL,
      width: sheetW,
      wastePercent: wastePercent(sheetL, sheetW, ordered),
      panels: ordered.map((panel, panelIndex) => ({ ...panel, letter: letterOf(panelIndex) })),
    };
  });
}

function draftFrom(piece: NestPiece, opt: Orientation, x: number, y: number): PanelDraft {
  return {
    id: piece.id,
    name: piece.name,
    length: piece.length,
    width: piece.width,
    edging: piece.edging,
    cabinetName: piece.cabinetName?.trim() || "",
    x,
    y,
    placedLength: opt.pw,
    placedWidth: opt.ph,
    rotated: opt.rotated,
  };
}

function ownSheets(pieces: NestPiece[], bladeMm: number): NestResult {
  const sheets = pieces.map((piece) => {
    const panel: PanelDraft = draftFrom(piece, { pw: piece.length, ph: piece.width, rotated: false }, 0, 0);
    return finishSheets([[panel]], piece.length, piece.width)[0];
  });
  return {
    sheets,
    unfit: [],
    bladeMm,
    trim: zeroTrim(),
    sized: false,
    sheetLength: 0,
    sheetWidth: 0,
  };
}

type Strip = { y: number; h: number; cursor: number };

/** Two-stage shelf: one rip height per strip, then crosscuts along it. Heights must match. */
function packShelfSheet(
  pieces: NestPiece[],
  sheetL: number,
  sheetW: number,
  blade: number,
  trim: TrimInsets,
  allowRotation = true
): { placed: PanelDraft[]; skipped: NestPiece[] } {
  const box = usableBox(sheetL, sheetW, trim);
  const right = box.right;
  const bottom = box.bottom;
  const strips: Strip[] = [];
  const placed: PanelDraft[] = [];
  const skipped: NestPiece[] = [];
  let nextY = box.y;

  for (const piece of pieces) {
    let best: { score: number; opt: Orientation; x: number; y: number; strip: Strip | null } | null = null;
    for (const opt of orientations(piece, allowRotation)) {
      for (const strip of strips) {
        if (Math.abs(opt.ph - strip.h) > EPS) continue;
        if (opt.pw > right - strip.cursor + EPS) continue;
        const leftover = right - (strip.cursor + opt.pw);
        const score = 1_000_000 - leftover + (opt.rotated ? 0 : 0.5);
        if (!best || score > best.score) best = { score, opt, x: strip.cursor, y: strip.y, strip };
      }
      const y = strips.length === 0 ? box.y : nextY;
      if (opt.ph <= bottom - y + EPS && opt.pw <= right - box.x + EPS) {
        const leftover = right - box.x - opt.pw;
        const score = 100_000 - leftover + (opt.rotated ? 0 : 0.5);
        if (!best || score > best.score) best = { score, opt, x: box.x, y, strip: null };
      }
    }
    if (!best) {
      skipped.push(piece);
      continue;
    }
    if (best.strip) {
      best.strip.cursor = best.x + best.opt.pw + blade;
    } else {
      strips.push({ y: best.y, h: best.opt.ph, cursor: best.x + best.opt.pw + blade });
      nextY = best.y + best.opt.ph + blade;
    }
    placed.push(draftFrom(piece, best.opt, best.x, best.y));
  }
  return { placed, skipped };
}

function fitness(rect: FreeRect, pw: number, ph: number): number {
  const wasteW = rect.w - pw;
  const wasteH = rect.h - ph;
  if (wasteW < -EPS || wasteH < -EPS) return Number.NEGATIVE_INFINITY;
  let score = pw * ph * 5 - rect.w * rect.h;
  if (Math.abs(wasteW) < EPS) score += ALIGN;
  if (Math.abs(wasteH) < EPS) score += ALIGN;
  return score;
}

function betterSpot(a: Spot, b: Spot): boolean {
  if (Math.abs(a.score - b.score) > 0.01) return a.score > b.score;
  if (a.rotated !== b.rotated) return !a.rotated;
  if (Math.abs(a.y - b.y) > 0.01) return a.y < b.y;
  return a.x < b.x;
}

function bestSpot(rects: FreeRect[], piece: NestPiece, allowRotation = true): Spot | null {
  let best: Spot | null = null;
  rects.forEach((rect, index) => {
    for (const opt of orientations(piece, allowRotation)) {
      const score = fitness(rect, opt.pw, opt.ph);
      if (!Number.isFinite(score)) continue;
      const spot: Spot = { ...opt, score, x: rect.x, y: rect.y, index };
      if (!best || betterSpot(spot, best)) best = spot;
    }
  });
  return best;
}

function remnants(rect: FreeRect, pw: number, ph: number, blade: number, rip: boolean, maxStages = 3): FreeRect[] {
  const rightW = rect.w - pw;
  const belowH = rect.h - ph;
  const gapX = rightW > EPS ? blade : 0;
  const gapY = belowH > EPS ? blade : 0;
  const effRight = rightW > EPS ? rightW - gapX : 0;
  const effBelow = belowH > EPS ? belowH - gapY : 0;
  const out: FreeRect[] = [];
  if (rip) {
    if (effRight > 1 && ph > 1) {
      out.push({ x: rect.x + pw + gapX, y: rect.y, w: effRight, h: ph, depth: rect.depth + 1 });
    }
    if (effBelow > 1 && rect.w > 1) {
      out.push({ x: rect.x, y: rect.y + ph + gapY, w: rect.w, h: effBelow, depth: rect.depth });
    }
  } else if (effRight > 1 && rect.h > 1) {
    out.push({ x: rect.x + pw + gapX, y: rect.y, w: effRight, h: rect.h, depth: rect.depth });
    if (effBelow > 1 && pw > 1) {
      out.push({ x: rect.x, y: rect.y + ph + gapY, w: pw, h: effBelow, depth: rect.depth + 1 });
    }
  } else if (effBelow > 1 && pw > 1) {
    out.push({ x: rect.x, y: rect.y + ph + gapY, w: pw, h: effBelow, depth: rect.depth + 1 });
  }
  return out.filter((item) => item.depth <= maxStages);
}

function preferRip(
  rect: FreeRect,
  pw: number,
  ph: number,
  blade: number,
  mode: "rip" | "cross" | "remnant",
  maxStages = 3
): boolean {
  if (mode === "rip") return true;
  if (mode === "cross") return false;
  const ripArea = Math.max(remnantArea(rect, pw, ph, blade, true, maxStages), 0);
  const crossArea = Math.max(remnantArea(rect, pw, ph, blade, false, maxStages), 0);
  if (rect.w > rect.h) return true;
  if (rect.h > rect.w * 1.5) return false;
  return ripArea >= crossArea;
}

function remnantArea(rect: FreeRect, pw: number, ph: number, blade: number, rip: boolean, maxStages = 3): number {
  return remnants(rect, pw, ph, blade, rip, maxStages).reduce((sum, item) => Math.max(sum, item.w * item.h), 0);
}

function mergeFreeRects(rects: FreeRect[]) {
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < rects.length && !merged; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        if (a.depth !== b.depth) continue;
        const sameRow = Math.abs(a.y - b.y) < EPS && Math.abs(a.h - b.h) < EPS;
        const sameCol = Math.abs(a.x - b.x) < EPS && Math.abs(a.w - b.w) < EPS;
        if (sameRow && Math.abs(a.x + a.w - b.x) < EPS) {
          a.w += b.w;
          rects.splice(j, 1);
          merged = true;
          break;
        }
        if (sameRow && Math.abs(b.x + b.w - a.x) < EPS) {
          a.x = b.x;
          a.w += b.w;
          rects.splice(j, 1);
          merged = true;
          break;
        }
        if (sameCol && Math.abs(a.y + a.h - b.y) < EPS) {
          a.h += b.h;
          rects.splice(j, 1);
          merged = true;
          break;
        }
        if (sameCol && Math.abs(b.y + b.h - a.y) < EPS) {
          a.y = b.y;
          a.h += b.h;
          rects.splice(j, 1);
          merged = true;
          break;
        }
      }
    }
  }
}

function packGuillotineSheet(
  pieces: NestPiece[],
  sheetL: number,
  sheetW: number,
  blade: number,
  trim: TrimInsets,
  mode: "rip" | "cross" | "remnant",
  pick: "order" | "best",
  allowRotation = true,
  maxStages = 3
): { placed: PanelDraft[]; skipped: NestPiece[] } {
  const box = usableBox(sheetL, sheetW, trim);
  if (box.w <= 1 || box.h <= 1) return { placed: [], skipped: pieces.slice() };
  const rects: FreeRect[] = [{ x: box.x, y: box.y, w: box.w, h: box.h, depth: 1 }];
  const placed: PanelDraft[] = [];
  const pending = pieces.slice();
  const skipped: NestPiece[] = [];

  const take = (index: number, spot: Spot) => {
    const piece = pending.splice(index, 1)[0];
    const rect = rects[spot.index];
    const pw = Math.min(spot.pw, rect.w);
    const ph = Math.min(spot.ph, rect.h);
    rects.splice(spot.index, 1);
    const rip = preferRip(rect, pw, ph, blade, mode, maxStages);
    rects.push(...remnants(rect, pw, ph, blade, rip, maxStages));
    mergeFreeRects(rects);
    placed.push(draftFrom(piece, { pw, ph, rotated: spot.rotated }, rect.x, rect.y));
  };

  if (pick === "best") {
    while (pending.length > 0) {
      let choice: { index: number; spot: Spot } | null = null;
      for (let index = 0; index < pending.length; index++) {
        const spot = bestSpot(rects, pending[index], allowRotation);
        if (!spot) continue;
        if (!choice || betterSpot(spot, choice.spot)) choice = { index, spot };
      }
      if (!choice) break;
      take(choice.index, choice.spot);
    }
    skipped.push(...pending);
    return { placed, skipped };
  }

  for (let index = 0; index < pending.length; ) {
    const spot = bestSpot(rects, pending[index], allowRotation);
    if (!spot) {
      skipped.push(pending[index]);
      index += 1;
      continue;
    }
    take(index, spot);
  }
  return { placed, skipped };
}

type Attempt = { sheets: PanelDraft[][]; leftover: NestPiece[] };

function runAttempt(
  pieces: NestPiece[],
  sheetL: number,
  sheetW: number,
  blade: number,
  trim: TrimInsets,
  packSheet: (batch: NestPiece[]) => { placed: PanelDraft[]; skipped: NestPiece[] }
): Attempt {
  let rest = pieces.slice();
  const sheets: PanelDraft[][] = [];
  while (rest.length > 0 && sheets.length <= pieces.length) {
    const before = rest.length;
    const { placed } = packSheet(rest);
    if (placed.length === 0) break;
    sheets.push(placed);
    const used = new Set(placed.map((panel) => panel.id));
    rest = rest.filter((piece) => !used.has(piece.id));
    if (rest.length >= before) break;
  }
  return { sheets, leftover: rest };
}

function attemptRank(attempt: Attempt, sheetL: number, sheetW: number): [number, number, number, number, number] {
  const placed = attempt.sheets.reduce((sum, sheet) => sum + sheet.length, 0);
  let waste = 0;
  let strips = 0;
  let turns = 0;
  for (const sheet of attempt.sheets) {
    const used = sheet.reduce((sum, panel) => sum + panel.placedLength * panel.placedWidth, 0);
    waste += sheetL * sheetW - used;
    const rows = new Set(sheet.map((panel) => Math.round(panel.y * 10)));
    strips += rows.size;
    turns += sheet.filter((panel) => panel.rotated).length;
  }
  return [placed, -attempt.sheets.length, -Math.round(waste), -strips, -turns];
}

function betterAttempt(a: [number, number, number, number, number], b: [number, number, number, number, number]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

function sorts(pieces: NestPiece[]): NestPiece[][] {
  const area = (piece: NestPiece) => piece.length * piece.width;
  const long = (piece: NestPiece) => Math.max(piece.length, piece.width);
  const short = (piece: NestPiece) => Math.min(piece.length, piece.width);
  const copies = () => pieces.map((piece) => ({ ...piece }));
  return [
    copies().sort((a, b) => area(b) - area(a) || long(b) - long(a)),
    copies().sort((a, b) => long(b) - long(a) || area(b) - area(a)),
    copies().sort((a, b) => short(b) - short(a) || long(b) - long(a)),
    copies().sort((a, b) => b.width - a.width || b.length - a.length),
    copies().sort((a, b) => b.length - a.length || b.width - a.width),
  ];
}

function packSized(pieces: NestPiece[], sheetL: number, sheetW: number, saw: SawSettings = DEFAULT_SAW): NestResult {
  const unfit: UnfitPiece[] = [];
  const ready: NestPiece[] = [];
  for (const piece of pieces) {
    if (ready.length >= PIECE_LIMIT) {
      unfit.push({ ...piece, reason: `Only the first ${PIECE_LIMIT} pieces are nested`, oversize: false });
      continue;
    }
    if (!fitsOnSheet(piece, sheetL, sheetW, saw.trim, saw.allowRotation)) {
      unfit.push({ ...piece, reason: trimLimitText(sheetL, sheetW, saw.trim), oversize: true });
      continue;
    }
    ready.push(piece);
  }

  const blade = saw.bladeMm;
  const trim = saw.trim;
  let best: Attempt | null = null;
  let bestRank: [number, number, number, number, number] | null = null;
  const consider = (attempt: Attempt) => {
    const rank = attemptRank(attempt, sheetL, sheetW);
    if (!best || !bestRank || betterAttempt(rank, bestRank)) {
      best = attempt;
      bestRank = rank;
    }
  };

  for (const ordered of sorts(ready)) {
    consider(
      runAttempt(ordered, sheetL, sheetW, blade, trim, (batch) =>
        packShelfSheet(batch, sheetL, sheetW, blade, trim, saw.allowRotation)
      )
    );
    for (const mode of ["rip", "cross", "remnant"] as const) {
      consider(
        runAttempt(ordered, sheetL, sheetW, blade, trim, (batch) =>
          packGuillotineSheet(batch, sheetL, sheetW, blade, trim, mode, "order", saw.allowRotation, saw.maxStages)
        )
      );
    }
  }
  consider(
    runAttempt(ready, sheetL, sheetW, blade, trim, (batch) =>
      packGuillotineSheet(batch, sheetL, sheetW, blade, trim, "rip", "best", saw.allowRotation, saw.maxStages)
    )
  );

  const chosen = best ?? { sheets: [], leftover: ready };
  for (const piece of chosen.leftover) {
    unfit.push({ ...piece, reason: "Could not place on the sheet", oversize: false });
  }

  return {
    sheets: finishSheets(chosen.sheets, sheetL, sheetW),
    unfit,
    bladeMm: blade,
    trim,
    sized: true,
    sheetLength: sheetL,
    sheetWidth: sheetW,
  };
}

export function packNest(pieces: NestPiece[], sheet: SheetSize | null, saw?: Partial<SawSettings> | null): NestResult {
  const settings = normalizeSaw(saw ?? DEFAULT_SAW);
  const clean = pieces.filter((piece) => piece.length > 0 && piece.width > 0 && piece.id);
  if (!sheet || !(sheet.length > 0) || !(sheet.width > 0)) return ownSheets(clean, settings.bladeMm);
  return packSized(clean, sheet.length, sheet.width, settings);
}
