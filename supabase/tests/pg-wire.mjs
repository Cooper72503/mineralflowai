/**
 * Minimal PostgreSQL client for the RLS harness (no npm dependencies).
 *
 * Speaks the frontend/backend protocol v3 over TCP: startup, trust / cleartext / MD5 / SCRAM-SHA-256
 * authentication, the simple query protocol, and the extended protocol for parameterised queries (text
 * format). Errors carry the server's SQLSTATE in `error.code`, which the tenant matrix needs to tell
 * "permission denied" (42501) from "zero rows".
 *
 * Test tooling only. It is not used by the app, and it is only pointed at a local, disposable database.
 */
import net from "node:net";
import crypto from "node:crypto";

const TYPE_PARSERS = new Map([
  [16, v => v === "t"],
  [20, v => { const n = Number(v); return Number.isSafeInteger(n) ? n : v; }],
  [21, Number], [23, Number], [26, Number], [700, Number], [701, Number], [1700, Number],
  [114, v => JSON.parse(v)], [3802, v => JSON.parse(v)],
]);

function frame(type, body) {
  const len = Buffer.alloc(4); len.writeInt32BE(body.length + 4);
  return type ? Buffer.concat([Buffer.from(type), len, body]) : Buffer.concat([len, body]);
}
const cstr = s => Buffer.concat([Buffer.from(String(s), "utf8"), Buffer.from([0])]);
const int16 = n => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const int32 = n => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };

class PgError extends Error {
  constructor(fields) {
    super(fields.M ?? "PostgreSQL error");
    this.name = "PgError";
    this.code = fields.C ?? null;
    this.detail = fields.D ?? null;
    this.hint = fields.H ?? null;
    this.severity = fields.S ?? null;
  }
}

function parseFields(buf) {
  const out = {}; let i = 0;
  while (i < buf.length && buf[i] !== 0) {
    const key = String.fromCharCode(buf[i]); const end = buf.indexOf(0, i + 1);
    out[key] = buf.toString("utf8", i + 1, end); i = end + 1;
  }
  return out;
}

export class PgWireClient {
  constructor(url) {
    const u = new URL(url);
    this.host = u.hostname || "127.0.0.1";
    this.port = Number(u.port || 5432);
    this.user = decodeURIComponent(u.username || "postgres");
    this.password = decodeURIComponent(u.password || "");
    this.database = decodeURIComponent(u.pathname.replace(/^\//, "") || "postgres");
    this.buffer = Buffer.alloc(0);
    this.waiters = [];
    this.notices = [];
    this.queue = Promise.resolve();
  }

  async connect() {
    this.socket = net.connect({ host: this.host, port: this.port });
    this.socket.on("data", chunk => { this.buffer = Buffer.concat([this.buffer, chunk]); this.pump(); });
    this.socket.on("error", err => { this.failure = err; this.pump(); });
    this.socket.on("close", () => { this.closed = true; this.pump(); });
    await new Promise((resolve, reject) => { this.socket.once("connect", resolve); this.socket.once("error", reject); });
    const params = Buffer.concat([cstr("user"), cstr(this.user), cstr("database"), cstr(this.database), cstr("client_encoding"), cstr("UTF8"), Buffer.from([0])]);
    this.socket.write(frame(null, Buffer.concat([int32(196608), params])));
    let scram = null;
    for (;;) {
      const m = await this.next();
      if (m.type === "E") throw new PgError(parseFields(m.body));
      if (m.type === "R") {
        const kind = m.body.readInt32BE(0);
        if (kind === 0) continue;
        if (kind === 3) { this.socket.write(frame("p", cstr(this.password))); continue; }
        if (kind === 5) {
          const salt = m.body.subarray(4, 8);
          const inner = crypto.createHash("md5").update(this.password + this.user).digest("hex");
          const outer = crypto.createHash("md5").update(Buffer.concat([Buffer.from(inner), salt])).digest("hex");
          this.socket.write(frame("p", cstr("md5" + outer))); continue;
        }
        if (kind === 10) {
          const mechanisms = m.body.subarray(4).toString("utf8").split("\0").filter(Boolean);
          if (!mechanisms.includes("SCRAM-SHA-256")) throw new Error(`Unsupported SASL mechanisms: ${mechanisms.join(", ")}`);
          const nonce = crypto.randomBytes(18).toString("base64");
          scram = { nonce, clientFirstBare: `n=*,r=${nonce}` };
          const initial = Buffer.from(`n,,${scram.clientFirstBare}`, "utf8");
          this.socket.write(frame("p", Buffer.concat([cstr("SCRAM-SHA-256"), int32(initial.length), initial])));
          continue;
        }
        if (kind === 11) {
          const serverFirst = m.body.subarray(4).toString("utf8");
          const attrs = Object.fromEntries(serverFirst.split(",").map(p => [p[0], p.slice(2)]));
          if (!attrs.r?.startsWith(scram.nonce)) throw new Error("SCRAM server nonce mismatch");
          const salted = crypto.pbkdf2Sync(this.password.normalize("NFKC"), Buffer.from(attrs.s, "base64"), Number(attrs.i), 32, "sha256");
          const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();
          const clientKey = hmac(salted, "Client Key");
          const storedKey = crypto.createHash("sha256").update(clientKey).digest();
          const finalNoProof = `c=biws,r=${attrs.r}`;
          const authMessage = `${scram.clientFirstBare},${serverFirst},${finalNoProof}`;
          const signature = hmac(storedKey, authMessage);
          const proof = Buffer.from(clientKey.map((b, i) => b ^ signature[i]));
          scram.serverSignature = hmac(hmac(salted, "Server Key"), authMessage).toString("base64");
          this.socket.write(frame("p", Buffer.from(`${finalNoProof},p=${proof.toString("base64")}`, "utf8")));
          continue;
        }
        if (kind === 12) {
          const v = m.body.subarray(4).toString("utf8").replace(/^v=/, "");
          if (v !== scram?.serverSignature) throw new Error("SCRAM server signature mismatch");
          continue;
        }
        throw new Error(`Unsupported authentication request ${kind}`);
      }
      if (m.type === "Z") return this;
      // ParameterStatus (S), BackendKeyData (K), NoticeResponse (N): nothing to do at startup.
    }
  }

  pump() {
    while (this.waiters.length) {
      if (this.buffer.length >= 5) {
        const len = this.buffer.readInt32BE(1);
        if (this.buffer.length < len + 1) break;
        const type = String.fromCharCode(this.buffer[0]);
        const body = this.buffer.subarray(5, len + 1);
        this.buffer = this.buffer.subarray(len + 1);
        if (type === "N") { this.notices.push(parseFields(body)); continue; }
        this.waiters.shift().resolve({ type, body });
        continue;
      }
      if (this.failure || this.closed) { this.waiters.shift().reject(this.failure ?? new Error("Connection closed")); continue; }
      break;
    }
  }

  next() { return new Promise((resolve, reject) => { this.waiters.push({ resolve, reject }); this.pump(); }); }

  /** Read messages until ReadyForQuery; returns the last statement's result or throws its error. */
  async collect() {
    let fields = null, rows = [], last = { rows: [], fields: [], affectedRows: 0, command: null }, error = null;
    for (;;) {
      const m = await this.next();
      switch (m.type) {
        case "T": {
          const n = m.body.readInt16BE(0); let i = 2; fields = [];
          for (let k = 0; k < n; k++) {
            const end = m.body.indexOf(0, i); const name = m.body.toString("utf8", i, end); i = end + 1;
            const typeOid = m.body.readInt32BE(i + 6); i += 18;
            fields.push({ name, typeOid });
          }
          rows = []; break;
        }
        case "D": {
          const n = m.body.readInt16BE(0); let i = 2; const row = {};
          for (let k = 0; k < n; k++) {
            const len = m.body.readInt32BE(i); i += 4;
            const f = fields[k];
            if (len === -1) { row[f.name] = null; continue; }
            const text = m.body.toString("utf8", i, i + len); i += len;
            const parse = TYPE_PARSERS.get(f.typeOid);
            row[f.name] = parse ? parse(text) : text;
          }
          rows.push(row); break;
        }
        case "C": {
          const tag = m.body.toString("utf8", 0, m.body.length - 1);
          const count = Number(tag.split(" ").pop());
          last = { rows, fields: fields ?? [], affectedRows: Number.isFinite(count) ? count : 0, command: tag.split(" ")[0] };
          fields = null; rows = []; break;
        }
        case "I": last = { rows: [], fields: [], affectedRows: 0, command: null }; break;
        case "E": error = new PgError(parseFields(m.body)); break;
        case "Z": if (error) throw error; return last;
        default: break; // ParseComplete, BindComplete, NoData, ParameterStatus, etc.
      }
    }
  }

  run(task) { const p = this.queue.then(task); this.queue = p.catch(() => {}); return p; }

  /** Simple query protocol: one or more statements; returns the last statement's result. */
  exec(sql) { return this.run(async () => { this.socket.write(frame("Q", cstr(sql))); return this.collect(); }); }

  /** One statement, optionally with $1..$n text parameters (extended protocol). */
  query(sql, params) {
    if (!params || params.length === 0) return this.exec(sql);
    return this.run(async () => {
      const values = params.map(v => v === null || v === undefined ? null : typeof v === "object" ? JSON.stringify(v) : String(v));
      const bind = Buffer.concat([cstr(""), cstr(""), int16(0), int16(values.length),
        ...values.map(v => v === null ? int32(-1) : (b => Buffer.concat([int32(b.length), b]))(Buffer.from(v, "utf8"))), int16(0)]);
      this.socket.write(Buffer.concat([
        frame("P", Buffer.concat([cstr(""), cstr(sql), int16(0)])),
        frame("B", bind),
        frame("D", Buffer.concat([Buffer.from("P"), cstr("")])),
        frame("E", Buffer.concat([cstr(""), int32(0)])),
        frame("S", Buffer.alloc(0)),
      ]));
      return this.collect();
    });
  }

  async close() {
    if (!this.socket || this.closed) return;
    this.socket.write(frame("X", Buffer.alloc(0)));
    await new Promise(resolve => { this.socket.once("close", resolve); this.socket.end(); setTimeout(resolve, 500); });
  }
}

export async function connectPg(url) { return new PgWireClient(url).connect(); }
