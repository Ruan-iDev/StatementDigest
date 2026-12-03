import { Suspense } from "react";
import { StoneClientFilePage } from "@/modules/stone/pages/client-file";

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Opening client…</p>}>
      <StoneClientFilePage />
    </Suspense>
  );
}
