"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { formatDate, formatMoney } from "@/lib/utils";
import { practiceApi } from "@/modules/practice/lib/api";
import type { StaffLoan } from "@/modules/practice/lib/types";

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

export function StaffLoanModal({
  open,
  staffId,
  staffName,
  onClose,
  onChanged,
}: {
  open: boolean;
  staffId: number | null;
  staffName: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [loans, setLoans] = useState<StaffLoan[]>([]);
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(todayIso());
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !staffId) return;
    let live = true;
    setAmount("");
    setNotes("");
    setOccurredOn(todayIso());
    setError(null);
    setLoading(true);
    practiceApi.staff
      .statement(staffId)
      .then((stmt) => {
        if (live) setLoans(stmt.loans || []);
      })
      .catch((e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : "Could not load staff loans");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [open, staffId]);

  async function addLoan() {
    if (!staffId) return;
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter a staff loan amount greater than zero");
      return;
    }
    setSaving(true);
    try {
      setError(null);
      await practiceApi.staff.createLoan(staffId, {
        amount: value,
        occurred_on: occurredOn || todayIso(),
        notes: notes.trim() || null,
      });
      const stmt = await practiceApi.staff.statement(staffId);
      setLoans(stmt.loans || []);
      setAmount("");
      setNotes("");
      onChanged?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not save this staff loan");
    } finally {
      setSaving(false);
    }
  }

  async function removeLoan(loan: StaffLoan) {
    if (!staffId) return;
    const label = formatMoney(loan.amount);
    const when = loan.occurred_on ? formatDate(loan.occurred_on) : "this date";
    if (!window.confirm(`Remove the ${label} staff loan from ${when}?`)) return;
    setSaving(true);
    try {
      setError(null);
      await practiceApi.staff.deleteLoan(staffId, loan.id);
      const stmt = await practiceApi.staff.statement(staffId);
      setLoans(stmt.loans || []);
      onChanged?.();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not remove this staff loan");
    } finally {
      setSaving(false);
    }
  }

  const total = loans.reduce((sum, row) => sum + moneyNum(row.amount), 0);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={staffName ? `Staff loan · ${staffName}` : "Staff loan"}
      description="Money lent to this person. Each amount is listed in the Staff loan column on their statement. It is not a wage and it does not post to a project."
      className="max-w-lg"
    >
      <div className="space-y-4">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="staff-loan-date">Date</Label>
            <Input
              id="staff-loan-date"
              type="date"
              value={occurredOn}
              onChange={(e) => setOccurredOn(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="staff-loan-amount">Amount</Label>
            <Input
              id="staff-loan-amount"
              type="number"
              step="0.01"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="staff-loan-note">Note</Label>
            <Input
              id="staff-loan-note"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="What the loan was for"
              maxLength={500}
            />
          </div>
        </div>
        <div className="flex justify-end">
          <Button type="button" onClick={() => void addLoan()} disabled={saving || !staffId}>
            Add loan
          </Button>
        </div>
        {loading && loans.length === 0 ? (
          <p className="text-sm text-muted-foreground">Loading staff loans…</p>
        ) : loans.length === 0 ? (
          <p className="text-sm text-muted-foreground">No staff loans yet.</p>
        ) : (
          <ul className="space-y-2 border-t border-border pt-3">
            {loans.map((loan) => (
              <li key={loan.id} className="flex items-start justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <span className="font-medium tabular-nums">{formatMoney(loan.amount)}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {[loan.occurred_on ? formatDate(loan.occurred_on) : "No date", loan.notes]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={saving}
                  onClick={() => void removeLoan(loan)}
                >
                  Remove
                </Button>
              </li>
            ))}
            <li className="flex items-center justify-between gap-3 border-t border-border pt-2 text-sm">
              <span className="text-muted-foreground">Total on statement</span>
              <span className="font-semibold tabular-nums">{formatMoney(total)}</span>
            </li>
          </ul>
        )}
      </div>
    </Modal>
  );
}
