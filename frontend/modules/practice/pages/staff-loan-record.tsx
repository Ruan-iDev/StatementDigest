"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { formatMoney } from "@/lib/utils";
import { practiceApi } from "@/modules/practice/lib/api";
import { usePdfPreview } from "@/components/pdf-preview-provider";
import type { PracticeStaff, StaffLoan, StaffLoanDirection } from "@/modules/practice/lib/types";

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function moneyNum(value: string | number | null | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function directionOf(loan: StaffLoan): StaffLoanDirection {
  return loan.direction === "in" ? "in" : "out";
}

type Draft = {
  occurred_on: string;
  direction: StaffLoanDirection;
  amount: string;
  notes: string;
};

function draftFrom(loan: StaffLoan): Draft {
  return {
    occurred_on: loan.occurred_on || "",
    direction: directionOf(loan),
    amount: moneyNum(loan.amount) ? String(moneyNum(loan.amount)) : "",
    notes: loan.notes || "",
  };
}

function parsedAmount(value: string): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

function same(loan: StaffLoan, draft: Draft): boolean {
  const amount = parsedAmount(draft.amount);
  return (
    draft.occurred_on === (loan.occurred_on || "") &&
    draft.direction === directionOf(loan) &&
    amount != null &&
    amount === Math.round(moneyNum(loan.amount) * 100) / 100 &&
    (draft.notes.trim() || "") === (loan.notes || "")
  );
}

const fieldClass =
  "h-8 w-full min-w-0 rounded border border-slate-300 bg-white px-2 text-[13px] font-normal text-slate-900 outline-none focus:border-slate-900";

const EXPORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function loanExportName(staffName: string): string {
  const person = staffName.trim() || "Staff";
  const today = todayIso();
  const [year, month, day] = today.split("-");
  const stamp = `${Number(day)} ${EXPORT_MONTHS[Number(month) - 1]} ${year}`;
  return `Staff Loan Recon: ${person} - ${stamp}`;
}

export function StaffLoanRecordModal({
  open,
  onClose,
  initialStaffId = null,
  initialStaffName = "",
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  initialStaffId?: number | null;
  initialStaffName?: string;
  onChanged?: () => void;
}) {
  const [staff, setStaff] = useState<PracticeStaff[]>([]);
  const [staffId, setStaffId] = useState("");
  const [loans, setLoans] = useState<StaffLoan[]>([]);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [addDate, setAddDate] = useState(todayIso());
  const [addDirection, setAddDirection] = useState<StaffLoanDirection>("out");
  const [addAmount, setAddAmount] = useState("");
  const [addNotes, setAddNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { openPdf } = usePdfPreview();

  function remember(next: StaffLoan[], keepDirty: Record<number, Draft>) {
    setLoans(next);
    setDrafts(() => {
      const built: Record<number, Draft> = {};
      for (const loan of next) {
        const fresh = draftFrom(loan);
        const current = keepDirty[loan.id];
        built[loan.id] = current && !same(loan, current) ? current : fresh;
      }
      return built;
    });
  }

  useEffect(() => {
    if (!open) return;
    let live = true;
    setError(null);
    setStaffId(initialStaffId ? String(initialStaffId) : "");
    setLoans([]);
    setDrafts({});
    setAddDate(todayIso());
    setAddDirection("out");
    setAddAmount("");
    setAddNotes("");
    practiceApi.staff
      .list(false, undefined, 200)
      .then((rows) => {
        if (!live) return;
        const ordered = [...rows].sort((a, b) => a.name.localeCompare(b.name));
        setStaff(ordered);
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : "Could not load staff");
      });
    return () => {
      live = false;
    };
  }, [open, initialStaffId]);

  useEffect(() => {
    if (!open || !staffId) return;
    let live = true;
    setLoading(true);
    setError(null);
    practiceApi.staff
      .statement(Number(staffId))
      .then((stmt) => {
        if (live) remember(stmt.loans || [], {});
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : "Could not load this staff loan record");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [open, staffId]);

  const chosen = staff.find((row) => String(row.id) === staffId) || null;
  const staffName =
    chosen?.name || (staffId && String(initialStaffId ?? "") === staffId ? initialStaffName : "") || "";
  const dirty = loans.some((loan) => {
    const draft = drafts[loan.id];
    return draft ? !same(loan, draft) : false;
  });
  const addPending =
    addAmount.trim() !== "" || addNotes.trim() !== "" || addDirection !== "out" || addDate !== todayIso();

  function patchDraft(id: number, patch: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  }

  async function reload(keep: Record<number, Draft>) {
    if (!staffId) return;
    const stmt = await practiceApi.staff.statement(Number(staffId));
    remember(stmt.loans || [], keep);
  }

  async function addLine() {
    if (!staffId) return;
    const amount = parsedAmount(addAmount);
    if (amount == null) {
      setError("Enter an amount greater than zero");
      return;
    }
    setSaving(true);
    try {
      setError(null);
      await practiceApi.staff.createLoan(Number(staffId), {
        amount,
        occurred_on: addDate || todayIso(),
        notes: addNotes.trim() || null,
        direction: addDirection,
      });
      setAddAmount("");
      setAddNotes("");
      setAddDirection("out");
      setAddDate(todayIso());
      await reload(drafts);
      onChanged?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not add this line");
    } finally {
      setSaving(false);
    }
  }

  async function saveLine(loan: StaffLoan) {
    if (!staffId) return;
    const draft = drafts[loan.id];
    if (!draft) return;
    const amount = parsedAmount(draft.amount);
    if (amount == null) {
      setError("Enter an amount greater than zero");
      return;
    }
    if (!draft.occurred_on) {
      setError("Enter the date for this line");
      return;
    }
    setSaving(true);
    try {
      setError(null);
      await practiceApi.staff.updateLoan(Number(staffId), loan.id, {
        amount,
        occurred_on: draft.occurred_on,
        notes: draft.notes.trim() || null,
        direction: draft.direction,
      });
      const rest = { ...drafts };
      delete rest[loan.id];
      await reload(rest);
      onChanged?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not save this line");
    } finally {
      setSaving(false);
    }
  }

  async function removeLine(loan: StaffLoan) {
    if (!staffId) return;
    const draft = drafts[loan.id] || draftFrom(loan);
    const label = formatMoney(parsedAmount(draft.amount) ?? moneyNum(loan.amount));
    const movement = draft.direction === "in" ? "repayment" : "loan";
    if (!window.confirm(`Remove this ${label} ${movement} from the record?`)) return;
    setSaving(true);
    try {
      setError(null);
      await practiceApi.staff.deleteLoan(Number(staffId), loan.id);
      const rest = { ...drafts };
      delete rest[loan.id];
      await reload(rest);
      onChanged?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not remove this line");
    } finally {
      setSaving(false);
    }
  }

  async function exportRecord() {
    if (!staffId) return;
    if (dirty || addPending) {
      setError("Save or clear unsaved lines before exporting. The PDF uses the saved record.");
      return;
    }
    setExporting(true);
    try {
      setError(null);
      const blob = await practiceApi.staff.loansPdf(Number(staffId));
      await openPdf(blob, loanExportName(staffName));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not export this staff loan record");
    } finally {
      setExporting(false);
    }
  }

  let balance = 0;
  let lent = 0;
  let repaid = 0;
  const rows = loans.map((loan) => {
    const draft = drafts[loan.id] || draftFrom(loan);
    const amount = parsedAmount(draft.amount);
    const shown = amount ?? moneyNum(loan.amount);
    if (draft.direction === "in") repaid += shown;
    else lent += shown;
    balance = Math.round((balance + (draft.direction === "in" ? -shown : shown)) * 100) / 100;
    return { loan, draft, amount, shown, balance, unsaved: !same(loan, draft) };
  });
  const outstanding = Math.round((lent - repaid) * 100) / 100;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Manage staff loans"
      description="Pick a staff member. Out is money lent. In is money paid back. Correct a line, then save it."
      className="max-w-5xl"
    >
      <div className="space-y-4">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-[16rem] flex-1 space-y-1.5">
            <Label htmlFor="staff-loan-record-staff">Staff member</Label>
            <Select
              id="staff-loan-record-staff"
              value={staffId}
              onChange={(e) => setStaffId(e.target.value)}
            >
              <option value="">Choose a staff member</option>
              {staffId && !staff.some((row) => String(row.id) === staffId) && (
                <option value={staffId}>{staffName || "Staff"}</option>
              )}
              {staff.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!staffId || saving || exporting}
              onClick={() => void exportRecord()}
            >
              Export PDF
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!staffId || saving || exporting}
              onClick={() => void exportRecord()}
            >
              Print
            </Button>
          </div>
        </div>

        {!staffId ? (
          <p className="text-sm text-muted-foreground">
            Choose a staff member to open their loan record.
          </p>
        ) : (
          <article className="bg-white px-4 py-4 text-[13px] leading-snug text-slate-900">
            <header className="border-b border-slate-300 pb-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">
                Staff loan record
              </p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">{staffName || "Staff"}</h2>
              <p className="mt-1 text-xs text-slate-500">
                Out is money lent. In is money paid back. Outstanding is what {staffName || "this person"} still owes.
              </p>
            </header>

            {loading && loans.length === 0 ? (
              <p className="py-4 text-sm text-slate-500">Loading the loan record…</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[52rem] border-collapse">
                  <thead>
                    <tr className="border-b border-slate-300 text-left text-[11px] uppercase tracking-wide text-slate-500">
                      <th className="px-1 py-2 font-medium">Date</th>
                      <th className="px-1 py-2 font-medium">Movement</th>
                      <th className="px-1 py-2 font-medium">Amount</th>
                      <th className="px-1 py-2 font-medium">Note</th>
                      <th className="px-1 py-2 text-right font-medium">Out</th>
                      <th className="px-1 py-2 text-right font-medium">In</th>
                      <th className="px-1 py-2 text-right font-medium">Balance</th>
                      <th className="px-1 py-2 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-1 py-3 text-sm text-slate-500">
                          No loan lines yet.
                        </td>
                      </tr>
                    ) : (
                      rows.map(({ loan, draft, shown, balance: rowBalance, unsaved }) => (
                        <tr key={loan.id} className="border-b border-slate-200 align-top">
                          <td className="px-1 py-1.5">
                            <input
                              type="date"
                              aria-label={`Date for line ${loan.id}`}
                              className={fieldClass}
                              value={draft.occurred_on}
                              onChange={(e) => patchDraft(loan.id, { occurred_on: e.target.value })}
                            />
                          </td>
                          <td className="px-1 py-1.5">
                            <select
                              aria-label={`Movement for line ${loan.id}`}
                              className={fieldClass}
                              value={draft.direction}
                              onChange={(e) =>
                                patchDraft(loan.id, { direction: e.target.value === "in" ? "in" : "out" })
                              }
                            >
                              <option value="out">Out</option>
                              <option value="in">In</option>
                            </select>
                          </td>
                          <td className="px-1 py-1.5">
                            <input
                              aria-label={`Amount for line ${loan.id}`}
                              inputMode="decimal"
                              className={`${fieldClass} text-right`}
                              value={draft.amount}
                              onChange={(e) => patchDraft(loan.id, { amount: e.target.value })}
                            />
                          </td>
                          <td className="px-1 py-1.5">
                            <input
                              aria-label={`Note for line ${loan.id}`}
                              className={fieldClass}
                              value={draft.notes}
                              maxLength={500}
                              onChange={(e) => patchDraft(loan.id, { notes: e.target.value })}
                            />
                          </td>
                          <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">
                            {draft.direction === "out" ? formatMoney(shown) : "—"}
                          </td>
                          <td className="whitespace-nowrap px-1 py-2 text-right tabular-nums">
                            {draft.direction === "in" ? formatMoney(shown) : "—"}
                          </td>
                          <td className="whitespace-nowrap px-1 py-2 text-right font-medium tabular-nums">
                            {formatMoney(rowBalance)}
                            {unsaved ? <span className="block text-[10px] font-normal text-slate-500">Unsaved</span> : null}
                          </td>
                          <td className="whitespace-nowrap px-1 py-1.5">
                            <div className="flex gap-1">
                              <Button
                                type="button"
                                size="sm"
                                disabled={saving || !unsaved}
                                onClick={() => void saveLine(loan)}
                              >
                                Save
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={saving}
                                onClick={() => void removeLine(loan)}
                              >
                                Remove
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                    <tr className="border-t border-slate-300">
                      <td className="px-1 py-1.5">
                        <input
                          type="date"
                          aria-label="Date for the new line"
                          className={fieldClass}
                          value={addDate}
                          onChange={(e) => setAddDate(e.target.value)}
                        />
                      </td>
                      <td className="px-1 py-1.5">
                        <select
                          aria-label="Movement for the new line"
                          className={fieldClass}
                          value={addDirection}
                          onChange={(e) => setAddDirection(e.target.value === "in" ? "in" : "out")}
                        >
                          <option value="out">Out</option>
                          <option value="in">In</option>
                        </select>
                      </td>
                      <td className="px-1 py-1.5">
                        <input
                          aria-label="Amount for the new line"
                          inputMode="decimal"
                          placeholder="0.00"
                          className={`${fieldClass} text-right`}
                          value={addAmount}
                          onChange={(e) => setAddAmount(e.target.value)}
                        />
                      </td>
                      <td className="px-1 py-1.5">
                        <input
                          aria-label="Note for the new line"
                          placeholder="What this line was for"
                          className={fieldClass}
                          value={addNotes}
                          maxLength={500}
                          onChange={(e) => setAddNotes(e.target.value)}
                        />
                      </td>
                      <td colSpan={3} />
                      <td className="px-1 py-1.5">
                        <Button type="button" size="sm" disabled={saving || !addAmount.trim()} onClick={() => void addLine()}>
                          Add line
                        </Button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            <dl className="mt-4 ml-auto w-full max-w-xs space-y-1 border-t border-slate-300 pt-3">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-slate-600">Lent</dt>
                <dd className="tabular-nums">{formatMoney(lent)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-slate-600">Repaid</dt>
                <dd className="tabular-nums">{formatMoney(repaid)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 border-t border-slate-300 pt-1.5">
                <dt className="font-semibold">Outstanding</dt>
                <dd className="text-base font-semibold tabular-nums">{formatMoney(outstanding)}</dd>
              </div>
            </dl>
          </article>
        )}
      </div>
    </Modal>
  );
}
