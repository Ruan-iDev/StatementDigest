"use client";

import { usePathname } from "next/navigation";
import { isAppModuleEnabled, useModuleFlags } from "@/modules/practice/flags-provider";
import { FeatureOffPage } from "@/modules/practice/pages/disabled";
import { moduleForPath } from "@/modules/registry";

export function ModuleGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const { flags, ready } = useModuleFlags();
  const mod = moduleForPath(pathname);
  if (!mod || mod.id === "settings" || !ready) return <>{children}</>;
  if (isAppModuleEnabled(mod.id, flags)) return <>{children}</>;
  return <FeatureOffPage title={mod.name} />;
}
