"use client";

import type { CSSProperties, ReactNode } from "react";
import { formatMm, type PlacedPanel } from "@/modules/cabinet/lib/beam-saw";
import { symbolOf } from "@/modules/cabinet/lib/edge-symbols";

/** Landscape A4 at the same pixel pitch as the cutting report, so one card is one page. */
const PAPER_W = 1188;
const PAPER_H = 840;
const FONT = "Segoe UI, system-ui, Arial, sans-serif";
const INK = "#0f172a";
const MUTED = "#475569";
const FAINT = "#64748b";
const LINE = "#e2e8f0";

const PART_SIDE: Record<"lengthA" | "lengthB" | "widthA" | "widthB", string> = {
  lengthA: "Length A",
  lengthB: "Length B",
  widthA: "Width A",
  widthB: "Width B",
};

export type ShopPiece = {
  n: number;
  name: string;
  cabinet: string;
  length: number;
  width: number;
  edging: string;
  rotated: boolean;
  qty: number;
  ids: string[];
};

export type ShopEdgingKey = {
  code: string;
  label: string;
  colour: string;
  metres: number;
  sheets: number;
};

export type ShopSheetInput = {
  key: string;
  materialName: string;
  grain: boolean;
  sizeLabel: string;
  badge: string;
  pieces: ShopPiece[];
  panels: PlacedPanel[];
  edgingKey: ShopEdgingKey[];
  unfit: string[];
  drawing: ReactNode;
};

type JobHeading = {
  number: string;
  clientName: string;
  reference: string;
  printed: string;
};

type EdgeLine = { key: string; mark: string; color: string; text: string };

function pieceTitle(piece: ShopPiece): string {
  return piece.cabinet ? `${piece.cabinet} · ${piece.name}` : piece.name;
}

function sizeText(length: number, width: number): string {
  return `${formatMm(length)} × ${formatMm(width)}`;
}

function edgeLines(sheet: ShopSheetInput): EdgeLine[] {
  const numberOf = new Map<string, number>();
  for (const piece of sheet.pieces) {
    for (const id of piece.ids) numberOf.set(id, piece.n);
  }
  const lines: EdgeLine[] = [];
  for (const panel of sheet.panels) {
    const edges = panel.edges;
    if (!edges) continue;
    for (const side of ["lengthA", "lengthB", "widthA", "widthB"] as const) {
      const mark = edges[side];
      if (!mark?.note) continue;
      const symbol = symbolOf(mark.symbol);
      const letter = symbol?.mark ?? mark.symbol.slice(0, 1).toUpperCase();
      const n = numberOf.get(panel.id) ?? "?";
      lines.push({
        key: `${panel.id}:${side}`,
        mark: letter,
        color: symbol?.color ?? "#334155",
        text: `${n} · ${PART_SIDE[side]} · ${symbol?.label ?? mark.symbol}. ${mark.note}`,
      });
    }
  }
  return lines;
}

function cutoutLines(sheet: ShopSheetInput): { key: string; text: string }[] {
  const numberOf = new Map<string, number>();
  for (const piece of sheet.pieces) {
    for (const id of piece.ids) numberOf.set(id, piece.n);
  }
  const lines: { key: string; text: string }[] = [];
  for (const panel of sheet.panels) {
    (panel.cutouts ?? []).forEach((cutout, index) => {
      const n = numberOf.get(panel.id) ?? "?";
      const shape = cutout.shape === "circle" ? "Circle" : cutout.shape === "square" ? "Square" : "Rectangle";
      const measure =
        cutout.shape === "circle"
          ? `radius ${formatMm(cutout.radius ?? 0)} mm`
          : `${formatMm(cutout.length ?? 0)} × ${formatMm(cutout.width ?? 0)} mm`;
      lines.push({
        key: `${panel.id}:cut:${index}`,
        text: `${n} · ${shape} ${index + 1} · ${measure}`,
      });
    });
  }
  return lines;
}

function frameStyle(): CSSProperties {
  return {
    width: PAPER_W,
    height: PAPER_H,
    boxSizing: "border-box",
    margin: 0,
    padding: "14px 16px 10px",
    background: "#ffffff",
    color: INK,
    fontFamily: FONT,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    flexShrink: 0,
  };
}

function SheetPage({
  job,
  sheet,
  pageNumber,
  pageCount,
  extra,
}: {
  job: JobHeading;
  sheet: ShopSheetInput;
  pageNumber: number;
  pageCount: number;
  extra: string[];
}) {
  const notes = edgeLines(sheet);
  const cuts = cutoutLines(sheet);
  const busy = sheet.pieces.length + notes.length + cuts.length;
  const font = busy > 24 ? 9 : busy > 14 ? 10 : 12;
  const cell: CSSProperties = {
    borderBottom: `1px solid ${LINE}`,
    padding: font <= 10 ? "2px 4px" : "3px 5px",
    textAlign: "left",
    fontSize: font,
    verticalAlign: "top",
    lineHeight: 1.25,
  };
  const head: CSSProperties = { ...cell, background: "#f8fafc", fontSize: Math.max(8, font - 1), fontWeight: 700, color: MUTED };
  const identity = [job.number, job.clientName, job.reference].filter(Boolean).join(" · ");
  const where = [sheet.materialName, sheet.sizeLabel, sheet.grain ? "Grain along the length" : ""].filter(Boolean).join(" · ");
  return (
    <section data-pdf-page="" style={frameStyle()}>
      <header style={{ flexShrink: 0, borderBottom: `2px solid ${INK}`, paddingBottom: 6 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-end" }}>
          <div>
            <div style={{ fontSize: 11, letterSpacing: "0.16em", textTransform: "uppercase", color: MUTED }}>Stone Flow</div>
            <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.15 }}>{sheet.badge}</div>
          </div>
          <div style={{ textAlign: "right", fontSize: 12, color: MUTED, lineHeight: 1.35 }}>
            {identity ? <div style={{ color: INK, fontWeight: 600 }}>{identity}</div> : null}
            {where ? <div>{where}</div> : null}
          </div>
        </div>
      </header>
      <div style={{ flex: 1, minHeight: 0, marginTop: 8, display: "grid", gridTemplateColumns: "minmax(0, 1.7fr) minmax(280px, 0.95fr)", gap: 14 }}>
        <div style={{ minWidth: 0, minHeight: 0 }}>{sheet.drawing}</div>
        <div style={{ minWidth: 0, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
          <h3 style={{ margin: "0 0 4px", fontSize: 14, flexShrink: 0 }}>Sizes</h3>
          <table style={{ width: "100%", borderCollapse: "collapse", flexShrink: 0 }}>
            <thead>
              <tr>
                {["#", "Piece", "Size", "Qty"].map((label) => (
                  <th key={label} style={{ ...head, textAlign: label === "Qty" ? "right" : "left" }}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.pieces.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ ...cell, color: FAINT }}>
                    No pieces on this sheet.
                  </td>
                </tr>
              ) : (
                sheet.pieces.map((piece) => (
                  <tr key={piece.n}>
                    <td style={{ ...cell, fontWeight: 700 }}>{piece.n}</td>
                    <td style={cell}>{pieceTitle(piece)}</td>
                    <td style={{ ...cell, fontWeight: 700, whiteSpace: "nowrap" }}>{sizeText(piece.length, piece.width)}</td>
                    <td style={{ ...cell, textAlign: "right", fontWeight: 700 }}>{piece.qty}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <h3 style={{ margin: "10px 0 4px", fontSize: 14, flexShrink: 0 }}>Edge instructions</h3>
          <div style={{ minHeight: 0, overflow: "hidden", fontSize: font, lineHeight: 1.3 }}>
            {sheet.edgingKey.map((item) => (
              <p key={item.code} style={{ margin: "0 0 3px" }}>
                <span style={{ display: "inline-block", width: 18, borderTop: `3px solid ${item.colour}`, verticalAlign: "middle", marginRight: 6 }} />
                <b>{item.label}</b>
                {` · ${item.metres.toFixed(1)} m`}
                {item.sheets > 1 ? ` × ${item.sheets} sheets` : ""}
              </p>
            ))}
            {notes.length === 0 && cuts.length === 0 && sheet.edgingKey.length === 0 ? (
              <p style={{ margin: 0, color: MUTED }}>No edge instructions on this sheet.</p>
            ) : null}
            {notes.map((note) => (
              <p key={note.key} style={{ margin: "0 0 4px", paddingLeft: 8, borderLeft: `3px solid ${note.color}` }}>
                {`${note.mark} · ${note.text}`}
              </p>
            ))}
            {cuts.length > 0 ? <p style={{ margin: "6px 0 2px", fontWeight: 700 }}>Cut-outs</p> : null}
            {cuts.map((note) => (
              <p key={note.key} style={{ margin: "0 0 3px" }}>
                {note.text}
              </p>
            ))}
            {sheet.unfit.map((line) => (
              <p key={line} style={{ margin: "6px 0 0", color: "#b91c1c" }}>
                {line}
              </p>
            ))}
            {extra.map((line) => (
              <p key={line} style={{ margin: "6px 0 0", color: "#b91c1c" }}>
                {line}
              </p>
            ))}
          </div>
        </div>
      </div>
      <footer style={{ flexShrink: 0, marginTop: 6, fontSize: 10, color: FAINT, textAlign: "right" }}>
        {`Stone Flow · ${job.number || "Job"} · printed ${job.printed} · page ${pageNumber} of ${pageCount}`}
      </footer>
    </section>
  );
}

export function StoneShopDocument({
  job,
  sheets,
  pending = [],
}: {
  job: JobHeading;
  sheets: ShopSheetInput[];
  pending?: string[];
}) {
  if (sheets.length === 0) {
    return (
      <section data-pdf-page="" style={frameStyle()}>
        <header style={{ borderBottom: `2px solid ${INK}`, paddingBottom: 6 }}>
          <div style={{ fontSize: 11, letterSpacing: "0.16em", textTransform: "uppercase", color: MUTED }}>Stone Flow</div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>Sheet layout</div>
        </header>
        <div style={{ marginTop: 12, fontSize: 14 }}>
          {pending.length === 0 ? <p style={{ margin: 0 }}>No cut pieces fitted on this job.</p> : null}
          {pending.map((line) => (
            <p key={line} style={{ margin: "0 0 6px", color: "#b91c1c" }}>
              {line}
            </p>
          ))}
        </div>
      </section>
    );
  }
  return (
    <>
      {sheets.map((sheet, index) => (
        <SheetPage
          key={sheet.key}
          job={job}
          sheet={sheet}
          pageNumber={index + 1}
          pageCount={sheets.length}
          extra={index === sheets.length - 1 ? pending : []}
        />
      ))}
    </>
  );
}
