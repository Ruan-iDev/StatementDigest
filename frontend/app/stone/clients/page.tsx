"use client";

import { PracticePartiesPage } from "@/modules/practice/pages/parties";

export default function Page() {
  return (
    <PracticePartiesPage
      kind="client"
      homeHref="/stone"
      moduleLabel="Stone Flow"
      hideCommerce
      openHref={(id) => `/stone/clients/file?id=${id}`}
      blurb="Same clients as Work Flow. Open a card for the stone job library. Quotes and invoices stay on the Work Flow desk."
    />
  );
}
