"use client";

import { HubTile } from "@/components/hub-tile";
import { useProfileOptional } from "@/components/profile-provider";
import { SETTINGS } from "@/modules/registry";

const BLURB: Record<string, string> = {
  "/profiles": "Personal details and switch workspaces (never mixed).",
  "/settings/data": "Keep the books on this PC, or link a Supabase account. Backup and restore when you move devices.",
  "/settings/preferences": "Financial year start and default currency — local only.",
  "/settings/modules": "Show or hide Ledger Flow, Work Flow, Cabinet Flow, and Stone Flow for this workspace.",
  "/settings/appearance": "Theme pack and light / dark. The whole app follows your choice.",
};

export default function SettingsPage() {
  const active = useProfileOptional()?.active;

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-magenta))]">
          Module · Settings
        </p>
        <h1 className="page-title">Settings</h1>
        <p className="page-subtitle max-w-xl">
          Profile, look, modules, and the database on this PC. These apply to every module.
          {active ? (
            <>
              {" "}
              Active workspace: <strong>{active.name}</strong>.
            </>
          ) : null}
        </p>
      </header>

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {SETTINGS.items.map((item) => (
          <HubTile
            key={item.href}
            href={item.href}
            title={item.label}
            description={BLURB[item.href] ?? item.label}
            icon={item.icon}
            accent={item.accent}
          />
        ))}
      </div>
    </div>
  );
}
