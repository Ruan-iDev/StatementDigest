"use client";

import Link from "next/link";
import { ArrowLeft, Boxes } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function GroupedUnitsPage() {
  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Link
          href="/stone"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          Stone Flow
        </Link>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[hsl(var(--neon-lime))]">
          Stone Flow · Library
        </p>
        <h1 className="page-title">Grouped Units</h1>
        <p className="page-subtitle max-w-xl">Prebuild items to add onto jobcards.</p>
      </header>

      <Card className="section-panel max-w-xl border-2">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border-2 border-[hsl(var(--neon-lime)/0.55)] bg-[hsl(var(--neon-lime)/0.12)] text-[hsl(var(--neon-lime))]">
              <Boxes className="h-5 w-5" />
            </div>
            <div>
              <CardTitle>Coming soon</CardTitle>
              <CardDescription>The library is not open yet.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          This is where prebuild items will be kept so they can be added onto a jobcard. Nothing is
          stored here yet.
        </CardContent>
      </Card>
    </div>
  );
}
