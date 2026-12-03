"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { practiceApi } from "@/modules/practice/lib/api";
import type { ProjectSummary } from "@/modules/practice/lib/types";
import { rememberProjects } from "@/modules/mobile/shell";

export default function MobileProjectsPage() {
  const [rows, setRows] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    void practiceApi.projects
      .summary()
      .then((list) => {
        const live = list.filter((row) => !row.is_archived);
        rememberProjects(live);
        if (!gone) setRows(live);
      })
      .catch((err: unknown) => {
        if (!gone) setError(err instanceof Error ? err.message : "Could not load projects");
      });
    return () => {
      gone = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-md space-y-3">
      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-cyan))]">Work Flow</p>
        <h1 className="page-title">Projects</h1>
      </header>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {rows == null && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading projects
        </p>
      ) : null}
      {rows && rows.length === 0 ? <p className="text-sm text-muted-foreground">No open projects.</p> : null}
      <div className="grid gap-2">
        {(rows || []).map((project) => (
          <Link
            key={project.id}
            href={`/m/project?id=${project.id}`}
            className="rounded-2xl border-2 border-border bg-card px-4 py-3 text-card-foreground"
          >
            <span className="block font-medium">{project.name}</span>
            <span className="block text-sm text-muted-foreground">
              {[project.reference, project.client_name].filter(Boolean).join(" · ") || "No client yet"}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
