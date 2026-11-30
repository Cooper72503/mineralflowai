/**
 * Minimal ESRI shapefile reader (.shp geometry, .dbf attributes, .prj text) for
 * the point, polyline and polygon layers public agencies publish. Z and M values
 * are ignored; MineralFlow reads the elevation or thickness from attributes.
 * Null shapes (and unsupported types such as multipoint) come back as type
 * "null" with no parts, so attribute rows stay aligned with their geometry.
 */
export type Ring = [number, number][];
export interface ShapeRecord { type: "point" | "polyline" | "polygon" | "null"; parts: Ring[]; attributes: Record<string, string | number | null> }

const TYPE: Record<number, ShapeRecord["type"]> = { 1: "point", 11: "point", 21: "point", 3: "polyline", 13: "polyline", 23: "polyline", 5: "polygon", 15: "polygon", 25: "polygon" };

export function readDbf(buf: Uint8Array): Record<string, string | number | null>[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = dv.getUint32(4, true), headerLen = dv.getUint16(8, true), recLen = dv.getUint16(10, true);
  const fields: { name: string; type: string; len: number }[] = [];
  for (let i = 32; buf[i] !== 0x0d && i < headerLen; i += 32) fields.push({ name: new TextDecoder("latin1").decode(buf.subarray(i, i + 11)).replace(/\0.*$/, ""), type: String.fromCharCode(buf[i + 11]), len: buf[i + 16] });
  const out: Record<string, string | number | null>[] = [];
  const dec = new TextDecoder("latin1");
  for (let r = 0; r < n; r++) {
    let off = headerLen + r * recLen + 1;
    const rec: Record<string, string | number | null> = {};
    for (const f of fields) {
      const raw = dec.decode(buf.subarray(off, off + f.len)).trim(); off += f.len;
      rec[f.name] = raw === "" ? null : f.type === "N" || f.type === "F" ? (Number.isFinite(Number(raw)) ? Number(raw) : null) : raw;
    }
    out.push(rec);
  }
  return out;
}

export function readShp(buf: Uint8Array): { type: ShapeRecord["type"]; parts: Ring[] }[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const fileLen = dv.getInt32(24, false) * 2;
  const out: { type: ShapeRecord["type"]; parts: Ring[] }[] = [];
  for (let off = 100; off + 8 <= fileLen;) {
    const contentLen = dv.getInt32(off + 4, false) * 2, rec = off + 8, st = dv.getInt32(rec, true);
    const type = TYPE[st];
    if (st === 0 || !type) { out.push({ type: "null", parts: [] }); off = rec + contentLen; continue; }
    if (type === "point") out.push({ type, parts: [[[dv.getFloat64(rec + 4, true), dv.getFloat64(rec + 12, true)]]] });
    else {
      const nParts = dv.getInt32(rec + 36, true), nPts = dv.getInt32(rec + 40, true), partsAt = rec + 44, ptsAt = partsAt + 4 * nParts;
      const starts = Array.from({ length: nParts }, (_, k) => dv.getInt32(partsAt + 4 * k, true));
      const parts: Ring[] = starts.map((s, k) => { const e = k + 1 < nParts ? starts[k + 1] : nPts, ring: Ring = []; for (let p = s; p < e; p++) ring.push([dv.getFloat64(ptsAt + 16 * p, true), dv.getFloat64(ptsAt + 16 * p + 8, true)]); return ring; });
      out.push({ type, parts });
    }
    off = rec + contentLen;
  }
  return out;
}

export function readShapefile(shp: Uint8Array, dbf: Uint8Array): ShapeRecord[] {
  const g = readShp(shp), a = readDbf(dbf);
  if (g.length !== a.length) throw Error(`Shapefile has ${g.length} shapes but ${a.length} attribute rows.`);
  return g.map((x, k) => ({ ...x, attributes: a[k] }));
}
