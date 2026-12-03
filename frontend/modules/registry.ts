import type { LucideIcon } from "lucide-react";
import {
  Archive,
  Blocks,
  BookOpen,
  Boxes,
  Eraser,
  FileBarChart,
  FileText,
  ClipboardList,
  FolderOpen,
  HardDrive,
  Package,
  Palette,
  Receipt,
  Settings2,
  Shield,
  SlidersHorizontal,
  Upload,
  UserRound,
  ListTodo,
  Users,
  Building2,
  Gem,
  Workflow,
  Zap,
} from "lucide-react";
import { practiceManifest } from "@/modules/practice/manifest";

export type ModuleAccent = "cyan" | "magenta" | "lime" | "violet" | "amber";

export type ModuleNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  accent: ModuleAccent;
  /** Highlight when the path matches this prefix (defaults to href). */
  match?: string;
};

export type AppModuleId = "ledger-flow" | "work-flow" | "cabinet-flow" | "stone-flow" | "settings";

export type AppModule = {
  id: AppModuleId;
  name: string;
  subtitle?: string;
  description: string;
  href: string;
  accent: ModuleAccent;
  icon: LucideIcon;
  items: ModuleNavItem[];
};

export type ModuleManifest = {
  id: string;
  name: string;
  description: string;
  href: string;
  accent: ModuleAccent;
  icon: LucideIcon;
  nav: ModuleNavItem[];
};

/** Enabled bolt-on modules shipped with this build. */
export const ENABLED_MODULES: ModuleManifest[] = [practiceManifest];

export const LEDGER_FLOW: AppModule = {
  id: "ledger-flow",
  name: "Ledger Flow",
  subtitle: "Accounting",
  description: "Statements, transactions, reporting, ledgers, and rules.",
  href: "/ledger",
  accent: "violet",
  icon: BookOpen,
  items: [
    {
      href: "/upload",
      label: "Upload Statement",
      icon: Upload,
      accent: "cyan",
    },
    {
      href: "/pending",
      label: "Transactions",
      icon: ListTodo,
      accent: "magenta",
    },
    {
      href: "/reports",
      label: "Reporting",
      icon: FileBarChart,
      accent: "lime",
    },
    {
      href: "/ledgers",
      label: "Ledgers",
      icon: BookOpen,
      accent: "lime",
    },
    {
      href: "/rules",
      label: "Rules",
      icon: Zap,
      accent: "magenta",
    },
    {
      href: "/settings/wipe",
      label: "Wipe",
      icon: Eraser,
      accent: "amber",
    },
  ],
};

export const SETTINGS: AppModule = {
  id: "settings",
  name: "Settings",
  subtitle: "App",
  description: "Profile, look, modules, and the database on this PC.",
  href: "/settings",
  accent: "magenta",
  icon: Settings2,
  items: [
    {
      href: "/profiles",
      label: "My Profile",
      icon: UserRound,
      accent: "violet",
    },
    {
      href: "/settings/data",
      label: "Database",
      icon: HardDrive,
      accent: "lime",
    },
    {
      href: "/settings/preferences",
      label: "Preferences",
      icon: SlidersHorizontal,
      accent: "amber",
    },
    {
      href: "/settings/modules",
      label: "Modules",
      icon: Blocks,
      accent: "cyan",
    },
    {
      href: "/settings/appearance",
      label: "Appearance",
      icon: Palette,
      accent: "magenta",
    },
  ],
};

export const WORK_FLOW: AppModule = {
  id: "work-flow",
  name: "Work Flow",
  subtitle: "Projects",
  description: "Clients, suppliers, products, quotes, invoices, and project files.",
  href: "/practice",
  accent: "amber",
  icon: Workflow,
  items: [
    {
      href: "/practice/clients",
      label: "Clients",
      icon: Users,
      accent: "amber",
    },
    {
      href: "/practice/suppliers",
      label: "Suppliers",
      icon: Building2,
      accent: "violet",
    },
    {
      href: "/practice/admin",
      label: "Admin",
      icon: Shield,
      accent: "cyan",
      match: "/practice/admin",
    },
    {
      href: "/practice/products",
      label: "Products",
      icon: Package,
      accent: "lime",
    },
    {
      href: "/practice/projects",
      label: "Projects",
      icon: FolderOpen,
      accent: "cyan",
      match: "/practice/projects",
    },
    {
      href: "/practice/quotes",
      label: "Quotes",
      icon: FileText,
      accent: "lime",
    },
    {
      href: "/practice/invoices",
      label: "Invoices",
      icon: Receipt,
      accent: "magenta",
    },
    {
      href: "/practice/reports",
      label: "Reports",
      icon: FileBarChart,
      accent: "lime",
    },
    {
      href: "/practice/configuration",
      label: "Configuration",
      icon: Settings2,
      accent: "violet",
    },
  ],
};

export const CABINET_FLOW: AppModule = {
  id: "cabinet-flow",
  name: "Cabinet Flow",
  subtitle: "Production",
  description: "Production desk. Clients, projects, and products are shared with Work Flow.",
  href: "/cabinet",
  accent: "cyan",
  icon: Archive,
  items: [
    {
      href: "/cabinet/clients",
      label: "Clients",
      icon: Users,
      accent: "cyan",
    },
    {
      href: "/cabinet/jobcards",
      label: "Jobcards",
      icon: ClipboardList,
      accent: "magenta",
    },
    {
      href: "/cabinet/projects",
      label: "Projects",
      icon: FolderOpen,
      accent: "amber",
    },
    {
      href: "/cabinet/cabinets",
      label: "Cabinets",
      icon: Boxes,
      accent: "violet",
    },
    {
      href: "/cabinet/products",
      label: "Products",
      icon: Package,
      accent: "lime",
    },
  ],
};

export const STONE_FLOW: AppModule = {
  id: "stone-flow",
  name: "Stone Flow",
  subtitle: "Stone",
  description: "Stone desk. Clients, projects, and products are shared with Work Flow.",
  href: "/stone",
  accent: "lime",
  icon: Gem,
  items: [
    {
      href: "/stone/clients",
      label: "Clients",
      icon: Users,
      accent: "lime",
    },
    {
      href: "/stone/jobcards",
      label: "Jobcards",
      icon: ClipboardList,
      accent: "amber",
    },
    {
      href: "/stone/projects",
      label: "Projects",
      icon: FolderOpen,
      accent: "magenta",
    },
    {
      href: "/stone/grouped-units",
      label: "Grouped Units",
      icon: Boxes,
      accent: "cyan",
    },
    {
      href: "/stone/products",
      label: "Products",
      icon: Package,
      accent: "violet",
    },
  ],
};

export const APP_MODULES: AppModule[] = [WORK_FLOW, LEDGER_FLOW, CABINET_FLOW, STONE_FLOW, SETTINGS];

/** App-wide settings. Wipe stays on Ledger Flow even though its URL is under /settings. */
export function isSettingsPath(pathname: string): boolean {
  if (pathname === "/profiles" || pathname.startsWith("/profiles/")) return true;
  if (pathname === "/settings/wipe" || pathname.startsWith("/settings/wipe/")) return false;
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

export function isWorkFlowPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/practice" ||
    pathname.startsWith("/practice/")
  );
}

export function isCabinetFlowPath(pathname: string): boolean {
  return pathname === "/cabinet" || pathname.startsWith("/cabinet/");
}

export function isStoneFlowPath(pathname: string): boolean {
  return pathname === "/stone" || pathname.startsWith("/stone/");
}

export function isFlowPath(pathname: string): boolean {
  if (pathname === "/terms" || pathname.startsWith("/terms/")) return false;
  if (isSettingsPath(pathname)) return false;
  if (isWorkFlowPath(pathname)) return false;
  if (isCabinetFlowPath(pathname)) return false;
  if (isStoneFlowPath(pathname)) return false;
  return true;
}

export function moduleForPath(pathname: string): AppModule | null {
  if (isSettingsPath(pathname)) return SETTINGS;
  if (isCabinetFlowPath(pathname)) return CABINET_FLOW;
  if (isStoneFlowPath(pathname)) return STONE_FLOW;
  if (isWorkFlowPath(pathname)) return WORK_FLOW;
  if (isFlowPath(pathname)) return LEDGER_FLOW;
  return null;
}

export function itemIsActive(item: ModuleNavItem, pathname: string): boolean {
  const base = item.match || item.href;
  if (item.href === "/practice/admin") {
    return (
      pathname === "/practice/admin" ||
      pathname.startsWith("/practice/admin/") ||
      pathname === "/practice/staff" ||
      pathname.startsWith("/practice/staff/")
    );
  }
  if (item.href === "/practice/projects" || base === "/practice/projects") {
    return (
      pathname === "/practice/projects" ||
      pathname.startsWith("/practice/projects/") ||
      pathname === "/practice/file" ||
      pathname.startsWith("/practice/file/")
    );
  }
  if (item.href === "/practice/quotes") {
    return pathname.startsWith("/practice/quotes") || pathname.includes("kind=quote");
  }
  if (item.href === "/practice/invoices") {
    return pathname.startsWith("/practice/invoices") || pathname.includes("kind=invoice");
  }
  if (item.href === "/practice/suppliers") {
    return pathname.startsWith("/practice/suppliers") || pathname.includes("kind=rfq");
  }
  if (item.href === "/reports") {
    return pathname === "/reports" || pathname.startsWith("/reports/");
  }
  if (item.href === "/stone/jobcards") {
    return pathname === "/stone/jobcards" || pathname === "/stone/jobcard" || pathname.startsWith("/stone/jobcard/");
  }
  return pathname === base || pathname.startsWith(base + "/");
}

export function moduleNavItems(): ModuleNavItem[] {
  return ENABLED_MODULES.flatMap((m) => m.nav);
}
