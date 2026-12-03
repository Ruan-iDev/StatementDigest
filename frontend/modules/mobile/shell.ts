import type { DocumentSummary, ProjectSummary } from "@/modules/practice/lib/types";

const documents = new Map<number, DocumentSummary>();
const projects = new Map<number, ProjectSummary>();

/** Remember the server list so an opened row can show that row before its body arrives. */
export function rememberDocuments(rows: DocumentSummary[]) {
  for (const row of rows) documents.set(row.id, row);
}

export function documentShell(id: number): DocumentSummary | undefined {
  return documents.get(id);
}

export function rememberProjects(rows: ProjectSummary[]) {
  for (const row of rows) projects.set(row.id, row);
}

export function projectShell(id: number): ProjectSummary | undefined {
  return projects.get(id);
}
