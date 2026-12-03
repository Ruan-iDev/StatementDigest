export type StoneJobLine = {
  id: number;
  product_id: number | null;
  sort_order: number;
  quantity: string | number;
  name: string;
  family: string;
  group_name?: string | null;
  length_mm?: string | number | null;
  width_mm?: string | number | null;
  source_product_id?: number | null;
  detail?: string | null;
  notes?: string | null;
  bundle_path?: { key: string; name: string; collapsed?: boolean }[] | null;
  unit_price: string | number;
  vat_rate: string | number;
  line_ex_vat: string | number;
  vat_amount: string | number;
  line_total: string | number;
};

export type StoneJobLineWrite = {
  product_id: number;
  quantity: number;
  length_mm?: number | null;
  width_mm?: number | null;
  source_product_id?: number | null;
  bundle_path?: { key: string; name: string; collapsed?: boolean }[] | null;
  notes?: string | null;
};

export type StoneJob = {
  id: number;
  number: string;
  party_id: number;
  client_name: string;
  job_reference?: string | null;
  vat_enabled: boolean;
  vat_rate: string | number;
  lines: StoneJobLine[];
  nest_plan?: import("@/modules/cabinet/lib/types").NestPlan | null;
  ex_vat: string | number;
  vat: string | number;
  total: string | number;
  created_at: string;
  updated_at: string;
};
