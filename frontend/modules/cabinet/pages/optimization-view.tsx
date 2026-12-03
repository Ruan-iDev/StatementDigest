"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { ChevronLeft, ChevronRight, FileDown, Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePdfPreview } from "@/components/pdf-preview-provider";
import { captureElementToPages, pagesToPdf } from "@/modules/practice/lib/capture-pages";
import { practiceApi } from "@/modules/practice/lib/api";
import { PdfPreviewModal, type PreviewPage } from "@/modules/practice/pages/pdf-preview-modal";
import { formatMm, packNest, sawForBoard, type PlacedPanel } from "@/modules/cabinet/lib/beam-saw";
import { cutoutGuides, cutoutNote, cutoutOnSheet, type DrawnCutout } from "@/modules/cabinet/lib/cutouts";
import { EDGE_SYMBOLS, symbolOf } from "@/modules/cabinet/lib/edge-symbols";
import {
  applyNestPlan,
  asTurn,
  clientToSheet,
  dragToward,
  drawnSideOf,
  groupAlong,
  hitTest,
  hoverPlacement,
  normalizePlan,
  openSlot,
  panelBoxes,
  panelTurns,
  partEdgeOn,
  pieceKey,
  resolveBoxes,
  sheetBounds,
  sheetEdgeBand,
  turnedBox,
  withCutouts,
  withEdge,
  withPositions,
  withoutEdge,
  withTurn,
  type DrawnSide,
} from "@/modules/cabinet/lib/nest-edit";
import type { NestCutout, NestPlan } from "@/modules/cabinet/lib/types";
import { CutoutEditor } from "@/modules/cabinet/pages/cutout-dialog";
import { StoneShopDocument, type ShopSheetInput } from "@/modules/cabinet/pages/stone-shop-pdf";
import {
  OFFCUT_MIN_LENGTH,
  OFFCUT_MIN_WIDTH,
  buildJobReport,
  freezeOffcuts,
  edgingColour,
  edgingEdges,
  edgingMetres,
  parseEdging,
  partTitle,
  type JobReport,
  type LayoutReport,
  type MaterialReport,
  type OffcutRect,
} from "@/modules/cabinet/lib/optimization-report";
import { useAreaSawSettings, useSawSettings } from "@/modules/cabinet/lib/saw-settings";
import type { CabinetJobLine, PricingRow } from "@/modules/cabinet/lib/types";

/** Landscape A4 at the same pixel pitch the portrait quote pages use, and an exact 297:210 ratio so one card is one page. */
const PAPER_W = 1188;
const PAPER_H = 840;
const FONT = "Segoe UI, system-ui, Arial, sans-serif";
const INK = "#0f172a";
const MUTED = "#475569";
const FAINT = "#64748b";
const LINE = "#e2e8f0";
const KEEP = "#15803d";
const HATCH = "#16a34a";

type BoardInfo = {
  size: { length: number; width: number } | null;
  thickness: number | null;
  hasGrain: boolean;
  allowTurn: boolean;
  imageHref: string | null;
};

const SIDE_NAME: Record<DrawnSide, string> = {
  top: "top edge",
  right: "right edge",
  bottom: "bottom edge",
  left: "left edge",
};

type PreviewState = {
  title: string;
  pages: PreviewPage[];
  pdfBlob: Blob;
};

type PartGroup = {
  n: number;
  name: string;
  cabinet: string;
  length: number;
  width: number;
  edging: string;
  rotated: boolean;
  ids: string[];
};

type SheetPage = {
  kind: "sheet";
  material: MaterialReport;
  layout: LayoutReport;
  groups: PartGroup[];
  pageNumber: number;
  pageCount: number;
};

type BlankPage = {
  kind: "empty";
  material: MaterialReport;
  pageNumber: number;
  pageCount: number;
};

type ReportPage = SheetPage | BlankPage;

function num(value: string | number | null | undefined): number {
  if (value == null || value === "") return 0;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseSheetDetail(detail: string): { length: number; width: number } | null {
  const match = detail.match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)\s*mm sheet/i);
  if (!match) return null;
  const length = Number(match[1]);
  const width = Number(match[2]);
  if (!(length > 0) || !(width > 0)) return null;
  return { length, width };
}

function cabinetOf(line: CabinetJobLine): string {
  const path = line.bundle_path;
  if (!Array.isArray(path) || path.length === 0) return "";
  const last = path[path.length - 1];
  return last && typeof last.name === "string" ? last.name.trim() : "";
}

function explode(lines: CabinetJobLine[], productId: number | null) {
  if (productId == null) return [];
  const pieces: { id: string; name: string; length: number; width: number; edging: string; cabinetName: string }[] = [];
  let ordinal = 0;
  for (const line of lines) {
    if (line.source_product_id != null || line.product_id !== productId) continue;
    const length = num(line.length_mm);
    const width = num(line.width_mm);
    const count = Math.ceil(num(line.quantity));
    if (count <= 0 || length <= 0 || width <= 0) continue;
    const cabinetName = cabinetOf(line);
    for (let index = 0; index < count; index++) {
      pieces.push({
        id: pieceKey(productId, ordinal, index, length, width),
        name: line.name.trim() || "Panel",
        length,
        width,
        edging: "",
        cabinetName,
      });
    }
    ordinal += 1;
  }
  return pieces;
}

function edgeInstructions(panels: PlacedPanel[], groups: PartGroup[]): { key: string; mark: string; color: string; text: string }[] {
  const numberOf = new Map<string, number>();
  for (const group of groups) {
    for (const id of group.ids) numberOf.set(id, group.n);
  }
  const lines: { key: string; mark: string; color: string; text: string }[] = [];
  for (const panel of panels) {
    const turn = asTurn(panel.turn, panel.rotated);
    const edges = panel.edges;
    if (!edges) continue;
    for (const side of ["lengthA", "lengthB", "widthA", "widthB"] as const) {
      const mark = edges[side];
      if (!mark?.note) continue;
      const symbol = symbolOf(mark.symbol);
      const drawn = drawnSideOf(side, turn);
      const letter = symbol?.mark ?? mark.symbol.slice(0, 1).toUpperCase();
      lines.push({
        key: `${panel.id}:${side}`,
        mark: letter,
        color: symbol?.color ?? "#334155",
        text: `${numberOf.get(panel.id) ?? "?"} · ${formatMm(panel.length)}×${formatMm(panel.width)} · ${SIDE_NAME[drawn]} · ${letter} ${symbol?.label ?? mark.symbol} — ${mark.note}`,
      });
    }
  }
  return lines;
}

function cutoutInstructions(panels: PlacedPanel[], groups: PartGroup[]): { key: string; text: string }[] {
  const numberOf = new Map<string, number>();
  for (const group of groups) {
    for (const id of group.ids) numberOf.set(id, group.n);
  }
  const lines: { key: string; text: string }[] = [];
  for (const panel of panels) {
    (panel.cutouts ?? []).forEach((cutout, index) => {
      lines.push({
        key: `${panel.id}:cut:${index}`,
        text: `${numberOf.get(panel.id) ?? "?"} · ${formatMm(panel.length)}×${formatMm(panel.width)} · ${cutoutNote(panel, cutout, index)}`,
      });
    });
  }
  return lines;
}

function formatM2(mm2: number): string {
  return (mm2 / 1_000_000).toFixed(2);
}

function formatMetres(metres: number): string {
  return `${metres.toFixed(1)} m`;
}

function yieldText(wastePercent: number): string {
  const value = Math.min(100, Math.max(0, 100 - wastePercent));
  return `${value.toFixed(1)}%`;
}

function wasteText(wastePercent: number): string {
  return `${Math.max(0, wastePercent).toFixed(1)}%`;
}

function thicknessSuffix(material: MaterialReport): string {
  return material.thickness && material.thickness > 0 ? `×${formatMm(material.thickness)}` : "";
}

function drawnSize(material: MaterialReport, layout: LayoutReport): string {
  return `${formatMm(layout.sheet.length)}×${formatMm(layout.sheet.width)}${thicknessSuffix(material)}`;
}

function materialSize(material: MaterialReport): string {
  if (!material.sized || !(material.sheetLength > 0) || !(material.sheetWidth > 0)) return "No set dimensions";
  return `${formatMm(material.sheetLength)}×${formatMm(material.sheetWidth)}${thicknessSuffix(material)}`;
}

function sheetBadge(layout: LayoutReport, total: number): string {
  if (total <= 0) return "Sheet";
  if (layout.sheetFrom === layout.sheetTo) return `Sheet ${layout.sheetFrom} of ${total}`;
  return `Sheets ${layout.sheetFrom}–${layout.sheetTo} of ${total}`;
}

function edgingLabel(code: string): string {
  const parsed = parseEdging(code);
  if (!parsed || (parsed.lengths === 0 && parsed.widths === 0)) return "—";
  return `${parsed.lengths}L${parsed.widths}W`;
}

function edgeMarks(code: string): string[] {
  const parsed = parseEdging(code);
  if (!parsed) return [];
  const marks: string[] = [];
  for (let index = 1; index <= parsed.lengths; index++) marks.push(`L${index}`);
  for (let index = 1; index <= parsed.widths; index++) marks.push(`W${index}`);
  return marks;
}

function groupKey(panel: PlacedPanel): string {
  return [panel.name.trim(), panel.cabinetName.trim(), formatMm(panel.length), formatMm(panel.width), panel.edging.trim(), panel.rotated ? "1" : "0"].join("|");
}

function groupPanels(panels: PlacedPanel[], start: number): { groups: PartGroup[]; next: number } {
  const groups: PartGroup[] = [];
  const index = new Map<string, number>();
  for (const panel of panels) {
    const key = groupKey(panel);
    const found = index.get(key);
    if (found == null) {
      index.set(key, groups.length);
      groups.push({
        n: start + groups.length,
        name: panel.name.trim() || "Panel",
        cabinet: panel.cabinetName.trim(),
        length: panel.length,
        width: panel.width,
        edging: panel.edging.trim(),
        rotated: panel.rotated,
        ids: [panel.id],
      });
    } else {
      groups[found].ids.push(panel.id);
    }
  }
  return { groups, next: start + groups.length };
}

function pagesOf(report: JobReport): ReportPage[] {
  const drafts: ReportPage[] = [];
  let nextNumber = 1;
  for (const material of report.materials) {
    if (material.layoutReports.length === 0) {
      drafts.push({ kind: "empty", material, pageNumber: 0, pageCount: 0 });
      continue;
    }
    for (const layout of material.layoutReports) {
      const grouped = groupPanels(layout.sheet.panels, nextNumber);
      nextNumber = grouped.next;
      drafts.push({ kind: "sheet", material, layout, groups: grouped.groups, pageNumber: 0, pageCount: 0 });
    }
  }
  const pageCount = drafts.length;
  return drafts.map((page, index) => ({ ...page, pageNumber: index + 1, pageCount }));
}

function jobCodes(report: JobReport): string[] {
  return report.edging.map((item) => item.code);
}

function keepLabel(offcut: OffcutRect): string {
  return `KEEP ${formatMm(offcut.length)}×${formatMm(offcut.width)}`;
}

function keepLines(report: JobReport): string[] {
  const lines: string[] = [];
  for (const material of report.materials) {
    for (const layout of material.layoutReports) {
      const span = layout.sheetFrom === layout.sheetTo ? `S${layout.sheetFrom}` : `S${layout.sheetFrom}–S${layout.sheetTo}`;
      for (const offcut of layout.offcuts) {
        if (!offcut.keep) continue;
        lines.push(`${span} · ${material.name} · ${formatMm(offcut.length)}×${formatMm(offcut.width)}`);
      }
    }
  }
  return lines;
}

function Swatch({ color }: { color: string }) {
  return (
    <span
      style={{
        display: "inline-block",
        width: 18,
        borderTop: `3px solid ${color}`,
        verticalAlign: "middle",
        margin: "0 3px 0 6px",
      }}
    />
  );
}

function CutoutGlyph({ drawn, short, emphasize = false }: { drawn: DrawnCutout; short: number; emphasize?: boolean }) {
  const span = drawn.kind === "circle" ? drawn.r * 2 : Math.min(drawn.w, drawn.h);
  const labelSize = Math.max(7, Math.min(short * 0.016, span * 0.28));
  const fill = emphasize ? "rgba(159,18,57,0.28)" : "rgba(159,18,57,0.16)";
  const strokeWidth = short * (emphasize ? 0.0028 : 0.0022);
  if (drawn.kind === "circle") {
    return (
      <g pointerEvents="none">
        <circle cx={drawn.cx} cy={drawn.cy} r={drawn.r} fill={fill} stroke="#9f1239" strokeWidth={strokeWidth} strokeDasharray={`${short * 0.008} ${short * 0.004}`} />
        {drawn.r > labelSize ? (
          <text x={drawn.cx} y={drawn.cy} textAnchor="middle" dominantBaseline="central" fontSize={labelSize} fontWeight={700} fill="#9f1239" fontFamily={FONT}>
            {drawn.label}
          </text>
        ) : null}
      </g>
    );
  }
  return (
    <g pointerEvents="none">
      <rect x={drawn.x} y={drawn.y} width={drawn.w} height={drawn.h} fill={fill} stroke="#9f1239" strokeWidth={strokeWidth} strokeDasharray={`${short * 0.008} ${short * 0.004}`} />
      {drawn.w > labelSize * 2 && drawn.h > labelSize ? (
        <text x={drawn.x + drawn.w / 2} y={drawn.y + drawn.h / 2} textAnchor="middle" dominantBaseline="central" fontSize={labelSize} fontWeight={700} fill="#9f1239" fontFamily={FONT}>
          {drawn.label}
        </text>
      ) : null}
    </g>
  );
}

function NestDrawing({
  length,
  width,
  panels,
  groups,
  offcuts,
  hasGrain,
  imageHref,
  activeKey,
  pageNumber,
  onActive,
  onPin,
  paper,
  selectedIds,
  hotEdge,
  live,
  onSheetPointerDown,
  onSheetPointerMove,
  onSheetPointerUp,
  onSheetContext,
  onSheetDoubleClick,
  lifted,
  svgRef,
  draft,
}: {
  length: number;
  width: number;
  panels: PlacedPanel[];
  groups: PartGroup[];
  offcuts: OffcutRect[];
  hasGrain: boolean;
  imageHref?: string | null;
  activeKey: string | null;
  pageNumber: number;
  onActive?: (key: string | null) => void;
  onPin?: (key: string) => void;
  paper?: boolean;
  selectedIds?: string[];
  hotEdge?: { id: string; side: DrawnSide } | null;
  live?: boolean;
  onSheetPointerDown?: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onSheetPointerMove?: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onSheetPointerUp?: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onSheetContext?: (event: ReactMouseEvent<SVGSVGElement>) => void;
  onSheetDoubleClick?: (event: ReactMouseEvent<SVGSVGElement>) => void;
  lifted?: { id: string; x: number; y: number; w: number; h: number; fits: boolean } | null;
  svgRef?: RefObject<SVGSVGElement>;
  draft?: { partId: string; cutout: NestCutout | null; hideIndex: number | null } | null;
}) {
  const raw = useId().replace(/:/g, "");
  const hatchId = `keep-${raw}`;
  const arrowId = `grain-${raw}`;
  if (!(length > 0) || !(width > 0)) {
    return <p style={{ margin: 0, color: FAINT, fontSize: 13 }}>This material has no set dimensions, and there are no pieces to draw.</p>;
  }
  const byId = new Map<string, PartGroup>();
  for (const group of groups) {
    for (const id of group.ids) byId.set(id, group);
  }
  const codes = Array.from(new Set(panels.map((panel) => panel.edging.trim()).filter((code) => edgeMarks(code).length > 0)));
  const short = Math.min(length, width);
  const padL = Math.max(length * 0.055, 36);
  const padT = Math.max(width * 0.07, 28);
  const padR = length * 0.02;
  const padB = width * 0.025;
  const dimFont = short * 0.018;
  const numSize = short * 0.046;
  const dimSize = short * 0.02;
  const cell = short * 0.014;
  const inset = short * 0.006;
  const edgeW = short * 0.004;
  const activeIds = new Set<string>();
  if (activeKey) {
    const group = groups.find((item) => `${pageNumber}:${item.n}` === activeKey);
    group?.ids.forEach((id) => activeIds.add(id));
  }
  const chosen = new Set(selectedIds ?? []);
  const pictured = Boolean(imageHref);
  return (
    <svg
      ref={svgRef}
      viewBox={`${-padL} ${-padT} ${length + padL + padR} ${width + padT + padB}`}
      style={{ width: "100%", height: paper ? "100%" : "auto", display: "block", touchAction: live ? "none" : undefined, cursor: live ? "default" : undefined }}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Sheet ${formatMm(length)} by ${formatMm(width)} millimetres`}
      onPointerDown={onSheetPointerDown}
      onPointerMove={onSheetPointerMove}
      onPointerUp={onSheetPointerUp}
      onPointerCancel={onSheetPointerUp}
      onDoubleClick={onSheetDoubleClick}
      onContextMenu={onSheetContext}
    >
      <defs>
        <pattern id={hatchId} width={cell} height={cell} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2={cell} stroke={HATCH} strokeWidth={cell * 0.16} opacity="0.5" />
        </pattern>
        <marker id={arrowId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth={short * 0.014} markerHeight={short * 0.014} markerUnits="userSpaceOnUse" orient="auto">
          <path d="M0,0 L10,5 L0,10 z" fill={FAINT} />
        </marker>
      </defs>
      <rect x={0} y={0} width={length} height={width} fill="#ffffff" stroke={INK} strokeWidth={short * 0.0024} />
      {imageHref ? (
        <image href={imageHref} xlinkHref={imageHref} x={0} y={0} width={length} height={width} preserveAspectRatio="none" />
      ) : null}
      <text x={length / 2} y={-padT * 0.38} textAnchor="middle" fontSize={dimFont} fill={MUTED} fontFamily={FONT}>
        {`${formatMm(length)} mm`}
      </text>
      <text x={-padL * 0.42} y={width / 2} textAnchor="middle" dominantBaseline="central" fontSize={dimFont} fill={MUTED} fontFamily={FONT} transform={`rotate(-90 ${-padL * 0.42} ${width / 2})`}>
        {`${formatMm(width)} mm`}
      </text>
      {offcuts
        .filter((offcut) => offcut.keep)
        .map((offcut, index) => {
          const font = Math.min(short * 0.02, Math.min(offcut.length, offcut.width) * 0.16);
          const show = font > 8 && Math.min(offcut.length, offcut.width) > font * 3.2;
          return (
            <g key={`keep-${index}`} pointerEvents="none">
              <rect
                x={offcut.x}
                y={offcut.y}
                width={offcut.length}
                height={offcut.width}
                fill={`url(#${hatchId})`}
                stroke={HATCH}
                strokeWidth={short * 0.0018}
                strokeDasharray={`${short * 0.008} ${short * 0.005}`}
              />
              {show ? (
                <text x={offcut.x + offcut.length / 2} y={offcut.y + offcut.width / 2} textAnchor="middle" dominantBaseline="central" fontSize={font} fontWeight={700} fill={KEEP} fontFamily={FONT}>
                  {keepLabel(offcut)}
                </text>
              ) : null}
            </g>
          );
        })}
      {panels.map((panel) => {
        if (lifted?.id === panel.id) return null;
        const group = byId.get(panel.id);
        const n = group?.n ?? 0;
        const key = group ? `${pageNumber}:${group.n}` : "";
        const turn = asTurn(panel.turn, panel.rotated);
        const active = activeIds.has(panel.id) || chosen.has(panel.id);
        const label = turn === 0 ? String(n) : `${n} ↻`;
        const sizeLabel = `${formatMm(panel.length)}×${formatMm(panel.width)}`;
        const fitted = Math.min(numSize, panel.placedWidth * 0.42, panel.placedLength / Math.max(label.length * 0.62, 1));
        const numFont = Math.max(8, fitted);
        const showSize = panel.placedWidth > numFont * 2.5 && panel.placedLength > sizeLabel.length * dimSize * 0.52;
        const edges = edgingEdges(panel.edging, turn === 90 || turn === 270);
        const colour = edgeMarks(panel.edging).length > 0 ? edgingColour(panel.edging.trim(), codes) : "";
        const x = panel.x;
        const y = panel.y;
        const w = panel.placedLength;
        const h = panel.placedWidth;
        const alongX = turn === 0 || turn === 180;
        const arrow = alongX ? Math.min(w * 0.28, short * 0.04) : Math.min(h * 0.22, short * 0.04);
        const showArrow = hasGrain && arrow > short * 0.012 && (alongX ? w > arrow + inset * 4 : h > arrow + inset * 4);
        const fill = pictured
          ? active
            ? "rgba(232,241,253,0.62)"
            : "rgba(241,245,249,0.4)"
          : active
            ? "#e8f1fd"
            : "#f1f5f9";
        const hot = hotEdge?.id === panel.id ? hotEdge.side : null;
        const editing = draft?.partId === panel.id;
        const markFont = Math.max(8, Math.min(short * 0.02, Math.min(w, h) * 0.2));
        const draftDrawn = editing && draft?.cutout ? cutoutOnSheet(panel, draft.cutout) : null;
        return (
          <g
            key={panel.id}
            data-part={panel.id}
            onMouseEnter={onActive && key ? () => onActive(key) : undefined}
            onMouseLeave={onActive ? () => onActive(null) : undefined}
            onClick={onPin && key && !live ? () => onPin(key) : undefined}
            style={{ cursor: live ? (hot ? "pointer" : "grab") : onActive ? "pointer" : "default" }}
          >
            <rect x={x} y={y} width={w} height={h} fill={fill} stroke={editing ? "#9f1239" : active ? "#1f6feb" : "#334155"} strokeWidth={short * (editing || active ? 0.0032 : 0.0014)} />
            {(panel.cutouts ?? []).map((cutout, cutoutIndex) => {
              if (editing && draft?.hideIndex === cutoutIndex) return null;
              const drawn = cutoutOnSheet(panel, cutout);
              if (!drawn) return null;
              return <CutoutGlyph key={`cut-${cutoutIndex}`} drawn={drawn} short={short} />;
            })}
            {draftDrawn ? <CutoutGlyph drawn={draftDrawn} short={short} emphasize /> : null}
            {editing
              ? cutoutGuides(panel, draft?.cutout ?? null).map((guide) => {
                  const dx = guide.x2 - guide.x1;
                  const dy = guide.y2 - guide.y1;
                  const span = Math.hypot(dx, dy);
                  if (span < 8) return null;
                  const tick = Math.min(short * 0.012, span * 0.18);
                  const nx = (-dy / span) * tick;
                  const ny = (dx / span) * tick;
                  return (
                    <g key={`guide-${guide.edge}`} pointerEvents="none">
                      <line x1={guide.x1} y1={guide.y1} x2={guide.x2} y2={guide.y2} stroke="#9f1239" strokeWidth={short * 0.0015} />
                      <line x1={guide.x1 - nx} y1={guide.y1 - ny} x2={guide.x1 + nx} y2={guide.y1 + ny} stroke="#9f1239" strokeWidth={short * 0.0015} />
                      <line x1={guide.x2 - nx} y1={guide.y2 - ny} x2={guide.x2 + nx} y2={guide.y2 + ny} stroke="#9f1239" strokeWidth={short * 0.0015} />
                    </g>
                  );
                })
              : null}
            {colour && edges.top ? <line x1={x + inset} y1={y + inset} x2={x + w - inset} y2={y + inset} stroke={colour} strokeWidth={edgeW} pointerEvents="none" /> : null}
            {colour && edges.bottom ? <line x1={x + inset} y1={y + h - inset} x2={x + w - inset} y2={y + h - inset} stroke={colour} strokeWidth={edgeW} pointerEvents="none" /> : null}
            {colour && edges.left ? <line x1={x + inset} y1={y + inset} x2={x + inset} y2={y + h - inset} stroke={colour} strokeWidth={edgeW} pointerEvents="none" /> : null}
            {colour && edges.right ? <line x1={x + w - inset} y1={y + inset} x2={x + w - inset} y2={y + h - inset} stroke={colour} strokeWidth={edgeW} pointerEvents="none" /> : null}
            {(["lengthA", "lengthB", "widthA", "widthB"] as const).map((side) => {
              const mark = panel.edges?.[side];
              if (!mark) return null;
              const symbol = symbolOf(mark.symbol);
              if (!symbol) return null;
              const drawn = drawnSideOf(side, turn);
              const lit = hot === drawn;
              const stroke = lit ? "#d97706" : symbol.color;
              const line =
                drawn === "top"
                  ? { x1: x, y1: y, x2: x + w, y2: y, tx: x + w / 2, ty: y + markFont * 0.8 }
                  : drawn === "bottom"
                    ? { x1: x, y1: y + h, x2: x + w, y2: y + h, tx: x + w / 2, ty: y + h - markFont * 0.35 }
                    : drawn === "left"
                      ? { x1: x, y1: y, x2: x, y2: y + h, tx: x + markFont * 0.7, ty: y + h / 2 }
                      : { x1: x + w, y1: y, x2: x + w, y2: y + h, tx: x + w - markFont * 0.7, ty: y + h / 2 };
              return (
                <g key={side} pointerEvents="none">
                  <line x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} stroke={stroke} strokeWidth={short * (lit ? 0.006 : 0.0035)} />
                  <text x={line.tx} y={line.ty} textAnchor="middle" dominantBaseline="central" fontSize={markFont} fontWeight={700} fill={stroke} fontFamily={FONT}>
                    {symbol.mark}
                  </text>
                </g>
              );
            })}
            {hot ? (
              <line
                pointerEvents="none"
                x1={hot === "left" || hot === "right" ? (hot === "left" ? x : x + w) : x}
                y1={hot === "top" || hot === "bottom" ? (hot === "top" ? y : y + h) : y}
                x2={hot === "left" || hot === "right" ? (hot === "left" ? x : x + w) : x + w}
                y2={hot === "top" || hot === "bottom" ? (hot === "top" ? y : y + h) : y + h}
                stroke="#d97706"
                strokeWidth={short * 0.007}
              />
            ) : null}
            <text x={x + w / 2} y={y + h / 2 - (showSize ? dimSize * 0.45 : 0)} textAnchor="middle" dominantBaseline="central" fontSize={numFont} fontWeight={700} fill={INK} fontFamily={FONT} pointerEvents="none">
              {label}
            </text>
            {showSize ? (
              <text x={x + w / 2} y={y + h / 2 + numFont * 0.48} textAnchor="middle" dominantBaseline="central" fontSize={Math.min(dimSize, h * 0.16)} fill={MUTED} fontFamily={FONT} pointerEvents="none">
                {sizeLabel}
              </text>
            ) : null}
            {showArrow && alongX ? (
              <line
                x1={turn === 180 ? x + w - inset * 1.6 : x + inset * 1.6}
                y1={y + h - inset * 2.2}
                x2={turn === 180 ? x + w - inset * 1.6 - arrow : x + inset * 1.6 + arrow}
                y2={y + h - inset * 2.2}
                stroke={FAINT}
                strokeWidth={short * 0.0016}
                markerEnd={`url(#${arrowId})`}
                pointerEvents="none"
              />
            ) : null}
            {showArrow && !alongX ? (
              <line
                x1={x + inset * 2.2}
                y1={turn === 90 ? y + h - inset * 2.4 : y + inset * 2.4}
                x2={x + inset * 2.2}
                y2={turn === 90 ? y + h - inset * 2.4 - arrow : y + inset * 2.4 + arrow}
                stroke={FAINT}
                strokeWidth={short * 0.0016}
                markerEnd={`url(#${arrowId})`}
                pointerEvents="none"
              />
            ) : null}
          </g>
        );
      })}
      {lifted ? (
        <g pointerEvents="none">
          <rect x={lifted.x + short * 0.01} y={lifted.y + short * 0.01} width={lifted.w} height={lifted.h} fill="rgba(154,52,18,0.28)" />
          <rect
            x={lifted.x}
            y={lifted.y}
            width={lifted.w}
            height={lifted.h}
            fill="rgba(234,88,12,0.78)"
            stroke="#c2410c"
            strokeWidth={short * 0.0032}
            strokeDasharray={lifted.fits ? undefined : `${short * 0.012} ${short * 0.007}`}
          />
        </g>
      ) : null}
    </svg>
  );
}

function PartTable({
  page,
  codes,
  activeKey,
  onActive,
  onPin,
  paper,
}: {
  page: SheetPage;
  codes: string[];
  activeKey: string | null;
  onActive?: (key: string | null) => void;
  onPin?: (key: string) => void;
  paper?: boolean;
}) {
  const font = paper ? Math.max(8, Math.min(11, Math.floor(520 / Math.max(page.groups.length, 1)))) : 12;
  const cell: CSSProperties = { borderBottom: `1px solid ${LINE}`, padding: paper ? "2px 4px" : "3px 5px", textAlign: "left", fontSize: font, verticalAlign: "top" };
  const head: CSSProperties = { ...cell, background: "#f1f5f9", fontSize: paper ? 10 : 11, fontWeight: 600 };
  const right: CSSProperties = { textAlign: "right", whiteSpace: "nowrap" };
  const keeps = page.layout.offcuts.filter((offcut) => offcut.keep);
  const present = codes.filter((code) => page.groups.some((group) => group.edging === code && edgeMarks(code).length > 0));
  return (
    <div style={{ minWidth: 0 }}>
      <table style={{ borderCollapse: "collapse", width: "100%", fontSize: font }}>
        <thead>
          <tr>
            {["#", "Part", "Cabinet", "L × W", "Qty", "Edging", "Grain"].map((label) => (
              <th key={label} style={{ ...head, textAlign: label === "L × W" || label === "Qty" ? "right" : label === "Grain" ? "center" : "left" }}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {page.groups.length === 0 ? (
            <tr>
              <td colSpan={7} style={{ ...cell, color: FAINT }}>
                No panels on this sheet.
              </td>
            </tr>
          ) : (
            page.groups.map((group) => {
              const key = `${page.pageNumber}:${group.n}`;
              const active = key === activeKey;
              const marks = edgeMarks(group.edging);
              const colour = marks.length > 0 ? edgingColour(group.edging, present.length > 0 ? present : codes) : "";
              return (
                <tr
                  key={group.n}
                  onMouseEnter={onActive ? () => onActive(key) : undefined}
                  onMouseLeave={onActive ? () => onActive(null) : undefined}
                  onClick={onPin ? () => onPin(key) : undefined}
                  style={{ background: active ? "#eff6ff" : undefined, cursor: onActive ? "pointer" : undefined }}
                >
                  <td style={{ ...cell, fontWeight: 700 }}>{group.n}</td>
                  <td style={cell}>{group.name}</td>
                  <td style={cell}>{group.cabinet}</td>
                  <td style={{ ...cell, ...right }}>{`${formatMm(group.length)} × ${formatMm(group.width)}`}</td>
                  <td style={{ ...cell, ...right }}>{group.ids.length}</td>
                  <td style={cell}>
                    {marks.length === 0 ? (
                      "—"
                    ) : (
                      <span>
                        <code style={{ fontSize: font - 1 }}>{edgingLabel(group.edging)}</code>
                        {marks.map((mark) => (
                          <span key={mark}>
                            <Swatch color={colour} />
                            {mark}
                          </span>
                        ))}
                      </span>
                    )}
                  </td>
                  <td style={{ ...cell, textAlign: "center", whiteSpace: "nowrap" }}>
                    {page.material.hasGrain ? (group.rotated ? "↑ ↻" : "↑") : ""}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 8 }}>
        <div>
          <h4 style={{ margin: "4px 0", fontSize: 12 }}>Edging key</h4>
          <ul style={{ margin: 0, padding: 0, listStyle: "none", fontSize: font }}>
            {present.length === 0 ? (
              <li style={{ color: FAINT }}>—</li>
            ) : (
              present.map((code) => {
                const metres = page.layout.sheet.panels.reduce((sum, panel) => sum + (panel.edging.trim() === code ? edgingMetres(panel) : 0), 0);
                return (
                  <li key={code}>
                    <Swatch color={edgingColour(code, present)} />
                    {edgingLabel(code)} <b>{formatMetres(metres)}</b>
                    {page.layout.quantity > 1 ? ` × ${page.layout.quantity}` : ""}
                  </li>
                );
              })
            )}
          </ul>
        </div>
        <div>
          <h4 style={{ margin: "4px 0", fontSize: 12 }}>Offcuts to keep</h4>
          <ul style={{ margin: 0, padding: 0, listStyle: "none", fontSize: font }}>
            {keeps.length === 0 ? (
              <li style={{ color: FAINT }}>None</li>
            ) : (
              keeps.map((offcut, index) => (
                <li key={`${offcut.x}-${offcut.y}-${index}`} style={{ color: KEEP }}>
                  {keepLabel(offcut)}
                </li>
              ))
            )}
          </ul>
        </div>
      </div>
      {(() => {
        const notes = edgeInstructions(page.layout.sheet.panels, page.groups);
        const cuts = cutoutInstructions(page.layout.sheet.panels, page.groups);
        if (notes.length === 0 && cuts.length === 0) return null;
        return (
          <div style={{ marginTop: 8 }}>
            {notes.length > 0 ? (
              <>
                <h4 style={{ margin: "4px 0", fontSize: 12 }}>Edge instructions</h4>
                <ul style={{ margin: 0, padding: 0, listStyle: "none", fontSize: font }}>
                  {notes.map((note) => (
                    <li key={note.key} style={{ marginTop: 4, display: "flex", alignItems: "flex-start", gap: 6 }}>
                      <span
                        style={{
                          display: "inline-flex",
                          flex: "0 0 auto",
                          alignItems: "center",
                          justifyContent: "center",
                          width: 16,
                          height: 16,
                          marginTop: 1,
                          borderRadius: 3,
                          background: note.color,
                          color: "#ffffff",
                          fontSize: 10,
                          fontWeight: 700,
                          lineHeight: 1,
                        }}
                      >
                        {note.mark}
                      </span>
                      <span>{note.text}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {cuts.length > 0 ? (
              <>
                <h4 style={{ margin: "8px 0 4px", fontSize: 12 }}>Cut-outs</h4>
                <ul style={{ margin: 0, padding: 0, listStyle: "none", fontSize: font }}>
                  {cuts.map((note) => (
                    <li key={note.key} style={{ marginTop: 2 }}>
                      {note.text}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        );
      })()}
      {page.layout.quantity > 1 ? (
        <p style={{ margin: "6px 0 0", fontSize: 10, color: FAINT }}>This drawing is the same for each of these sheets.</p>
      ) : null}
      {page.material.unfit.length > 0 ? (
        <p style={{ margin: "6px 0 0", fontSize: 11, color: "#b91c1c" }}>
          {`${page.material.unfit.length} ${page.material.unfit.length === 1 ? "part does" : "parts do"} not fit this board.`}
        </p>
      ) : null}
    </div>
  );
}

function JobTotals({ report, number, paper }: { report: JobReport; number: string; paper?: boolean }) {
  const font = paper ? 10 : 12;
  const cell: CSSProperties = { borderBottom: `1px solid ${LINE}`, padding: paper ? "2px 4px" : "3px 5px", textAlign: "right", fontSize: font };
  const head: CSSProperties = { ...cell, background: "#f1f5f9", fontWeight: 600, fontSize: paper ? 9 : 11 };
  const total: CSSProperties = { ...cell, fontWeight: 700, borderTop: `2px solid ${INK}` };
  const keeps = keepLines(report);
  const shownKeeps = paper ? keeps.slice(0, 8) : keeps;
  const codes = jobCodes(report);
  const pricedDiffers = report.materials.some((material) => !material.areaCharge && material.pricedSheets !== material.sheets);
  const areaPriced = report.materials.some((material) => material.areaCharge);
  return (
    <div style={{ marginTop: 10, borderTop: `2px solid ${INK}`, paddingTop: 6, flexShrink: 0 }}>
      <h3 style={{ margin: "0 0 6px", fontSize: paper ? 13 : 14 }}>{`Job totals — ${number || "Job"}`}</h3>
      <div style={{ display: "grid", gridTemplateColumns: paper ? "1.4fr 0.8fr 0.8fr" : "2fr 1fr 1fr", gap: 14 }}>
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead>
            <tr>
              {["Material", "Sheets", "Parts", "Sheet m²", "Used m²", "Waste"].map((label, index) => (
                <th key={label} style={{ ...head, textAlign: index === 0 ? "left" : "right" }}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.materials.map((material) => (
              <tr key={material.key}>
                <td style={{ ...cell, textAlign: "left" }}>{material.name}</td>
                <td style={cell}>{material.sheets}</td>
                <td style={cell}>{material.parts}</td>
                <td style={cell}>{formatM2(material.sheetMm2)}</td>
                <td style={cell}>{formatM2(material.usedMm2)}</td>
                <td style={cell}>{wasteText(material.wastePercent)}</td>
              </tr>
            ))}
            <tr>
              <td style={{ ...total, textAlign: "left" }}>Total</td>
              <td style={total}>{report.sheets}</td>
              <td style={total}>{report.parts}</td>
              <td style={total}>{formatM2(report.sheetMm2)}</td>
              <td style={total}>{formatM2(report.usedMm2)}</td>
              <td style={total}>{wasteText(report.wastePercent)}</td>
            </tr>
          </tbody>
        </table>
        <div>
          <h4 style={{ margin: "4px 0", fontSize: 12 }}>Edging</h4>
          <ul style={{ margin: 0, padding: 0, listStyle: "none", fontSize: font }}>
            {report.edging.length === 0 ? (
              <li style={{ color: FAINT }}>—</li>
            ) : (
              report.edging.map((item) => (
                <li key={item.code}>
                  <Swatch color={edgingColour(item.code, codes)} />
                  {edgingLabel(item.code)} <b>{formatMetres(item.metres)}</b>
                </li>
              ))
            )}
          </ul>
        </div>
        <div>
          <h4 style={{ margin: "4px 0", fontSize: 12 }}>{`Offcuts to keep (${keeps.length})`}</h4>
          <ul style={{ margin: 0, padding: 0, listStyle: "none", fontSize: font }}>
            {shownKeeps.length === 0 ? (
              <li style={{ color: FAINT }}>None</li>
            ) : (
              shownKeeps.map((line) => (
                <li key={line} style={{ color: KEEP }}>
                  {line}
                </li>
              ))
            )}
            {paper && keeps.length > shownKeeps.length ? <li>{`${keeps.length - shownKeeps.length} more on the screen.`}</li> : null}
          </ul>
        </div>
      </div>
      {report.unfit.length > 0 ? (
        <div style={{ marginTop: 6 }}>
          <h4 style={{ margin: "4px 0", fontSize: 12, color: "#b91c1c" }}>Will not fit</h4>
          {(paper ? report.unfit.slice(0, 4) : report.unfit).map(({ material, piece }) => (
            <p key={piece.id} style={{ margin: "1px 0", fontSize: font, color: "#b91c1c" }}>
              {`${material} · ${partTitle(piece)} · ${formatMm(piece.length)} × ${formatMm(piece.width)}. ${piece.reason}`}
            </p>
          ))}
          {paper && report.unfit.length > 4 ? <p style={{ margin: "1px 0", fontSize: font }}>{`${report.unfit.length - 4} more on the screen.`}</p> : null}
        </div>
      ) : null}
      <p style={{ margin: "6px 0 0", fontSize: 10, color: FAINT }}>
        {`A keep offcut is at least ${OFFCUT_MIN_LENGTH} × ${OFFCUT_MIN_WIDTH} mm. These are listed on the report and are not booked to stock.`}
        {pricedDiffers ? " The priced sheet count stays on the full board, without blade or trim." : ""}
        {areaPriced ? " Square Meter products are priced by the area entered, not by the sheet." : ""}
      </p>
    </div>
  );
}

function CuttingPage({
  page,
  report,
  number,
  clientName,
  reference,
  printed,
  paper,
  activeKey,
  onActive,
  onPin,
  selectedIds,
  hotEdge,
  live,
  onSheetPointerDown,
  onSheetPointerMove,
  onSheetPointerUp,
  onSheetContext,
  onSheetDoubleClick,
  lifted,
  svgRef,
  draft,
}: {
  page: ReportPage;
  report: JobReport;
  number: string;
  clientName: string;
  reference: string;
  printed: string;
  paper?: boolean;
  activeKey: string | null;
  onActive?: (key: string | null) => void;
  onPin?: (key: string) => void;
  selectedIds?: string[];
  hotEdge?: { id: string; side: DrawnSide } | null;
  live?: boolean;
  onSheetPointerDown?: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onSheetPointerMove?: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onSheetPointerUp?: (event: ReactPointerEvent<SVGSVGElement>) => void;
  onSheetContext?: (event: ReactMouseEvent<SVGSVGElement>) => void;
  onSheetDoubleClick?: (event: ReactMouseEvent<SVGSVGElement>) => void;
  lifted?: { id: string; x: number; y: number; w: number; h: number; fits: boolean } | null;
  svgRef?: RefObject<SVGSVGElement>;
  draft?: { partId: string; cutout: NestCutout | null; hideIndex: number | null } | null;
}) {
  const last = page.pageNumber === page.pageCount;
  const codes = jobCodes(report);
  const sheet = page.kind === "sheet" ? drawnSize(page.material, page.layout) : materialSize(page.material);
  const badge = page.kind === "sheet" ? sheetBadge(page.layout, report.sheets) : "Not placed";
  const yieldLabel = page.kind === "sheet" ? yieldText(page.layout.sheet.wastePercent) : "";
  return (
    <section
      id={paper ? undefined : `cutting-page-${page.pageNumber}`}
      {...(paper ? { "data-pdf-page": "" } : {})}
      style={{
        background: "#ffffff",
        color: INK,
        fontFamily: FONT,
        fontSize: paper ? 11 : 13,
        lineHeight: 1.35,
        width: paper ? PAPER_W : "100%",
        height: paper ? PAPER_H : "auto",
        maxWidth: paper ? PAPER_W : 1400,
        margin: paper ? 0 : "16px auto",
        padding: paper ? "10px 14px" : "14px 18px",
        borderRadius: paper ? 0 : 10,
        boxShadow: paper ? "none" : "0 2px 10px rgba(0,0,0,0.13)",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        overflow: paper ? "hidden" : "visible",
        flexShrink: 0,
      }}
    >
      <header style={{ borderBottom: `2px solid ${INK}`, paddingBottom: 6, marginBottom: 8, flexShrink: 0 }}>
        <div style={{ fontSize: 16, lineHeight: 1.3, overflowWrap: "anywhere" }}>
          <b>{page.material.name}</b>
          {page.material.hasGrain ? <span style={{ fontSize: 12, color: FAINT, marginLeft: 8 }}>Grain ↔</span> : null}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", color: MUTED, fontSize: 12, marginTop: 2, alignItems: "center" }}>
          {number ? (
            <span>
              Job <b style={{ color: INK }}>{number}</b>
            </span>
          ) : null}
          {clientName ? (
            <span>
              Customer <b style={{ color: INK }}>{clientName}</b>
            </span>
          ) : null}
          {reference ? (
            <span>
              Reference <b style={{ color: INK }}>{reference}</b>
            </span>
          ) : null}
          <span>
            Sheet <b style={{ color: INK }}>{sheet}</b>
          </span>
          <span style={{ background: INK, color: "#ffffff", padding: "1px 8px", borderRadius: 10 }}>{badge}</span>
          {yieldLabel ? (
            <span style={{ color: KEEP }}>
              Yield <b>{yieldLabel}</b>
            </span>
          ) : null}
        </div>
      </header>
      {page.kind === "empty" ? (
        <div style={{ flex: 1, minHeight: 0, fontSize: paper ? 12 : 13 }}>
          <p style={{ margin: "4px 0" }}>No panel fitted on this material.</p>
          {page.material.unfit.map((piece) => (
            <p key={piece.id} style={{ margin: "2px 0", color: "#b91c1c" }}>
              {`${partTitle(piece)} · ${formatMm(piece.length)} × ${formatMm(piece.width)}. ${piece.reason}`}
            </p>
          ))}
        </div>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1.6fr) minmax(280px, 1fr)",
            gap: 14,
            flex: paper ? 1 : undefined,
            minHeight: 0,
            alignItems: paper ? "stretch" : "start",
          }}
        >
          <div style={{ minWidth: 0, minHeight: 0 }}>
            {!paper ? (
              <p style={{ margin: "0 0 6px", fontSize: 12, color: MUTED }}>
                {live
                  ? "Drag a part on its face. Other parts move aside and stay the configured blade kerf apart. A keep offcut is open sheet and is measured again when the part is set down. Shift-click to select more than one. Right-click the part to turn it, group the selection, or add a rectangle, square, or circle cut-out. The size sits in a small box. Type distance A and B on the piece. A turn that overlaps moves into open space on this sheet. If you need to choose that space, the part lifts in orange and a click sets it down. Right-click close to an edge to mark that edge."
                  : "Double-click the sheet to place parts. A picture on the product shows through the parts."}
              </p>
            ) : null}
            <NestDrawing
              length={page.layout.sheet.length}
              width={page.layout.sheet.width}
              panels={page.layout.sheet.panels}
              groups={page.groups}
              offcuts={page.layout.offcuts}
              hasGrain={page.material.hasGrain}
              imageHref={page.material.sized ? page.material.imageHref : null}
              activeKey={activeKey}
              pageNumber={page.pageNumber}
              onActive={onActive}
              onPin={onPin}
              paper={paper}
              selectedIds={selectedIds}
              hotEdge={hotEdge}
              live={live}
              onSheetPointerDown={live ? onSheetPointerDown : undefined}
              onSheetPointerMove={live ? onSheetPointerMove : undefined}
              onSheetPointerUp={live ? onSheetPointerUp : undefined}
              onSheetContext={live ? onSheetContext : undefined}
              onSheetDoubleClick={paper ? undefined : onSheetDoubleClick}
              lifted={paper ? null : lifted}
              svgRef={paper ? undefined : svgRef}
              draft={paper ? null : draft}
            />
          </div>
          <aside style={{ minWidth: 0 }}>
            <PartTable page={page} codes={codes} activeKey={activeKey} onActive={onActive} onPin={onPin} paper={paper} />
          </aside>
        </div>
      )}
      {last ? <JobTotals report={report} number={number} paper={paper} /> : null}
      <footer style={{ marginTop: paper ? "auto" : 8, paddingTop: 6, fontSize: 10, color: FAINT, textAlign: "right", flexShrink: 0 }}>
        {`Flow · Cutting report · printed ${printed} · page ${page.pageNumber} of ${page.pageCount}`}
      </footer>
    </section>
  );
}

function shopSheets(pages: ReportPage[], report: JobReport): { sheets: ShopSheetInput[]; pending: string[] } {
  const seenUnfit = new Set<string>();
  const sheets = pages.flatMap((page) => {
    if (page.kind !== "sheet") return [];
    const codes = Array.from(new Set(page.groups.map((group) => group.edging.trim()).filter((code) => edgeMarks(code).length > 0)));
    const firstLayout = page.material.layoutReports[0] === page.layout;
    const showUnfit = firstLayout && !seenUnfit.has(page.material.key);
    if (showUnfit) seenUnfit.add(page.material.key);
    return [
      {
        key: String(page.pageNumber),
        materialName: page.material.name,
        grain: page.material.hasGrain,
        sizeLabel: drawnSize(page.material, page.layout),
        badge: sheetBadge(page.layout, report.sheets),
        pieces: page.groups.map((group) => ({
          n: group.n,
          name: group.name,
          cabinet: group.cabinet,
          length: group.length,
          width: group.width,
          edging: group.edging.trim(),
          rotated: group.rotated,
          qty: group.ids.length * Math.max(1, page.layout.quantity),
          ids: group.ids,
        })),
        panels: page.layout.sheet.panels,
        edgingKey: codes.map((code) => ({
          code,
          label: edgingLabel(code),
          colour: edgingColour(code, codes),
          metres: page.layout.sheet.panels.reduce((sum, panel) => sum + (panel.edging.trim() === code ? edgingMetres(panel) : 0), 0),
          sheets: Math.max(1, page.layout.quantity),
        })),
        unfit: showUnfit
          ? page.material.unfit.map((piece) => `${partTitle(piece)} · ${formatMm(piece.length)} × ${formatMm(piece.width)} mm. ${piece.reason}`)
          : [],
        drawing: (
          <NestDrawing
            length={page.layout.sheet.length}
            width={page.layout.sheet.width}
            panels={page.layout.sheet.panels}
            groups={page.groups}
            offcuts={page.layout.offcuts}
            hasGrain={page.material.hasGrain}
            imageHref={page.material.sized ? page.material.imageHref : null}
            activeKey={null}
            pageNumber={page.pageNumber}
            paper
          />
        ),
      },
    ];
  });
  const pending = pages.flatMap((page) => {
    if (page.kind !== "empty") return [];
    if (page.material.unfit.length === 0) return [`${page.material.name}: no panel fitted.`];
    return page.material.unfit.map((piece) => `${page.material.name} · ${partTitle(piece)} · ${formatMm(piece.length)} × ${formatMm(piece.width)} mm. ${piece.reason}`);
  });
  return { sheets, pending };
}

export function OptimizationView({
  rows,
  lines,
  number,
  clientName,
  reference,
  onClose,
  plan: incoming,
  onSavePlan,
  shopPdf = false,
}: {
  rows: PricingRow[];
  lines: CabinetJobLine[];
  number: string;
  clientName: string;
  reference: string;
  onClose: () => void;
  plan?: NestPlan | null;
  onSavePlan?: (plan: NestPlan) => Promise<unknown>;
  /** Stone Flow. Export PDF opens the Work Flow page preview, focused on the sheet, the pieces, the sizes, and the edging. */
  shopPdf?: boolean;
}) {
  const saw = useSawSettings();
  const areaSaw = useAreaSawSettings();
  const { openPdf } = usePdfPreview();
  const [boards, setBoards] = useState<Record<string, BoardInfo> | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const activeKey = hoverKey || pinnedKey;
  const [plan, setPlan] = useState<NestPlan>(() => normalizePlan(incoming));
  const [livePage, setLivePage] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [hotEdge, setHotEdge] = useState<{ id: string; side: DrawnSide } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; pageNumber: number; partId: string; edge: DrawnSide | null } | null>(null);
  const [defineEdge, setDefineEdge] = useState<{ pageNumber: number; id: string; side: DrawnSide; symbol: string; note: string } | null>(null);
  const [cutoutEdit, setCutoutEdit] = useState<{ pageNumber: number; partId: string; mode: "rectangle" | "square" | "circle" | "edit"; index?: number } | null>(null);
  const [cutoutDraft, setCutoutDraft] = useState<NestCutout | null>(null);
  const sheetSvg = useRef<SVGSVGElement>(null);
  const [editNote, setEditNote] = useState<string | null>(null);
  const [lifted, setLifted] = useState<{
    pageNumber: number;
    partId: string;
    turn: ReturnType<typeof asTurn>;
    x: number;
    y: number;
    w: number;
    h: number;
    fits: boolean;
  } | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [offcutHold, setOffcutHold] = useState<Map<string, OffcutRect[]> | null>(null);
  const [paperOn, setPaperOn] = useState(false);
  const [paperNode, setPaperNode] = useState<HTMLDivElement | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const planRef = useRef(plan);
  const saveRef = useRef(onSavePlan);
  const pendingRef = useRef<NestPlan | null>(null);
  const timerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    grabX: number;
    grabY: number;
    origin: ReturnType<typeof panelBoxes>;
    boxes: ReturnType<typeof panelBoxes>;
    movers: string[];
    bounds: ReturnType<typeof sheetBounds>;
    kerf: number;
    turns: Record<string, 0 | 90 | 180 | 270>;
  } | null>(null);
  planRef.current = plan;
  saveRef.current = onSavePlan;
  const [printed] = useState(() => new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }));
  const boardKey = rows.map((row) => `${row.product_id ?? "x"}:${row.detail}`).join("|");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<string, BoardInfo> = {};
      const ids = Array.from(new Set(rows.map((row) => row.product_id).filter((id): id is number => id != null)));
      await Promise.all(
        ids.map(async (id) => {
          let size: { length: number; width: number } | null = null;
          let thickness: number | null = null;
          let hasGrain = false;
          let allowTurn = true;
          let imageHref: string | null = null;
          try {
            const product = await practiceApi.products.get(id);
            const length = num(product.max_length_mm);
            const width = num(product.max_width_mm);
            const thick = num(product.thickness_mm);
            if (length > 0 && width > 0) size = { length, width };
            if (thick > 0) thickness = thick;
            const sheetFamily = product.family === "timber" || product.family === "square_meter";
            hasGrain = sheetFamily && Boolean(product.has_grain);
            allowTurn = sheetFamily ? product.allow_turn !== false && !hasGrain : true;
            if (sheetFamily && product.has_image) {
              imageHref = await practiceApi.products.imageDataUrl(id);
            }
          } catch {
            size = null;
          }
          if (!size) {
            const row = rows.find((item) => item.product_id === id);
            size = row ? parseSheetDetail(row.detail) : null;
          }
          next[String(id)] = { size, thickness, hasGrain, allowTurn, imageHref };
        })
      );
      if (!cancelled) setBoards(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [boardKey, rows]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const packed = useMemo(() => {
    if (!boards) return null;
    return rows.map((row, index) => {
      const info = row.product_id == null ? null : boards[String(row.product_id)];
      const size = info?.size ?? null;
      return {
        key: `${row.product_id ?? "x"}-${index}`,
        name: row.name,
        thickness: info?.thickness ?? null,
        hasGrain: Boolean(info?.hasGrain),
        pricedSheets: num(row.quantity),
        areaCharge: row.unit_label === "m²",
        imageHref: info?.imageHref ?? null,
        result: packNest(
          explode(lines, row.product_id),
          size,
          sawForBoard(row.family === "square_meter" || row.unit_label === "m²" ? areaSaw : saw, {
            hasGrain: Boolean(info?.hasGrain),
            allowTurn: info?.allowTurn,
          }),
        ),
      };
    });
  }, [areaSaw, boards, lines, rows, saw]);

  const report = useMemo<JobReport | null>(() => {
    if (!packed) return null;
    return buildJobReport(
      packed.map((item) => ({ ...item, result: applyNestPlan(item.result, plan) })),
      offcutHold,
    );
  }, [packed, plan, offcutHold]);

  const pages = useMemo(() => (report ? pagesOf(report) : []), [report]);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const safeIndex = pages.length === 0 ? 0 : Math.min(pageIndex, pages.length - 1);
  const page = pages[safeIndex] ?? null;

  function findSheet(pageNumber: number): SheetPage | null {
    const found = pagesRef.current.find((item) => item.pageNumber === pageNumber && item.kind === "sheet");
    return found && found.kind === "sheet" ? found : null;
  }

  function remember(next: NestPlan, immediate: boolean) {
    planRef.current = next;
    setPlan(next);
    pendingRef.current = next;
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    const send = () => {
      timerRef.current = null;
      const body = pendingRef.current;
      pendingRef.current = null;
      const save = saveRef.current;
      if (!body || !save) return;
      void save(body).then(
        () => setPlanError(null),
        (error: unknown) => setPlanError(error instanceof Error ? error.message : "Could not save the placement"),
      );
    };
    if (immediate) send();
    else timerRef.current = window.setTimeout(send, 350);
  }

  useEffect(() => {
    return () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
      const body = pendingRef.current;
      pendingRef.current = null;
      if (body && saveRef.current) void saveRef.current(body);
    };
  }, []);

  useEffect(() => {
    if (!menu) setHotEdge(null);
  }, [menu]);

  function leaveLive() {
    dragRef.current = null;
    setLivePage(null);
    setSelected([]);
    setHotEdge(null);
    setMenu(null);
    setEditNote(null);
    setCutoutEdit(null);
    setLifted(null);
    setOffcutHold(null);
    if (pendingRef.current) remember(planRef.current, true);
  }

  function goTo(index: number) {
    const next = Math.max(0, Math.min(index, pages.length - 1));
    leaveLive();
    setHoverKey(null);
    setPinnedKey(null);
    setPageIndex(next);
    document.getElementById(`cutting-page-${next + 1}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function hoverPart(sheet: SheetPage, id: string | null) {
    if (!id) {
      setHoverKey(null);
      return;
    }
    const group = sheet.groups.find((item) => item.ids.includes(id));
    setHoverKey(group ? `${sheet.pageNumber}:${group.n}` : null);
  }

  function placeLifted(sheet: SheetPage, point: { x: number; y: number }) {
    if (!lifted || lifted.pageNumber !== sheet.pageNumber) return;
    const bounds = sheetBounds(sheet.layout.sheet.length, sheet.layout.sheet.width, sheet.material.trim);
    const boxes = panelBoxes(sheet.layout.sheet.panels);
    const spot = hoverPlacement(boxes, lifted.partId, lifted.w, lifted.h, bounds, sheet.material.bladeMm, point);
    if (!spot.fits) {
      setEditNote("Click an open area on this sheet that can hold the turned part. Escape puts it back.");
      return;
    }
    const placed = boxes.map((box) => (box.id === lifted.partId ? spot.box : box));
    const turns = panelTurns(sheet.layout.sheet.panels);
    turns[lifted.partId] = lifted.turn;
    setLifted(null);
    setEditNote(null);
    setSelected([lifted.partId]);
    remember(withPositions(withTurn(planRef.current, lifted.partId, spot.box, lifted.turn), placed, turns), true);
  }

  function onSheetPointerDown(event: ReactPointerEvent<SVGSVGElement>, sheet: SheetPage) {
    if (event.button !== 0) return;
    const point = clientToSheet(event.currentTarget, event.clientX, event.clientY);
    if (lifted) {
      if (lifted.pageNumber === sheet.pageNumber) placeLifted(sheet, point);
      else setEditNote("Click the open area on the sheet this part came from. Escape puts it back.");
      return;
    }
    const hit = hitTest(sheet.layout.sheet.panels, point.x, point.y);
    setMenu(null);
    setHotEdge(null);
    if (!hit) {
      if (!event.shiftKey) setSelected([]);
      return;
    }
    hoverPart(sheet, hit.id);
    if (event.shiftKey) {
      setSelected((current) => (current.includes(hit.id) ? current.filter((id) => id !== hit.id) : [...current, hit.id]));
      return;
    }
    const movers = selected.includes(hit.id) ? selected : [hit.id];
    setSelected(movers);
    const bounds = sheetBounds(sheet.layout.sheet.length, sheet.layout.sheet.width, sheet.material.trim);
    const boxes = panelBoxes(sheet.layout.sheet.panels);
    dragRef.current = {
      grabX: point.x,
      grabY: point.y,
      origin: boxes.map((box) => ({ ...box })),
      boxes: boxes.map((box) => ({ ...box })),
      movers,
      bounds,
      kerf: sheet.material.bladeMm,
      turns: panelTurns(sheet.layout.sheet.panels),
    };
    if (report && packed) {
      setOffcutHold(
        freezeOffcuts(
          report,
          packed.map((item) => ({ key: item.key, result: applyNestPlan(item.result, planRef.current) })),
        ),
      );
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onSheetPointerMove(event: ReactPointerEvent<SVGSVGElement>, sheet: SheetPage) {
    const point = clientToSheet(event.currentTarget, event.clientX, event.clientY);
    if (lifted && lifted.pageNumber === sheet.pageNumber) {
      const bounds = sheetBounds(sheet.layout.sheet.length, sheet.layout.sheet.width, sheet.material.trim);
      const spot = hoverPlacement(panelBoxes(sheet.layout.sheet.panels), lifted.partId, lifted.w, lifted.h, bounds, sheet.material.bladeMm, point);
      setLifted((current) => {
        if (!current || current.pageNumber !== sheet.pageNumber) return current;
        if (current.x === spot.box.x && current.y === spot.box.y && current.fits === spot.fits) return current;
        return { ...current, x: spot.box.x, y: spot.box.y, fits: spot.fits };
      });
      return;
    }
    const drag = dragRef.current;
    if (drag) {
      const moved = dragToward(
        drag.origin,
        drag.boxes,
        drag.movers,
        point.x - drag.grabX,
        point.y - drag.grabY,
        drag.bounds,
        drag.kerf,
      );
      drag.boxes = moved;
      remember(withPositions(planRef.current, moved, drag.turns), false);
      return;
    }
    const hit = hitTest(sheet.layout.sheet.panels, point.x, point.y);
    hoverPart(sheet, hit?.id ?? null);
  }

  function onSheetPointerUp() {
    if (!dragRef.current) return;
    dragRef.current = null;
    setOffcutHold(null);
    remember(planRef.current, true);
  }

  function onSheetDoubleClick(event: ReactMouseEvent<SVGSVGElement>, sheet: SheetPage) {
    const point = clientToSheet(event.currentTarget, event.clientX, event.clientY);
    const hit = hitTest(sheet.layout.sheet.panels, point.x, point.y);
    if (livePage !== sheet.pageNumber) {
      setLivePage(sheet.pageNumber);
      setSelected(hit ? [hit.id] : []);
      setMenu(null);
      setEditNote(null);
      return;
    }
    if (!hit && !lifted) leaveLive();
  }

  function onSheetContext(event: ReactMouseEvent<SVGSVGElement>, sheet: SheetPage) {
    event.preventDefault();
    if (lifted) return;
    const point = clientToSheet(event.currentTarget, event.clientX, event.clientY);
    const hit = hitTest(sheet.layout.sheet.panels, point.x, point.y, sheetEdgeBand(event.currentTarget));
    if (!hit) {
      setMenu(null);
      setHotEdge(null);
      return;
    }
    if (!selected.includes(hit.id)) setSelected([hit.id]);
    setHotEdge(hit.side ? { id: hit.id, side: hit.side } : null);
    setCutoutEdit(null);
    setMenu({
      x: Math.min(event.clientX, window.innerWidth - 272),
      y: Math.min(event.clientY, window.innerHeight - 360),
      pageNumber: sheet.pageNumber,
      partId: hit.id,
      edge: hit.side,
    });
  }

  function turnPart(direction: -90 | 90) {
    if (!menu) return;
    const sheet = findSheet(menu.pageNumber);
    setMenu(null);
    if (!sheet) return;
    const panel = sheet.layout.sheet.panels.find((item) => item.id === menu.partId);
    if (!panel) return;
    const bounds = sheetBounds(sheet.layout.sheet.length, sheet.layout.sheet.width, sheet.material.trim);
    const turn = asTurn((asTurn(panel.turn, panel.rotated) + direction + 360) % 360);
    const boxes = panelBoxes(sheet.layout.sheet.panels);
    const current = boxes.find((box) => box.id === panel.id);
    if (!current) return;
    const nextBox = turnedBox(current, panel.length, panel.width, turn, bounds);
    const trial = boxes.map((box) => (box.id === panel.id ? nextBox : box));
    const placed = resolveBoxes(trial, [panel.id], bounds, sheet.material.bladeMm);
    const turns = panelTurns(sheet.layout.sheet.panels);
    turns[panel.id] = turn;
    if (placed) {
      setLifted(null);
      setEditNote(null);
      remember(withPositions(withTurn(planRef.current, panel.id, nextBox, turn), placed, turns), true);
      return;
    }
    const prefer = {
      x: current.x + current.w / 2 - nextBox.w / 2,
      y: current.y + current.h / 2 - nextBox.h / 2,
    };
    const slot = openSlot(boxes, panel.id, nextBox.w, nextBox.h, bounds, sheet.material.bladeMm, prefer);
    if (slot) {
      const moved = boxes.map((box) => (box.id === panel.id ? slot : box));
      setLifted(null);
      setEditNote("The turned part moved into open space on this sheet.");
      remember(withPositions(withTurn(planRef.current, panel.id, slot, turn), moved, turns), true);
      return;
    }
    if (nextBox.w > bounds.w + 0.05 || nextBox.h > bounds.h + 0.05) {
      setEditNote("That turn does not fit on the sheet.");
      return;
    }
    setSelected([panel.id]);
    setLifted({
      pageNumber: sheet.pageNumber,
      partId: panel.id,
      turn,
      x: nextBox.x,
      y: nextBox.y,
      w: nextBox.w,
      h: nextBox.h,
      fits: false,
    });
    setEditNote("This part is lifted. Move it over open sheet and click to set the turned part down. Escape puts it back.");
  }

  function groupParts(axis: "x" | "y") {
    if (!menu) return;
    const sheet = findSheet(menu.pageNumber);
    const ids = selected.includes(menu.partId) ? selected : [menu.partId];
    setMenu(null);
    if (!sheet || ids.length < 2) return;
    const bounds = sheetBounds(sheet.layout.sheet.length, sheet.layout.sheet.width, sheet.material.trim);
    const placed = groupAlong(panelBoxes(sheet.layout.sheet.panels), ids, axis, bounds, sheet.material.bladeMm);
    if (!placed) {
      setEditNote("These parts do not fit together on this sheet with only the blade kerf between them.");
      return;
    }
    setEditNote(null);
    remember(withPositions(planRef.current, placed, panelTurns(sheet.layout.sheet.panels)), true);
  }

  function chooseSymbol(symbol: string) {
    if (!menu?.edge) return;
    const sheet = findSheet(menu.pageNumber);
    const panel = sheet?.layout.sheet.panels.find((item) => item.id === menu.partId);
    const side = menu.edge;
    const pageNumber = menu.pageNumber;
    const id = menu.partId;
    setMenu(null);
    if (!panel) return;
    const edge = partEdgeOn(side, asTurn(panel.turn, panel.rotated));
    setDefineEdge({ pageNumber, id, side, symbol, note: panel.edges?.[edge]?.note ?? "" });
  }

  function saveEdge(event: React.FormEvent) {
    event.preventDefault();
    if (!defineEdge) return;
    const note = defineEdge.note.trim();
    if (!note) return;
    const sheet = findSheet(defineEdge.pageNumber);
    const panel = sheet?.layout.sheet.panels.find((item) => item.id === defineEdge.id);
    if (!panel) {
      setDefineEdge(null);
      return;
    }
    const edge = partEdgeOn(defineEdge.side, asTurn(panel.turn, panel.rotated));
    setEditNote(null);
    remember(withEdge(planRef.current, defineEdge.id, edge, defineEdge.symbol, note), true);
    setDefineEdge(null);
  }

  function clearEdge() {
    if (!menu?.edge) return;
    const sheet = findSheet(menu.pageNumber);
    const panel = sheet?.layout.sheet.panels.find((item) => item.id === menu.partId);
    if (!panel) {
      setMenu(null);
      return;
    }
    const edge = partEdgeOn(menu.edge, asTurn(panel.turn, panel.rotated));
    remember(withoutEdge(planRef.current, menu.partId, edge), true);
    setMenu(null);
  }

  useEffect(() => {
    if (preview) return;
    const onKey = (event: KeyboardEvent) => {
      if (cutoutEdit) {
        if (event.key === "Escape") setCutoutEdit(null);
        return;
      }
      if (lifted) {
        if (event.key === "Escape") {
          setLifted(null);
          setEditNote(null);
        }
        return;
      }
      if (event.key === "Escape") {
        if (defineEdge) {
          setDefineEdge(null);
          return;
        }
        if (menu) {
          setMenu(null);
          return;
        }
        if (livePage != null) {
          leaveLive();
          return;
        }
        onClose();
        return;
      }
      if (defineEdge || menu) return;
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const next = event.key === "ArrowRight" ? Math.min(safeIndex + 1, Math.max(pages.length - 1, 0)) : Math.max(safeIndex - 1, 0);
      leaveLive();
      setHoverKey(null);
      setPinnedKey(null);
      setPageIndex(next);
      document.getElementById(`cutting-page-${next + 1}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, onClose, safeIndex, pages.length, defineEdge, menu, livePage, cutoutEdit, lifted]);

  useEffect(() => {
    if (!paperOn || !paperNode || !report) return;
    let cancelled = false;
    void (async () => {
      try {
        const captured = await captureElementToPages(paperNode, "landscape");
        if (captured.length === 0) throw new Error("Nothing to print on this optimization.");
        const title = shopPdf ? `${number || "Job"} · Sheet layout` : `${number} · Cutting report`;
        const pdfBlob = await pagesToPdf(captured, title, "landscape");
        if (cancelled) return;
        if (shopPdf) await openPdf(pdfBlob, title);
        else setPreview({ title, pages: captured, pdfBlob });
      } catch (error: unknown) {
        if (!cancelled) setPreviewError(error instanceof Error ? error.message : "Could not open print preview");
      } finally {
        if (!cancelled) setPaperOn(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [paperOn, paperNode, report, number, shopPdf, openPdf]);

  const pager =
    page == null ? "Cutting report" : page.kind === "empty" ? page.material.name : sheetBadge(page.layout, report?.sheets ?? 0);
  const shop = shopPdf && paperOn && report ? shopSheets(pages, report) : null;

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-background text-foreground">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-tight">Cutting report</h2>
          <p className="text-xs text-muted-foreground">{[number, clientName, reference, printed].filter(Boolean).join(" · ")}</p>
          {editNote ? <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{editNote}</p> : null}
          {planError ? <p className="mt-1 text-xs text-destructive">{planError}</p> : null}
          {previewError ? <p className="mt-1 text-xs text-destructive">{previewError}</p> : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {livePage != null ? (
            <Button type="button" size="sm" variant="outline" className="bg-card text-foreground" onClick={leaveLive}>
              Done
            </Button>
          ) : null}
          <Button type="button" size="sm" variant="outline" className="bg-card text-foreground" disabled={!page || pages.length < 2 || safeIndex <= 0} onClick={() => goTo(safeIndex - 1)}>
            <ChevronLeft className="mr-1 h-3.5 w-3.5" />
            Prev
          </Button>
          <span className="min-w-[9rem] text-center text-sm tabular-nums">
            {pager}
            {pages.length > 0 ? ` · ${safeIndex + 1}/${pages.length}` : ""}
          </span>
          <Button type="button" size="sm" variant="outline" className="bg-card text-foreground" disabled={!page || safeIndex >= pages.length - 1} onClick={() => goTo(safeIndex + 1)}>
            Next
            <ChevronRight className="ml-1 h-3.5 w-3.5" />
          </Button>
          {shopPdf ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="bg-card text-foreground"
              disabled={paperOn || pages.length === 0}
              onClick={() => {
                setPreviewError(null);
                setPaperOn(true);
              }}
            >
              {paperOn ? "Opening…" : "Export PDF"}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="bg-card text-foreground"
                disabled={paperOn || pages.length === 0}
                onClick={() => {
                  setPreviewError(null);
                  setPaperOn(true);
                }}
              >
                <FileDown className="mr-1 h-3.5 w-3.5" />
                {paperOn ? "Opening…" : "Save PDF"}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={paperOn || pages.length === 0}
                onClick={() => {
                  setPreviewError(null);
                  setPaperOn(true);
                }}
              >
                <Printer className="mr-1 h-3.5 w-3.5" />
                {paperOn ? "Opening…" : "Print"}
              </Button>
            </>
          )}
          <Button type="button" size="icon" variant="ghost" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-auto" style={{ background: "#e2e8f0" }}>
        {!report ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">Reading the sheet size…</p>
        ) : pages.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">No cut-and-edge sheets on this job.</p>
        ) : (
          pages.map((item) => {
            const sheet = item.kind === "sheet" ? item : null;
            const live = livePage === item.pageNumber && sheet != null;
            return (
              <CuttingPage
                key={item.pageNumber}
                page={item}
                report={report}
                number={number}
                clientName={clientName}
                reference={reference}
                printed={printed}
                activeKey={activeKey}
                onActive={setHoverKey}
                onPin={live ? undefined : (key) => setPinnedKey((current) => (current === key ? null : key))}
                selectedIds={live ? selected : []}
                hotEdge={live && hotEdge ? hotEdge : null}
                live={live}
                onSheetPointerDown={sheet ? (event) => onSheetPointerDown(event, sheet) : undefined}
                onSheetPointerMove={sheet ? (event) => onSheetPointerMove(event, sheet) : undefined}
                onSheetPointerUp={onSheetPointerUp}
                onSheetContext={sheet ? (event) => onSheetContext(event, sheet) : undefined}
                onSheetDoubleClick={sheet ? (event) => onSheetDoubleClick(event, sheet) : undefined}
                lifted={live && lifted && lifted.pageNumber === item.pageNumber ? { id: lifted.partId, x: lifted.x, y: lifted.y, w: lifted.w, h: lifted.h, fits: lifted.fits } : null}
                svgRef={live ? sheetSvg : undefined}
                draft={
                  live && cutoutEdit?.pageNumber === item.pageNumber
                    ? {
                        partId: cutoutEdit.partId,
                        cutout: cutoutDraft,
                        hideIndex: cutoutEdit.mode === "edit" && cutoutDraft ? (cutoutEdit.index ?? null) : null,
                      }
                    : null
                }
              />
            );
          })
        )}
      </div>
      {paperOn && report && pages.length > 0 ? (
        <div ref={setPaperNode} aria-hidden className="pointer-events-none fixed left-[-14000px] top-0" style={{ width: PAPER_W }}>
          {shop && report ? (
            <StoneShopDocument job={{ number, clientName, reference, printed }} sheets={shop.sheets} pending={shop.pending} />
          ) : (
            pages.map((item) => (
              <CuttingPage
                key={`paper-${item.pageNumber}`}
                page={item}
                report={report}
                number={number}
                clientName={clientName}
                reference={reference}
                printed={printed}
                paper
                activeKey={null}
              />
            ))
          )}
        </div>
      ) : null}
      <PdfPreviewModal
        open={preview != null}
        title={preview?.title || "Cutting report"}
        pages={preview?.pages || []}
        pdfBlob={preview?.pdfBlob}
        landscape
        onClose={() => setPreview(null)}
      />
      {menu ? (
        <>
          <button type="button" className="absolute inset-0 z-[75] cursor-default bg-transparent" aria-label="Close menu" onClick={() => setMenu(null)} />
          <div
            className="fixed z-[80] max-h-[70vh] w-80 overflow-auto rounded-md border border-border bg-card p-1 text-sm text-foreground shadow-lg"
            style={{ left: menu.x, top: menu.y }}
            role="menu"
          >
            <button type="button" className="block w-full rounded px-2 py-1.5 text-left hover:bg-muted" onClick={() => turnPart(-90)}>
              Rotate 90° left
            </button>
            <button type="button" className="block w-full rounded px-2 py-1.5 text-left hover:bg-muted" onClick={() => turnPart(90)}>
              Rotate 90° right
            </button>
            {(selected.includes(menu.partId) ? selected.length : 1) >= 2 ? (
              <>
                <button type="button" className="block w-full rounded px-2 py-1.5 text-left hover:bg-muted" onClick={() => groupParts("x")}>
                  Group length
                </button>
                <button type="button" className="block w-full rounded px-2 py-1.5 text-left hover:bg-muted" onClick={() => groupParts("y")}>
                  Group width
                </button>
              </>
            ) : null}
            <div className="mt-1 border-t border-border pt-1">
              {(() => {
                const sheet = findSheet(menu.pageNumber);
                const panel = sheet?.layout.sheet.panels.find((item) => item.id === menu.partId) ?? null;
                const group = sheet?.groups.find((item) => item.ids.includes(menu.partId));
                const pieceLabel = panel
                  ? `Piece ${group ? `${group.n} · ` : ""}${panel.name.trim() || "Panel"}${panel.cabinetName.trim() ? ` · ${panel.cabinetName.trim()}` : ""} · ${formatMm(panel.length)} × ${formatMm(panel.width)} mm`
                  : "This piece";
                const cutouts = panel?.cutouts ?? [];
                return (
                  <>
                    <p className="px-2 py-1 text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Cut-out</p>
                    <p className="px-2 pb-1 text-xs font-medium leading-snug">{pieceLabel}</p>
                    {(
                      [
                        ["rectangle", "Add rectangle"],
                        ["square", "Add square"],
                        ["circle", "Add circle"],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className="block w-full rounded px-2 py-1.5 text-left hover:bg-muted disabled:opacity-40"
                        disabled={cutouts.length >= 3}
                        onClick={() => {
                          setCutoutEdit({ pageNumber: menu.pageNumber, partId: menu.partId, mode });
                          setMenu(null);
                          setHotEdge(null);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                    {cutouts.map((cutout, index) => {
                      const spec =
                        cutout.shape === "circle"
                          ? `Circle ${index + 1} · radius ${formatMm(cutout.radius ?? 0)}`
                          : cutout.shape === "square"
                            ? `Square ${index + 1} · ${formatMm(cutout.length ?? 0)} mm`
                            : `Rectangle ${index + 1} · ${formatMm(cutout.length ?? 0)} × ${formatMm(cutout.width ?? 0)} mm`;
                      return (
                        <button
                          key={`${cutout.shape}-${index}`}
                          type="button"
                          className="block w-full rounded px-2 py-1.5 text-left hover:bg-muted"
                          onClick={() => {
                            setCutoutEdit({ pageNumber: menu.pageNumber, partId: menu.partId, mode: "edit", index });
                            setMenu(null);
                            setHotEdge(null);
                          }}
                        >
                          {`Change ${spec}`}
                        </button>
                      );
                    })}
                    {cutouts.length > 0 ? (
                      <button
                        type="button"
                        className="block w-full rounded px-2 py-1.5 text-left text-destructive hover:bg-muted"
                        onClick={() => {
                          remember(withCutouts(planRef.current, menu.partId, []), true);
                          setMenu(null);
                          setHotEdge(null);
                        }}
                      >
                        Remove cut-outs
                      </button>
                    ) : null}
                  </>
                );
              })()}
            </div>
            {menu.edge ? (
              <div className="mt-1 border-t border-border pt-1">
                <p className="px-2 py-1 text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{SIDE_NAME[menu.edge]}</p>
                {EDGE_SYMBOLS.map((symbol) => (
                  <button
                    key={symbol.id}
                    type="button"
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted"
                    onClick={() => chooseSymbol(symbol.id)}
                  >
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded text-[11px] font-semibold text-white" style={{ background: symbol.color }}>
                      {symbol.mark}
                    </span>
                    {symbol.label}
                  </button>
                ))}
                <button type="button" className="block w-full rounded px-2 py-1.5 text-left text-destructive hover:bg-muted" onClick={clearEdge}>
                  Remove mark
                </button>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
      {cutoutEdit
        ? (() => {
            const sheet = findSheet(cutoutEdit.pageNumber);
            const panel = sheet?.layout.sheet.panels.find((item) => item.id === cutoutEdit.partId);
            if (!sheet || !panel) return null;
            const group = sheet.groups.find((item) => item.ids.includes(panel.id));
            const pieceLabel = `Piece ${group ? `${group.n} · ` : ""}${panel.name.trim() || "Panel"}${panel.cabinetName.trim() ? ` · ${panel.cabinetName.trim()}` : ""} · ${formatMm(panel.length)} × ${formatMm(panel.width)} mm`;
            return (
              <CutoutEditor
                key={`${panel.id}-${cutoutEdit.mode}-${cutoutEdit.index ?? "new"}`}
                mode={cutoutEdit.mode}
                pieceLabel={pieceLabel}
                panel={panel}
                existing={panel.cutouts ?? []}
                changeIndex={cutoutEdit.index ?? null}
                svgRef={sheetSvg}
                onDraft={setCutoutDraft}
                onCancel={() => setCutoutEdit(null)}
                onSave={(cutouts) => {
                  remember(withCutouts(planRef.current, cutoutEdit.partId, cutouts), true);
                  setCutoutEdit(null);
                }}
              />
            );
          })()
        : null}
      {defineEdge ? (
        <div className="absolute inset-0 z-[80] flex items-center justify-center bg-black/40 p-4">
          <form className="w-full max-w-md rounded-lg border border-border bg-card p-4 text-foreground shadow-lg" onSubmit={saveEdge}>
            <h3 className="text-sm font-semibold">Define what happens on this edge</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {(symbolOf(defineEdge.symbol)?.label ?? defineEdge.symbol)} · {SIDE_NAME[defineEdge.side]}. This note is printed on the cutting report.
            </p>
            <textarea
              className="mt-3 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              rows={4}
              autoFocus
              required
              maxLength={500}
              value={defineEdge.note}
              placeholder="What has to happen on this edge?"
              onChange={(event) => setDefineEdge({ ...defineEdge, note: event.target.value })}
            />
            <div className="mt-3 flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" className="bg-card text-foreground" onClick={() => setDefineEdge(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={!defineEdge.note.trim()}>
                Save
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
