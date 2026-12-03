"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** App entry. Work Flow is the home; Ledger Flow lives at /ledger. */
export default function AppEntryPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/practice");
  }, [router]);

  return null;
}
