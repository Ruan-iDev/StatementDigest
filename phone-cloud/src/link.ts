import { openDb, pgUrl, type Env } from "./db";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BUSINESS_COOKIE = "flow_phone_business";
const WATCH_MINUTES = 15;

type Tenant = { business_code: string; business_name: string; database_url: string };
type Watch = { business_code: string; opened_at: string | null; expires_at: string };

export async function handleHosted(request: Request, env: Env, url: URL): Promise<Response | null> {
  const path = url.pathname.replace(/\/$/, "");
  if (!path.startsWith("/api/hosted")) return null;
  const links = env.LINKS;
  if (!links) return fail("The phone link store is not ready yet.", 503);

  if (request.method === "POST" && path === "/api/hosted/invite") return invite(request, links);
  if (request.method === "POST" && path === "/api/hosted/invite/opened") return opened(request, links);
  if (request.method === "GET" && path.startsWith("/api/hosted/invite/")) {
    return watchStatus(links, decodeURIComponent(path.slice("/api/hosted/invite/".length)));
  }
  if (request.method === "POST" && path === "/api/hosted/pair/complete") return invite(request, links);
  return fail("Not found", 404);
}

export async function databaseUrlFor(request: Request, env: Env): Promise<string> {
  const code = readCookie(request, BUSINESS_COOKIE);
  if (code && env.LINKS) {
    const raw = await env.LINKS.get(`tenant:${code}`);
    if (raw) {
      const tenant = JSON.parse(raw) as Tenant;
      return pgUrl(tenant.database_url);
    }
  }
  const fallback = (env.DATABASE_URL || "").trim();
  if (fallback) return pgUrl(fallback);
  throw new Error("Scan the code on the computer first.");
}

async function invite(request: Request, links: KVNamespace): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { business_name?: string; database_url?: string } | null;
  const name = (body?.business_name || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!name) return fail("Enter the business name.", 400);
  let databaseUrl: string;
  try {
    databaseUrl = pgUrl(body?.database_url || "");
  } catch (error) {
    return fail(error instanceof Error ? error.message : "This computer has no Supabase database to link.", 400);
  }
  const ready = await databaseHasSignIn(databaseUrl);
  if (ready) return fail(ready, 400);

  const urlKey = `url:${await sha256(databaseUrl)}`;
  let code = await links.get(urlKey);
  if (!code) {
    code = await freshCode(links);
    await links.put(`tenant:${code}`, JSON.stringify({ business_code: code, business_name: name, database_url: databaseUrl } satisfies Tenant));
    await links.put(urlKey, code);
  } else {
    const existing = await links.get(`tenant:${code}`);
    const tenant = existing ? (JSON.parse(existing) as Tenant) : null;
    if (!tenant || tenant.business_name !== name) {
      await links.put(
        `tenant:${code}`,
        JSON.stringify({ business_code: code, business_name: name, database_url: databaseUrl } satisfies Tenant),
      );
    }
  }
  const watch = newId();
  const expires = new Date(Date.now() + WATCH_MINUTES * 60 * 1000).toISOString();
  await links.put(`watch:${watch}`, JSON.stringify({ business_code: code, opened_at: null, expires_at: expires } satisfies Watch), {
    expirationTtl: WATCH_MINUTES * 60,
  });
  return Response.json({ business_code: code, business_name: name, watch });
}

async function opened(request: Request, links: KVNamespace): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { watch?: string } | null;
  const watchId = (body?.watch || "").trim();
  const row = await loadWatch(links, watchId);
  if (!row) return fail("This link has expired. Scan the code again.", 404);
  if (!row.opened_at) {
    row.opened_at = new Date().toISOString();
    await links.put(`watch:${watchId}`, JSON.stringify(row), { expirationTtl: WATCH_MINUTES * 60 });
  }
  const tenant = await tenantByCode(links, row.business_code);
  const response = Response.json({
    opened: true,
    expired: false,
    business_code: tenant?.business_code || row.business_code,
    business_name: tenant?.business_name || "",
  });
  response.headers.set("set-cookie", businessCookie(row.business_code, request));
  return response;
}

async function watchStatus(links: KVNamespace, watchId: string): Promise<Response> {
  const row = await loadWatch(links, watchId);
  if (!row) return fail("This link has expired. Scan the code again.", 404);
  const tenant = await tenantByCode(links, row.business_code);
  const expired = !row.opened_at && Date.parse(row.expires_at) <= Date.now();
  return Response.json({
    opened: Boolean(row.opened_at),
    expired,
    business_code: tenant?.business_code || "",
    business_name: tenant?.business_name || "",
  });
}

async function databaseHasSignIn(databaseUrl: string): Promise<string | null> {
  const sql = openDb({ ASSETS: null as unknown as Fetcher, DATABASE_URL: databaseUrl });
  try {
    const rows = await sql<{ count: number }[]>`select count(*)::int as count from app_users`;
    if (!Number(rows[0]?.count || 0)) return "Create the Flow sign-in on the computer first.";
    return null;
  } catch {
    return "This computer's database could not be opened. Link Supabase on the computer first.";
  } finally {
    await sql.end({ timeout: 1 });
  }
}

async function freshCode(links: KVNamespace): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) => ALPHABET[byte % ALPHABET.length]).join("");
    if (!(await links.get(`tenant:${code}`))) return code;
  }
  throw new Error("Could not make a business code. Try again.");
}

async function loadWatch(links: KVNamespace, watchId: string): Promise<Watch | null> {
  if (!watchId) return null;
  const raw = await links.get(`watch:${watchId}`);
  if (!raw) return null;
  const row = JSON.parse(raw) as Watch;
  if (!row.opened_at && Date.parse(row.expires_at) <= Date.now()) return null;
  return row;
}

async function tenantByCode(links: KVNamespace, code: string): Promise<Tenant | null> {
  const raw = await links.get(`tenant:${code}`);
  return raw ? (JSON.parse(raw) as Tenant) : null;
}

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function businessCookie(code: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${BUSINESS_COOKIE}=${code}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 400}${secure}`;
}

function readCookie(request: Request, name: string): string {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

function fail(detail: string, status: number): Response {
  return Response.json({ detail, error: detail }, { status });
}
