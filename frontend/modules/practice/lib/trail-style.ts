import type { EntryType } from "@/modules/practice/lib/types";

/** Same paper-trail labels as the computer project file. */
export const ENTRY_LABEL: Record<EntryType, string> = {
  note: "Note",
  quote: "Quote",
  invoice: "Invoice",
  rfq: "RFQ",
  expense: "Expense",
  payment: "Payment",
  file: "File",
  status: "Status",
  task: "Task",
  meeting: "Meeting",
  wage: "Wages",
  travel: "Travel",
  costing: "Costing",
};

export const ENTRY_TILE: Partial<Record<EntryType, string>> = {
  payment:
    "font-bold border-[hsl(var(--neon-lime)/0.5)] bg-[hsl(var(--neon-lime)/0.22)] text-[hsl(var(--neon-lime))]",
  invoice:
    "font-bold border-[hsl(var(--neon-blue)/0.5)] bg-[hsl(var(--neon-blue)/0.22)] text-[hsl(var(--neon-blue))]",
  quote:
    "font-bold border-[hsl(var(--neon-violet)/0.5)] bg-[hsl(var(--neon-violet)/0.22)] text-[hsl(var(--neon-violet))]",
  expense:
    "font-bold border-[hsl(var(--danger)/0.5)] bg-[hsl(var(--danger)/0.18)] text-[hsl(var(--danger))]",
  wage:
    "font-bold border-[hsl(24_82%_40%/0.55)] bg-[hsl(24_82%_40%/0.18)] text-[hsl(24_82%_36%)] dark:border-[hsl(28_95%_58%/0.5)] dark:bg-[hsl(28_90%_50%/0.22)] dark:text-[hsl(28_95%_62%)]",
  travel:
    "font-bold border-[hsl(var(--neon-cyan)/0.5)] bg-[hsl(var(--neon-cyan)/0.18)] text-[hsl(var(--neon-cyan))]",
  costing:
    "font-bold border-[hsl(48_90%_42%/0.55)] bg-[hsl(48_90%_48%/0.28)] text-[hsl(42_72%_28%)] dark:border-[hsl(48_95%_58%/0.5)] dark:bg-[hsl(48_90%_52%/0.22)] dark:text-[hsl(48_95%_64%)]",
  note:
    "font-bold border-[hsl(48_90%_42%/0.55)] bg-[hsl(48_90%_48%/0.28)] text-[hsl(42_72%_28%)] dark:border-[hsl(48_95%_58%/0.5)] dark:bg-[hsl(48_90%_52%/0.22)] dark:text-[hsl(48_95%_64%)]",
  meeting:
    "font-bold border-[hsl(48_90%_42%/0.55)] bg-[hsl(48_90%_48%/0.28)] text-[hsl(42_72%_28%)] dark:border-[hsl(48_95%_58%/0.5)] dark:bg-[hsl(48_90%_52%/0.22)] dark:text-[hsl(48_95%_64%)]",
};
