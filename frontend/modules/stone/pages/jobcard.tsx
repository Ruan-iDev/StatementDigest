"use client";

import { JobcardPage, type JobcardDesk } from "@/modules/cabinet/pages/jobcard";
import type { CabinetJob } from "@/modules/cabinet/lib/types";
import { stoneApi } from "@/modules/stone/lib/api";

const GROUPED_UNITS = {
  label: "Grouped Units",
  hint: "Prebuild items to add onto jobcards.",
  note: "Grouped units are not open yet. Nothing can be added to the jobcard from here.",
};

const STONE_DESK: JobcardDesk = {
  clientsHref: "/stone/clients",
  clientFile: (partyId) => `/stone/clients/file?id=${partyId}`,
  libraryTile: GROUPED_UNITS,
  jobs: {
    get: (id) => stoneApi.jobs.get(id) as Promise<CabinetJob>,
    update: (id, body) => stoneApi.jobs.update(id, body) as Promise<CabinetJob>,
    labourPreview: stoneApi.jobs.labourPreview,
    pricing: stoneApi.jobs.pricing,
    savePlan: stoneApi.jobs.savePlan,
  },
  shopPdf: true,
};

export function StoneJobcardPage() {
  return <JobcardPage desk={STONE_DESK} />;
}
