"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function MobileLinkPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/m");
  }, [router]);
  return null;
}
