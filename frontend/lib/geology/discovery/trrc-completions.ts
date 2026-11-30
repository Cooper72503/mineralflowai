/**
 * Discover and retrieve a well's electronic completion filings (Form W-2 and
 * G-1 packets) from the Railroad Commission's Completions system, then read each
 * W-2 PDF.
 *
 * Path (live 2026-11-23): EWA wellbore query → its signed "Completion" link →
 * CMPL search listing the well's packets → each packet's summary → the
 * generated W-2 PDF (viewPdfReportFormAction.do?method=cmplW2FormPdf). Filings
 * before electronic filing began are not in this system; their paper records
 * are TRRC imaged records, a separate source.
 */
import { parseW2, type W2Record } from "./w2";
import { retrying } from "./trrc-wells";

const EWA = "https://webapps2.rrc.texas.gov/EWA/wellboreQueryAction.do";
const CMPL = "https://webapps.rrc.texas.gov/CMPL/";
const HEADERS = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", Accept: "text/html,application/xhtml+xml,application/pdf" };

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
/** A form or imaged document in a completion packet (W-2, L-1, the L-1 log header, W-12, W-15 …). url is null when TRRC offers no view. */
export interface PacketAttachment { form: string; url: string | null; imaged: boolean }
export interface RetrievedFiling {
  packetId: string; packetType: string | null; submitted: string | null;
  url: string; retrievedAt: string; sha256: string; bytes: number;
  pdf: Uint8Array; text: string; record: W2Record | null; error: string | null;
  attachments?: PacketAttachment[];
}

/**
 * The packet's form table: every form and imaged attachment with its view link.
 * The imaged "L-1 Header" carries the logging company's header (depth reference,
 * logged interval, mud resistivities, bottom-hole temperature).
 */
export function packetAttachments(summaryHtml: string): PacketAttachment[] {
  const out: PacketAttachment[] = [];
  for (const row of summaryHtml.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const form = row[1].match(/<td align="left">\s*<div align="left">([^<]+)<\/div>/)?.[1]?.trim();
    if (!form) continue;
    const href = row[1].match(/<a href="([^"]+)"/)?.[1]?.replace(/&amp;/g, "&") ?? null;
    out.push({ form, url: href ? new URL(href, CMPL).href : null, imaged: !!href && /\/dpimages\//.test(href) });
  }
  return out;
}
export interface CompletionDiscovery { api10: string; status: "found" | "none_on_file" | "failed"; detail: string; filings: RetrievedFiling[] }

const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(/,(?=\s*\w+=)/).map(s => s.split(";")[0].trim()).filter(Boolean).join("; ");

/** Page text, one line per printed row, from a PDF's text layer. */
export async function pdfLines(pdf: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { pageTextFromItems } = await import("../../trrc/sales/pdf-text");
  const doc = await pdfjs.getDocument({ data: pdf.slice(0), disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) { const p = await doc.getPage(i); pages.push(pageTextFromItems((await p.getTextContent()).items as never)); }
  await doc.destroy();
  return pages.join("\n");
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes.slice(0));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Read each packet's summary and its generated W-2 (or G-1) form. */
async function readPackets(packets: { href: string; id: string }[], cookie: string, fetcher: Fetcher): Promise<{ detail: string; filings: RetrievedFiling[] }> {
  const filings: RetrievedFiling[] = [];
  for (const p of packets) {
    const summary = await fetcher(p.href, { headers: { ...HEADERS, Cookie: cookie } });
    const sh = await summary.text();
    const typeLabel = sh.match(/Packet Type[^<]*<\/[^>]+>\s*<[^>]+>\s*([^<]+)/i)?.[1]?.trim() ?? null;
    const attachments = packetAttachments(sh);
    const pdfHref = sh.match(/viewPdfReportFormAction\.do\?method=(cmplW2FormPdf|cmplG1FormPdf)&(?:amp;)?packetSummaryId=\d+/)?.[0]?.replace(/&amp;/g, "&");
    if (!pdfHref) { filings.push({ packetId: p.id, packetType: typeLabel, submitted: null, url: p.href, retrievedAt: new Date().toISOString(), sha256: "", bytes: 0, pdf: new Uint8Array(), text: "", record: null, error: "The packet offers no W-2 or G-1 form PDF.", attachments }); continue; }
    const url = new URL(`/CMPL/${pdfHref}`, CMPL).href;
    const f = await fetcher(url, { headers: { ...HEADERS, Cookie: [cookie, cookieOf(summary)].filter(Boolean).join("; ") } });
    const pdf = new Uint8Array(await f.arrayBuffer());
    const isPdf = new TextDecoder().decode(pdf.subarray(0, 5)) === "%PDF-";
    const text = isPdf ? await pdfLines(pdf) : "";
    filings.push({ packetId: p.id, packetType: /G1/.test(pdfHref) ? "G-1" : "W-2", submitted: null, url, retrievedAt: new Date().toISOString(), sha256: await sha256(pdf), bytes: pdf.length, pdf, text,
      record: isPdf && /W2/.test(pdfHref) ? parseW2(text) : null, error: isPdf ? null : `TRRC returned ${f.headers.get("content-type") ?? "a non-PDF"} instead of the form.`, attachments });
  }
  return { detail: `${filings.length} electronic completion filing(s).`, filings };
}

/**
 * The well's packets from the Completions public search by API (one session,
 * about a second). Null when the search itself fails, so the caller can fall
 * back to the wellbore-query route; an empty list means none are on file.
 */
async function cmplSearchPackets(api8: string, fetcher: Fetcher): Promise<{ packets: { href: string; id: string }[]; cookie: string } | null> {
  const SEARCH = `${CMPL}publicSearchAction.do`;
  try {
    const g = await fetcher(SEARCH, { headers: HEADERS });
    const cookie = cookieOf(g); await g.text();
    const body = new URLSearchParams({ "formData.methodHndlr.inputValue": "search", "searchArgs.apiNoHndlr.inputValue": api8, "formData.actionFlagHndlr.inputValue": "0" });
    // The search occasionally answers with an application-error page under load; one retry after a pause, then the fallback route.
    let r = await fetcher(SEARCH, { method: "POST", headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie }, body });
    let html = await r.text();
    if (!r.ok || /Application Error|General Exception/.test(html)) {
      await new Promise(res => setTimeout(res, 3000));
      r = await fetcher(SEARCH, { method: "POST", headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie }, body });
      html = await r.text();
    }
    if (!r.ok || /Application Error|General Exception/.test(html)) return null;
    const packets = [...html.matchAll(/href="(\?packetSummaryId=(\d+)[^"]*)"/g)].map(m => ({ href: `${SEARCH}${m[1].replace(/&amp;/g, "&")}`, id: m[2] }));
    const count = html.replace(/<[^>]+>/g, " ").match(/(\d[\d,]*)\s+results?\b/)?.[1];
    // An empty list counts as "none on file" only when the page says so; otherwise use the fallback route.
    if (!packets.length && count !== "0" && !/No (?:&#0?39;|')?Packet(?:&#0?39;|')? records found|No Records Found/i.test(html)) return null;
    return { packets, cookie: [cookie, cookieOf(r)].filter(Boolean).join("; ") };
  } catch { return null; }
}

export async function discoverCompletionFilings(api10: string, rawFetcher: Fetcher = fetch, maxFilings = 10): Promise<CompletionDiscovery> {
  // TRRC stalls and resets connections under load: every request gets a time limit and retries.
  const fetcher = retrying(rawFetcher);
  const api8 = api10.slice(2);
  try {
    // Fast route: the Completions public search by API. The wellbore-query route below is the fallback.
    const direct = await cmplSearchPackets(api8, fetcher);
    if (direct && !direct.packets.length) return { api10, status: "none_on_file", detail: "No electronic completion filings are on file (Completions search by API).", filings: [] };
    if (direct) {
      const read = await readPackets([...new Map(direct.packets.map(p => [p.id, p])).values()].slice(0, maxFilings), direct.cookie, fetcher);
      // The search matches by API; a filing for another well (a parse of the form's own API) is set aside, not used.
      const own = read.filings.filter(f => !f.record?.api10 || f.record.api10 === api10), other = read.filings.length - own.length;
      return { api10, status: "found", detail: `${own.length} electronic completion filing(s)${other ? `; ${other} filing(s) for another API set aside` : ""}.`, filings: own };
    }
    const g = await fetcher(EWA, { headers: HEADERS });
    const session = g.headers.get("set-cookie")?.match(/JSESSIONID=([^;]+)/)?.[1];
    await g.text();
    if (!session) return { api10, status: "failed", detail: "TRRC did not open a wellbore-query session.", filings: [] };
    const body = new URLSearchParams({ "searchArgs.apiNoPrefixArg": api8.slice(0, 3), "searchArgs.apiNoSuffixArg": api8.slice(3), "searchArgs.scheduleTypeArg": "Both", methodToCall: "search" });
    const w = await fetcher(`${EWA};jsessionid=${session}`, { method: "POST", headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded", Cookie: `JSESSIONID=${session}` }, body });
    const html = await w.text();
    const at = html.indexOf(">Completion<");
    const link = at < 0 ? null : html.slice(Math.max(0, at - 700), at).match(/value="\{&quot;url&quot;: &quot;([^&]+(?:&amp;[^&]+)*)&quot;/)?.[1]?.replace(/&amp;/g, "&");
    if (!link) return { api10, status: "none_on_file", detail: "The wellbore query offers no completion link for this API.", filings: [] };
    const s = await fetcher(link, { headers: HEADERS });
    const listing = await s.text();
    if (/no .{0,20}records found|0 results/i.test(listing)) return { api10, status: "none_on_file", detail: "No electronic completion filings are on file.", filings: [] };
    const packets = [...listing.matchAll(/href="(ewaSearchAction\.do[^"]*?packetSummaryId=(\d+)[^"]*)"/g)].map(m => ({ href: new URL(m[1].replace(/&amp;/g, "&"), CMPL).href, id: m[2] }));
    const unique = [...new Map(packets.map(p => [p.id, p])).values()].slice(0, maxFilings);
    return { api10, status: "found", ...(await readPackets(unique, cookieOf(s), fetcher)) };
  } catch (e) {
    return { api10, status: "failed", detail: `TRRC completions query failed: ${e instanceof Error ? e.message : String(e)}`, filings: [] };
  }
}
