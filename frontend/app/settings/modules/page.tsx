"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useModuleFlags } from "@/modules/practice/flags-provider";
import { CABINET_FLOW, LEDGER_FLOW, STONE_FLOW, WORK_FLOW } from "@/modules/registry";
import type { PracticeFlags } from "@/modules/practice/lib/types";
import type { AppModule } from "@/modules/registry";

const ROWS: { key: keyof PracticeFlags; mod: AppModule }[] = [
  { key: "work_flow_enabled", mod: WORK_FLOW },
  { key: "ledger_flow_enabled", mod: LEDGER_FLOW },
  { key: "cabinet_flow_enabled", mod: CABINET_FLOW },
  { key: "stone_flow_enabled", mod: STONE_FLOW },
];

export default function ModulesSettingsPage() {
  const { flags, ready, setFlag } = useModuleFlags();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href="/settings"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Settings
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-magenta))]">
          Settings · Modules
        </p>
        <h1 className="page-title">Modules</h1>
        <p className="page-subtitle max-w-2xl">
          Show or hide each Flow for this workspace. Quotes, invoices, and projects stay inside
          Work Flow.
        </p>
      </header>

      {!ready && <p className="text-sm text-muted-foreground">Loading module switches…</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="space-y-3">
        {ROWS.map((row) => {
          const Icon = row.mod.icon;
          const on = flags[row.key];
          return (
            <Card key={row.key} className="section-panel neon-violet border-2">
              <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
                <div className="space-y-1">
                  <CardTitle className="flex items-center gap-2">
                    <Icon className="h-4 w-4" />
                    {row.mod.name}
                  </CardTitle>
                  <CardDescription className="max-w-xl">{row.mod.description}</CardDescription>
                </div>
                <ToggleSwitch
                  checked={on}
                  onChange={(next) => {
                    setError(null);
                    void setFlag(row.key, next).catch((e: unknown) =>
                      setError(e instanceof Error ? e.message : "Could not save that switch")
                    );
                  }}
                  disabled={!ready}
                />
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {on
                  ? "On — shown in the sidebar."
                  : "Off — hidden in the sidebar. Existing records stay in the database."}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
