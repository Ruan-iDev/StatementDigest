"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import type { PracticeProject } from "@/modules/practice/lib/types";

const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};

function statusStripe(status: string): string {
  if (status === "completed") return "hsl(var(--neon-lime))";
  if (status === "on_hold") return "hsl(var(--neon-amber))";
  if (status === "cancelled") return "hsl(var(--muted-foreground))";
  return "hsl(var(--neon-cyan))";
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value == null || value === false) return "";
  return String(value).trim();
}

export function projectFileLabel(row: Pick<PracticeProject, "reference" | "name">): string {
  const ref = textOf(row?.reference);
  const name = textOf(row?.name);
  if (ref && name) return `${ref} - ${name}`;
  return name || ref || "Project";
}

export function sortProjectFiles<T extends Pick<PracticeProject, "reference" | "name">>(rows: T[]): T[] {
  const list = Array.isArray(rows) ? rows.filter((row) => row != null) : [];
  return [...list].sort((a, b) => {
    const left = `${textOf(a.reference)} ${textOf(a.name)}`.trim();
    const right = `${textOf(b.reference)} ${textOf(b.name)}`.trim();
    return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
  });
}

/** Open files are green. Everything else stays the File Explorer gold. */
function folderColors(status: string): {
  backTop: string;
  backBottom: string;
  frontTop: string;
  frontMid: string;
  frontBottom: string;
  tabTop: string;
  tabBottom: string;
  stroke: string;
  shine: string;
} {
  if (status === "open") {
    return {
      backTop: "#6AAA45",
      backBottom: "#3D7828",
      frontTop: "#C6EE9A",
      frontMid: "#7DC44A",
      frontBottom: "#4C9830",
      tabTop: "#A8DC72",
      tabBottom: "#5A9A38",
      stroke: "#3A7426",
      shine: "#F4FFE6",
    };
  }
  return {
    backTop: "#E8B84A",
    backBottom: "#C99216",
    frontTop: "#FFE27A",
    frontMid: "#F5C242",
    frontBottom: "#E0A41E",
    tabTop: "#F3D36A",
    tabBottom: "#D4A017",
    stroke: "#C49218",
    shine: "#FFF6C8",
  };
}

function WindowsFolderIcon({ status, number }: { status: string; number: string }) {
  const stripe = statusStripe(status);
  const tone = folderColors(status);
  const uid = `folder-${number.replace(/[^a-zA-Z0-9_-]/g, "") || "x"}`;
  return (
    <svg viewBox="0 0 80 64" className="h-[10.65rem] w-[13.2rem]" aria-hidden="true">
      <defs>
        <linearGradient id={`${uid}-back`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone.backTop} />
          <stop offset="100%" stopColor={tone.backBottom} />
        </linearGradient>
        <linearGradient id={`${uid}-front`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone.frontTop} />
          <stop offset="42%" stopColor={tone.frontMid} />
          <stop offset="100%" stopColor={tone.frontBottom} />
        </linearGradient>
        <linearGradient id={`${uid}-tab`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone.tabTop} />
          <stop offset="100%" stopColor={tone.tabBottom} />
        </linearGradient>
      </defs>
      <ellipse cx="40" cy="60" rx="28" ry="2.4" fill="#000" opacity="0.12" />
      <path
        d="M8 20h22.5c1.4 0 2.5-.8 3.2-2l2.2-3.6c.7-1.2 1.9-2 3.3-2H48c2.2 0 4 1.8 4 4v3.6H11.5C9.6 20 8 21.6 8 23.5V20z"
        fill={`url(#${uid}-tab)`}
        stroke={tone.stroke}
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
      <rect
        x="8"
        y="19.5"
        width="64"
        height="36"
        rx="3.2"
        fill={`url(#${uid}-back)`}
        stroke={tone.stroke}
        strokeWidth="0.8"
      />
      <path
        d="M6.5 26.5h67c2.1 0 3.7 1.7 3.6 3.8l-1.8 26.2c-.2 2.3-2.1 4-4.4 4H12.1c-2.3 0-4.2-1.7-4.4-4L6 30.3c-.2-2.1 1.4-3.8 3.5-3.8z"
        fill={`url(#${uid}-front)`}
        stroke={tone.stroke}
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
      <path
        d="M9 28.2h61.2"
        fill="none"
        stroke={tone.shine}
        strokeWidth="1.4"
        opacity="0.55"
        strokeLinecap="round"
      />
      <rect x="12" y="56.4" width="56" height="2.6" rx="0.7" fill={stripe} />
    </svg>
  );
}

export function ProjectFileGrid({
  projects,
  showClient = false,
  hrefFor,
  draggable = false,
}: {
  projects: PracticeProject[];
  showClient?: boolean;
  hrefFor?: (row: PracticeProject) => string;
  /** When set, a file can be dragged onto a contractor group. The client file leaves this off. */
  draggable?: boolean;
}) {
  const listed = sortProjectFiles(projects);
  return (
    <div
      className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] justify-items-center gap-x-3 gap-y-5"
      role="list"
      aria-label="Project files"
    >
      {listed.map((row) => {
        const number = textOf(row.reference);
        const name = textOf(row.name) || "Project";
        const client = showClient ? textOf(row.client_name) : "";
        const statusKey = textOf(row.status);
        const status = STATUS_LABEL[statusKey] ?? statusKey;
        const uid = `n${row.id}`;
        const openFile = statusKey === "open";
        const ink = openFile ? "text-[#163314]" : "text-[#5c3d08]";
        const inkShadow = openFile
          ? "drop-shadow-[0_1px_0_rgba(232,250,210,0.9)]"
          : "drop-shadow-[0_1px_0_rgba(255,236,170,0.9)]";
        return (
          <Link
            key={row.id}
            href={hrefFor ? hrefFor(row) : `/practice/file?id=${row.id}`}
            role="listitem"
            draggable={draggable}
            onDragStart={
              draggable
                ? (event) => {
                    event.dataTransfer.setData("text/plain", `project:${row.id}`);
                    event.dataTransfer.effectAllowed = "move";
                  }
                : undefined
            }
            title={`${number ? `${number} · ` : ""}${name}${client ? ` · ${client}` : ""} · ${status}${
              draggable ? " · Drag onto a contractor group" : ""
            }`}
            className={cn(
              "group flex w-full max-w-[14.5rem] flex-col items-center rounded-lg px-1.5 py-2 text-center",
              "hover:bg-accent/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              draggable && "cursor-grab active:cursor-grabbing"
            )}
          >
            <span className="relative inline-flex">
              <WindowsFolderIcon status={statusKey} number={uid} />
              <span
                className={cn(
                  "pointer-events-none absolute bottom-[14%] top-[42%] flex flex-col justify-center gap-0.5 px-1",
                  statusKey === "completed"
                    ? "left-[11%] right-[50%] items-start text-left"
                    : "inset-x-[11%] items-center text-center"
                )}
              >
                <span className={cn("line-clamp-1 w-full text-base font-extrabold leading-tight tracking-tight", ink, inkShadow)}>
                  {number || "—"}
                </span>
                <span className={cn("line-clamp-2 w-full text-[13px] font-semibold leading-snug tracking-tight", ink, inkShadow)}>
                  {name}
                </span>
                {client ? (
                  <span
                    className={cn(
                      "line-clamp-1 w-full text-[11px] font-medium leading-tight",
                      openFile ? "text-[#24521c]/90" : "text-[#7a5420]/90"
                    )}
                  >
                    {client}
                  </span>
                ) : null}
              </span>
              {statusKey === "completed" ? (
                <span className="pointer-events-none absolute right-[8%] top-[46%] z-10">
                  <span className="whitespace-nowrap rounded-sm border-2 border-[#b42318]/90 bg-[#fffdf8]/80 px-1 py-px text-[10px] font-black uppercase leading-none tracking-[0.08em] text-[#b42318]">
                    Completed
                  </span>
                </span>
              ) : null}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
