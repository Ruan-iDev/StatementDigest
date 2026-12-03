"use client";

import Link from "next/link";
import { ArrowLeft, SlidersHorizontal } from "lucide-react";

export type ConfigurationDesk = {
  homeHref: string;
  homeLabel: string;
  eyebrow: string;
  accentClass: string;
  intro: string;
  optimizerHref: string;
  tileHint: string;
  linkClass: string;
  iconClass: string;
};

const CABINET_DESK: ConfigurationDesk = {
  homeHref: "/cabinet",
  homeLabel: "Cabinet Flow",
  eyebrow: "Cabinet Flow · Configuration",
  accentClass: "text-[hsl(var(--neon-violet))]",
  intro: "Settings for this production desk. Clients, products, and money stay where they are.",
  optimizerHref: "/cabinet/configuration/optimizer",
  tileHint: "Blade, trim on each side, and cut stages for timber and counted sheets.",
  linkClass: "hover:border-[hsl(var(--neon-violet)/0.5)]",
  iconClass: "border-[hsl(var(--neon-violet)/0.55)] bg-[hsl(var(--neon-violet)/0.12)] text-[hsl(var(--neon-violet))]",
};

export function ConfigurationManagerPage({ desk = CABINET_DESK }: { desk?: ConfigurationDesk }) {
  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href={desk.homeHref}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          {desk.homeLabel}
        </Link>
        <p className={`text-xs font-medium uppercase tracking-[0.2em] ${desk.accentClass}`}>{desk.eyebrow}</p>
        <h1 className="page-title">Configuration Manager</h1>
        <p className="page-subtitle max-w-xl">{desk.intro}</p>
      </header>

      <Link
        href={desk.optimizerHref}
        className={`flex max-w-md items-center gap-3 rounded-xl border-2 border-input bg-card px-4 py-3 text-left ${desk.linkClass}`}
      >
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 ${desk.iconClass}`}>
          <SlidersHorizontal className="h-5 w-5" />
        </span>
        <span>
          <span className="block font-medium">Optimizer settings</span>
          <span className="block text-xs text-muted-foreground">{desk.tileHint}</span>
        </span>
      </Link>
    </div>
  );
}
