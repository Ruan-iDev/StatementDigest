import { apiRequest, fetchAuthenticatedBlob, getAuthToken, getStoredProfileId, mobileDeviceHeader } from "@/lib/api";
import type {
  DocumentKind,
  DocumentPrepare,
  DocumentSummary,
  DocumentPreview,
  DocumentWrite,
  PartyKind,
  PartyWrite,
  PracticeBranding,
  PracticeDocument,
  PracticeIssuer,
  PracticeEntry,
  CostingSheet,
  PracticeExpense,
  PracticeLedger,
  PracticeFlags,
  PracticeParty,
  PracticeProject,
  PracticeProjectDetail,
  PracticeProjectGroup,
  PracticeStaff,
  PracticeStatus,
  AdminCabinet,
  AdminDocument,
  AdminFolder,
  AdminSearch,
  PracticeProduct,
  PracticeTemplate,
  PracticeTravel,
  PracticeWage,
  ProjectBudget,
  ProjectSummary,
  ProjectRawCost,
  ProjectStatement,
  ProjectWrite,
  StaffHrNote,
  StaffHrNoteWrite,
  StaffLoan,
  StaffLoanWrite,
  StaffRefund,
  StaffStatement,
  StaffWrite,
  ProductFamily,
  ProductWrite,
  ClientStatement,
  SupplierStatement,
  WorkflowOverview,
  WorkflowPlDetail,
  WorkflowReport,
} from "./types";

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "http://127.0.0.1:8470/api";

async function practicePdf(path: string, fallback: string): Promise<Blob> {
  const token = getAuthToken();
  const profileId = getStoredProfileId();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {
      /* ignore */
    }
    throw new Error(typeof detail === "string" ? detail : fallback);
  }
  return res.blob();
}

export const practiceApi = {
  status: () => apiRequest<PracticeStatus>("/practice/status"),
  overview: (fyStartYear?: number) => {
    const q = new URLSearchParams();
    if (fyStartYear != null) q.set("fy_start_year", String(fyStartYear));
    const suffix = q.toString() ? `?${q}` : "";
    return apiRequest<WorkflowOverview>(`/practice/overview${suffix}`);
  },
  reports: (fyStartYear?: number, calendarYear?: number) => {
    const q = new URLSearchParams();
    if (fyStartYear != null) q.set("fy_start_year", String(fyStartYear));
    if (calendarYear != null) q.set("calendar_year", String(calendarYear));
    const suffix = q.toString() ? `?${q}` : "";
    return apiRequest<WorkflowReport>(`/practice/reports${suffix}`);
  },
  reportsPlDetail: (opts: {
    fyStartYear?: number;
    ledgerId?: number | null;
    unassigned?: boolean;
    ledgerType: "income" | "expense";
    month: string;
  }) => {
    const q = new URLSearchParams();
    if (opts.fyStartYear != null) q.set("fy_start_year", String(opts.fyStartYear));
    if (opts.unassigned) q.set("unassigned", "true");
    else if (opts.ledgerId != null) q.set("ledger_id", String(opts.ledgerId));
    q.set("ledger_type", opts.ledgerType);
    q.set("month", opts.month);
    return apiRequest<WorkflowPlDetail>(`/practice/reports/pl-detail?${q}`);
  },
  reportsSupplierDetail: (opts: {
    fyStartYear?: number;
    vendor?: string;
    blank?: boolean;
    allVendors?: boolean;
    month: string;
  }) => {
    const q = new URLSearchParams();
    if (opts.fyStartYear != null) q.set("fy_start_year", String(opts.fyStartYear));
    if (opts.allVendors) q.set("all_vendors", "true");
    else if (opts.blank) q.set("blank", "true");
    else if (opts.vendor) q.set("vendor", opts.vendor);
    q.set("month", opts.month);
    return apiRequest<WorkflowPlDetail>(`/practice/reports/supplier-detail?${q}`);
  },
  reportsProjectDetail: (opts: {
    calendarYear?: number;
    ledgerId?: number | null;
    unassigned?: boolean;
    allLedgers?: boolean;
    ledgerType: "income" | "expense";
    project: string;
  }) => {
    const q = new URLSearchParams();
    if (opts.calendarYear != null) q.set("calendar_year", String(opts.calendarYear));
    if (opts.allLedgers) q.set("all_ledgers", "true");
    else if (opts.unassigned) q.set("unassigned", "true");
    else if (opts.ledgerId != null) q.set("ledger_id", String(opts.ledgerId));
    q.set("ledger_type", opts.ledgerType);
    q.set("project", opts.project);
    return apiRequest<WorkflowPlDetail>(`/practice/reports/project-detail?${q}`);
  },
  reportsPdf: async (view: string, fyStartYear?: number, calendarYear?: number): Promise<Blob> => {
    const token = getAuthToken();
    const profileId = getStoredProfileId();
    const q = new URLSearchParams();
    q.set("view", view);
    if (fyStartYear != null) q.set("fy_start_year", String(fyStartYear));
    if (calendarYear != null) q.set("calendar_year", String(calendarYear));
    const res = await fetch(`${API_BASE}/practice/reports/pdf?${q}`, {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
        ...mobileDeviceHeader(),
      },
      cache: "no-store",
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const body = await res.json();
        detail = body.detail || detail;
      } catch {
        /* ignore */
      }
      throw new Error(typeof detail === "string" ? detail : "Could not export the report");
    }
    return res.blob();
  },
  ledgers: {
    list: (type?: "income" | "expense", includeArchived = false) => {
      const q = new URLSearchParams();
      if (type) q.set("type", type);
      if (includeArchived) q.set("include_archived", "true");
      const suffix = q.toString() ? `?${q}` : "";
      return apiRequest<PracticeLedger[]>(`/practice/ledgers${suffix}`);
    },
    create: (body: { name: string; type: "income" | "expense" }) =>
      apiRequest<PracticeLedger>("/practice/ledgers", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: { name?: string; type?: "income" | "expense"; is_archived?: boolean }) =>
      apiRequest<PracticeLedger>(`/practice/ledgers/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  flags: {
    get: () => apiRequest<PracticeFlags>("/practice/flags"),
    update: (body: Partial<PracticeFlags>) =>
      apiRequest<PracticeFlags>("/practice/flags", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  parties: {
    get: (id: number) => apiRequest<PracticeParty>(`/practice/parties/${id}`),
    list: (kind?: PartyKind, includeArchived = false, search?: string, limit = 50) => {
      const q = new URLSearchParams();
      if (kind) q.set("kind", kind);
      if (includeArchived) q.set("include_archived", "true");
      if (search?.trim()) q.set("q", search.trim());
      q.set("limit", String(limit));
      const suffix = q.toString() ? `?${q}` : "";
      return apiRequest<PracticeParty[]>(`/practice/parties${suffix}`);
    },
    create: (kind: PartyKind, body: PartyWrite) =>
      apiRequest<PracticeParty>("/practice/parties", {
        method: "POST",
        body: JSON.stringify({ kind, ...body }),
      }),
    update: (id: number, body: Partial<PartyWrite> & { is_archived?: boolean }) =>
      apiRequest<PracticeParty>(`/practice/parties/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    uploadLogo: (id: number, file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return apiRequest<PracticeParty>(`/practice/parties/${id}/logo`, { method: "POST", body: fd });
    },
    deleteLogo: (id: number) =>
      apiRequest<PracticeParty>(`/practice/parties/${id}/logo`, { method: "DELETE" }),
    logoObjectUrl: async (id: number): Promise<string | null> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const res = await fetch(`${API_BASE}/practice/parties/${id}/logo`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
        },
        cache: "no-store",
      });
      if (!res.ok) return null;
      return URL.createObjectURL(await res.blob());
    },
    statement: (id: number) =>
      apiRequest<SupplierStatement>(`/practice/parties/${id}/statement`),
    accountStatement: (id: number) =>
      apiRequest<ClientStatement>(`/practice/parties/${id}/account-statement`),
    statementPdf: async (id: number): Promise<Blob> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const res = await fetch(`${API_BASE}/practice/parties/${id}/statement/pdf`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
        },
        cache: "no-store",
      });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          const j = await res.json();
          detail = j.detail || detail;
        } catch {
          /* ignore */
        }
        throw new Error(typeof detail === "string" ? detail : "Could not build statement PDF");
      }
      return res.blob();
    },
  },
  staff: {
    list: (includeArchived = false, search?: string, limit = 200) => {
      const q = new URLSearchParams();
      if (includeArchived) q.set("include_archived", "true");
      if (search?.trim()) q.set("q", search.trim());
      q.set("limit", String(limit));
      return apiRequest<PracticeStaff[]>(`/practice/staff?${q}`);
    },
    get: (id: number) => apiRequest<PracticeStaff>(`/practice/staff/${id}`),
    create: (body: StaffWrite) =>
      apiRequest<PracticeStaff>("/practice/staff", { method: "POST", body: JSON.stringify(body) }),
    update: (id: number, body: Partial<StaffWrite>) =>
      apiRequest<PracticeStaff>(`/practice/staff/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    statement: (id: number) => apiRequest<StaffStatement>(`/practice/staff/${id}/statement`),
    statementPdf: async (id: number): Promise<Blob> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const res = await fetch(`${API_BASE}/practice/staff/${id}/statement/pdf`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
        },
        cache: "no-store",
      });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          const body = await res.json();
          detail = body.detail || detail;
        } catch {
          /* ignore */
        }
        throw new Error(typeof detail === "string" ? detail : "Could not build the staff statement PDF");
      }
      return res.blob();
    },
    createLoan: (id: number, body: StaffLoanWrite) =>
      apiRequest<StaffLoan>(`/practice/staff/${id}/loans`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateLoan: (id: number, loanId: number, body: StaffLoanWrite) =>
      apiRequest<StaffLoan>(`/practice/staff/${id}/loans/${loanId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteLoan: (id: number, loanId: number) =>
      apiRequest<void>(`/practice/staff/${id}/loans/${loanId}`, { method: "DELETE" }),
    refundsPdf: (id: number) =>
      practicePdf(`/practice/staff/${id}/refunds/pdf`, "Could not build the staff refunds PDF"),
    wagesPdf: (id: number) =>
      practicePdf(`/practice/staff/${id}/wages/pdf`, "Could not build the staff wages PDF"),
    loansPdf: async (id: number): Promise<Blob> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const res = await fetch(`${API_BASE}/practice/staff/${id}/loans/pdf`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
        },
        cache: "no-store",
      });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          const body = await res.json();
          detail = body.detail || detail;
        } catch {
          /* ignore */
        }
        throw new Error(typeof detail === "string" ? detail : "Could not build the staff loan PDF");
      }
      return res.blob();
    },
    refunds: () => apiRequest<StaffRefund[]>("/practice/staff/refunds"),
    hrNotes: (id: number, category?: string) => {
      const q = new URLSearchParams();
      if (category) q.set("category", category);
      const suffix = q.toString() ? `?${q}` : "";
      return apiRequest<StaffHrNote[]>(`/practice/staff/${id}/hr-notes${suffix}`);
    },
    createHrNote: (id: number, body: StaffHrNoteWrite) =>
      apiRequest<StaffHrNote>(`/practice/staff/${id}/hr-notes`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateHrNote: (id: number, noteId: number, body: StaffHrNoteWrite) =>
      apiRequest<StaffHrNote>(`/practice/staff/${id}/hr-notes/${noteId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteHrNote: (id: number, noteId: number) =>
      apiRequest<void>(`/practice/staff/${id}/hr-notes/${noteId}`, { method: "DELETE" }),
    uploadPhoto: (id: number, file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return apiRequest<PracticeStaff>(`/practice/staff/${id}/photo`, { method: "POST", body: fd });
    },
    photoObjectUrl: async (id: number): Promise<string | null> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const res = await fetch(`${API_BASE}/practice/staff/${id}/photo`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
        },
        cache: "no-store",
      });
      if (!res.ok) return null;
      return URL.createObjectURL(await res.blob());
    },
  },
  products: {
    list: (includeArchived = false, search?: string, limit = 200, family?: string) => {
      const q = new URLSearchParams();
      if (includeArchived) q.set("include_archived", "true");
      if (search?.trim()) q.set("q", search.trim());
      if (family) q.set("family", family);
      q.set("limit", String(limit));
      return apiRequest<PracticeProduct[]>(`/practice/products?${q}`);
    },
    categories: (family?: string) => {
      const q = new URLSearchParams();
      if (family) q.set("family", family);
      const suffix = q.toString() ? `?${q}` : "";
      return apiRequest<string[]>(`/practice/products/categories${suffix}`);
    },
    markupDefaults: () =>
      apiRequest<Record<ProductFamily, string | number | null>>("/practice/products/markup-defaults"),
    saveMarkupDefault: (family: ProductFamily, markupPercent: string | null) =>
      apiRequest<Record<ProductFamily, string | number | null>>("/practice/products/markup-defaults", {
        method: "PUT",
        body: JSON.stringify({ family, markup_percent: markupPercent }),
      }),
    get: (id: number) => apiRequest<PracticeProduct>(`/practice/products/${id}`),
    create: (body: ProductWrite) =>
      apiRequest<PracticeProduct>("/practice/products", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Partial<ProductWrite>) =>
      apiRequest<PracticeProduct>(`/practice/products/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    uploadImage: (id: number, file: Blob) => {
      const fd = new FormData();
      fd.append("file", file, "board.jpg");
      return apiRequest<PracticeProduct>(`/practice/products/${id}/image`, { method: "POST", body: fd });
    },
    clearImage: (id: number) => apiRequest<PracticeProduct>(`/practice/products/${id}/image`, { method: "DELETE" }),
    imageDataUrl: async (id: number): Promise<string | null> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const res = await fetch(`${API_BASE}/practice/products/${id}/image`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
        },
        cache: "no-store",
      });
      if (!res.ok) return null;
      const blob = await res.blob();
      return await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    },
  },
  wages: {
    list: (opts?: { projectId?: number; staffId?: number }) => {
      const q = new URLSearchParams();
      if (opts?.projectId) q.set("project_id", String(opts.projectId));
      if (opts?.staffId) q.set("staff_id", String(opts.staffId));
      const suffix = q.toString() ? `?${q}` : "";
      return apiRequest<PracticeWage[]>(`/practice/wages${suffix}`);
    },
    create: (body: {
      project_id: number;
      staff_id: number;
      amount?: number | string | null;
      days?: number | string | null;
      kind?: "wage" | "commission" | "absence";
      override_reason?: string | null;
      ledger_id?: number | null;
      occurred_on?: string | null;
      notes?: string | null;
      deductions?: { description: string; amount: number | string }[];
      additions?: { description: string; amount: number | string }[];
      is_refund?: boolean;
      refund_staff_id?: number | null;
    }) => apiRequest<PracticeWage>("/practice/wages", { method: "POST", body: JSON.stringify(body) }),
    update: (
      id: number,
      body: {
        staff_id?: number;
        amount?: number | string | null;
        days?: number | string | null;
        kind?: "wage" | "commission" | "absence";
        override_reason?: string | null;
        ledger_id?: number | null;
        occurred_on?: string | null;
        notes?: string | null;
        deductions?: { description: string; amount: number | string }[];
        additions?: { description: string; amount: number | string }[];
        is_refund?: boolean;
        refund_staff_id?: number | null;
        refund_paid?: boolean;
        refund_paid_on?: string | null;
      }
    ) =>
      apiRequest<PracticeWage>(`/practice/wages/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  projects: {
    list: (includeArchived = false, clientId?: number) => {
      const q = new URLSearchParams();
      if (includeArchived) q.set("include_archived", "true");
      if (clientId) q.set("client_id", String(clientId));
      const suffix = q.toString() ? `?${q}` : "";
      return apiRequest<PracticeProject[]>(`/practice/projects${suffix}`);
    },
    summary: () => apiRequest<ProjectSummary[]>("/practice/projects/summary"),
    get: (id: number) => apiRequest<PracticeProjectDetail>(`/practice/projects/${id}`),
    create: (body: ProjectWrite) =>
      apiRequest<PracticeProjectDetail>("/practice/projects", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      id: number,
      body: Partial<ProjectWrite> & { is_archived?: boolean; group_id?: number | null }
    ) =>
      apiRequest<PracticeProjectDetail>(`/practice/projects/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    merge: (keepId: number, mergeIds: number[]) =>
      apiRequest<PracticeProject>("/practice/projects/merge", {
        method: "POST",
        body: JSON.stringify({ keep_id: keepId, merge_ids: mergeIds }),
      }),
    addEntry: (
      id: number,
      body: {
        entry_type?: "note" | "task" | "payment" | "meeting";
        title: string;
        body?: string;
        amount?: number | string;
        document_id?: number | null;
        document_ids?: number[] | null;
        ledger_id?: number | null;
        occurred_on?: string | null;
        occurred_time?: string | null;
      }
    ) =>
      apiRequest<PracticeEntry>(`/practice/projects/${id}/entries`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateEntry: (
      id: number,
      entryId: number,
      body: {
        title?: string;
        body?: string | null;
        amount?: number | string | null;
        document_id?: number | null;
        document_ids?: number[] | null;
        ledger_id?: number | null;
        occurred_on?: string | null;
        occurred_time?: string | null;
      }
    ) =>
      apiRequest<PracticeEntry>(`/practice/projects/${id}/entries/${entryId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteEntry: (id: number, entryId: number) =>
      apiRequest<void>(`/practice/projects/${id}/entries/${entryId}`, { method: "DELETE" }),
    delinkEntry: (id: number, entryId: number) =>
      apiRequest<void>(`/practice/projects/${id}/entries/${entryId}/delink`, { method: "POST" }),
    statement: (id: number) => apiRequest<ProjectStatement>(`/practice/projects/${id}/statement`),
    budget: (id: number) => apiRequest<ProjectBudget>(`/practice/projects/${id}/budget`),
    saveBudget: (
      id: number,
      body: {
        lines: {
          description: string;
          quantity: number;
          value: number;
          group_label?: string | null;
          is_heading?: boolean;
          section?: "cost" | "income";
        }[];
        income_source: "quotes" | "manual" | "lines";
        quoted_amount: number | null;
      }
    ) =>
      apiRequest<ProjectBudget>(`/practice/projects/${id}/budget`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    rawCost: (id: number) => apiRequest<ProjectRawCost>(`/practice/projects/${id}/raw-cost`),
    saveRawCost: (
      id: number,
      body: {
        lines: {
          description: string;
          supplier_cost: number;
          quantity: number;
          markup_percent: number;
          group_label?: string | null;
          is_heading?: boolean;
          section?: "materials" | "share";
        }[];
      }
    ) =>
      apiRequest<ProjectRawCost>(`/practice/projects/${id}/raw-cost`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    createCosting: (id: number, body?: { title?: string; occurred_on?: string }) =>
      apiRequest<CostingSheet>(`/practice/projects/${id}/costing`, {
        method: "POST",
        body: JSON.stringify(body ?? {}),
      }),
  },
  projectGroups: {
    list: () => apiRequest<PracticeProjectGroup[]>("/practice/project-groups"),
    create: (name: string) =>
      apiRequest<PracticeProjectGroup>("/practice/project-groups", {
        method: "POST",
        body: JSON.stringify({ name }),
      }),
    update: (id: number, name: string) =>
      apiRequest<PracticeProjectGroup>(`/practice/project-groups/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
      }),
    remove: (id: number) => apiRequest<void>(`/practice/project-groups/${id}`, { method: "DELETE" }),
  },
  costing: {
    get: (id: number) => apiRequest<CostingSheet>(`/practice/costing/${id}`),
    update: (
      id: number,
      body: {
        title?: string;
        notes?: string | null;
        occurred_on?: string | null;
        lines?: {
          line_type: string;
          description: string;
          quantity: number;
          rate: number;
          markup_percent: number;
          auto_group?: boolean;
          rate_mode?: "custom" | "project" | null;
          group_label?: string | null;
          job_id?: number | null;
          job_number?: string | null;
        }[];
      }
    ) =>
      apiRequest<CostingSheet>(`/practice/costing/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    addJobcard: (id: number, jobId: number) =>
      apiRequest<CostingSheet>(`/practice/costing/${id}/jobcards`, {
        method: "POST",
        body: JSON.stringify({ job_id: jobId }),
      }),
    remove: (id: number) => apiRequest<void>(`/practice/costing/${id}`, { method: "DELETE" }),
    pdf: async (id: number): Promise<Blob> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const res = await fetch(`${API_BASE}/practice/costing/${id}/pdf`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
          ...mobileDeviceHeader(),
        },
        cache: "no-store",
      });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          const j = await res.json();
          detail = j.detail || detail;
        } catch {
          /* ignore */
        }
        throw new Error(typeof detail === "string" ? detail : "Could not build the costing sheet");
      }
      return res.blob();
    },
  },
  documents: {
    list: (kind?: DocumentKind, projectId?: number, partyId?: number) => {
      const q = new URLSearchParams();
      if (kind) q.set("kind", kind);
      if (projectId) q.set("project_id", String(projectId));
      if (partyId) q.set("party_id", String(partyId));
      const suffix = q.toString() ? `?${q}` : "";
      return apiRequest<PracticeDocument[]>(`/practice/documents${suffix}`);
    },
    summary: (kind: DocumentKind) =>
      apiRequest<DocumentSummary[]>(`/practice/documents/summary?kind=${kind}`),
    prepare: (kind: DocumentKind, opts?: { partyId?: number; projectId?: number }) => {
      const q = new URLSearchParams({ kind });
      if (opts?.partyId) q.set("party_id", String(opts.partyId));
      if (opts?.projectId) q.set("project_id", String(opts.projectId));
      return apiRequest<DocumentPrepare>(`/practice/documents/prepare?${q}`);
    },
    get: (id: number) => apiRequest<PracticeDocument>(`/practice/documents/${id}`),
    preview: (id: number) => apiRequest<DocumentPreview>(`/practice/documents/${id}/preview`),
    pdf: (id: number) => fetchAuthenticatedBlob(`/practice/documents/${id}/pdf`),
    batchPreview: (ids: number[]) =>
      apiRequest<DocumentPreview>("/practice/documents/batch-preview", {
        method: "POST",
        body: JSON.stringify({ ids }),
      }),
    create: (body: DocumentWrite) =>
      apiRequest<PracticeDocument>("/practice/documents", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (id: number, body: Partial<DocumentWrite>) =>
      apiRequest<PracticeDocument>(`/practice/documents/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    pdfBlob: async (id: number): Promise<Blob> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const res = await fetch(`${API_BASE}/practice/documents/${id}/pdf`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
          ...mobileDeviceHeader(),
        },
        cache: "no-store",
      });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          const j = await res.json();
          detail = j.detail || detail;
        } catch {
          /* ignore */
        }
        throw new Error(typeof detail === "string" ? detail : "Could not build PDF");
      }
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const magic = String.fromCharCode(bytes[0] || 0, bytes[1] || 0, bytes[2] || 0, bytes[3] || 0);
      if (bytes.length < 8 || magic !== "%PDF") {
        throw new Error("Could not build PDF");
      }
      return new Blob([bytes], { type: "application/pdf" });
    },
    batchPdfBlob: async (ids: number[]): Promise<Blob> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const res = await fetch(`${API_BASE}/practice/documents/batch-pdf`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
          ...mobileDeviceHeader(),
        },
        body: JSON.stringify({ ids }),
        cache: "no-store",
      });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          const j = await res.json();
          detail = j.detail || detail;
        } catch {
          /* ignore */
        }
        throw new Error(typeof detail === "string" ? detail : "Could not build PDF");
      }
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const magic = String.fromCharCode(bytes[0] || 0, bytes[1] || 0, bytes[2] || 0, bytes[3] || 0);
      if (bytes.length < 8 || magic !== "%PDF") {
        throw new Error("Could not build PDF");
      }
      return new Blob([bytes], { type: "application/pdf" });
    },
    creditNote: (id: number, reason: string) =>
      apiRequest<PracticeDocument>(`/practice/documents/${id}/credit-note`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),
    paymentReceived: (
      id: number,
      body?: {
        amount?: number | string | null;
        occurred_on?: string | null;
        method?: string | null;
        note?: string | null;
      }
    ) =>
      apiRequest<PracticeDocument>(`/practice/documents/${id}/payment-received`, {
        method: "POST",
        body: JSON.stringify(body || {}),
      }),
    invoiceFromQuote: (
      quoteId: number,
      body: { income_ledger_id: number; issued_on?: string | null; notes?: string | null }
    ) =>
      apiRequest<PracticeDocument>(`/practice/quotes/${quoteId}/invoice`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    duplicateQuote: (quoteId: number) =>
      apiRequest<PracticeDocument>(`/practice/quotes/${quoteId}/duplicate`, { method: "POST" }),
    duplicateInvoice: (invoiceId: number) =>
      apiRequest<PracticeDocument>(`/practice/invoices/${invoiceId}/duplicate`, { method: "POST" }),
    uploadNoteImage: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return apiRequest<{ path: string; filename: string }>("/practice/note-images", {
        method: "POST",
        body: fd,
      });
    },
    noteImageObjectUrl: async (path: string): Promise<string | null> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const q = new URLSearchParams({ path });
      const res = await fetch(`${API_BASE}/practice/note-images?${q}`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
        },
        cache: "no-store",
      });
      if (!res.ok) return null;
      return URL.createObjectURL(await res.blob());
    },
  },
  branding: {
    get: () => apiRequest<PracticeBranding>("/practice/templates"),
    update: (kind: DocumentKind, body: Partial<PracticeTemplate>) =>
      apiRequest<PracticeTemplate>(`/practice/templates/${kind}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    uploadLogo: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return apiRequest<PracticeBranding>("/practice/branding/logo", { method: "POST", body: fd });
    },
    deleteLogo: () => apiRequest<PracticeBranding>("/practice/branding/logo", { method: "DELETE" }),
    updateIssuer: (body: { use_profile_data: boolean; details?: PracticeIssuer }) =>
      apiRequest<PracticeBranding>("/practice/branding/issuer", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    updateVat: (body: { vat_enabled: boolean; vat_rate?: number | string }) =>
      apiRequest<PracticeBranding>("/practice/branding/vat", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    logoObjectUrl: async (): Promise<string | null> => {
      const token = getAuthToken();
      const res = await fetch(`${API_BASE}/practice/branding/logo`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        cache: "no-store",
      });
      if (!res.ok) return null;
      return URL.createObjectURL(await res.blob());
    },
  },
  travels: {
    list: (projectId?: number) =>
      apiRequest<PracticeTravel[]>(
        `/practice/travels${projectId ? `?project_id=${projectId}` : ""}`
      ),
    create: (body: {
      project_id: number;
      staff_id: number;
      ledger_id: number;
      km: number | string;
      price_per_litre: number | string;
      amount: number | string;
      occurred_on?: string | null;
      notes?: string | null;
      is_refund?: boolean;
    }) =>
      apiRequest<PracticeTravel>("/practice/travels", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      travelId: number,
      body: {
        staff_id?: number;
        ledger_id?: number;
        km?: number | string;
        price_per_litre?: number | string;
        amount?: number | string;
        occurred_on?: string | null;
        notes?: string | null;
        is_refund?: boolean;
        refund_paid?: boolean;
        refund_paid_on?: string | null;
      }
    ) =>
      apiRequest<PracticeTravel>(`/practice/travels/${travelId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  expenses: {
    list: (projectId?: number) =>
      apiRequest<PracticeExpense[]>(
        `/practice/expenses${projectId ? `?project_id=${projectId}` : ""}`
      ),
    create: (body: {
      project_id: number;
      ledger_id: number;
      description: string;
      amount: number | string;
      quantity?: number | string;
      unit_amount?: number | string;
      incurred_on?: string | null;
      supplier_id?: number | null;
      vendor_name?: string | null;
      notes?: string | null;
      is_refund?: boolean;
      staff_id?: number | null;
    }) =>
      apiRequest<PracticeExpense>("/practice/expenses", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    split: (body: {
      project_id: number;
      description: string;
      incurred_on?: string | null;
      supplier_id?: number | null;
      vendor_name?: string | null;
      company_amount: number;
      company_ledger_id: number;
      staff_amount: number;
      staff_ledger_id: number;
      staff_id: number;
    }) =>
      apiRequest<PracticeExpense[]>("/practice/expenses/split", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    update: (
      expenseId: number,
      body: {
        ledger_id?: number;
        description?: string;
        amount?: number | string;
        quantity?: number | string;
        unit_amount?: number | string;
        incurred_on?: string | null;
        supplier_id?: number | null;
        vendor_name?: string | null;
        notes?: string | null;
        is_refund?: boolean;
        staff_id?: number | null;
        refund_paid?: boolean;
        refund_paid_on?: string | null;
      }
    ) =>
      apiRequest<PracticeExpense>(`/practice/expenses/${expenseId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
  },
  admin: {
    cabinet: (folderId?: number | null) => {
      const q = new URLSearchParams();
      if (folderId != null) q.set("folder_id", String(folderId));
      const suffix = q.toString() ? `?${q}` : "";
      return apiRequest<AdminCabinet>(`/practice/admin/cabinet${suffix}`);
    },
    search: (query: string) =>
      apiRequest<AdminSearch>(`/practice/admin/search?q=${encodeURIComponent(query)}`),
    createFolder: (body: { name: string; parent_id?: number | null }) =>
      apiRequest<AdminFolder>("/practice/admin/folders", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    updateFolder: (id: number, body: { name?: string; parent_id?: number | null }) =>
      apiRequest<AdminFolder>(`/practice/admin/folders/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteFolder: (id: number) =>
      apiRequest<void>(`/practice/admin/folders/${id}`, { method: "DELETE" }),
    upload: (file: File, label: string, folderId?: number | null) => {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("label", label);
      if (folderId != null) fd.append("folder_id", String(folderId));
      return apiRequest<AdminDocument>("/practice/admin/documents", { method: "POST", body: fd });
    },
    updateDocument: (id: number, body: { label?: string; folder_id?: number | null }) =>
      apiRequest<AdminDocument>(`/practice/admin/documents/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    deleteDocument: (id: number) =>
      apiRequest<void>(`/practice/admin/documents/${id}`, { method: "DELETE" }),
    fileBlob: async (id: number, download = false): Promise<Blob> => {
      const token = getAuthToken();
      const profileId = getStoredProfileId();
      const q = download ? "?download=true" : "";
      const res = await fetch(`${API_BASE}/practice/admin/documents/${id}/file${q}`, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(profileId != null ? { "X-Profile-Id": String(profileId) } : {}),
        },
        cache: "no-store",
      });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          const body = await res.json();
          detail = body.detail || detail;
        } catch {
          /* ignore */
        }
        throw new Error(typeof detail === "string" ? detail : "Could not open that document");
      }
      return res.blob();
    },
  },
};
