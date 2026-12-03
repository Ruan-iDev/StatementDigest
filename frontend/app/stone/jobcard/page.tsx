import { Suspense } from "react";
import { StoneJobcardPage } from "@/modules/stone/pages/jobcard";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Opening jobcard…</p>}>
      <StoneJobcardPage />
    </Suspense>
  );
}
