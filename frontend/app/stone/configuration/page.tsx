"use client";

import { ConfigurationManagerPage, type ConfigurationDesk } from "@/modules/cabinet/pages/configuration";

const DESK: ConfigurationDesk = {
  homeHref: "/stone",
  homeLabel: "Stone Flow",
  eyebrow: "Stone Flow · Configuration",
  accentClass: "text-[hsl(var(--neon-lime))]",
  intro: "Settings for Square Meter cuts. Clients, products, and money stay where they are.",
  optimizerHref: "/stone/configuration/optimizer",
  tileHint: "Blade thickness, trim on each side, and cut stages for Square Meter products.",
  linkClass: "hover:border-[hsl(var(--neon-lime)/0.5)]",
  iconClass: "border-[hsl(var(--neon-lime)/0.55)] bg-[hsl(var(--neon-lime)/0.12)] text-[hsl(var(--neon-lime))]",
};

export default function StoneConfigurationPage() {
  return <ConfigurationManagerPage desk={DESK} />;
}
