"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type FocusEvent, type FormEvent, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import type { PlacedPanel } from "@/modules/cabinet/lib/beam-saw";
import { cutoutGuides, solveCircle, solveRow } from "@/modules/cabinet/lib/cutouts";
import { asTurn, drawnSideOf, type PartEdge } from "@/modules/cabinet/lib/nest-edit";
import type { NestCutout } from "@/modules/cabinet/lib/types";

type Mode = "rectangle" | "square" | "circle" | "edit";
type Shape = "rectangle" | "square" | "circle";
type DistanceEdge = "widthA" | "widthB" | "lengthA" | "lengthB";

type CutoutEditorProps = {
  mode: Mode;
  pieceLabel: string;
  panel: PlacedPanel;
  existing: NestCutout[];
  changeIndex?: number | null;
  svgRef: RefObject<SVGSVGElement>;
  onDraft: (cutout: NestCutout | null) => void;
  onSave: (cutouts: NestCutout[]) => void;
  onCancel: () => void;
};

const inputClass = "w-full rounded-md border border-border bg-background px-2 py-1 text-xs tabular-nums";

function parseMm(text: string): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function show(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function fieldProps(value: string, onChange: (value: string) => void) {
  return {
    value,
    inputMode: "decimal" as const,
    autoComplete: "off",
    className: inputClass,
    onFocus: (event: FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
    onMouseUp: (event: { preventDefault: () => void }) => event.preventDefault(),
    onChange: (event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value),
  };
}

function opposite(part: number, from: string, size: string): string | null {
  const start = parseMm(from);
  const span = parseMm(size);
  if (start == null || span == null) return null;
  const end = part - start - span;
  if (end < -0.05) return null;
  return show(Math.max(0, end));
}

function oppositeCenter(part: number, from: string): string | null {
  const start = parseMm(from);
  if (start == null) return null;
  const end = part - start;
  if (end < -0.05) return null;
  return show(Math.max(0, end));
}

function axisStart(part: number, size: number, fromA: number | null, fromB: number | null): number {
  if (fromA != null) return fromA;
  if (fromB != null) return part - fromB - size;
  return (part - size) / 2;
}

function centerStart(part: number, fromA: number | null, fromB: number | null): number {
  if (fromA != null) return fromA;
  if (fromB != null) return part - fromB;
  return part / 2;
}

function overlaps(a: NestCutout, b: NestCutout): boolean {
  if (a.shape === "circle" && b.shape === "circle") {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const reach = (a.radius ?? 0) + (b.radius ?? 0) - 0.5;
    return dx * dx + dy * dy < reach * reach;
  }
  const box = (cutout: NestCutout) =>
    cutout.shape === "circle"
      ? { x: cutout.x - (cutout.radius ?? 0), y: cutout.y - (cutout.radius ?? 0), w: (cutout.radius ?? 0) * 2, h: (cutout.radius ?? 0) * 2 }
      : { x: cutout.x, y: cutout.y, w: cutout.length ?? 0, h: cutout.width ?? 0 };
  const left = box(a);
  const right = box(b);
  return left.x < right.x + right.w - 0.5 && left.x + left.w > right.x + 0.5 && left.y < right.y + right.h - 0.5 && left.y + left.h > right.y + 0.5;
}

function sheetToClient(svg: SVGSVGElement, x: number, y: number): { x: number; y: number } | null {
  const matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const point = svg.createSVGPoint();
  point.x = x;
  point.y = y;
  const client = point.matrixTransform(matrix);
  return { x: client.x, y: client.y };
}

function chipScreen(a: { x: number; y: number }, b: { x: number; y: number }, edge: PartEdge, turn: ReturnType<typeof asTurn>): { x: number; y: number } {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (Math.hypot(b.x - a.x, b.y - a.y) >= 72) return mid;
  const side = drawnSideOf(edge, turn);
  const nudge = 16;
  if (side === "left") return { x: Math.min(a.x, b.x) - nudge, y: mid.y };
  if (side === "right") return { x: Math.max(a.x, b.x) + nudge, y: mid.y };
  if (side === "top") return { x: mid.x, y: Math.min(a.y, b.y) - nudge };
  return { x: mid.x, y: Math.max(a.y, b.y) + nudge };
}

function placeBox(origin: { x: number; y: number }, far: { x: number; y: number }): { left: number; top: number } {
  const boxW = 232;
  const boxH = 188;
  const gap = 10;
  const minX = Math.min(origin.x, far.x);
  const maxX = Math.max(origin.x, far.x);
  const minY = Math.min(origin.y, far.y);
  let left = maxX + gap;
  let top = minY;
  if (left + boxW > window.innerWidth - 8) left = minX - boxW - gap;
  if (left < 8) left = 8;
  if (top + boxH > window.innerHeight - 8) top = Math.max(8, window.innerHeight - boxH - 8);
  if (top < 8) top = 8;
  return { left, top };
}

export function CutoutEditor({ mode, pieceLabel, panel, existing, changeIndex = null, svgRef, onDraft, onSave, onCancel }: CutoutEditorProps) {
  const current = changeIndex != null ? existing[changeIndex] : undefined;
  const shape: Shape = mode === "edit" ? (current?.shape ?? "rectangle") : mode;
  const partLength = panel.length;
  const partWidth = panel.width;
  const [lengthText, setLengthText] = useState(current && current.shape !== "circle" ? show(current.length ?? 0) : "");
  const [widthText, setWidthText] = useState(current && current.shape !== "circle" ? show(current.width ?? 0) : "");
  const [radiusText, setRadiusText] = useState(current?.shape === "circle" ? show(current.radius ?? 0) : "");
  const [widthA, setWidthA] = useState(() => (current ? show(current.x) : ""));
  const [widthB, setWidthB] = useState(() => {
    if (!current) return "";
    return current.shape === "circle" ? show(partLength - current.x) : show(partLength - current.x - (current.length ?? 0));
  });
  const [lengthA, setLengthA] = useState(() => (current ? show(current.y) : ""));
  const [lengthB, setLengthB] = useState(() => {
    if (!current) return "";
    return current.shape === "circle" ? show(partWidth - current.y) : show(partWidth - current.y - (current.width ?? 0));
  });
  const [spots, setSpots] = useState<Partial<Record<DistanceEdge, { x: number; y: number }>>>({});
  const [box, setBox] = useState<{ left: number; top: number } | null>(null);
  const sink = useRef(onDraft);
  sink.current = onDraft;

  const placed = useMemo(() => placeLoose(shape, partLength, partWidth, lengthText, widthText, radiusText, widthA, widthB, lengthA, lengthB), [lengthA, lengthB, lengthText, partLength, partWidth, radiusText, shape, widthA, widthB, widthText]);
  const strict = useMemo(() => placeStrict(shape, partLength, partWidth, lengthText, widthText, radiusText, widthA, widthB, lengthA, lengthB), [lengthA, lengthB, lengthText, partLength, partWidth, radiusText, shape, widthA, widthB, widthText]);

  const draftKey = placed ? `${placed.shape}:${placed.x}:${placed.y}:${placed.length ?? ""}:${placed.width ?? ""}:${placed.radius ?? ""}` : "";
  useLayoutEffect(() => {
    sink.current(placed);
  }, [draftKey, placed]);
  useEffect(() => () => sink.current(null), []);

  useLayoutEffect(() => {
    let frame = 0;
    let observer: ResizeObserver | null = null;
    const measure = () => {
      const svg = svgRef.current;
      if (!svg) return;
      if (!observer) {
        observer = new ResizeObserver(kick);
        observer.observe(svg);
      }
      const turn = asTurn(panel.turn, panel.rotated);
      const next: Partial<Record<DistanceEdge, { x: number; y: number }>> = {};
      for (const item of cutoutGuides(panel, placed)) {
        const start = sheetToClient(svg, item.ax, item.ay);
        const end = sheetToClient(svg, item.bx, item.by);
        if (!start || !end) continue;
        next[item.edge] = chipScreen(start, end, item.edge, turn);
      }
      const origin = sheetToClient(svg, panel.x, panel.y);
      const far = sheetToClient(svg, panel.x + panel.placedLength, panel.y + panel.placedWidth);
      const nextBox = origin && far ? placeBox(origin, far) : null;
      setSpots((currentSpots) => (samePoints(currentSpots, next) ? currentSpots : next));
      setBox((currentBox) => (currentBox && nextBox && Math.abs(currentBox.left - nextBox.left) < 0.5 && Math.abs(currentBox.top - nextBox.top) < 0.5 ? currentBox : nextBox));
    };
    const kick = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    document.addEventListener("scroll", kick, true);
    window.addEventListener("resize", kick);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", kick, true);
      window.removeEventListener("resize", kick);
      observer?.disconnect();
    };
  }, [panel, placed, svgRef]);

  const others = changeIndex == null ? existing : existing.filter((_, index) => index !== changeIndex);
  const clash = Boolean(strict.cutout && others.some((cutout) => overlaps(strict.cutout as NestCutout, cutout)));
  const started = shape === "circle" ? radiusText.trim() !== "" : lengthText.trim() !== "" || widthText.trim() !== "";
  const sizeReady =
    shape === "circle" ? (parseMm(radiusText) ?? 0) > 0 : shape === "square" ? (parseMm(lengthText) ?? 0) > 0 : (parseMm(lengthText) ?? 0) > 0 && (parseMm(widthText) ?? 0) > 0;
  const room = changeIndex != null || existing.length < 3;
  const error = !started || !sizeReady ? null : strict.message ? strict.message : clash ? "This cut-out overlaps another on this piece." : !room ? "A face holds 3 cut-outs." : null;
  const canSave = Boolean(strict.cutout) && !clash && room;

  function syncLength(nextLength: string, nextWidth: string) {
    const across = parseMm(widthA) != null ? opposite(partLength, widthA, nextLength) : parseMm(widthB) != null ? opposite(partLength, widthB, nextLength) : null;
    const downSize = shape === "square" ? nextLength : nextWidth;
    const down = parseMm(lengthA) != null ? opposite(partWidth, lengthA, downSize) : parseMm(lengthB) != null ? opposite(partWidth, lengthB, downSize) : null;
    if (parseMm(widthA) != null && across != null) setWidthB(across);
    else if (parseMm(widthA) == null && across != null) setWidthA(across);
    if (parseMm(lengthA) != null && down != null) setLengthB(down);
    else if (parseMm(lengthA) == null && down != null) setLengthA(down);
  }

  function setDistance(edge: DistanceEdge, value: string) {
    const alongSize = lengthText;
    const crossSize = shape === "square" ? lengthText : widthText;
    if (edge === "widthA") {
      setWidthA(value);
      const other = shape === "circle" ? oppositeCenter(partLength, value) : opposite(partLength, value, alongSize);
      if (other != null) setWidthB(other);
      return;
    }
    if (edge === "widthB") {
      setWidthB(value);
      const other = shape === "circle" ? oppositeCenter(partLength, value) : opposite(partLength, value, alongSize);
      if (other != null) setWidthA(other);
      return;
    }
    if (edge === "lengthA") {
      setLengthA(value);
      const other = shape === "circle" ? oppositeCenter(partWidth, value) : opposite(partWidth, value, crossSize);
      if (other != null) setLengthB(other);
      return;
    }
    setLengthB(value);
    const other = shape === "circle" ? oppositeCenter(partWidth, value) : opposite(partWidth, value, crossSize);
    if (other != null) setLengthA(other);
  }

  function shown(edge: DistanceEdge): string {
    const typed = edge === "widthA" ? widthA : edge === "widthB" ? widthB : edge === "lengthA" ? lengthA : lengthB;
    if (typed.trim() !== "") return typed;
    if (!placed) return "";
    if (placed.shape === "circle") {
      if (edge === "widthA") return show(placed.x);
      if (edge === "widthB") return show(partLength - placed.x);
      if (edge === "lengthA") return show(placed.y);
      return show(partWidth - placed.y);
    }
    if (edge === "widthA") return show(placed.x);
    if (edge === "widthB") return show(partLength - placed.x - (placed.length ?? 0));
    if (edge === "lengthA") return show(placed.y);
    return show(partWidth - placed.y - (placed.width ?? 0));
  }

  function save() {
    if (!strict.cutout || !canSave) return;
    if (changeIndex == null) {
      onSave([...existing, strict.cutout]);
      return;
    }
    const next = existing.slice();
    next[changeIndex] = strict.cutout;
    onSave(next);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    save();
  }

  if (mode === "edit" && !current) {
    return (
      <div className="fixed z-[85] w-56 rounded-md border border-border bg-card p-3 text-foreground shadow-lg" style={{ left: 16, top: 72 }}>
        <p className="text-sm">That cut-out is no longer on this piece.</p>
        <div className="mt-2 flex justify-end">
          <Button type="button" size="sm" onClick={onCancel}>
            Close
          </Button>
        </div>
      </div>
    );
  }

  const title = shape === "circle" ? "Circle" : shape === "square" ? "Square" : "Rectangle";
  const boxStyle = box ?? { left: 16, top: 72 };
  const guides = cutoutGuides(panel, placed);

  return (
    <>
      {guides.map((item) => {
        const spot = spots[item.edge];
        if (!spot) return null;
        return (
          <label
            key={item.edge}
            className="fixed z-[86] flex -translate-x-1/2 -translate-y-1/2 items-center gap-0.5 rounded border border-rose-900 bg-white px-1 py-0.5 shadow"
            style={{ left: spot.x, top: spot.y }}
            title={item.title}
          >
            <span className="text-[10px] font-bold leading-none text-rose-900">{item.label}</span>
            <input
              value={shown(item.edge)}
              aria-label={item.title}
              inputMode="decimal"
              autoComplete="off"
              className="w-14 bg-transparent text-center text-[11px] tabular-nums text-slate-900 outline-none"
              onFocus={(event) => event.currentTarget.select()}
              onMouseUp={(event) => event.preventDefault()}
              onChange={(event) => setDistance(item.edge, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  save();
                }
              }}
              onPointerDown={(event) => event.stopPropagation()}
            />
          </label>
        );
      })}
      <form
        className="fixed z-[85] w-56 rounded-md border border-border bg-card p-2.5 text-foreground shadow-lg"
        style={{ left: boxStyle.left, top: boxStyle.top }}
        role="dialog"
        aria-label={title}
        onSubmit={onSubmit}
      >
        <h3 className="text-xs font-semibold">{mode === "edit" ? `Change ${title.toLowerCase()}` : title}</h3>
        <p className="truncate text-[11px] text-muted-foreground" title={pieceLabel}>
          {pieceLabel}
        </p>
        {shape === "circle" ? (
          <label className="mt-2 block text-[11px] text-muted-foreground">
            Radius mm
            <input autoFocus {...fieldProps(radiusText, setRadiusText)} />
          </label>
        ) : shape === "square" ? (
          <label className="mt-2 block text-[11px] text-muted-foreground">
            Side mm
            <input
              autoFocus
              {...fieldProps(lengthText, (value) => {
                setLengthText(value);
                setWidthText(value);
                syncLength(value, value);
              })}
            />
          </label>
        ) : (
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <label className="text-[11px] text-muted-foreground">
              Length mm
              <input
                autoFocus
                {...fieldProps(lengthText, (value) => {
                  setLengthText(value);
                  syncLength(value, widthText);
                })}
              />
            </label>
            <label className="text-[11px] text-muted-foreground">
              Width mm
              <input
                {...fieldProps(widthText, (value) => {
                  setWidthText(value);
                  syncLength(lengthText, value);
                })}
              />
            </label>
          </div>
        )}
        <p className={`mt-1.5 text-[11px] leading-snug ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ?? "Type A and B on the piece."}</p>
        <div className="mt-2 flex items-center justify-end gap-1.5">
          {changeIndex != null ? (
            <button type="button" className="mr-auto text-[11px] text-destructive" onClick={() => onSave(existing.filter((_, index) => index !== changeIndex))}>
              Remove
            </button>
          ) : null}
          <Button type="button" size="sm" variant="outline" className="bg-card text-foreground" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!canSave}>
            Save
          </Button>
        </div>
      </form>
    </>
  );
}

function placeLoose(
  shape: Shape,
  partLength: number,
  partWidth: number,
  lengthText: string,
  widthText: string,
  radiusText: string,
  widthA: string,
  widthB: string,
  lengthA: string,
  lengthB: string,
): NestCutout | null {
  if (shape === "circle") {
    const radius = parseMm(radiusText);
    if (radius == null || radius <= 0) return null;
    return {
      shape: "circle",
      x: round2(centerStart(partLength, parseMm(widthA), parseMm(widthB))),
      y: round2(centerStart(partWidth, parseMm(lengthA), parseMm(lengthB))),
      radius: round2(radius),
    };
  }
  const length = parseMm(lengthText);
  const width = parseMm(shape === "square" ? lengthText : widthText);
  if (length == null || width == null || length <= 0 || width <= 0) return null;
  return {
    shape,
    length: round2(length),
    width: round2(width),
    x: round2(axisStart(partLength, length, parseMm(widthA), parseMm(widthB))),
    y: round2(axisStart(partWidth, width, parseMm(lengthA), parseMm(lengthB))),
  };
}

function placeStrict(
  shape: Shape,
  partLength: number,
  partWidth: number,
  lengthText: string,
  widthText: string,
  radiusText: string,
  widthA: string,
  widthB: string,
  lengthA: string,
  lengthB: string,
): { cutout: NestCutout | null; message: string | null } {
  if (shape === "circle") {
    const radius = parseMm(radiusText);
    if (radius == null) return { cutout: null, message: null };
    const widthFromA = parseMm(widthA);
    const widthFromB = parseMm(widthB);
    const lengthFromA = parseMm(lengthA);
    const lengthFromB = parseMm(lengthB);
    if (widthFromA != null && widthFromB != null && Math.abs(widthFromA + widthFromB - partLength) > 0.05) {
      return { cutout: null, message: "Width A and Width B must meet at the center." };
    }
    if (lengthFromA != null && lengthFromB != null && Math.abs(lengthFromA + lengthFromB - partWidth) > 0.05) {
      return { cutout: null, message: "Length A and Length B must meet at the center." };
    }
    const solved = solveCircle(partLength, partWidth, centerStart(partLength, widthFromA, widthFromB), centerStart(partWidth, lengthFromA, lengthFromB), radius);
    return solved.ok ? { cutout: solved.cutout, message: null } : { cutout: null, message: solved.message };
  }
  const length = parseMm(lengthText);
  const width = parseMm(shape === "square" ? lengthText : widthText);
  if (length == null && width == null) return { cutout: null, message: null };
  const solved = solveRow({
    partLength,
    partWidth,
    along: "length",
    blocks: [{ shape, length: length ?? 0, width: shape === "square" ? length ?? 0 : width ?? 0 }],
    gaps: [],
    fromStart: parseMm(widthA),
    fromEnd: parseMm(widthB),
    fromCrossA: parseMm(lengthA),
    fromCrossB: parseMm(lengthB),
  });
  return solved.ok ? { cutout: solved.cutouts[0] ?? null, message: null } : { cutout: null, message: solved.message };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function samePoints(left: Partial<Record<DistanceEdge, { x: number; y: number }>>, right: Partial<Record<DistanceEdge, { x: number; y: number }>>): boolean {
  const edges: DistanceEdge[] = ["widthA", "widthB", "lengthA", "lengthB"];
  return edges.every((edge) => {
    const a = left[edge];
    const b = right[edge];
    if (!a && !b) return true;
    if (!a || !b) return false;
    return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;
  });
}
