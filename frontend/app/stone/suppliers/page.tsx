"use client";

import { PracticePartiesPage } from "@/modules/practice/pages/parties";

export default function Page() {
  return (
    <PracticePartiesPage
      kind="supplier"
      homeHref="/stone"
      moduleLabel="Stone Flow"
      openHref={(id) => `/stone/suppliers/file?id=${id}`}
      blurb="Same suppliers as Work Flow. Add, edit, or archive a card here and it changes on the Work Flow desk at the same time."
    />
  );
}
