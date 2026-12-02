/**
 * Minimal spreadsheet readers for the TRRC monthly Well Log Lists.
 *
 * TRRC has published these lists since July 2006 in three containers: legacy Excel
 * workbooks (.xls: BIFF5/BIFF8 inside an OLE2 compound file), Office Open XML
 * workbooks (.xlsx) and zip archives holding either. Only cell values are needed
 * (strings and numbers), so this reads cell records and ignores formatting.
 * No third-party parser is involved; malformed input throws with a reason.
 */
import { inflateRawSync } from "node:zlib";
import { parseCentralDirectory } from "../discovery/remote-zip";

export type Cell = string | number | boolean | null;
export interface Sheet { name: string; rows: Cell[][] }

// ── zip ──────────────────────────────────────────────────────────────────

export interface LocalZipEntry { name: string; bytes: Buffer }

/** Every file in a zip archive held in memory. */
export function unzipAll(zip: Buffer): LocalZipEntry[] {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw Error("Not a zip archive (no end-of-central-directory record).");
  const cdSize = zip.readUInt32LE(eocd + 12), cdOffset = zip.readUInt32LE(eocd + 16);
  const entries = parseCentralDirectory(zip.subarray(cdOffset, cdOffset + cdSize));
  return entries.filter(e => !e.name.endsWith("/")).map(e => {
    const h = e.localHeaderOffset;
    if (zip.readUInt32LE(h) !== 0x04034b50) throw Error(`Zip entry ${e.name} has no local header.`);
    const start = h + 30 + zip.readUInt16LE(h + 26) + zip.readUInt16LE(h + 28);
    const raw = zip.subarray(start, start + e.compressedSize);
    const bytes = e.method === 0 ? Buffer.from(raw) : e.method === 8 ? inflateRawSync(raw) : null;
    if (!bytes) throw Error(`Zip entry ${e.name} uses compression method ${e.method}, which is not supported.`);
    return { name: e.name, bytes };
  });
}

// ── xlsx (Office Open XML) ───────────────────────────────────────────────

const XML_ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unxml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : XML_ENT[e.toLowerCase()]));
const textOf = (xml: string) => unxml([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(""));
const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

export function readXlsx(bytes: Buffer): Sheet[] {
  const files = new Map(unzipAll(bytes).map(e => [e.name.replace(/^\/+/, ""), e.bytes.toString("utf8")]));
  const wb = files.get("xl/workbook.xml");
  if (!wb) throw Error("Not an xlsx workbook (no xl/workbook.xml).");
  const rels = new Map([...(files.get("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b[^>]*>/g)].map(m => [m[0].match(/\bId="([^"]+)"/)?.[1] ?? "", m[0].match(/\bTarget="([^"]+)"/)?.[1] ?? ""]));
  const shared = [...(files.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1]));
  return [...wb.matchAll(/<sheet\b[^>]*>/g)].map(m => {
    const name = unxml(m[0].match(/\bname="([^"]*)"/)?.[1] ?? "");
    const rid = m[0].match(/\br:id="([^"]+)"/)?.[1] ?? "";
    const target = (rels.get(rid) ?? "").replace(/^\/?(xl\/)?/, "xl/");
    const xml = files.get(target);
    if (!xml) throw Error(`Sheet ${name} (${target}) is missing from the workbook.`);
    const rows: Cell[][] = [];
    for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const ri = Number(r[1].match(/\br="(\d+)"/)?.[1] ?? rows.length + 1) - 1;
      const row: Cell[] = [];
      let next = 0;
      for (const c of r[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1], body = c[2] ?? "";
        const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
        const ci = ref ? colIndex(ref) : next;
        next = ci + 1;
        const t = attrs.match(/\bt="([^"]+)"/)?.[1];
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let val: Cell = null;
        if (t === "s" && v !== undefined) val = shared[Number(v)] ?? null;
        else if (t === "inlineStr") val = textOf(body);
        else if (t === "str" || t === "e") val = v === undefined ? null : unxml(v);
        else if (t === "b") val = v === "1";
        else if (v !== undefined) { const n = Number(v); val = Number.isFinite(n) ? n : unxml(v); }
        row[ci] = val;
      }
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
      rows[ri] = row;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    return { name, rows };
  });
}

// ── xls (OLE2 compound file + BIFF5/BIFF8) ──────────────────────────────

const ENDOFCHAIN = 0xfffffffe, FREESECT = 0xffffffff;

/** The named stream of an OLE2 compound file (e.g. "Workbook"). */
export function cfbStream(buf: Buffer, names: string[]): Buffer | null {
  return cfbStreams(buf, n => names.some(x => x.toLowerCase() === n.toLowerCase()))[0]?.data ?? null;
}

/** Every stream of an OLE2 compound file whose name passes `match`, in directory order (storages are not distinguished). */
export function cfbStreams(buf: Buffer, match: (name: string) => boolean): { name: string; data: Buffer }[] {
  if (buf.readUInt32LE(0) !== 0xe011cfd0 || buf.readUInt32LE(4) !== 0xe11ab1a1) throw Error("Not an OLE2 compound file.");
  const sectorSize = 1 << buf.readUInt16LE(0x1e), miniSize = 1 << buf.readUInt16LE(0x20);
  const nFat = buf.readUInt32LE(0x2c), dirStart = buf.readUInt32LE(0x30), cutoff = buf.readUInt32LE(0x38);
  const miniFatStart = buf.readUInt32LE(0x3c), nMiniFat = buf.readUInt32LE(0x40);
  let difatSector = buf.readUInt32LE(0x44);
  const sector = (i: number) => { const o = (i + 1) * sectorSize; return buf.subarray(o, Math.min(buf.length, o + sectorSize)); };
  // FAT sector list: 109 entries in the header, the rest in DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < nFat; i++) { const s = buf.readUInt32LE(0x4c + i * 4); if (s !== FREESECT) fatSectors.push(s); }
  for (let guard = 0; difatSector !== ENDOFCHAIN && difatSector !== FREESECT && fatSectors.length < nFat && guard < 1e5; guard++) {
    const d = sector(difatSector), per = sectorSize / 4 - 1;
    for (let i = 0; i < per && fatSectors.length < nFat; i++) { const s = d.readUInt32LE(i * 4); if (s !== FREESECT) fatSectors.push(s); }
    difatSector = d.readUInt32LE(per * 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors) { const d = sector(s); for (let i = 0; i + 4 <= d.length; i += 4) fat.push(d.readUInt32LE(i)); }
  const chain = (start: number, table: number[]) => { const out: number[] = []; const seen = new Set<number>(); for (let s = start; s !== ENDOFCHAIN && s !== FREESECT && s < table.length + 1 && !seen.has(s); s = table[s]) { seen.add(s); out.push(s); } return out; };
  const read = (start: number) => Buffer.concat(chain(start, fat).map(sector));
  const dir = read(dirStart);
  const entries: { name: string; type: number; start: number; size: number }[] = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nl = dir.readUInt16LE(o + 0x40);
    entries.push({ name: dir.subarray(o, o + Math.max(0, nl - 2)).toString("utf16le"), type: dir[o + 0x42], start: dir.readUInt32LE(o + 0x74), size: dir.readUInt32LE(o + 0x78) });
  }
  const root = entries.find(e => e.type === 5);
  // Small streams live in the mini stream (the root entry's data), allocated by the mini FAT.
  let mini: { fat: number[]; stream: Buffer } | null = null;
  const miniOf = () => {
    if (!mini) {
      const mfat: number[] = [];
      for (const s of chain(miniFatStart, fat).slice(0, nMiniFat)) { const d = sector(s); for (let i = 0; i + 4 <= d.length; i += 4) mfat.push(d.readUInt32LE(i)); }
      mini = { fat: mfat, stream: root ? read(root.start) : Buffer.alloc(0) };
    }
    return mini;
  };
  return entries.filter(e => e.type === 2 && match(e.name)).map(e => {
    if (e.size >= cutoff || !root) return { name: e.name, data: read(e.start).subarray(0, e.size) };
    const m = miniOf();
    return { name: e.name, data: Buffer.concat(chain(e.start, m.fat).map(i => m.stream.subarray(i * miniSize, (i + 1) * miniSize))).subarray(0, e.size) };
  });
}

/** The value an RK record encodes. */
export function rkValue(rk: number): number {
  let v: number;
  if (rk & 2) v = rk >> 2;
  else { const b = Buffer.alloc(8); b.writeUInt32LE(0, 0); b.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4); v = b.readDoubleLE(0); }
  return rk & 1 ? v / 100 : v;
}

/**
 * Cell values from a BIFF5/BIFF8 workbook stream. Strings in BIFF8's shared string
 * table may be split across CONTINUE records, each of which restarts with a fresh
 * compression flag byte; this follows those rules.
 */
export function readBiff(wb: Buffer): Sheet[] {
  type Rec = { type: number; data: Buffer; offset: number };
  const recs: Rec[] = [];
  for (let o = 0; o + 4 <= wb.length;) {
    const type = wb.readUInt16LE(o), len = wb.readUInt16LE(o + 2);
    recs.push({ type, data: wb.subarray(o + 4, o + 4 + len), offset: o });
    o += 4 + len;
  }
  const bof = recs.find(r => r.type === 0x0809);
  if (!bof) throw Error("No BIFF BOF record; not an Excel 95–2003 workbook.");
  const biff8 = bof.data.readUInt16LE(0) === 0x0600;
  const latin = (b: Buffer) => b.toString("latin1");
  // Shared strings (BIFF8 only): the SST record plus its CONTINUE records.
  const sst: string[] = [];
  const sstAt = recs.findIndex(r => r.type === 0x00fc);
  if (sstAt >= 0) {
    const parts = [recs[sstAt].data];
    for (let i = sstAt + 1; i < recs.length && recs[i].type === 0x003c; i++) parts.push(recs[i].data);
    let part = 0, pos = 8;
    const unique = parts[0].readUInt32LE(4);
    const need = (n: number) => { if (pos + n > parts[part].length && pos >= parts[part].length) { part++; pos = 0; } };
    const u8 = () => { need(1); return parts[part][pos++]; };
    const u16 = () => { need(2); const v = parts[part].readUInt16LE(pos); pos += 2; return v; };
    const u32 = () => { need(4); const v = parts[part].readUInt32LE(pos); pos += 4; return v; };
    const skip = (n: number) => { while (n > 0) { if (pos >= parts[part].length) { part++; pos = 0; if (part >= parts.length) return; } const k = Math.min(n, parts[part].length - pos); pos += k; n -= k; } };
    for (let s = 0; s < unique && part < parts.length; s++) {
      const cch = u16(); let flags = u8();
      const runs = flags & 8 ? u16() : 0, ext = flags & 4 ? u32() : 0;
      let out = "", left = cch;
      while (left > 0) {
        if (pos >= parts[part].length) { part++; pos = 0; if (part >= parts.length) break; flags = (flags & ~1) | (parts[part][pos++] & 1); }
        const wide = flags & 1, avail = Math.floor((parts[part].length - pos) / (wide ? 2 : 1)), n = Math.min(left, avail);
        const chunk = parts[part].subarray(pos, pos + n * (wide ? 2 : 1));
        out += wide ? chunk.toString("utf16le") : latin(chunk);
        pos += chunk.length; left -= n;
        if (n === 0 && left > 0 && pos < parts[part].length) break; // malformed
      }
      skip(runs * 4 + ext);
      sst.push(out);
    }
  }
  const uniString = (d: Buffer, at: number, lenBytes: 1 | 2): string => {
    const cch = lenBytes === 2 ? d.readUInt16LE(at) : d[at];
    if (!biff8) return latin(d.subarray(at + lenBytes, at + lenBytes + cch));
    const flags = d[at + lenBytes], wide = flags & 1;
    let p = at + lenBytes + 1 + (flags & 8 ? 2 : 0) + (flags & 4 ? 4 : 0);
    return wide ? d.subarray(p, (p += cch * 2)).toString("utf16le") : latin(d.subarray(p, p + cch));
  };
  // Sheets: BOUNDSHEET records give each worksheet's name and the stream offset of its BOF.
  const bounds = recs.filter(r => r.type === 0x0085).map(r => ({ offset: r.data.readUInt32LE(0), kind: r.data[5], name: biff8 ? uniString(r.data, 6, 1) : latin(r.data.subarray(7, 7 + r.data[6])) }));
  const sheets: Sheet[] = [];
  for (const b of bounds.filter(x => x.kind === 0)) {
    let i = recs.findIndex(r => r.offset === b.offset);
    if (i < 0) throw Error(`Sheet ${b.name} has no BOF at offset ${b.offset}.`);
    const rows: Cell[][] = [];
    const set = (r: number, c: number, v: Cell) => { (rows[r] ??= [])[c] = v; };
    let pendingFormula: [number, number] | null = null;
    for (i++; i < recs.length && recs[i].type !== 0x000a; i++) {
      const { type, data: d } = recs[i];
      if (type === 0x00fd) set(d.readUInt16LE(0), d.readUInt16LE(2), sst[d.readUInt32LE(6)] ?? null);
      else if (type === 0x0204 || type === 0x00d6) set(d.readUInt16LE(0), d.readUInt16LE(2), uniString(d, 6, 2));
      else if (type === 0x0203) set(d.readUInt16LE(0), d.readUInt16LE(2), d.readDoubleLE(6));
      else if (type === 0x027e) set(d.readUInt16LE(0), d.readUInt16LE(2), rkValue(d.readUInt32LE(6)));
      else if (type === 0x00bd) { const r = d.readUInt16LE(0), c0 = d.readUInt16LE(2); for (let k = 0; 4 + k * 6 + 6 <= d.length - 2; k++) set(r, c0 + k, rkValue(d.readUInt32LE(4 + k * 6 + 2))); }
      else if (type === 0x0205) set(d.readUInt16LE(0), d.readUInt16LE(2), d[7] ? null : d[6] === 1);
      else if (type === 0x0006) {
        const r = d.readUInt16LE(0), c = d.readUInt16LE(2);
        if (d.readUInt16LE(12) === 0xffff) { if (d[6] === 0) pendingFormula = [r, c]; else if (d[6] === 1) set(r, c, d[8] === 1); else set(r, c, null); }
        else set(r, c, d.readDoubleLE(6));
      } else if (type === 0x0207 && pendingFormula) { set(pendingFormula[0], pendingFormula[1], uniString(d, 0, 2)); pendingFormula = null; }
    }
    for (let r = 0; r < rows.length; r++) { const row = (rows[r] ??= []); for (let c = 0; c < row.length; c++) if (row[c] === undefined) row[c] = null; }
    sheets.push({ name: b.name, rows });
  }
  return sheets;
}

export function readXls(bytes: Buffer): Sheet[] {
  const wb = cfbStream(bytes, ["Workbook", "Book"]);
  if (!wb) throw Error("The compound file holds no Workbook stream.");
  return readBiff(wb);
}

/** Sheets of a workbook (.xls or .xlsx), or of the workbooks inside a zip. */
export function readWorkbook(bytes: Buffer): { file: string | null; sheets: Sheet[] }[] {
  if (bytes.readUInt32LE(0) === 0xe011cfd0) {
    if (cfbStream(bytes, ["Workbook", "Book"])) return [{ file: null, sheets: readXls(bytes) }];
    // An Outlook message (.msg) carrying the list as an attachment: TRRC published July 2025 this way.
    const names = cfbStreams(bytes, n => n === "__substg1.0_3707001F").map(x => x.data.toString("utf16le").replace(/\0+$/, ""));
    const data = cfbStreams(bytes, n => n === "__substg1.0_37010102");
    if (!data.length) throw Error("The compound file is neither a workbook nor a message with an attachment.");
    return data.flatMap((a, i) => /\.(xlsx?|zip)$/i.test(names[i] ?? ".xls") || a.data.readUInt32LE(0) === 0xe011cfd0 || a.data.readUInt32LE(0) === 0x04034b50 ? readWorkbook(a.data).map(w => ({ file: names[i] ?? `attachment ${i + 1}`, sheets: w.sheets })) : []);
  }
  if (bytes.readUInt32LE(0) !== 0x04034b50) throw Error("Neither an Excel workbook nor a zip archive.");
  const entries = unzipAll(bytes);
  if (entries.some(e => e.name === "xl/workbook.xml")) return [{ file: null, sheets: readXlsx(bytes) }];
  const books = entries.filter(e => /\.(xlsx?|msg)$/i.test(e.name) && !/(^|\/)(__MACOSX|\._)/.test(e.name));
  if (!books.length) throw Error(`The archive holds no workbook (${entries.map(e => e.name).join(", ") || "empty"}).`);
  return books.flatMap(e => readWorkbook(e.bytes).map(w => ({ file: e.name, sheets: w.sheets })));
}
