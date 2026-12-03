export type BundleNode = {
  key: string;
  name: string;
  collapsed?: boolean;
};

export type CabinetJobLine = {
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
  bundle_path?: BundleNode[] | null;
  unit_price: string | number;
  vat_rate: string | number;
  line_ex_vat: string | number;
  vat_amount: string | number;
  line_total: string | number;
};

export type NestEdgeMark = {
  symbol: string;
  note: string;
};

export type NestCutout = {
  shape: "rectangle" | "square" | "circle";
  /** Block size along the part length. A square stores the side here. */
  length?: number;
  /** Block size along the part width. A square stores the side here too. */
  width?: number;
  /** From Width A. A circle uses this as the center along the length. */
  x: number;
  /** From Length A. A circle uses this as the center along the width. */
  y: number;
  radius?: number;
};

export type NestPanelPlan = {
  x?: number | null;
  y?: number | null;
  rotation?: number | null;
  edges?: Partial<Record<string, NestEdgeMark>>;
  cutouts?: NestCutout[];
};

export type NestPlan = {
  panels: Record<string, NestPanelPlan>;
};

export type CabinetJob = {
  id: number;
  number: string;
  party_id: number;
  client_name: string;
  project_id?: number | null;
  job_reference?: string | null;
  vat_enabled: boolean;
  vat_rate: string | number;
  lines: CabinetJobLine[];
  nest_plan?: NestPlan | null;
  ex_vat: string | number;
  vat: string | number;
  total: string | number;
  created_at: string;
  updated_at: string;
};

export type PricingPiece = {
  quantity: string | number;
  length_mm: string | number;
  width_mm: string | number;
};

export type PricingRow = {
  product_id: number | null;
  name: string;
  family: string;
  detail: string;
  quantity: string | number;
  unit_label: string;
  unit_price: string | number;
  line_ex_vat: string | number;
  vat_amount: string | number;
  line_total: string | number;
  pieces?: PricingPiece[];
};

export type PricingResult = {
  rows: PricingRow[];
  ex_vat: string | number;
  vat: string | number;
  total: string | number;
};

export type CabinetJobLineWrite = {
  product_id: number;
  quantity: number;
  length_mm?: number | null;
  width_mm?: number | null;
  source_product_id?: number | null;
  bundle_path?: BundleNode[] | null;
  notes?: string | null;
};
