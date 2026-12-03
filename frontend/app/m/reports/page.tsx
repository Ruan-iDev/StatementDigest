"use client";

import { useState } from "react";
import { FileBarChart } from "lucide-react";
import { HubTile, type NeonAccent } from "@/components/hub-tile";
import { usePdfPreview } from "@/components/pdf-preview-provider";
import { practiceApi } from "@/modules/practice/lib/api";

const REPORTS: { view: string; title: string; description: string; accent: NeonAccent }[] = [
  { view: "workflow", title: "Workflow", description: "This year at a glance.", accent: "lime" },
  { view: "ledgers", title: "Ledgers", description: "Where the money sits.", accent: "cyan" },
  { view: "pl", title: "Profit and loss", description: "Income against costs.", accent: "magenta" },
  { view: "suppliers", title: "By vendor", description: "What you paid out.", accent: "violet" },
  { view: "projects", title: "By project", description: "Cost and income on each job.", accent: "amber" },
];

export default function MobileReportsPage() {
  const { openPdf } = usePdfPreview();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function openReport(view: string, title: string) {
    setBusy(view);
    setError(null);
    try {
      const year = view === "projects" ? new Date().getFullYear() : undefined;
      const blob = await practiceApi.reportsPdf(view, undefined, year);
      await openPdf(blob, title);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not open this report");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-4">
      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-lime))]">Work Flow</p>
        <h1 className="page-title">Reports</h1>
        <p className="page-subtitle">Open a report, then use Share on the preview.</p>
      </header>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="grid gap-3">
        {REPORTS.map((report) => (
          <HubTile
            key={report.view}
            compact
            title={busy === report.view ? "Opening…" : report.title}
            description={report.description}
            icon={FileBarChart}
            accent={report.accent}
            onClick={() => void openReport(report.view, report.title)}
          />
        ))}
      </div>
    </div>
  );
}
