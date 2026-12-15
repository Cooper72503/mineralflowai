/**
 * Phase 0 P0-B AC5: /api/trrc/ewa-proxy talks to webapps2.rrc.texas.gov only. fetch is mocked; every other hostname
 * is synthetic (.example). The secret below is a test placeholder, not a real value.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../route";

const SECRET = "synthetic-proxy-secret-for-tests";
const OK_URL = "https://webapps2.rrc.texas.gov/EWA/wellboreQueryAction.do";

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubEnv("TRRC_EWA_PROXY_SECRET", SECRET);
  fetchMock = vi.fn(async () => new Response("<html>ok</html>", { status: 200, headers: { "set-cookie": "JSESSIONID=abc; Path=/" } }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function call(body: unknown, auth: string | null = `Bearer ${SECRET}`) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth !== null) headers.Authorization = auth;
  return POST(new NextRequest("http://localhost/api/trrc/ewa-proxy", {
    method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body),
  }));
}

describe("ewa-proxy: target URL", () => {
  const rejected: [string, unknown][] = [
    ["a look-alike host with the RRC host as a prefix", "https://webapps2.rrc.texas.gov.attacker.example/x"],
    ["the RRC host as userinfo", "https://webapps2.rrc.texas.gov@attacker.example/x"],
    ["the RRC URL inside another host's path", "https://attacker.example/https://webapps2.rrc.texas.gov"],
    ["plain http", "http://webapps2.rrc.texas.gov/x"],
    ["an explicit port", "https://webapps2.rrc.texas.gov:8443/x"],
    ["user and password on the RRC host", "https://user:pass@webapps2.rrc.texas.gov/x"],
    ["a trailing-dot host", "https://webapps2.rrc.texas.gov./x"],
    ["another rrc.texas.gov host", "https://webapps.rrc.texas.gov/x"],
    ["a relative URL", "/EWA/wellboreQueryAction.do"],
    ["an empty string", ""],
    ["a missing url", undefined],
    ["a numeric url", 42],
    ["an object url", { href: OK_URL }],
    ["an array url", [OK_URL]],
  ];
  it.each(rejected)("rejects %s with 400 and never fetches", async (_label, url) => {
    const res = await call({ url });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a body that is not an object, or not JSON, with 400", async () => {
    for (const body of ["null", "[]", '"https://webapps2.rrc.texas.gov/x"', "not json"]) {
      expect((await call(body)).status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a normal EWA URL", OK_URL, OK_URL],
    ["an upper-case host spelling", "https://WEBAPPS2.RRC.TEXAS.GOV/EWA/leaseWellQueryAction.do?x=1", "https://webapps2.rrc.texas.gov/EWA/leaseWellQueryAction.do?x=1"],
    ["the PDA portal", "https://webapps2.rrc.texas.gov/PDA/ice/pdaIceHome.xhtml", "https://webapps2.rrc.texas.gov/PDA/ice/pdaIceHome.xhtml"],
    ["the default port written out", "https://webapps2.rrc.texas.gov:443/EWA/x", "https://webapps2.rrc.texas.gov/EWA/x"],
  ])("accepts %s and fetches the normalized URL", async (_label, url, normalized) => {
    const res = await call({ url });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ html: "<html>ok</html>", status: 200, set_cookie: ["JSESSIONID=abc; Path=/"] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [fetched, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(fetched).toBe(normalized);
    expect(init.redirect).toBe("manual");
    expect(init.method).toBe("GET");
  });
});

describe("ewa-proxy: method, body and headers", () => {
  it.each(["PUT", "DELETE", "PATCH", "HEAD", "OPTIONS", "TRACE", "CONNECT", "", 1, null])("rejects method %j with 400", async (method) => {
    expect((await call({ url: OK_URL, method })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows POST with a form body and the two headers the old caller sent", async () => {
    const res = await call({
      url: "https://webapps2.rrc.texas.gov/PDA/ice/pdaIceHome.xhtml", method: "POST", body: "a=1&b=2", cookies: "JSESSIONID=abc",
      extra_headers: { "Faces-Request": "partial/ajax", "Content-Type": "application/x-www-form-urlencoded" },
    });
    expect(res.status).toBe(200);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.body).toBe("a=1&b=2");
    const h = init.headers as Record<string, string>;
    expect(h["Faces-Request"]).toBe("partial/ajax");
    expect(h.Cookie).toBe("JSESSIONID=abc");
  });

  it.each(["Host", "host", "Authorization", "Cookie", "X-Forwarded-For", "Referer", "Origin", "Proxy-Authorization"])("rejects extra header %s with 400", async (name) => {
    expect((await call({ url: OK_URL, extra_headers: { [name]: "x" } })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects non-string header values, cookies and bodies, and a GET with a body", async () => {
    for (const bad of [
      { url: OK_URL, extra_headers: { "Faces-Request": 1 } },
      { url: OK_URL, extra_headers: ["Faces-Request"] },
      { url: OK_URL, cookies: { a: 1 } },
      { url: OK_URL, method: "POST", body: { a: 1 } },
      { url: OK_URL, method: "GET", body: "a=1" },
    ]) expect((await call(bad)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("ewa-proxy: redirects", () => {
  const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });

  it.each([
    ["another host", "https://attacker.example/x"],
    ["a look-alike host", "https://webapps2.rrc.texas.gov.attacker.example/x"],
    ["plain http on the RRC host", "http://webapps2.rrc.texas.gov/x"],
    ["a protocol-relative URL to another host", "//attacker.example/x"],
  ])("does not follow a redirect to %s", async (_label, location) => {
    fetchMock.mockResolvedValueOnce(redirect(location));
    const res = await call({ url: OK_URL });
    expect(res.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("follows a same-host redirect, re-checked, as GET after a 302 from a POST", async () => {
    fetchMock.mockResolvedValueOnce(redirect("/EWA/next.do"));
    const res = await call({ url: OK_URL, method: "POST", body: "a=1" });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [second, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(second).toBe("https://webapps2.rrc.texas.gov/EWA/next.do");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.redirect).toBe("manual");
  });

  it("stops after 5 redirects", async () => {
    fetchMock.mockImplementation(async () => redirect("https://webapps2.rrc.texas.gov/EWA/loop.do", 307));
    const res = await call({ url: OK_URL });
    expect(res.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});

describe("ewa-proxy: secret", () => {
  it("answers 503 when TRRC_EWA_PROXY_SECRET is unset, before reading anything", async () => {
    vi.stubEnv("TRRC_EWA_PROXY_SECRET", "");
    expect((await call({ url: OK_URL })).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", null],
    ["wrong", "Bearer not-the-secret"],
    ["the secret without Bearer", SECRET],
    ["a prefix of the secret", `Bearer ${SECRET.slice(0, -1)}`],
    ["the secret with a suffix", `Bearer ${SECRET}x`],
  ])("answers 401 when the Bearer secret is %s", async (_label, auth) => {
    expect((await call({ url: OK_URL }, auth)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
