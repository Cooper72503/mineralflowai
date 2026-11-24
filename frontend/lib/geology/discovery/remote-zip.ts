/**
 * Read single files out of a large remote ZIP archive with HTTP byte ranges,
 * without downloading the archive.
 *
 * The USGS scanned-log release ships each group of counties as one archive of
 * several gigabytes on a public S3 bucket that honours `Range`. The archive's
 * central directory sits at its end: read the end-of-central-directory record
 * (and its ZIP64 form for archives over 4 GB), read the directory, then fetch
 * and inflate only the entries a field needs. Every entry is checked against
 * the CRC-32 the archive records for it.
 */
import { crc32, inflateRawSync } from "node:zlib";

export type RangeFetcher = (url: string, init?: RequestInit) => Promise<Response>;
export interface ZipEntry { name: string; method: number; compressedSize: number; size: number; crc32: number; localHeaderOffset: number }
export interface ZipDirectory { url: string; archiveBytes: number; entries: ZipEntry[] }

const EOCD = 0x06054b50, ZIP64_LOCATOR = 0x07064b50, ZIP64_EOCD = 0x06064b50, CDH = 0x02014b50, LFH = 0x04034b50;
const TAIL = 65_557; // EOCD (22) + longest comment (65,535)

async function range(url: string, from: number, to: number, f: RangeFetcher): Promise<Buffer> {
  const r = await f(url, { headers: { Range: `bytes=${from}-${to}` } });
  if (r.status !== 206) throw Error(`The archive host answered HTTP ${r.status} to a byte-range request; partial retrieval is not possible.`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length !== to - from + 1) throw Error(`Asked for ${to - from + 1} bytes at ${from}, received ${b.length}.`);
  return b;
}

async function archiveSize(url: string, f: RangeFetcher): Promise<number> {
  const r = await f(url, { headers: { Range: "bytes=0-0" } });
  const total = Number(r.headers.get("content-range")?.match(/\/(\d+)$/)?.[1]);
  await r.arrayBuffer();
  if (r.status !== 206 || !Number.isFinite(total)) throw Error(`The archive host does not serve byte ranges (HTTP ${r.status}).`);
  return total;
}

/** Locate and parse the archive's central directory. */
export function parseCentralDirectory(cd: Buffer): ZipEntry[] {
  const out: ZipEntry[] = [];
  for (let p = 0; p + 46 <= cd.length;) {
    if (cd.readUInt32LE(p) !== CDH) throw Error(`Central directory is malformed at byte ${p}.`);
    const method = cd.readUInt16LE(p + 10), crc = cd.readUInt32LE(p + 16);
    let compressedSize = cd.readUInt32LE(p + 20), size = cd.readUInt32LE(p + 24);
    const nameLen = cd.readUInt16LE(p + 28), extraLen = cd.readUInt16LE(p + 30), commentLen = cd.readUInt16LE(p + 32);
    let localHeaderOffset = cd.readUInt32LE(p + 42);
    const name = cd.subarray(p + 46, p + 46 + nameLen).toString((cd.readUInt16LE(p + 8) & 0x800) ? "utf8" : "latin1");
    // ZIP64 extended information: only the fields saturated in the fixed header are present, in this order.
    for (let e = p + 46 + nameLen, end = e + extraLen; e + 4 <= end;) {
      const id = cd.readUInt16LE(e), len = cd.readUInt16LE(e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) { size = Number(cd.readBigUInt64LE(q)); q += 8; }
        if (compressedSize === 0xffffffff) { compressedSize = Number(cd.readBigUInt64LE(q)); q += 8; }
        if (localHeaderOffset === 0xffffffff) { localHeaderOffset = Number(cd.readBigUInt64LE(q)); }
      }
      e += 4 + len;
    }
    out.push({ name, method, compressedSize, size, crc32: crc, localHeaderOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export async function readZipDirectory(url: string, f: RangeFetcher = fetch): Promise<ZipDirectory> {
  const total = await archiveSize(url, f);
  const tailStart = Math.max(0, total - TAIL);
  const tail = await range(url, tailStart, total - 1, f);
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === EOCD) { at = i; break; }
  if (at < 0) throw Error("No end-of-central-directory record: this is not a ZIP archive.");
  let cdSize = tail.readUInt32LE(at + 12), cdOffset = tail.readUInt32LE(at + 16);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    const loc = at - 20;
    if (loc < 0 || tail.readUInt32LE(loc) !== ZIP64_LOCATOR) throw Error("ZIP64 archive without a ZIP64 locator.");
    const z64Offset = Number(tail.readBigUInt64LE(loc + 8));
    const z64 = z64Offset >= tailStart ? tail.subarray(z64Offset - tailStart, z64Offset - tailStart + 56) : await range(url, z64Offset, z64Offset + 55, f);
    if (z64.readUInt32LE(0) !== ZIP64_EOCD) throw Error("ZIP64 end-of-central-directory record not found where the locator points.");
    cdSize = Number(z64.readBigUInt64LE(40)); cdOffset = Number(z64.readBigUInt64LE(48));
  }
  const cd = cdOffset >= tailStart && cdOffset + cdSize <= total ? tail.subarray(cdOffset - tailStart, cdOffset - tailStart + cdSize) : await range(url, cdOffset, cdOffset + cdSize - 1, f);
  return { url, archiveBytes: total, entries: parseCentralDirectory(cd) };
}

/** Fetch, inflate and CRC-check one entry. */
export async function extractZipEntry(dir: ZipDirectory, entry: ZipEntry, f: RangeFetcher = fetch): Promise<Buffer> {
  const head = await range(dir.url, entry.localHeaderOffset, entry.localHeaderOffset + 29, f);
  if (head.readUInt32LE(0) !== LFH) throw Error(`No local file header for ${entry.name}.`);
  const dataStart = entry.localHeaderOffset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const raw = entry.compressedSize ? await range(dir.url, dataStart, dataStart + entry.compressedSize - 1, f) : Buffer.alloc(0);
  const data = entry.method === 0 ? raw : entry.method === 8 ? inflateRawSync(raw) : null;
  if (!data) throw Error(`${entry.name} uses compression method ${entry.method}, which is not supported.`);
  if (data.length !== entry.size) throw Error(`${entry.name}: expected ${entry.size} bytes, inflated ${data.length}.`);
  if (crc32(data) >>> 0 !== entry.crc32 >>> 0) throw Error(`${entry.name}: CRC-32 does not match the archive's record.`);
  return data;
}
