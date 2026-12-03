"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { practiceApi } from "@/modules/practice/lib/api";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import {
  staffFileHref,
  staffWagePeriodLabel,
  type PracticeStaff,
  type StaffRefund,
  type StaffWrite,
} from "@/modules/practice/lib/types";
import { CopiedRefundDateNote, RefundPaidDate } from "@/modules/practice/pages/refund-paid-date";
import { StaffFormModal } from "@/modules/practice/pages/staff-form";
import { StaffLoanRecordModal } from "@/modules/practice/pages/staff-loan-record";

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function refundMoney(value: string | number | null | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function refundKind(source: string): string {
  if (source === "wage") return "Wages";
  if (source === "travel") return "Travel";
  return "Expense";
}

function refundKey(row: StaffRefund): string {
  return `${row.source}-${row.id}`;
}

function StaffPhoto({ id, hasPhoto }: { id: number; hasPhoto: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!hasPhoto) return;
    let live = true;
    practiceApi.staff.photoObjectUrl(id).then((u) => {
      if (live) setUrl(u);
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, hasPhoto]);
  if (!url) {
    return (
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/40 text-[10px] text-muted-foreground">
        Photo
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover" />
  );
}

export function PracticeStaffLibraryPage() {
  const router = useRouter();
  const [rows, setRows] = useState<PracticeStaff[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PracticeStaff | null>(null);
  const [refundsOpen, setRefundsOpen] = useState(false);
  const [loanRecordOpen, setLoanRecordOpen] = useState(false);
  const [loanRecordStaffId, setLoanRecordStaffId] = useState<number | null>(null);
  const [refundRows, setRefundRows] = useState<StaffRefund[]>([]);
  const [refundsLoading, setRefundsLoading] = useState(false);
  const [refundDraftOn, setRefundDraftOn] = useState<Record<string, string>>({});
  const [refundSavingKey, setRefundSavingKey] = useState<string | null>(null);

  async function load(search = query) {
    setRows(await practiceApi.staff.list(false, search, 200));
  }

  useEffect(() => {
    const delay = query.trim() ? 180 : 0;
    const t = window.setTimeout(() => {
      load(query).catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load"));
    }, delay);
    return () => window.clearTimeout(t);
  }, [query]);

  async function save(body: StaffWrite, photo?: File | null) {
    let row: PracticeStaff;
    if (editing) {
      row = await practiceApi.staff.update(editing.id, body);
    } else {
      row = await practiceApi.staff.create(body);
    }
    if (photo) await practiceApi.staff.uploadPhoto(row.id, photo);
    await load();
  }

  useEffect(() => {
    if (!refundsOpen) return;
    let live = true;
    setRefundsLoading(true);
    practiceApi.staff
      .refunds()
      .then((list) => {
        if (!live) return;
        setRefundRows(list);
        setRefundDraftOn((prev) => {
          const next = { ...prev };
          for (const row of list) {
            const key = refundKey(row);
            if (next[key] == null) next[key] = row.refund_paid_on || "";
          }
          return next;
        });
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : "Could not load refunds");
      })
      .finally(() => {
        if (live) setRefundsLoading(false);
      });
    return () => {
      live = false;
    };
  }, [refundsOpen]);

  async function saveRefundPaid(row: StaffRefund, paid: boolean, paidOn: string | null) {
    const key = refundKey(row);
    const when = paid ? paidOn || todayIso() : null;
    setRefundSavingKey(key);
    setRefundDraftOn((prev) => ({ ...prev, [key]: when || "" }));
    try {
      setError(null);
      const body = { refund_paid: paid, refund_paid_on: when };
      if (row.source === "expense") await practiceApi.expenses.update(row.id, body);
      else if (row.source === "wage") await practiceApi.wages.update(row.id, body);
      else await practiceApi.travels.update(row.id, body);
      const list = await practiceApi.staff.refunds();
      setRefundRows(list);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not update this refund");
    } finally {
      setRefundSavingKey(null);
    }
  }

  async function archive(id: number) {
    try {
      await practiceApi.staff.update(id, { is_archived: true });
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not archive");
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <Link
            href="/practice/admin"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3 w-3" />
            Admin
          </Link>
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-cyan))]">
            Work Flow · Admin
          </p>
          <h1 className="page-title">Staff</h1>
          <p className="page-subtitle max-w-xl">
            People you pay on jobs. Open a card for their wage statement. Add wages from a project paper
            trail.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setRefundsOpen(true)}>
            Refunds
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setLoanRecordStaffId(null);
              setLoanRecordOpen(true);
            }}
          >
            Manage staff loans
          </Button>
          <Button
            type="button"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            Add staff
          </Button>
        </div>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="max-w-md">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search staff…"
          aria-label="Search staff"
          autoComplete="off"
        />
      </div>

      <div className="space-y-2">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {query.trim() ? `No staff match "${query.trim()}".` : "No staff yet."}
          </p>
        ) : (
          rows.map((row) => (
            <Card
              key={row.id}
              className="cursor-pointer transition-colors hover:border-[hsl(var(--neon-cyan)/0.45)]"
              onClick={() => router.push(staffFileHref(row.id))}
            >
              <CardContent className="flex flex-wrap items-start justify-between gap-3 py-4">
                <div className="flex min-w-0 items-start gap-3">
                  <StaffPhoto id={row.id} hasPhoto={row.has_photo} />
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium">{row.name}</div>
                    {row.known_as && row.known_as !== row.name && (
                      <div className="text-sm text-muted-foreground">Known as {row.known_as}</div>
                    )}
                    <div className="text-xs text-muted-foreground">
                      {[
                        row.job_title,
                        row.wage_amount != null && row.wage_amount !== ""
                          ? `${formatMoney(row.wage_amount)} ${staffWagePeriodLabel(row.wage_period).toLowerCase()}`
                          : null,
                        row.phone,
                        row.city,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => router.push(staffFileHref(row.id))}
                  >
                    Statement
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setLoanRecordStaffId(row.id);
                      setLoanRecordOpen(true);
                    }}
                  >
                    Staff loan
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditing(row);
                      setFormOpen(true);
                    }}
                  >
                    Edit
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void archive(row.id)}>
                    Archive
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      <StaffFormModal
        open={formOpen}
        initial={editing}
        onClose={() => setFormOpen(false)}
        onSave={save}
      />

      <StaffLoanRecordModal
        open={loanRecordOpen}
        initialStaffId={loanRecordStaffId}
        initialStaffName={rows.find((row) => row.id === loanRecordStaffId)?.name || ""}
        onClose={() => setLoanRecordOpen(false)}
      />

      <StaffRefundsModal
        open={refundsOpen}
        rows={refundRows}
        loading={refundsLoading}
        draftOn={refundDraftOn}
        savingKey={refundSavingKey}
        onClose={() => setRefundsOpen(false)}
        onDraft={(key, value) => setRefundDraftOn((prev) => ({ ...prev, [key]: value }))}
        onPaid={(row, paid, paidOn) => void saveRefundPaid(row, paid, paidOn)}
      />
    </div>
  );
}

function StaffRefundsModal({
  open,
  rows,
  loading,
  draftOn,
  savingKey,
  onClose,
  onDraft,
  onPaid,
}: {
  open: boolean;
  rows: StaffRefund[];
  loading: boolean;
  draftOn: Record<string, string>;
  savingKey: string | null;
  onClose: () => void;
  onDraft: (key: string, value: string) => void;
  onPaid: (row: StaffRefund, paid: boolean, paidOn: string | null) => void;
}) {
  const columns = new Map<number, { staffId: number; staffName: string; lines: StaffRefund[] }>();
  for (const row of rows) {
    const staffId = row.staff_id || 0;
    const current = columns.get(staffId) || {
      staffId,
      staffName: row.staff_name || "Staff",
      lines: [],
    };
    current.lines.push(row);
    if (row.staff_name) current.staffName = row.staff_name;
    columns.set(staffId, current);
  }
  const grouped = [...columns.values()].sort((a, b) => a.staffName.localeCompare(b.staffName));
  const outstanding = rows
    .filter((row) => !row.refund_paid)
    .reduce((sum, row) => sum + refundMoney(row.amount), 0);
  const paidTotal = rows
    .filter((row) => row.refund_paid)
    .reduce((sum, row) => sum + refundMoney(row.amount), 0);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Refunds"
      description="Every refund owed to staff, across all projects. Tick a line when it has been paid."
      className="max-w-5xl"
    >
      <CopiedRefundDateNote />
      {loading && rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Loading refunds…</p>
      ) : grouped.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No refunds yet. Tick Refund on a project expense, wage, or traveling line, then choose the
          staff member.
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-4 text-sm">
            <span>
              Outstanding <span className="font-semibold tabular-nums">{formatMoney(outstanding)}</span>
            </span>
            <span>
              Paid <span className="font-semibold tabular-nums">{formatMoney(paidTotal)}</span>
            </span>
            <span className="text-muted-foreground">
              {grouped.length} {grouped.length === 1 ? "person" : "people"}
            </span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {grouped.map((column) => {
              const columnOutstanding = column.lines
                .filter((row) => !row.refund_paid)
                .reduce((sum, row) => sum + refundMoney(row.amount), 0);
              const columnPaid = column.lines
                .filter((row) => row.refund_paid)
                .reduce((sum, row) => sum + refundMoney(row.amount), 0);
              return (
                <section key={column.staffId} className="flex min-w-0 flex-col rounded-xl border border-border">
                  <header className="border-b border-border px-3 py-2">
                    {column.staffId > 0 ? (
                      <Link
                        href={staffFileHref(column.staffId)}
                        className="text-sm font-semibold underline-offset-2 hover:underline"
                      >
                        {column.staffName}
                      </Link>
                    ) : (
                      <span className="text-sm font-semibold">{column.staffName}</span>
                    )}
                  </header>
                  <ul className="flex-1 space-y-3 px-3 py-3">
                    {column.lines.map((row) => {
                      const key = refundKey(row);
                      const paidOn = draftOn[key] ?? row.refund_paid_on ?? "";
                      const busy = savingKey === key;
                      return (
                        <li key={key} className="space-y-1.5">
                          <div className="flex items-start gap-2">
                            <input
                              type="checkbox"
                              className="mt-1 h-4 w-4 shrink-0 accent-[hsl(var(--neon-magenta))]"
                              checked={Boolean(row.refund_paid)}
                              disabled={busy}
                              aria-label={`Paid ${row.label}`}
                              onChange={(e) => onPaid(row, e.target.checked, paidOn || null)}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-start justify-between gap-2">
                                <span
                                  className={cn(
                                    "text-sm font-medium",
                                    row.refund_paid && "text-muted-foreground line-through"
                                  )}
                                >
                                  {row.label}
                                </span>
                                <span className="shrink-0 text-xs font-semibold tabular-nums">
                                  {formatMoney(row.amount)}
                                </span>
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                {refundKind(row.source)}
                                {row.occurred_on ? ` · ${formatDate(row.occurred_on)}` : ""}
                                {row.project_id ? (
                                  <>
                                    {" · "}
                                    <Link
                                      href={`/practice/file?id=${row.project_id}`}
                                      className="underline-offset-2 hover:underline"
                                    >
                                      {row.project_name || "Project"}
                                    </Link>
                                  </>
                                ) : null}
                              </p>
                            </div>
                          </div>
                          <div className="pl-6">
                            <RefundPaidDate
                              value={paidOn}
                              disabled={busy}
                              label={`Paid on ${row.label}`}
                              onChange={(next) => {
                                onDraft(key, next);
                                if (row.refund_paid) onPaid(row, true, next || null);
                              }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <footer className="space-y-1 border-t border-border px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Outstanding</span>
                      <span className="font-semibold tabular-nums">{formatMoney(columnOutstanding)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Paid</span>
                      <span className="font-semibold tabular-nums">{formatMoney(columnPaid)}</span>
                    </div>
                  </footer>
                </section>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}
