"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { cabinetApi } from "@/modules/cabinet/lib/api";
import { DEFAULT_SAW, normalizeSaw, type SawSettings, type TrimInsets } from "@/modules/cabinet/lib/beam-saw";
import { loadSawSettings, rememberSawSettings, sawFromApi } from "@/modules/cabinet/lib/saw-settings";

type OptimizerSave = {
  blade_mm: number;
  trim_length_1_mm: number;
  trim_length_2_mm: number;
  trim_width_1_mm: number;
  trim_width_2_mm: number;
  max_stages: number;
};

export type OptimizerDesk = {
  backHref: string;
  eyebrow: string;
  accentClass: string;
  intro: string;
  bladeHint: string;
  load: () => Promise<SawSettings>;
  save: (body: OptimizerSave) => Promise<SawSettings>;
};

const CABINET_DESK: OptimizerDesk = {
  backHref: "/cabinet/configuration",
  eyebrow: "Cabinet Flow · Optimizer",
  accentClass: "text-[hsl(var(--neon-violet))]",
  intro:
    "These values are used when a timber or counted sheet is drawn. Square Meter products use the blade and trim set in Stone Flow. Whether a part may be turned is set on each Timber and Square Meter product. The priced sheet count stays on the full board, without blade or trim.",
  bladeHint: "The gap the saw leaves between parts. Default 3.2 mm.",
  load: loadSawSettings,
  save: async (body) => {
    const row = await cabinetApi.optimizer.save(body);
    const saved = sawFromApi(row);
    rememberSawSettings(saved);
    return saved;
  },
};

type TrimDraft = Record<keyof TrimInsets, string>;

const TRIM_FIELDS: { key: keyof TrimInsets; id: string; label: string; hint: string }[] = [
  { key: "length1", id: "trim-length-1", label: "Trim length 1 mm", hint: "Inset at the start of the sheet length." },
  { key: "length2", id: "trim-length-2", label: "Trim length 2 mm", hint: "Inset at the other end of the length." },
  { key: "width1", id: "trim-width-1", label: "Trim width 1 mm", hint: "Inset at the start of the sheet width." },
  { key: "width2", id: "trim-width-2", label: "Trim width 2 mm", hint: "Inset at the other end of the width." },
];

function field(value: number): string {
  return String(value);
}

function trimDraft(trim: TrimInsets): TrimDraft {
  return {
    length1: field(trim.length1),
    length2: field(trim.length2),
    width1: field(trim.width1),
    width2: field(trim.width2),
  };
}

export function OptimizerSettingsPage({ desk = CABINET_DESK }: { desk?: OptimizerDesk }) {
  const [blade, setBlade] = useState(field(DEFAULT_SAW.bladeMm));
  const [sides, setSides] = useState<TrimDraft>(trimDraft(DEFAULT_SAW.trim));
  const [maxStages, setMaxStages] = useState<2 | 3>(DEFAULT_SAW.maxStages);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void desk.load()
      .then((row) => {
        if (cancelled) return;
        setBlade(field(row.bladeMm));
        setSides(trimDraft(row.trim));
        setMaxStages(row.maxStages);
        setReady(true);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(reason instanceof Error ? reason.message : "Could not read optimizer settings");
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [desk]);

  function draft(): SawSettings {
    return normalizeSaw({
      bladeMm: Number(blade),
      trim: {
        length1: Number(sides.length1),
        length2: Number(sides.length2),
        width1: Number(sides.width1),
        width2: Number(sides.width2),
      },
      maxStages,
    });
  }

  async function save() {
    const bladeN = Number(blade);
    const values = TRIM_FIELDS.map((item) => sides[item.key]);
    if (blade.trim() === "" || values.some((side) => side.trim() === "")) {
      setError("Enter a blade thickness and all four trim sides.");
      return;
    }
    const nums = values.map(Number);
    if (!Number.isFinite(bladeN) || nums.some((side) => !Number.isFinite(side))) {
      setError("Enter a blade thickness and all four trim sides.");
      return;
    }
    if (bladeN < 0 || bladeN > 30 || nums.some((side) => side < 0 || side > 100)) {
      setError("Blade thickness is 0 to 30 mm. Each trim side is 0 to 100 mm.");
      return;
    }
    const next = draft();
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const savedRow = await desk.save({
        blade_mm: next.bladeMm,
        trim_length_1_mm: next.trim.length1,
        trim_length_2_mm: next.trim.length2,
        trim_width_1_mm: next.trim.width1,
        trim_width_2_mm: next.trim.width2,
        max_stages: next.maxStages,
      });
      setBlade(field(savedRow.bladeMm));
      setSides(trimDraft(savedRow.trim));
      setMaxStages(savedRow.maxStages);
      setSaved(true);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Could not save optimizer settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href={desk.backHref}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Configuration Manager
        </Link>
        <p className={`text-xs font-medium uppercase tracking-[0.2em] ${desk.accentClass}`}>{desk.eyebrow}</p>
        <h1 className="page-title">Optimizer settings</h1>
        <p className="page-subtitle max-w-xl">{desk.intro}</p>
      </header>

      <form
        className="max-w-xl space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="blade">Blade thickness mm</Label>
          <Input
            id="blade"
            type="number"
            min="0"
            max="30"
            step="0.1"
            value={blade}
            disabled={!ready || saving}
            onChange={(event) => {
              setSaved(false);
              setBlade(event.target.value);
            }}
          />
          <p className="text-xs text-muted-foreground">{desk.bladeHint}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {TRIM_FIELDS.map((item) => (
            <div key={item.key} className="space-y-1.5">
              <Label htmlFor={item.id}>{item.label}</Label>
              <Input
                id={item.id}
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={sides[item.key]}
                disabled={!ready || saving}
                onChange={(event) => {
                  setSaved(false);
                  setSides((current) => ({ ...current, [item.key]: event.target.value }));
                }}
              />
              <p className="text-xs text-muted-foreground">{item.hint}</p>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Length 1 and width 1 are the edges the parts start from. A side left at 0 is not trimmed. The usable board is
          the sheet minus length 1 and length 2, and minus width 1 and width 2.
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="stages">Cut stages</Label>
          <Select
            id="stages"
            value={String(maxStages)}
            disabled={!ready || saving}
            onChange={(event) => {
              setSaved(false);
              setMaxStages(event.target.value === "2" ? 2 : 3);
            }}
          >
            <option value="3">3 — rip, crosscut, then reclaim the offcut</option>
            <option value="2">2 — rip, then crosscut only</option>
          </Select>
          <p className="text-xs text-muted-foreground">A beam saw makes through-cuts. Stage 3 is the extra cut on an offcut.</p>
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {saved ? <p className="text-sm text-muted-foreground">Saved. The next optimization drawing uses these values.</p> : null}
        <Button type="submit" disabled={!ready || saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </form>
    </div>
  );
}
