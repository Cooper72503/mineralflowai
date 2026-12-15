/**
 * Test-only, in-memory PostgREST for the few requests the P0-B routes make. The code under test uses the real
 * supabase-js client; this answers its HTTP calls, so a test sees the filters and the upsert mode that actually go
 * over the wire. Each request runs atomically, as one SQL statement does. Anything it does not understand throws, so
 * a changed query fails the test instead of passing by accident.
 *
 * Use: `const db = fakePostgrest({ profiles: [] }); vi.stubGlobal("fetch", db.fetch)`.
 */
export type Row = Record<string, unknown>;
export interface FakeRequest { method: string; table: string; params: [string, string][]; prefer: string; body: unknown; apikey: string | null }

type Predicate = (r: Row) => boolean;

function condition(column: string, expr: string): Predicate {
  if (expr.startsWith("not.")) { const p = condition(column, expr.slice(4)); return r => !p(r); }
  if (expr === "is.null") return r => r[column] === null || r[column] === undefined;
  // SQL comparison: a null column never equals anything.
  if (expr.startsWith("eq.")) { const v = expr.slice(3); return r => r[column] !== null && r[column] !== undefined && String(r[column]) === v; }
  const list = /^in\.\((.*)\)$/.exec(expr);
  if (list) { const vs = list[1].split(",").map(s => s.replace(/^"|"$/g, "")); return r => r[column] !== null && vs.includes(String(r[column])); }
  throw new Error(`fakePostgrest: unsupported filter ${column}=${expr}`);
}

function predicate(params: [string, string][]): Predicate {
  const parts = params.filter(([k]) => !["select", "on_conflict", "columns"].includes(k)).map(([k, v]) => {
    if (k !== "or") return condition(k, v);
    const any = v.replace(/^\(|\)$/g, "").split(",").map(term => { const i = term.indexOf("."); return condition(term.slice(0, i), term.slice(i + 1)); });
    return (r: Row) => any.some(p => p(r));
  });
  return r => parts.every(p => p(r));
}

export function fakePostgrest(tables: Record<string, Row[]>, opts: { failOn?: (r: FakeRequest) => string | null } = {}) {
  const requests: FakeRequest[] = [];
  const respond = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const m = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname);
    if (!m) throw new Error(`fakePostgrest: unexpected request to ${url.host}${url.pathname}`);
    const headers = new Headers(init.headers);
    const request: FakeRequest = {
      method: (init.method ?? "GET").toUpperCase(), table: m[1], params: [...url.searchParams.entries()],
      prefer: headers.get("prefer") ?? "", body: init.body ? JSON.parse(String(init.body)) : null, apikey: headers.get("apikey"),
    };
    // Let parallel callers interleave between statements.
    await new Promise(resolve => setTimeout(resolve, 0));
    requests.push(request);
    const failure = opts.failOn?.(request);
    if (failure) return respond(400, { message: failure, code: "XX000", details: null, hint: null });

    const rows = (tables[request.table] ??= []);
    const matches = predicate(request.params);
    const select = url.searchParams.get("select");
    const shape = (r: Row) => !select || select === "*" ? r : Object.fromEntries(select.split(",").map(c => [c.trim(), r[c.trim()] ?? null]));
    const wantsRows = request.prefer.includes("return=representation");

    if (request.method === "GET") return respond(200, rows.filter(matches).map(shape));
    if (request.method === "PATCH") {
      const hit = rows.filter(matches);
      hit.forEach(r => Object.assign(r, request.body as Row));
      return wantsRows ? respond(200, hit.map(shape)) : respond(204, null);
    }
    if (request.method === "POST") {
      const key = url.searchParams.get("on_conflict");
      const merge = request.prefer.includes("resolution=merge-duplicates");
      const ignore = request.prefer.includes("resolution=ignore-duplicates");
      for (const row of [request.body].flat() as Row[]) {
        const existing = key ? rows.find(r => r[key] === row[key]) : undefined;
        if (!existing) rows.push({ ...row });
        else if (merge) Object.assign(existing, row);
        else if (!ignore) return respond(409, { message: "duplicate key value violates unique constraint", code: "23505", details: null, hint: null });
      }
      return respond(201, null);
    }
    throw new Error(`fakePostgrest: unsupported method ${request.method}`);
  };
  return { tables, requests, fetch, writes: () => requests.filter(r => r.method !== "GET") };
}
