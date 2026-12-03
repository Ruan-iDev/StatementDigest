import { apiRequest } from "@/lib/api";
import type { CabinetJobLine, CabinetJobLineWrite, NestPlan, PricingResult } from "@/modules/cabinet/lib/types";
import type { StoneJob } from "@/modules/stone/lib/types";

export const stoneApi = {
  jobs: {
    list: (opts?: { partyId?: number }) => {
      const q = new URLSearchParams();
      if (opts?.partyId) q.set("party_id", String(opts.partyId));
      const suffix = q.toString() ? `?${q}` : "";
      return apiRequest<StoneJob[]>(`/stone/jobs${suffix}`);
    },
    get: (id: number) => apiRequest<StoneJob>(`/stone/jobs/${id}`),
    create: (partyId: number) =>
      apiRequest<StoneJob>("/stone/jobs", {
        method: "POST",
        body: JSON.stringify({ party_id: partyId }),
      }),
    update: (
      id: number,
      body: {
        party_id?: number;
        job_reference?: string | null;
        lines?: CabinetJobLineWrite[];
        arrange?: boolean;
      },
    ) =>
      apiRequest<StoneJob>(`/stone/jobs/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    labourPreview: (lines: CabinetJobLineWrite[]) =>
      apiRequest<CabinetJobLine[]>("/stone/jobs/labour-preview", {
        method: "POST",
        body: JSON.stringify({ lines }),
      }),
    pricing: (
      lines: Array<
        CabinetJobLineWrite & {
          detail?: string | null;
          name?: string | null;
          family?: string | null;
          unit_price?: number | null;
        }
      >,
    ) =>
      apiRequest<PricingResult>("/stone/jobs/pricing", {
        method: "POST",
        body: JSON.stringify({ lines }),
      }),
    savePlan: (id: number, plan: NestPlan) =>
      apiRequest<NestPlan>(`/stone/jobs/${id}/nest-plan`, {
        method: "PUT",
        body: JSON.stringify(plan),
      }),
    duplicate: (id: number) => apiRequest<StoneJob>(`/stone/jobs/${id}/duplicate`, { method: "POST" }),
    remove: (id: number) => apiRequest<void>(`/stone/jobs/${id}`, { method: "DELETE" }),
  },
  optimizer: {
    get: () =>
      apiRequest<{
        blade_mm: string | number;
        trim_length_1_mm: string | number;
        trim_length_2_mm: string | number;
        trim_width_1_mm: string | number;
        trim_width_2_mm: string | number;
        max_stages: number;
      }>("/stone/optimizer-settings"),
    save: (body: {
      blade_mm: number;
      trim_length_1_mm: number;
      trim_length_2_mm: number;
      trim_width_1_mm: number;
      trim_width_2_mm: number;
      max_stages: number;
    }) =>
      apiRequest<{
        blade_mm: string | number;
        trim_length_1_mm: string | number;
        trim_length_2_mm: string | number;
        trim_width_1_mm: string | number;
        trim_width_2_mm: string | number;
        max_stages: number;
      }>("/stone/optimizer-settings", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
  },
};
