import { Suspense } from "react";
import { PracticeReportsPage } from "@/modules/practice/pages/reports";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading report…</p>}>
      <PracticeReportsPage />
    </Suspense>
  );
}
