"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePdfPreview } from "@/components/pdf-preview-provider";
import { formatMoney } from "@/lib/utils";
import { practiceApi } from "@/modules/practice/lib/api";
import { ENTRY_LABEL, ENTRY_TILE } from "@/modules/practice/lib/trail-style";
import type { DocumentKind, PracticeEntry, PracticeProjectDetail } from "@/modules/practice/lib/types";
import { projectShell } from "@/modules/mobile/shell";

const EXPORTS: { type: DocumentKind | "costing"; heading: string }[] = [
  { type: "quote", heading: "Quotes" },
  { type: "invoice", heading: "Invoices" },
  { type: "rfq", heading: "RFQs" },
  { type: "costing", heading: "Costing" },
];

function today(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function scrollableParent(node: HTMLElement): HTMLElement | null {
  let el = node.parentElement;
  while (el) {
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === "auto" || overflow === "scroll" || overflow === "overlay") return el;
    el = el.parentElement;
  }
  return null;
}

function entryLabel(entry: PracticeEntry): string {
  return ENTRY_LABEL[entry.entry_type] || entry.entry_type;
}

function MobileProjectPage() {
  const params = useSearchParams();
  const projectId = Number(params.get("id"));
  const shell = Number.isFinite(projectId) ? projectShell(projectId) : undefined;
  const { openPdf } = usePdfPreview();
  const pageRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const [project, setProject] = useState<PracticeProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [occurredOn, setOccurredOn] = useState(today);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [report, setReport] = useState(false);
  const [exportKey, setExportKey] = useState<string | null>(null);
  const [atTop, setAtTop] = useState(true);
  const [atBottom, setAtBottom] = useState(true);
  const [formInView, setFormInView] = useState(false);

  function load() {
    if (!Number.isFinite(projectId)) return;
    setError(null);
    void practiceApi.projects
      .get(projectId)
      .then(setProject)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not open this project"));
  }

  useEffect(() => {
    if (!Number.isFinite(projectId)) return;
    let gone = false;
    setError(null);
    void practiceApi.projects
      .get(projectId)
      .then((row) => {
        if (!gone) setProject(row);
      })
      .catch((err: unknown) => {
        if (!gone) setError(err instanceof Error ? err.message : "Could not open this project");
      });
    return () => {
      gone = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (!adding) return;
    const node = formRef.current;
    titleRef.current?.focus();
    if (!node) return;
    const scroller = scrollableParent(node);
    const frame = window.requestAnimationFrame(() => {
      if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
      else node.scrollIntoView({ behavior: "smooth", block: "end" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [adding]);

  useEffect(() => {
    const node = pageRef.current;
    if (!node || !project) return;
    const scroller = scrollableParent(node);
    if (!scroller) return;
    const measure = () => {
      const top = scroller.scrollTop <= 24;
      const bottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 24;
      setAtTop(top);
      setAtBottom(bottom);
      const form = formRef.current;
      if (!form || !adding) {
        setFormInView(false);
        return;
      }
      const view = scroller.getBoundingClientRect();
      const box = form.getBoundingClientRect();
      setFormInView(box.bottom > view.top + 8 && box.top < view.bottom - 8);
    };
    measure();
    scroller.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    if (formRef.current) observer.observe(formRef.current);
    return () => {
      scroller.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, [project, report, adding, project?.entries.length]);

  async function addNote(event: React.FormEvent) {
    event.preventDefault();
    const nextTitle = title.trim();
    if (!nextTitle) {
      setError("A note needs a title");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await practiceApi.projects.addEntry(projectId, {
        entry_type: "note",
        title: nextTitle,
        body: body.trim(),
        occurred_on: occurredOn || null,
      });
      setTitle("");
      setBody("");
      load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not add the note");
    } finally {
      setBusy(false);
    }
  }

  function scrollPage(edge: "top" | "bottom") {
    const node = pageRef.current;
    if (!node) return;
    const scroller = scrollableParent(node);
    if (scroller) {
      scroller.scrollTo({
        top: edge === "top" ? 0 : scroller.scrollHeight,
        behavior: "smooth",
      });
      return;
    }
    node.scrollIntoView({ behavior: "smooth", block: edge === "top" ? "start" : "end" });
  }

  async function openExport(key: string, label: string, loadPdf: () => Promise<Blob>) {
    setExportKey(key);
    setError(null);
    try {
      const blob = await loadPdf();
      await openPdf(blob, label);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not open this PDF");
    } finally {
      setExportKey(null);
    }
  }

  const shown = project ?? shell ?? null;
  const entries = project?.entries ?? [];
  const showAdd = !report && !formInView;
  const showTop = !atTop;
  const showBottom = !atBottom;

  return (
    <div ref={pageRef} className="mx-auto max-w-md space-y-4">
      {shown == null && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Opening the project
        </p>
      ) : null}
      {shown ? (
        <>
          <div>
            <h1 className="text-xl font-semibold">{shown.name}</h1>
            <p className="text-sm text-muted-foreground">
              {[shown.reference, shown.client_name].filter(Boolean).join(" · ")}
            </p>
          </div>
          {project == null ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Opening the paper trail
            </p>
          ) : null}
          {project ? (
            <>
              <div className="sticky top-0 z-20 -mx-1 flex flex-wrap gap-2 bg-background/95 py-2 backdrop-blur">
                {showAdd ? (
                  <Button type="button" className="h-10 min-w-[9rem] flex-1" onClick={() => setAdding(true)}>
                    Add to Trail
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant={report ? "default" : "outline"}
                  className="h-10 min-w-[9rem] flex-1"
                  onClick={() => setReport((open) => !open)}
                >
                  {report ? "Paper trail" : "Report"}
                </Button>
                {showTop ? (
                  <Button type="button" variant="outline" className="h-10 min-w-[9rem] flex-1" onClick={() => scrollPage("top")}>
                    Top of Page
                  </Button>
                ) : null}
                {showBottom ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 min-w-[9rem] flex-1"
                    onClick={() => scrollPage("bottom")}
                  >
                    Bottom of Page
                  </Button>
                ) : null}
              </div>
              {report ? (
                <ProjectReports
                  entries={entries}
                  busyKey={exportKey}
                  onOpen={(key, label, loadPdf) => void openExport(key, label, loadPdf)}
                />
              ) : (
                <>
                  <ol className="grid gap-2">
                    {entries.length === 0 ? (
                      <li className="text-sm text-muted-foreground">Nothing on the paper trail yet.</li>
                    ) : null}
                    {entries.map((entry) => {
                      const documentHref =
                        entry.document_id && (entry.entry_type === "quote" || entry.entry_type === "invoice")
                          ? `/m/document?id=${entry.document_id}`
                          : null;
                      const card = (
                        <span className="flex items-start justify-between gap-3">
                          <span className="min-w-0">
                            <Badge variant="outline" className={ENTRY_TILE[entry.entry_type]}>
                              {entryLabel(entry)}
                            </Badge>
                            <span className="mt-1 block font-medium">{entry.title}</span>
                            {entry.body ? (
                              <span className="mt-1 block text-sm text-muted-foreground">{entry.body}</span>
                            ) : null}
                          </span>
                          <span className="shrink-0 text-right">
                            {entry.amount != null && entry.amount !== "" ? (
                              <span className="block text-xs font-semibold tabular-nums">{formatMoney(entry.amount)}</span>
                            ) : null}
                            {entry.occurred_on ? (
                              <time className="mt-1 block text-[11px] tabular-nums text-muted-foreground">
                                {entry.occurred_on}
                              </time>
                            ) : null}
                          </span>
                        </span>
                      );
                      return (
                        <li key={entry.id} className="rounded-2xl border border-border bg-card px-4 py-3 text-card-foreground">
                          {documentHref ? (
                            <Link href={documentHref} className="block">
                              {card}
                            </Link>
                          ) : (
                            card
                          )}
                        </li>
                      );
                    })}
                  </ol>
                  {adding ? (
                    <form
                      ref={formRef}
                      onSubmit={(event) => void addNote(event)}
                      className="space-y-3 rounded-2xl border border-border p-4"
                    >
                      <h2 className="font-medium">Add a note</h2>
                      <Input
                        type="date"
                        value={occurredOn}
                        onChange={(event) => setOccurredOn(event.target.value)}
                        aria-label="Date"
                      />
                      <Input
                        ref={titleRef}
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                        placeholder="Title"
                        aria-label="Title"
                      />
                      <textarea
                        value={body}
                        onChange={(event) => setBody(event.target.value)}
                        placeholder="Note"
                        aria-label="Note"
                        rows={3}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      />
                      <Button type="submit" className="w-full" disabled={busy}>
                        {busy ? "Saving…" : "Add to Trail"}
                      </Button>
                    </form>
                  ) : null}
                </>
              )}
            </>
          ) : null}
        </>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

function ProjectReports({
  entries,
  busyKey,
  onOpen,
}: {
  entries: PracticeEntry[];
  busyKey: string | null;
  onOpen: (key: string, label: string, loadPdf: () => Promise<Blob>) => void;
}) {
  const groups = EXPORTS.map((group) => {
    const seen = new Set<number>();
    const rows = entries.flatMap((entry) => {
      if (entry.entry_type !== group.type) return [];
      const id = group.type === "costing" ? entry.costing_id : entry.document_id;
      if (id == null || seen.has(id)) return [];
      seen.add(id);
      const label = entry.title.trim() || entryLabel(entry);
      return [{ id, label, entry }];
    });
    return { ...group, rows };
  }).filter((group) => group.rows.length > 0);

  if (groups.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        This project has no quote, invoice, RFQ, or costing PDF yet.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">PDFs from this project. Open one, then use Share.</p>
      {groups.map((group) => (
        <section key={group.type} className="space-y-2">
          <h2 className="text-sm font-semibold">{group.heading}</h2>
          {group.rows.length > 1 && group.type !== "costing" ? (
            <Button
              type="button"
              variant="outline"
              className="h-11 w-full justify-start"
              disabled={busyKey !== null}
              onClick={() =>
                onOpen(`all-${group.type}`, `All ${group.heading.toLowerCase()}`, () =>
                  practiceApi.documents.batchPdfBlob(group.rows.map((row) => row.id))
                )
              }
            >
              {busyKey === `all-${group.type}` ? "Opening…" : `All ${group.heading.toLowerCase()}`}
            </Button>
          ) : null}
          {group.rows.map((row) => {
            const key = `${group.type}-${row.id}`;
            return (
              <Button
                key={key}
                type="button"
                variant="outline"
                className="h-auto min-h-11 w-full justify-start gap-2 py-2 text-left"
                disabled={busyKey !== null}
                onClick={() =>
                  onOpen(key, row.label, () =>
                    group.type === "costing"
                      ? practiceApi.costing.pdf(row.id)
                      : practiceApi.documents.pdf(row.id)
                  )
                }
              >
                <Badge variant="outline" className={ENTRY_TILE[row.entry.entry_type]}>
                  {entryLabel(row.entry)}
                </Badge>
                <span className="min-w-0 flex-1 truncate">{busyKey === key ? "Opening…" : row.label}</span>
              </Button>
            );
          })}
        </section>
      ))}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Opening the project
        </p>
      }
    >
      <MobileProjectPage />
    </Suspense>
  );
}
