import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractZipEntry, readZipDirectory, type RangeFetcher } from "../remote-zip";

/** A minimal ZIP writer (stored or deflated entries), optionally with ZIP64 end records as archives over 4 GB carry. */
function buildZip(files: { name: string; data: Buffer; deflate: boolean }[], zip64 = false): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const body = f.deflate ? deflateRawSync(f.data) : f.data, name = Buffer.from(f.name), crc = crc32(f.data) >>> 0;
    const lfh = Buffer.alloc(30); lfh.writeUInt32LE(0x04034b50, 0); lfh.writeUInt16LE(20, 4); lfh.writeUInt16LE(f.deflate ? 8 : 0, 8);
    lfh.writeUInt32LE(crc, 14); lfh.writeUInt32LE(body.length, 18); lfh.writeUInt32LE(f.data.length, 22); lfh.writeUInt16LE(name.length, 26);
    const cdh = Buffer.alloc(46); cdh.writeUInt32LE(0x02014b50, 0); cdh.writeUInt16LE(20, 4); cdh.writeUInt16LE(20, 6); cdh.writeUInt16LE(f.deflate ? 8 : 0, 10);
    cdh.writeUInt32LE(crc, 16); cdh.writeUInt32LE(body.length, 20); cdh.writeUInt32LE(f.data.length, 24); cdh.writeUInt16LE(name.length, 28); cdh.writeUInt32LE(offset, 42);
    parts.push(lfh, name, body); central.push(cdh, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central), cdOffset = offset;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
  if (!zip64) { eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(cdOffset, 16); return Buffer.concat([...parts, cd, eocd]); }
  eocd.writeUInt32LE(0xffffffff, 12); eocd.writeUInt32LE(0xffffffff, 16);
  const z64 = Buffer.alloc(56); z64.writeUInt32LE(0x06064b50, 0); z64.writeBigUInt64LE(BigInt(44), 4); z64.writeBigUInt64LE(BigInt(files.length), 24); z64.writeBigUInt64LE(BigInt(files.length), 32);
  z64.writeBigUInt64LE(BigInt(cd.length), 40); z64.writeBigUInt64LE(BigInt(cdOffset), 48);
  const loc = Buffer.alloc(20); loc.writeUInt32LE(0x07064b50, 0); loc.writeBigUInt64LE(BigInt(cdOffset + cd.length), 8); loc.writeUInt32LE(1, 16);
  return Buffer.concat([...parts, cd, z64, loc, eocd]);
}

/** Serves byte ranges of an in-memory archive and records every range asked for. */
function rangeServer(archive: Buffer, { honourRanges = true } = {}) {
  const asked: string[] = [];
  const f: RangeFetcher = async (_url, init) => {
    const h = (init?.headers ?? {}) as Record<string, string>;
    const m = h.Range?.match(/^bytes=(\d+)-(\d+)$/);
    if (!m || !honourRanges) return new Response(new Uint8Array(archive), { status: 200 });
    asked.push(h.Range);
    const from = Number(m[1]), to = Math.min(Number(m[2]), archive.length - 1);
    return new Response(new Uint8Array(archive.subarray(from, to + 1)), { status: 206, headers: { "content-range": `bytes ${from}-${to}/${archive.length}` } });
  };
  return { f, asked };
}

const scan = Buffer.from("%PDF-1.4 scanned log ".repeat(4000));
const files = [
  { name: "PDF_LogScan_Dataset_Counties_F-G/Gaines_083/", data: Buffer.alloc(0), deflate: false },
  { name: "PDF_LogScan_Dataset_Counties_F-G/Gaines_083/0830002.pdf", data: scan, deflate: true },
  { name: "PDF_LogScan_Dataset_Counties_F-G/Gaines_083/0830106.pdf", data: Buffer.from("stored entry"), deflate: false },
];

describe("remote ZIP entries by byte range", () => {
  for (const zip64 of [false, true]) {
    it(`reads the central directory and extracts one entry without the rest of the archive (${zip64 ? "ZIP64" : "classic"} end records)`, async () => {
      const archive = buildZip(files, zip64);
      const { f, asked } = rangeServer(archive);
      const dir = await readZipDirectory("https://example.test/archive.zip", f);
      expect(dir.archiveBytes).toBe(archive.length);
      expect(dir.entries.map(e => e.name)).toEqual(files.map(x => x.name));
      const entry = dir.entries.find(e => e.name.endsWith("/0830002.pdf"))!;
      expect(entry).toMatchObject({ method: 8, size: scan.length });
      asked.length = 0;
      expect((await extractZipEntry(dir, entry, f)).equals(scan)).toBe(true);
      expect(asked).toHaveLength(2); // the local header, then only this entry's bytes
      expect((await extractZipEntry(dir, dir.entries[2], f)).toString()).toBe("stored entry");
    });
  }
  it("refuses a host that ignores byte ranges rather than downloading the whole archive", async () => {
    const { f } = rangeServer(buildZip(files), { honourRanges: false });
    await expect(readZipDirectory("https://example.test/archive.zip", f)).rejects.toThrow(/does not serve byte ranges/);
  });
  it("rejects an entry whose bytes do not match the archive's CRC-32", async () => {
    const archive = buildZip(files);
    const { f } = rangeServer(archive);
    const dir = await readZipDirectory("https://example.test/archive.zip", f);
    const stored = dir.entries[2];
    archive[stored.localHeaderOffset + 30 + Buffer.byteLength(stored.name)] ^= 0xff; // corrupt one byte of the stored data
    await expect(extractZipEntry(dir, stored, f)).rejects.toThrow(/CRC-32 does not match/);
  });
});
