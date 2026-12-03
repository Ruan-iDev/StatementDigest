"use client";

import { useEffect, useState } from "react";
import { Boxes, ClipboardList, FolderOpen, Package, SlidersHorizontal, Users } from "lucide-react";
import { HubTile } from "@/components/hub-tile";
import { practiceApi } from "@/modules/practice/lib/api";
import { stoneApi } from "@/modules/stone/lib/api";
import type { PracticeStatus } from "@/modules/practice/lib/types";

export function StoneHubPage() {
  const [stats, setStats] = useState<PracticeStatus | null>(null);
  const [jobCount, setJobCount] = useState<number | null>(null);

  useEffect(() => {
    practiceApi.status().then(setStats).catch(() => setStats(null));
    stoneApi.jobs
      .list()
      .then((rows) => setJobCount(rows.length))
      .catch(() => setJobCount(null));
  }, []);

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-lime))]">
          Module · Stone Flow
        </p>
        <h1 className="page-title">Stone Flow</h1>
        <p className="page-subtitle max-w-2xl">
          Production for the company and its projects. Clients and projects are the same records as
          Work Flow. Money, quotes, and invoices stay on the Work Flow desk.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <HubTile
          compact
          href="/stone/clients"
          title="Clients"
          description="Same client cards. Open one for the job library."
          icon={Users}
          accent="lime"
          badge={stats ? stats.client_count : "…"}
        />
        <HubTile
          compact
          href="/stone/jobcards"
          title="Jobcards"
          description="Every jobcard on the system, in jobcard number order."
          icon={ClipboardList}
          accent="amber"
          badge={jobCount == null ? "…" : jobCount}
        />
        <HubTile
          compact
          href="/stone/projects"
          title="Projects"
          description="Same project folders as Work Flow."
          icon={FolderOpen}
          accent="magenta"
          badge={stats ? stats.open_project_count : "…"}
        />
        <HubTile
          compact
          href="/stone/grouped-units"
          title="Grouped Units"
          description="Prebuild items to add onto jobcards."
          icon={Boxes}
          accent="cyan"
          badge="Soon"
        />
        <HubTile
          compact
          href="/stone/products"
          title="Products"
          description="Same catalogue as Work Flow. Timber, area, length, counted items, and labour."
          icon={Package}
          accent="violet"
          badge={stats ? stats.product_count ?? "…" : "…"}
        />
        <HubTile
          compact
          href="/stone/configuration"
          title="Configuration Manager"
          description="Blade thickness, trim on each side, and cut stages for Square Meter cuts."
          icon={SlidersHorizontal}
          accent="cyan"
        />
      </div>
    </div>
  );
}
