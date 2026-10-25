import { Suspense } from "react";
import { PracticeCostingSheetPage } from "@/modules/practice/pages/costing-sheet";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Opening costing sheet…</p>}>
      <PracticeCostingSheetPage />
    </Suspense>
  );
}
