import { Suspense } from "react";
import { StoneProjectFilePage } from "@/modules/stone/pages/project-file";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Opening project…</p>}>
      <StoneProjectFilePage />
    </Suspense>
  );
}
