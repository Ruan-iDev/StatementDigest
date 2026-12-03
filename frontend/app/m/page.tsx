"use client";

import Link from "next/link";
import { FileBarChart, FileText, FolderOpen, Receipt, Users } from "lucide-react";
import type { NeonAccent } from "@/components/hub-tile";
import { useMobileDb } from "@/modules/mobile/frame";

const ACCENT: Record<NeonAccent, string> = {
  cyan: "neon-cyan",
  magenta: "neon-magenta",
  lime: "neon-lime",
  violet: "neon-violet",
  amber: "neon-amber",
};

const TILES: {
  href: string;
  title: string;
  icon: typeof FileText;
  accent: NeonAccent;
}[] = [
  { href: "/m/quotes", title: "Quotes", icon: FileText, accent: "lime" },
  { href: "/m/invoices", title: "Invoices", icon: Receipt, accent: "magenta" },
  { href: "/m/projects", title: "Projects", icon: FolderOpen, accent: "cyan" },
  { href: "/m/clients", title: "Clients", icon: Users, accent: "amber" },
  { href: "/m/reports", title: "Reports", icon: FileBarChart, accent: "lime" },
];

export default function MobileHomePage() {
  const { phase } = useMobileDb();
  if (phase !== "open") return null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <h1 className="page-title shrink-0">Main menu</h1>
      <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-3 gap-2">
        {TILES.map((tile) => {
          const Icon = tile.icon;
          return (
            <Link
              key={tile.href}
              href={tile.href}
              className={`${ACCENT[tile.accent]} flex h-full min-h-0 flex-col items-center justify-center gap-2 rounded-2xl border-2 bg-card px-2 py-3 text-center text-card-foreground`}
            >
              <span className="hub-tile-icon hub-tile-icon-compact mb-0">
                <Icon className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <span className="text-sm font-semibold leading-none">{tile.title}</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
