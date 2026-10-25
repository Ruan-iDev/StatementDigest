"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { formatDate, formatMoney } from "@/lib/utils";
import { formatWageDays, staffWagePeriodLabel } from "@/modules/practice/lib/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { practiceApi } from "@/modules/practice/lib/api";
import { StaffFormModal } from "@/modules/practice/pages/staff-form";
import { StaffLoanModal } from "@/modules/practice/pages/staff-loan";
import type { PracticeStaff, PracticeWage, StaffLoan, StaffStatement, StaffWrite } from "@/modules/practice/lib/types";

function moneyNum(value: string | number | null | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function wageDetail(w: PracticeWage): string {
  return [
    w.kind === "absence"
      ? [
          w.days != null && w.days !== "" ? `${formatWageDays(w.days)} days` : "Absent",
          w.occurred_on ? `from ${formatDate(w.occurred_on)}` : null,
          w.override_reason || null,
        ]
          .filter(Boolean)
          .join(" · ")
      : w.kind === "commission"
        ? w.override_reason || "Daily wage override"
        : w.days != null && w.days !== ""
          ? `${formatWageDays(w.days)} days${
              w.rate_amount != null && w.rate_amount !== "" ? ` × ${formatMoney(w.rate_amount)}/day` : ""
            }`
          : null,
    w.ledger_name ? `ledger ${w.ledger_name}` : null,
    w.kind !== "commission" && w.kind !== "absence" && (w.additions || []).length
      ? `plus ${(w.additions || []).map((d) => d.description).join(", ")}`
      : null,
    w.kind !== "commission" && w.kind !== "absence" && (w.deductions || []).length
      ? `less ${(w.deductions || []).map((d) => d.description).join(", ")}`
      : null,
    w.is_refund ? (w.refund_paid ? "Refund · paid" : "Refund") : null,
    w.kind !== "commission" && w.kind !== "absence" ? w.notes || null : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

type StatementLine = {
  key: string;
  date: string | null;
  sort: string;
  title: string;
  detail: string;
  href: string | null;
  wage: number | null;
  loan: number | null;
};

function statementLines(wages: PracticeWage[], loans: StaffLoan[]): StatementLine[] {
  const lines: StatementLine[] = [
    ...wages.map((w) => ({
      key: `wage-${w.id}`,
      date: w.occurred_on,
      sort: `${w.occurred_on || "0000-00-00"}-0-${String(w.id).padStart(8, "0")}`,
      title: `${w.kind === "commission" ? "Commission · " : w.kind === "absence" ? "Absence · " : ""}${
        w.project_name || "Project"
      }`,
      detail: wageDetail(w),
      href: `/practice/file?id=${w.project_id}`,
      wage: moneyNum(w.amount),
      loan: null,
    })),
    ...loans.map((loan) => ({
      key: `loan-${loan.id}`,
      date: loan.occurred_on,
      sort: `${loan.occurred_on || "0000-00-00"}-1-${String(loan.id).padStart(8, "0")}`,
      title: "Staff loan",
      detail: loan.notes || "",
      href: null,
      wage: null,
      loan: moneyNum(loan.amount),
    })),
  ];
  lines.sort((a, b) => a.sort.localeCompare(b.sort));
  return lines;
}

export function PracticeStaffFilePage() {
  const search = useSearchParams();
  const id = Number(search.get("id") || "");
  const [data, setData] = useState<StaffStatement | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [loanOpen, setLoanOpen] = useState(false);

  const validId = Number.isFinite(id) && id > 0;

  async function load() {
    const stmt = await practiceApi.staff.statement(id);
    setData(stmt);
    if (stmt.staff.has_photo) {
      const url = await practiceApi.staff.photoObjectUrl(stmt.staff.id);
      setPhotoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    }
  }

  useEffect(() => {
    if (!validId) {
      setError("Open a staff member from the Staff library.");
      return;
    }
    load().catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not open staff file"));
    return () => {
      setPhotoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, [id, validId]);

  async function save(body: StaffWrite, photo?: File | null) {
    if (!data) return;
    await practiceApi.staff.update(data.staff.id, body);
    if (photo) await practiceApi.staff.uploadPhoto(data.staff.id, photo);
    await load();
  }

  if (!validId) {
    return <p className="text-sm text-muted-foreground">{error}</p>;
  }

  const staff: PracticeStaff | undefined = data?.staff;

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href="/practice/staff"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Staff
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-cyan))]">
          Staff statement
        </p>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex items-start gap-3">
            {photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photoUrl} alt="" className="h-16 w-16 rounded-2xl object-cover" />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-border text-[10px] text-muted-foreground">
                Photo
              </div>
            )}
            <div>
              <h1 className="page-title">{staff?.name || "Staff"}</h1>
              {staff?.known_as && staff.known_as !== staff.name && (
                <p className="page-subtitle">Known as {staff.known_as}</p>
              )}
              <p className="text-xs text-muted-foreground">
                {[
                  staff?.job_title,
                  staff?.wage_amount != null && staff.wage_amount !== ""
                    ? `${formatMoney(staff.wage_amount)} ${staffWagePeriodLabel(staff.wage_period).toLowerCase()}`
                    : null,
                  staff?.phone,
                  staff?.email,
                  staff?.city,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Wages paid on project files."}
              </p>
            </div>
          </div>
          {staff && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setLoanOpen(true)}>
                Staff loan
              </Button>
              <Button type="button" variant="outline" onClick={() => setEditOpen(true)}>
                Edit details
              </Button>
            </div>
          )}
        </div>
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <Card className="section-panel neon-cyan border-2">
        <CardHeader>
          <CardDescription>Total wages paid</CardDescription>
          <CardTitle className="text-lg tabular-nums">
            {data ? formatMoney(data.totals.spent) : "…"}
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            {data ? `${data.totals.count} ${data.totals.count === 1 ? "payment" : "payments"}` : ""}
          </p>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Refunds</CardTitle>
          <CardDescription>
            Expenses, wages, and traveling marked Refund on a project file. Paid lines are struck
            through.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(() => {
            const refunds = data?.refunds || [];
            const outstanding = refunds
              .filter((row) => !row.refund_paid)
              .reduce((sum, row) => sum + Number(row.amount || 0), 0);
            const paidTotal = refunds
              .filter((row) => row.refund_paid)
              .reduce((sum, row) => sum + Number(row.amount || 0), 0);
            if (refunds.length === 0) {
              return (
                <p className="text-sm text-muted-foreground">
                  No refunds yet. Tick Refund on a project expense, wage, or traveling line.
                </p>
              );
            }
            const kindLabel = (source: string) =>
              source === "wage" ? "Wages" : source === "travel" ? "Travel" : "Expense";
            return (
              <>
                <div className="flex flex-wrap gap-4 text-sm">
                  <span>
                    Outstanding{" "}
                    <span className="font-semibold tabular-nums">{formatMoney(outstanding)}</span>
                  </span>
                  <span>
                    Paid <span className="font-semibold tabular-nums">{formatMoney(paidTotal)}</span>
                  </span>
                </div>
                {refunds.map((row) => (
                  <Link
                    key={`${row.source}-${row.id}`}
                    href={`/practice/file?id=${row.project_id}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-transparent px-1 py-2 text-sm hover:border-[hsl(var(--neon-magenta)/0.45)]"
                  >
                    <span className="min-w-0">
                      <span className={row.refund_paid ? "font-medium text-muted-foreground line-through" : "font-medium"}>
                        {row.label}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {[
                          kindLabel(row.source),
                          row.project_name || "Project",
                          row.occurred_on ? formatDate(row.occurred_on) : null,
                          row.refund_paid
                            ? row.refund_paid_on
                              ? `Paid ${formatDate(row.refund_paid_on)}`
                              : "Paid"
                            : "Outstanding",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className="tabular-nums font-semibold">{formatMoney(row.amount)}</span>
                  </Link>
                ))}
              </>
            );
          })()}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Wage increases</CardTitle>
          <CardDescription>
            Dated rate changes on this staff card for future wages. Oldest at the top. Past payments
            on project files stay at the rate they were loaded at.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {!data?.wage_history?.length ? (
            <p className="text-sm text-muted-foreground">
              No rate trail yet. Set a wage on Edit details and give it an effective date.
            </p>
          ) : (
            data.wage_history.map((h) => {
              const kindLabel =
                h.kind === "increase"
                  ? "Increase"
                  : h.kind === "decrease"
                    ? "Decrease"
                    : h.kind === "period_change"
                      ? "Period change"
                      : "Starting rate";
              return (
                <div
                  key={h.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 py-2 last:border-0"
                >
                  <span className="min-w-0">
                    <span className="text-sm font-medium">{kindLabel}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {formatDate(h.effective_on)}
                      {h.previous_amount != null
                        ? ` · was ${formatMoney(h.previous_amount)} ${staffWagePeriodLabel(h.previous_period).toLowerCase()}`
                        : ""}
                    </span>
                  </span>
                  <span className="tabular-nums text-sm font-semibold">
                    {formatMoney(h.amount)} {staffWagePeriodLabel(h.period).toLowerCase()}
                  </span>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Wages paid</CardTitle>
          <CardDescription>
            Oldest at the top. Wages stay in the Wages column. Staff loans stay in their own column
            and are not wages. Open a project to see the paper trail.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {(() => {
            const lines = statementLines(data?.wages || [], data?.loans || []);
            if (!data || lines.length === 0) {
              return (
                <p className="text-sm text-muted-foreground">
                  No wages or staff loans yet. Add wages from a project paper trail, or use Staff loan
                  on this file.
                </p>
              );
            }
            const wageTotal = lines.reduce((sum, line) => sum + (line.wage ?? 0), 0);
            const loanTotal = lines.reduce((sum, line) => sum + (line.loan ?? 0), 0);
            return (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                      <th className="px-1 py-2 font-medium">Date</th>
                      <th className="px-1 py-2 font-medium">Detail</th>
                      <th className="px-1 py-2 text-right font-medium">Wages</th>
                      <th className="px-1 py-2 text-right font-medium">Staff loan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <tr key={line.key} className="border-b border-border/60 last:border-0">
                        <td className="whitespace-nowrap px-1 py-2 align-top text-muted-foreground">
                          {line.date ? formatDate(line.date) : "No date"}
                        </td>
                        <td className="min-w-0 px-1 py-2 align-top">
                          {line.href ? (
                            <Link href={line.href} className="font-medium hover:underline">
                              {line.title}
                            </Link>
                          ) : (
                            <span className="font-medium">{line.title}</span>
                          )}
                          {line.detail && (
                            <span className="block text-[11px] text-muted-foreground">{line.detail}</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-1 py-2 text-right align-top font-semibold tabular-nums">
                          {line.wage == null ? "—" : formatMoney(line.wage)}
                        </td>
                        <td className="whitespace-nowrap px-1 py-2 text-right align-top font-semibold tabular-nums">
                          {line.loan == null ? "—" : formatMoney(line.loan)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-border">
                      <td className="px-1 py-2 text-muted-foreground" colSpan={2}>
                        Total
                      </td>
                      <td className="whitespace-nowrap px-1 py-2 text-right font-semibold tabular-nums">
                        {formatMoney(wageTotal)}
                      </td>
                      <td className="whitespace-nowrap px-1 py-2 text-right font-semibold tabular-nums">
                        {formatMoney(loanTotal)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            );
          })()}
        </CardContent>
      </Card>

      {staff && (
        <StaffFormModal open={editOpen} initial={staff} onClose={() => setEditOpen(false)} onSave={save} />
      )}
      {staff && (
        <StaffLoanModal
          open={loanOpen}
          staffId={staff.id}
          staffName={staff.name}
          onClose={() => setLoanOpen(false)}
          onChanged={() => {
            load().catch((e: unknown) =>
              setError(e instanceof Error ? e.message : "Could not refresh the statement")
            );
          }}
        />
      )}
    </div>
  );
}
