import { openDb, type Env } from "./db";
import { databaseUrlFor, handleHosted } from "./link";
import { verifyPassword } from "./password";

const COOKIE = "flow_phone_cloud";
const PROFILE_COOKIE = "flow_phone_profile";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/m" || url.pathname === "/m/") {
      const target = new URL("/", url.origin);
      target.search = url.search;
      return Response.redirect(target.toString(), 302);
    }
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }
    const hosted = await handleHosted(request, env, url);
    if (hosted) return hosted;
    let sql: ReturnType<typeof openDb> | null = null;
    try {
      sql = openDb(env, await databaseUrlFor(request, env));
      return await route(request, sql, url);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The phone could not reach the books";
      const status = /not connected|Set up Flow|Scan the code/i.test(message) ? 503 : 400;
      return json({ detail: message, error: message }, status);
    } finally {
      if (sql) ctx.waitUntil(sql.end({ timeout: 1 }));
    }
  },
};

type Sql = ReturnType<typeof openDb>;

async function route(request: Request, sql: Sql, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/$/, "");
  const method = request.method;

  if (method === "POST" && path === "/api/login") return login(request, sql);
  if (method === "POST" && path === "/api/logout") return logout(request, sql);
  if (method === "GET" && path === "/api/me") return me(request, sql);

  const user = await currentUser(request, sql);
  if (!user) return json({ error: "Sign in again" }, 401);

  if (method === "GET" && path === "/api/profiles") return listProfiles(sql);
  if (method === "POST" && path === "/api/profiles/switch") return switchProfile(request, sql);

  const profile = await activeProfile(request, sql);
  if (!profile) return json({ error: "Choose a profile" }, 409);

  if (method === "GET" && path === "/api/clients") return listClients(sql, profile.id);
  if (method === "POST" && path === "/api/clients") return createClient(request, sql, profile.id);
  if (method === "GET" && path === "/api/documents") return listDocuments(sql, url, profile.id);
  if (method === "POST" && path === "/api/documents") return createDocument(request, sql, profile.id);
  const documentId = matchId(path, "/api/documents/");
  if (method === "GET" && documentId) return readDocument(sql, documentId, profile.id);
  if (method === "GET" && path === "/api/projects") return listProjects(sql, profile.id);
  const projectId = matchId(path, "/api/projects/");
  if (method === "GET" && projectId && !path.endsWith("/notes")) return readProject(sql, projectId, profile.id);
  if (method === "POST" && projectId && path.endsWith("/notes")) return addNote(request, sql, projectId, profile.id);

  return json({ error: "Not found" }, 404);
}

function matchId(path: string, prefix: string): number | null {
  if (!path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length).split("/")[0];
  const id = Number(rest);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function login(request: Request, sql: Sql): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { username?: string; password?: string } | null;
  const username = (body?.username || "").trim();
  const password = body?.password || "";
  if (!username || !password) return json({ error: "Enter your username and password" }, 400);
  const rows = await sql<{ id: number; username: string; password_hash: string }[]>`
    select id, username, password_hash from app_users where lower(username) = lower(${username}) limit 1
  `;
  const user = rows[0];
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return json({ error: "That username or password is not right" }, 401);
  }
  const token = newToken();
  const hash = await sha256(token);
  await sql`
    insert into auth_sessions (user_id, token_hash, created_at, expires_at, revoked)
    values (
      ${user.id},
      ${hash},
      (now() at time zone 'utc'),
      (now() at time zone 'utc') + interval '30 days',
      false
    )
  `;
  return json({ username: user.username }, 200, cookie(COOKIE, token, request, 60 * 60 * 24 * 30));
}

async function logout(request: Request, sql: Sql): Promise<Response> {
  const token = readCookie(request);
  if (token) {
    const hash = await sha256(token);
    await sql`update auth_sessions set revoked = true where token_hash = ${hash}`;
  }
  return json({ ok: true }, 200, [cookie(COOKIE, "", request, 0), cookie(PROFILE_COOKIE, "", request, 0)]);
}

async function me(request: Request, sql: Sql): Promise<Response> {
  const user = await currentUser(request, sql);
  if (!user) return json({ error: "Sign in" }, 401);
  const profile = await activeProfile(request, sql);
  return json({ username: user.username, profile });
}

async function listProfiles(sql: Sql): Promise<Response> {
  const rows = await sql<{ id: number; name: string; business_name: string | null; workspace_username: string | null; password_hash: string | null }[]>`
    select id, name, business_name, workspace_username, password_hash
    from user_profiles
    order by name, id
  `;
  return json({
    profiles: rows.map((item) => ({
      id: item.id,
      name: item.name,
      business_name: item.business_name,
      workspace_username: item.workspace_username,
      has_password: Boolean(item.password_hash),
    })),
  });
}

async function switchProfile(request: Request, sql: Sql): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { profile_id?: number; username?: string; password?: string } | null;
  const id = Number(body?.profile_id);
  const rows = await sql<{ id: number; name: string; workspace_username: string | null; password_hash: string | null }[]>`
    select id, name, workspace_username, password_hash from user_profiles where id = ${id} limit 1
  `;
  const profile = rows[0];
  if (!profile) return json({ error: "That profile is not on this computer" }, 404);
  if (profile.password_hash) {
    const expected = (profile.workspace_username || "").trim();
    const given = (body?.username || "").trim();
    const passwordOk = Boolean(body?.password) && (await verifyPassword(body?.password || "", profile.password_hash));
    if ((expected && given.toLowerCase() !== expected.toLowerCase()) || !passwordOk) {
      return json({ error: "Incorrect workspace username or password." }, 403);
    }
  }
  return json(
    { id: profile.id, name: profile.name },
    200,
    cookie(PROFILE_COOKIE, String(profile.id), request, 60 * 60 * 24 * 30),
  );
}

async function activeProfile(request: Request, sql: Sql): Promise<{ id: number; name: string } | null> {
  const id = Number(readCookie(request, PROFILE_COOKIE));
  if (!Number.isInteger(id) || id <= 0) return null;
  const rows = await sql<{ id: number; name: string }[]>`select id, name from user_profiles where id = ${id} limit 1`;
  return rows[0] || null;
}

async function currentUser(request: Request, sql: Sql): Promise<{ id: number; username: string } | null> {
  const token = readCookie(request);
  if (!token) return null;
  const hash = await sha256(token);
  const rows = await sql<{ id: number; username: string }[]>`
    select u.id, u.username
    from auth_sessions s
    join app_users u on u.id = s.user_id
    where s.token_hash = ${hash}
      and s.revoked = false
      and s.expires_at > (now() at time zone 'utc')
    limit 1
  `;
  return rows[0] || null;
}

async function listClients(sql: Sql, profileId: number) {
  const rows = await sql`
    select id, name, trading_name, contact_name, phone, email, city
    from practice_parties
    where user_profile_id = ${profileId}
      and kind = 'client'
      and coalesce(is_archived, false) = false
    order by name
    limit 200
  `;
  return json({ clients: rows.map(row) });
}

async function createClient(request: Request, sql: Sql, profileId: number) {
  const body = (await request.json().catch(() => null)) as { name?: string; phone?: string; email?: string } | null;
  const name = (body?.name || "").trim();
  if (!name) return json({ error: "Enter the client name" }, 400);
  const rows = await sql<{ id: number }[]>`
    insert into practice_parties (
      user_profile_id, kind, party_type, name, phone, email,
      country, invoice_prefix_override, is_archived, created_at, updated_at
    ) values (
      ${profileId}, 'client', 'individual', ${name},
      ${blank(body?.phone)}, ${blank(body?.email)},
      'South Africa', false, false,
      (now() at time zone 'utc'), (now() at time zone 'utc')
    )
    returning id
  `;
  return json({ id: rows[0].id, name }, 201);
}

async function listDocuments(sql: Sql, url: URL, profileId: number) {
  const kind = url.searchParams.get("kind") === "invoice" ? "invoice" : "quote";
  const rows = await sql`
    select d.id, d.number, d.title, d.amount, d.status, d.issued_on, p.name as party_name
    from practice_documents d
    left join practice_parties p on p.id = d.party_id
    where d.user_profile_id = ${profileId}
      and d.kind = ${kind}
      and coalesce(d.is_archived, false) = false
    order by d.issued_on desc nulls last, d.id desc
    limit 200
  `;
  return json({ documents: rows.map(row) });
}

async function createDocument(request: Request, sql: Sql, profileId: number) {
  const body = (await request.json().catch(() => null)) as {
    kind?: string;
    title?: string;
    party_id?: number;
    item?: string;
    quantity?: number;
    unit_price?: number;
  } | null;
  const kind = body?.kind === "invoice" ? "invoice" : "quote";
  const title = (body?.title || "").trim();
  const partyId = Number(body?.party_id);
  if (!title) return json({ error: "Enter a title" }, 400);
  if (!Number.isInteger(partyId) || partyId <= 0) return json({ error: "Choose a client" }, 400);
  const quantity = Number(body?.quantity || 1);
  const unitPrice = Number(body?.unit_price || 0);
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
    return json({ error: "Enter a quantity and a price" }, 400);
  }
  const lineAmount = Math.round(quantity * unitPrice * 100) / 100;
  const created = await sql.begin(async (tx) => {
    const parties = await tx<{ invoice_prefix_override: boolean; invoice_prefix: string | null }[]>`
      select invoice_prefix_override, invoice_prefix
      from practice_parties
      where id = ${partyId} and user_profile_id = ${profileId} and kind = 'client'
      limit 1
    `;
    if (!parties[0]) throw new Error("Choose a client on this profile");
    const templates = await tx<{ id: number; number_prefix: string; number_width: number; number_next: number }[]>`
      select id, number_prefix, number_width, number_next
      from practice_templates
      where user_profile_id = ${profileId} and kind = ${kind}
      limit 1
    `;
    const prefix = (templates[0]?.number_prefix || (kind === "invoice" ? "INV" : "QTE")).trim().toUpperCase();
    const width = Number(templates[0]?.number_width || 3);
    const existing = await tx<{ number: string }[]>`
      select number from practice_documents
      where user_profile_id = ${profileId} and kind = ${kind}
    `;
    let number = nextWorkspaceNumber(prefix, width, Number(templates[0]?.number_next || 1), existing.map((item) => item.number));
    if (kind === "invoice" && parties[0].invoice_prefix_override) {
      const custom = (parties[0].invoice_prefix || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (/^[A-Z][A-Z0-9]{0,11}$/.test(custom) && custom !== prefix) {
        const used = await tx<{ number: string }[]>`
          select number from practice_documents where kind = 'invoice'
        `;
        number = nextClientPrefix(custom, used.map((item) => item.number));
      }
    }
    const vatRows = await tx<{ vat_enabled: boolean; vat_rate: string }[]>`
      select vat_enabled, vat_rate from practice_settings where user_profile_id = ${profileId} limit 1
    `;
    const vatOn = Boolean(vatRows[0]?.vat_enabled);
    const vatRate = Number(vatRows[0]?.vat_rate || 15);
    const vatAmount = vatOn ? Math.round(lineAmount * vatRate) / 100 : 0;
    const total = Math.round((lineAmount + vatAmount) * 100) / 100;
    const ledgers = kind === "invoice"
      ? await tx<{ id: number }[]>`
          select id from practice_ledgers
          where user_profile_id = ${profileId} and type = 'income' and coalesce(is_archived, false) = false
          order by id limit 1
        `
      : [];
    const docs = await tx<{ id: number; number: string }[]>`
      insert into practice_documents (
        user_profile_id, kind, number, title, amount, subtotal, vat_amount, vat_enabled, vat_rate,
        issued_on, party_id, income_ledger_id, status, is_archived, created_at, updated_at
      ) values (
        ${profileId}, ${kind}, ${number}, ${title}, ${total}, ${lineAmount}, ${vatAmount},
        ${vatOn}, ${vatOn ? vatRate : 0},
        (now() at time zone 'utc')::date, ${partyId}, ${ledgers[0]?.id || null},
        'draft', false, (now() at time zone 'utc'), (now() at time zone 'utc')
      )
      returning id, number
    `;
    await tx`
      insert into practice_document_lines (document_id, item, description, quantity, unit_price, amount, sort_order)
      values (${docs[0].id}, ${(body?.item || title).trim()}, ${(body?.item || title).trim()}, ${quantity}, ${unitPrice}, ${lineAmount}, 0)
    `;
    if (templates[0] && !parties[0].invoice_prefix_override) {
      const seq = extractSeq(number, prefix) || Number(templates[0].number_next || 1);
      await tx`
        update practice_templates
        set number_next = ${seq + 1}, updated_at = (now() at time zone 'utc')
        where id = ${templates[0].id}
      `;
    } else if (templates[0] && kind === "quote") {
      const seq = extractSeq(number, prefix) || Number(templates[0].number_next || 1);
      await tx`
        update practice_templates
        set number_next = ${seq + 1}, updated_at = (now() at time zone 'utc')
        where id = ${templates[0].id}
      `;
    } else if (!templates[0]) {
      const seq = extractSeq(number, prefix) || 1;
      await tx`
        insert into practice_templates (
          user_profile_id, kind, number_prefix, number_width, number_next, vat_enabled, vat_rate, updated_at
        ) values (
          ${profileId}, ${kind}, ${prefix}, ${width}, ${seq + 1}, false, 15, (now() at time zone 'utc')
        )
      `;
    }
    return docs[0];
  });
  return json(created, 201);
}

function nextWorkspaceNumber(prefix: string, width: number, next: number, numbers: string[]): string {
  let max = next - 1;
  for (const value of numbers) {
    const seq = extractSeq(value, prefix);
    if (seq !== null) max = Math.max(max, seq);
  }
  return formatNumber(prefix, width, max + 1);
}

function nextClientPrefix(prefix: string, numbers: string[]): string {
  let max = 0;
  for (const value of numbers) {
    const seq = extractSeq(value, prefix);
    if (seq !== null) max = Math.max(max, seq);
  }
  return formatNumber(prefix, 1, max + 1);
}

function extractSeq(value: string, prefix: string): number | null {
  const match = new RegExp(`^${prefix}\\s*[- ]?\\s*(\\d+)$`, "i").exec((value || "").trim());
  return match ? Number(match[1]) : null;
}

function formatNumber(prefix: string, width: number, n: number): string {
  const digits = String(Math.max(n, 1));
  const size = Math.max(width || 3, digits.length);
  return `${prefix}-${digits.padStart(size, "0")}`;
}

async function readDocument(sql: Sql, id: number, profileId: number) {
  const docs = await sql`
    select d.id, d.kind, d.number, d.title, d.amount, d.status, d.issued_on, d.notes, p.name as party_name
    from practice_documents d
    left join practice_parties p on p.id = d.party_id
    where d.id = ${id} and d.user_profile_id = ${profileId}
    limit 1
  `;
  if (!docs[0]) return json({ error: "That document is not in the books" }, 404);
  const lines = await sql`
    select item, description, quantity, unit_price, amount
    from practice_document_lines
    where document_id = ${id}
    order by sort_order, id
  `;
  return json({ document: row(docs[0]), lines: lines.map(row) });
}

async function listProjects(sql: Sql, profileId: number) {
  const rows = await sql`
    select pr.id, pr.name, pr.reference, pr.status, pr.due_on, c.name as client_name
    from practice_projects pr
    left join practice_parties c on c.id = pr.client_id
    where pr.user_profile_id = ${profileId} and coalesce(pr.is_archived, false) = false
    order by pr.updated_at desc nulls last, pr.id desc
    limit 200
  `;
  return json({ projects: rows.map(row) });
}

async function readProject(sql: Sql, id: number, profileId: number) {
  const projects = await sql`
    select pr.id, pr.name, pr.reference, pr.status, pr.summary, c.name as client_name
    from practice_projects pr
    left join practice_parties c on c.id = pr.client_id
    where pr.id = ${id} and pr.user_profile_id = ${profileId}
    limit 1
  `;
  if (!projects[0]) return json({ error: "That project is not in the books" }, 404);
  const entries = await sql`
    select id, entry_type, title, body, amount, occurred_on
    from practice_entries
    where project_id = ${id}
    order by occurred_on desc nulls last, id desc
    limit 100
  `;
  return json({ project: row(projects[0]), entries: entries.map(row) });
}

async function addNote(request: Request, sql: Sql, projectId: number, profileId: number) {
  const body = (await request.json().catch(() => null)) as { title?: string; body?: string } | null;
  const title = (body?.title || "").trim();
  if (!title) return json({ error: "Enter a note" }, 400);
  const found = await sql<{ id: number }[]>`
    select id from practice_projects where id = ${projectId} and user_profile_id = ${profileId} limit 1
  `;
  if (!found[0]) return json({ error: "That project is not in the books" }, 404);
  await sql`
    insert into practice_entries (
      user_profile_id, project_id, entry_type, title, body, occurred_on, created_at
    ) values (
      ${profileId}, ${projectId}, 'note', ${title}, ${blank(body?.body)},
      (now() at time zone 'utc')::date, (now() at time zone 'utc')
    )
  `;
  return json({ ok: true }, 201);
}

function blank(value: string | undefined): string | null {
  const text = (value || "").trim();
  return text || null;
}

function row(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) out[key] = value instanceof Date ? value.toISOString().slice(0, 10) : value;
  return out;
}

function json(body: unknown, status = 200, extra?: string | string[]): Response {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
  const cookies = extra ? (Array.isArray(extra) ? extra : [extra]) : [];
  for (const item of cookies) headers.append("set-cookie", item);
  return new Response(JSON.stringify(body), { status, headers });
}

function cookie(name: string, token: string, request: Request, maxAge: number): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readCookie(request: Request, name = COOKIE): string {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
