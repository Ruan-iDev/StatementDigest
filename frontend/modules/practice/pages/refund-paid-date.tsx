"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/utils";

let copiedPaidOn = "";
const listeners = new Set<() => void>();

function rememberPaidOn(iso: string) {
  copiedPaidOn = iso;
  listeners.forEach((notify) => notify());
}

function useCopiedPaidOn(): string {
  const [value, setValue] = useState(copiedPaidOn);
  useEffect(() => {
    const notify = () => setValue(copiedPaidOn);
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  }, []);
  return value;
}

function parsePaidOn(raw: string): string | null {
  const text = raw.trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const candidate = `${iso[1]}-${iso[2]}-${iso[3]}`;
    return validIso(candidate) ? candidate : null;
  }
  const dmy = text.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})/);
  if (dmy) {
    const candidate = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    return validIso(candidate) ? candidate : null;
  }
  return null;
}

function validIso(iso: string): boolean {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const probe = new Date(`${iso}T00:00:00`);
  return (
    !Number.isNaN(probe.getTime()) &&
    probe.getFullYear() === Number(match[1]) &&
    probe.getMonth() + 1 === Number(match[2]) &&
    probe.getDate() === Number(match[3])
  );
}

export function CopiedRefundDateNote() {
  const copied = useCopiedPaidOn();
  if (!copied) {
    return (
      <p className="text-[11px] text-muted-foreground">
        Set one paid date, then Copy it and Paste it on the other lines. Ctrl+C and Ctrl+V work in
        the date field as well.
      </p>
    );
  }
  return (
    <p className="text-[11px] text-muted-foreground">
      Copied paid date <span className="font-medium text-foreground">{formatDate(copied)}</span>.
      Paste it on the next lines.
    </p>
  );
}

export function RefundPaidDate({
  value,
  disabled,
  label,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  label: string;
  onChange: (next: string) => void;
}) {
  const copied = useCopiedPaidOn();
  const iso = validIso(value.slice(0, 10)) ? value.slice(0, 10) : "";

  function copy() {
    if (!iso) return;
    rememberPaidOn(iso);
    void navigator.clipboard?.writeText(iso).catch(() => {});
  }

  async function pasteFromClipboard(): Promise<string> {
    try {
      const text = await navigator.clipboard?.readText();
      const parsed = text ? parsePaidOn(text) : null;
      if (parsed) return parsed;
    } catch {
      /* The in-app copy still applies when the browser clipboard is blocked. */
    }
    return copiedPaidOn;
  }

  async function paste() {
    const next = await pasteFromClipboard();
    if (!validIso(next)) return;
    rememberPaidOn(next);
    onChange(next);
  }

  return (
    <div>
      <Label className="text-[11px] text-muted-foreground">Paid on</Label>
      <div className="mt-1 flex items-center gap-1">
        <Input
          type="date"
          className="h-9 w-auto min-w-0 flex-1"
          value={value}
          disabled={disabled}
          aria-label={label}
          onChange={(e) => onChange(e.target.value)}
          onCopy={(e) => {
            if (!iso) return;
            e.clipboardData.setData("text/plain", iso);
            e.preventDefault();
            rememberPaidOn(iso);
          }}
          onPaste={(e) => {
            const parsed = parsePaidOn(e.clipboardData.getData("text/plain"));
            if (!parsed) return;
            e.preventDefault();
            rememberPaidOn(parsed);
            onChange(parsed);
          }}
          onKeyDown={(e) => {
            if (!(e.ctrlKey || e.metaKey)) return;
            const key = e.key.toLowerCase();
            if (key === "c") {
              e.preventDefault();
              copy();
            }
            if (key === "v") {
              e.preventDefault();
              void paste();
            }
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-9 px-2"
          disabled={disabled || !iso}
          onClick={copy}
        >
          Copy
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-9 px-2"
          disabled={disabled || !copied}
          onClick={() => void paste()}
        >
          Paste
        </Button>
      </div>
    </div>
  );
}
