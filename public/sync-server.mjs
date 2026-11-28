// sync-server.mjs  (v2: two-way merge)
// Run from your project folder: node public/sync-server.mjs   then open http://localhost:4000
import http from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import dotenv from "dotenv";
import { createClient } from "@libsql/client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });     // .env next to this file
dotenv.config({ path: path.join(__dirname, "../.env") });  // or .env in the parent folder

const PORT = Number(process.env.SYNC_PORT || 4000);
// When the same row differs on both sides and there is no updated_at column, this side wins.
const DEFAULT_WINNER = process.env.CONFLICT_WINNER === "local" ? "local" : "turso";

if (!process.env.TURSO_DATABASE_URL) {
  console.error("Missing TURSO_DATABASE_URL in .env");
  process.exit(1);
}

const turso = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});
const localUrl =
  process.env.LOCAL_DB_URL || pathToFileURL(path.join(__dirname, "../data/toolyard.db")).href;
const local = createClient({ url: localUrl });
console.log("Local database:", localUrl);

const q = (name) => '"' + String(name).replaceAll('"', '""') + '"';
const TYPE_ORDER = ["table", "index", "view", "trigger"];
const norm = (v) =>
  typeof v === "bigint" ? v.toString()
  : v instanceof ArrayBuffer ? "b64:" + Buffer.from(v).toString("base64")
  : v;
const ts = (v) => {
  const n = typeof v === "number" ? v : Date.parse(v);
  return Number.isNaN(n) ? 0 : n;
};

async function listSchema(db) {
  const r = await db.execute(
    `SELECT type, name, sql FROM sqlite_master
     WHERE sql IS NOT NULL
       AND type IN ('table','index','view','trigger')
       AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
       AND name NOT LIKE 'libsql\\_%' ESCAPE '\\'`
  );
  return r.rows
    .map((row) => ({ type: row.type, name: row.name, sql: row.sql }))
    .sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type));
}

async function readAll(db) {
  const schema = await listSchema(db);
  const data = {};
  for (const t of schema.filter((s) => s.type === "table")) {
    const r = await db.execute(`SELECT * FROM ${q(t.name)}`);
    data[t.name] = { columns: r.columns, rows: r.rows };
  }
  return { schema, data };
}

async function pkCols(db, table) {
  const r = await db.execute(`PRAGMA table_info(${q(table)})`);
  return r.rows
    .filter((x) => Number(x.pk) > 0)
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .map((x) => x.name);
}

async function writeRows(db, table, { columns, rows }, clear = false) {
  const sql = `INSERT OR REPLACE INTO ${q(table)} (${columns.map(q).join(",")}) VALUES (${columns.map(() => "?").join(",")})`;
  const stmts = rows.map((r) => ({ sql, args: columns.map((_, i) => r[i]) }));
  if (clear) stmts.unshift({ sql: `DELETE FROM ${q(table)}`, args: [] });
  for (let i = 0; i < stmts.length; i += 200) {
    await db.batch(stmts.slice(i, i + 200), "write");
  }
  return rows.length;
}

// ---- Two-way merge: new rows on either side are copied to the other side ----
async function merge() {
  const L = await readAll(local);
  const T = await readAll(turso);
  const names = (S) => new Set(S.schema.map((s) => s.name));
  const lHave = names(L), tHave = names(T);

  await local.execute("PRAGMA foreign_keys=OFF");
  for (const s of T.schema) if (!lHave.has(s.name)) await local.execute(s.sql);
  for (const s of L.schema) if (!tHave.has(s.name)) await turso.execute(s.sql);

  const tables = [...new Set([...Object.keys(L.data), ...Object.keys(T.data)])];
  const report = {};
  const overwritten = [];

  for (const table of tables) {
    const l = L.data[table], t = T.data[table];
    const cols = l && t ? t.columns.filter((c) => l.columns.includes(c)) : (l || t).columns;
    let keys = (await pkCols(t ? turso : local, table)).filter((k) => cols.includes(k));
    if (!keys.length) keys = cols;

    const toMap = (d) => {
      const m = new Map();
      if (!d) return m;
      const idx = cols.map((c) => d.columns.indexOf(c));
      for (const r of d.rows) {
        const vals = idx.map((i) => norm(r[i]));
        const obj = Object.fromEntries(cols.map((c, i) => [c, vals[i]]));
        m.set(JSON.stringify(keys.map((k) => obj[k])), {
          raw: idx.map((i) => r[i]), obj, sig: JSON.stringify(vals),
        });
      }
      return m;
    };
    const lm = toMap(l), tm = toMap(t);
    const toLocal = [], toTurso = [];
    let conflicts = 0;

    for (const [k, a] of lm) {
      const b = tm.get(k);
      if (!b) toTurso.push(a.raw);                       // only in local
      else if (a.sig !== b.sig) {                         // same row, different content
        conflicts++;
        let winner = DEFAULT_WINNER;
        if (cols.includes("updated_at")) {
          const x = ts(a.obj.updated_at), y = ts(b.obj.updated_at);
          if (x > y) winner = "local"; else if (y > x) winner = "turso";
        }
        if (winner === "local") { toTurso.push(a.raw); overwritten.push({ table, key: k, lostFrom: "turso", row: b.obj }); }
        else { toLocal.push(b.raw); overwritten.push({ table, key: k, lostFrom: "local", row: a.obj }); }
      }
    }
    for (const [k, b] of tm) if (!lm.has(k)) toLocal.push(b.raw);   // only in Turso

    if (toLocal.length) await writeRows(local, table, { columns: cols, rows: toLocal });
    if (toTurso.length) await writeRows(turso, table, { columns: cols, rows: toTurso });
    report[table] = { toLocal: toLocal.length, toTurso: toTurso.length, conflicts };
  }

  let conflictFile = null;
  if (overwritten.length) {
    conflictFile = `sync-conflicts-${Date.now()}.json`;
    await writeFile(path.join(__dirname, conflictFile), JSON.stringify(overwritten, null, 2));
  }
  return { report, conflictFile };
}

// ---- One-way copies (advanced) ----
async function pull() {
  const src = await readAll(turso);
  const old = await listSchema(local);
  await local.execute("PRAGMA foreign_keys=OFF");
  for (const type of ["view", "trigger", "table"]) {
    for (const o of old.filter((s) => s.type === type)) {
      await local.execute(`DROP ${type.toUpperCase()} IF EXISTS ${q(o.name)}`);
    }
  }
  for (const s of src.schema.filter((s) => s.type === "table")) await local.execute(s.sql);
  const counts = {};
  for (const [table, d] of Object.entries(src.data)) counts[table] = await writeRows(local, table, d);
  for (const s of src.schema.filter((s) => s.type !== "table")) await local.execute(s.sql);
  return counts;
}

async function push(mode) {
  const src = await readAll(local);
  const remote = new Set((await listSchema(turso)).map((s) => s.name));
  for (const s of src.schema) if (!remote.has(s.name)) await turso.execute(s.sql);
  const counts = {};
  for (const [table, d] of Object.entries(src.data)) {
    counts[table] = await writeRows(turso, table, d, mode === "mirror");
  }
  return counts;
}

// ---- Status: row counts + a content hash per table ----
async function tableCounts(db) {
  const out = {};
  const schema = await listSchema(db);
  for (const t of schema.filter((s) => s.type === "table")) {
    const r = await db.execute(`SELECT * FROM ${q(t.name)} ORDER BY 1`);
    const text = JSON.stringify(r.rows.map((row) => r.columns.map((_, i) => norm(row[i]))));
    out[t.name] = { count: r.rows.length, hash: createHash("md5").update(text).digest("hex").slice(0, 8) };
  }
  return out;
}

async function status() {
  const side = async (db) => {
    try { return { counts: await tableCounts(db) }; }
    catch (e) { return { error: e.message }; }
  };
  return { local: await side(local), turso: await side(turso) };
}

let busy = false;
const json = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const host = (req.headers.host || "").split(":")[0];
    if (host !== "localhost" && host !== "127.0.0.1") return json(res, 403, { error: "Forbidden" });

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/sync.html")) {
      const html = await readFile(path.join(__dirname, "sync.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    }
    if (req.method === "GET" && url.pathname === "/api/status") return json(res, 200, await status());

    if (req.method === "POST" && url.pathname.startsWith("/api/")) {
      if (req.headers["x-sync"] !== "1") return json(res, 403, { error: "Missing header" });
      if (busy) return json(res, 409, { error: "A sync is already running." });
      busy = true;
      try {
        const started = Date.now();
        let result;
        if (url.pathname === "/api/sync") result = await merge();
        else if (url.pathname === "/api/pull") result = { counts: await pull() };
        else if (url.pathname === "/api/push") result = { counts: await push(url.searchParams.get("mode") === "mirror" ? "mirror" : "merge") };
        else return json(res, 404, { error: "Not found" });
        return json(res, 200, { ok: true, ms: Date.now() - started, ...result });
      } finally {
        busy = false;
      }
    }
    json(res, 404, { error: "Not found" });
  } catch (e) {
    console.error(e);
    json(res, 500, { error: e.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Sync page running at http://localhost:${PORT}`);
});
