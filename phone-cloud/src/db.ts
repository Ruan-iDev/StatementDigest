import postgres, { type Sql } from "postgres";

export interface Env {
  ASSETS: Fetcher;
  DATABASE_URL?: string;
  HYPERDRIVE?: { connectionString: string };
  LINKS?: KVNamespace;
}

/** postgres.js cannot use the SQLAlchemy driver prefix the computer stores. */
export function pgUrl(raw: string): string {
  const url = raw.trim().replace(/^postgresql\+psycopg:\/\//i, "postgresql://");
  if (!url.startsWith("postgresql://") && !url.startsWith("postgres://")) {
    throw new Error("This computer has no Supabase database to link.");
  }
  return url;
}

export function openDb(env: Env, urlOverride?: string): Sql {
  if (!urlOverride && env.HYPERDRIVE?.connectionString) {
    return postgres(env.HYPERDRIVE.connectionString, { max: 1, prepare: false, fetch_types: false });
  }
  const url = (urlOverride || env.DATABASE_URL || "").trim();
  if (!url) {
    throw new Error("The Supabase database is not connected to this phone host yet.");
  }
  return postgres(url, { max: 1, prepare: false, ssl: "require", fetch_types: false });
}
