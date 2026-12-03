"use client";

import { OptimizerSettingsPage, type OptimizerDesk } from "@/modules/cabinet/pages/optimizer-settings";
import { loadAreaSawSettings, rememberAreaSawSettings, sawFromApi } from "@/modules/cabinet/lib/saw-settings";
import { stoneApi } from "@/modules/stone/lib/api";

const DESK: OptimizerDesk = {
  backHref: "/stone/configuration",
  eyebrow: "Stone Flow · Optimizer",
  accentClass: "text-[hsl(var(--neon-lime))]",
  intro:
    "These values are used when a Square Meter product is drawn, on Stone Flow and on Cabinet Flow. Whether that part may be turned is set on the product. The price stays the square metres entered. Timber sheets keep the Cabinet Flow blade.",
  bladeHint: "The gap the blade leaves between Square Meter parts. Default 3.2 mm.",
  load: loadAreaSawSettings,
  save: async (body) => {
    const row = await stoneApi.optimizer.save(body);
    const saved = sawFromApi(row);
    rememberAreaSawSettings(saved);
    return saved;
  },
};

export default function StoneOptimizerSettingsPage() {
  return <OptimizerSettingsPage desk={DESK} />;
}
