"use client";

import Link from "next/link";
import { ArrowLeft, Contact, FolderOpen } from "lucide-react";
import { HubTile } from "@/components/hub-tile";

export function PracticeAdminPage() {
  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <Link
          href="/practice"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Work Flow
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-cyan))]">
          Work Flow · Admin
        </p>
        <h1 className="page-title">Admin</h1>
        <p className="page-subtitle max-w-2xl">
          Staff and the practice filing cabinet. Keep wage cards here, and keep bank statements, recons,
          shareholder agreements, and the rest of the paperwork in Documents.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <HubTile
          compact
          href="/practice/staff"
          title="Staff"
          description="People you pay on jobs. Wages, loans, and refunds."
          icon={Contact}
          accent="cyan"
        />
        <HubTile
          compact
          href="/practice/admin/documents"
          title="Documents"
          description="Folders inside folders. Label each file, then find, view, or download it."
          icon={FolderOpen}
          accent="amber"
        />
      </div>
    </div>
  );
}
