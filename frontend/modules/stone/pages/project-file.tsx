"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { practiceApi } from "@/modules/practice/lib/api";
import { projectFileLabel } from "@/modules/practice/pages/project-file-grid";
import type { PracticeProjectDetail } from "@/modules/practice/lib/types";

export function StoneProjectFilePage() {
  const params = useSearchParams();
  const id = Number(params.get("id"));
  const validId = Number.isFinite(id) && id > 0;
  const [project, setProject] = useState<PracticeProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!validId) return;
    practiceApi.projects
      .get(id)
      .then(setProject)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not open project"));
  }, [id, validId]);

  if (!validId) {
    return <p className="text-sm text-muted-foreground">Open a project from Stone Flow.</p>;
  }
  if (!project) {
    return <p className="text-sm text-muted-foreground">{error || "Opening project…"}</p>;
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href="/stone/projects"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Projects
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-lime))]">
          Stone Flow · Production
        </p>
        <h1 className="page-title">{projectFileLabel(project)}</h1>
        <p className="text-sm text-muted-foreground">
          {project.client_name || "No client on this folder yet."}
        </p>
      </header>
      <p className="max-w-xl text-sm text-muted-foreground">
        This is the same project folder as Work Flow. Stone jobcards still live on the client.
        Placing them on this folder is not open yet. The money trail stays on the Work Flow file.
      </p>
    </div>
  );
}
