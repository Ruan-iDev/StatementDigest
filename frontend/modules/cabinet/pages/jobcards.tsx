"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatDate, formatMoney } from "@/lib/utils";
import { cabinetApi } from "@/modules/cabinet/lib/api";
import type { CabinetJob } from "@/modules/cabinet/lib/types";

function jobcardNumber(value: string): number {
  const match = /^JC-(\d+)$/i.exec(value.trim());
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function sortJobs(rows: CabinetJob[]): CabinetJob[] {
  return [...rows].sort(
    (a, b) => jobcardNumber(a.number) - jobcardNumber(b.number) || a.number.localeCompare(b.number),
  );
}

export function CabinetJobcardsPage() {
  const router = useRouter();
  const [jobs, setJobs] = useState<CabinetJob[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    cabinetApi.jobs
      .list()
      .then((rows) => setJobs(sortJobs(rows)))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load jobcards"))
      .finally(() => setReady(true));
  }, []);

  function openJob(job: CabinetJob) {
    router.push(`/cabinet/jobcard?id=${job.id}`);
  }

  async function reloadJobs() {
    setJobs(sortJobs(await cabinetApi.jobs.list()));
  }

  async function duplicateJob(job: CabinetJob) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      setError(null);
      await cabinetApi.jobs.duplicate(job.id);
      await reloadJobs();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not duplicate the jobcard");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function deleteJob(job: CabinetJob) {
    if (busyRef.current) return;
    if (!window.confirm(`Delete ${job.number}? This removes the jobcard.`)) return;
    busyRef.current = true;
    setBusy(true);
    try {
      setError(null);
      await cabinetApi.jobs.remove(job.id);
      await reloadJobs();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not delete the jobcard");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href="/cabinet"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Cabinet Flow
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-cyan))]">
          Cabinet Flow · Jobcards
        </p>
        <h1 className="page-title">Jobcards</h1>
        <p className="text-sm text-muted-foreground">
          Every jobcard on the system, in jobcard number order. Double-click a row to open it.
        </p>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {!ready && !error ? (
        <p className="text-sm text-muted-foreground">Opening jobcards…</p>
      ) : jobs.length === 0 && !error ? (
        <p className="text-sm text-muted-foreground">No jobcards yet.</p>
      ) : (
        <div className="space-y-2">
          {jobs.map((job) => (
            <Card
              key={job.id}
              title="Double-click to open"
              className="cursor-pointer transition-all hover:border-[hsl(var(--neon-cyan)/0.7)] hover:bg-[hsl(var(--neon-cyan)/0.08)] hover:shadow-[0_0_20px_hsl(var(--neon-cyan)/0.22)]"
              onDoubleClick={(event) => {
                const target = event.target as HTMLElement;
                if (target.closest("button")) return;
                openJob(job);
              }}
            >
              <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3">
                <div className="w-24 shrink-0 font-medium">{job.number}</div>
                <div className="w-40 shrink-0 text-xs text-muted-foreground">
                  <div>Created {formatDate(job.created_at)}</div>
                  <div>Last edited {formatDate(job.updated_at)}</div>
                </div>
                <div className="min-w-0 flex-1">
                  <Link href={`/cabinet/jobcard?id=${job.id}`} className="font-medium hover:underline">
                    {job.client_name}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    {job.job_reference || "No job reference"}
                  </div>
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-3">
                  <div className="w-36 text-right">
                    <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      Total
                    </div>
                    <div className="font-medium tabular-nums">{formatMoney(job.total)}</div>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void duplicateJob(job)}
                    >
                      Duplicate
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => openJob(job)}>
                      Edit
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-destructive hover:text-destructive"
                      disabled={busy}
                      onClick={() => void deleteJob(job)}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
