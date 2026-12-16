// สะพานให้ test_63 เทียบโค้ดที่ถูกเขียนซ้ำหลายที่ใน src/ (สำเนาย่อ / ตารางคู่ / กติกาออฟไลน์) โดยรันโค้ดจริงจากไฟล์
// ใช้: node tests/src_sync.mjs → พิมพ์ JSON { glass, addr, dest, partKey, offline, impact, err? } ครั้งเดียว
// ดึงฟังก์ชันจากไฟล์ .jsx ด้วยการจับวงเล็บ (ไม่ import ทั้งไฟล์ — App.jsx / Station.jsx ต้องใช้ React + supabase)
import fs from "fs"; import os from "os"; import path from "path"; import { pathToFileURL, fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, "..", "src");
const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8").replace(/\r\n/g, "\n");

// ตัดโค้ดตั้งแต่ start: ประกาศ function → ถึง } ที่ปิดตัวแรก · อย่างอื่น → ถึง ; ที่ระดับนอกสุด
//   ข้ามสตริง / template (${…} ซ้อนได้) / คอมเมนต์ / regex
function grab(text, start) {
  const at = text.indexOf(start);
  if (at < 0) throw new Error(`ไม่พบ: ${start}`);
  const isFn = /^(export )?(async )?function /.test(start);
  let i = at, depth = 0, prev = "", opened = false;
  const skipStr = (q) => { for (i++; i < text.length && text[i] !== q; i++) if (text[i] === "\\") i++; };
  const skipTpl = () => {
    for (i++; i < text.length && text[i] !== "`"; i++) {
      if (text[i] === "\\") { i++; continue; }
      if (text[i] === "$" && text[i + 1] === "{") { i += 2; expr(); }
    }
  };
  function expr() {   // อยู่หลัง ${ → จบที่ } คู่กัน
    let d = 0;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === '"' || c === "'") skipStr(c);
      else if (c === "`") skipTpl();
      else if (c === "{") d++;
      else if (c === "}") { if (d === 0) return; d--; }
    }
  }
  for (; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (c === "/" && n === "/") { i = text.indexOf("\n", i); continue; }
    if (c === "/" && n === "*") { i = text.indexOf("*/", i + 2) + 1; continue; }
    if (c === '"' || c === "'") { skipStr(c); prev = c; continue; }
    if (c === "`") { skipTpl(); prev = "`"; continue; }
    if (c === "/" && /[(,=:[!&|?{};>]$/.test(prev)) {
      for (i++; i < text.length && text[i] !== "/"; i++) {
        if (text[i] === "\\") i++;
        else if (text[i] === "[") { for (; text[i] !== "]"; i++) if (text[i] === "\\") i++; }
      }
      prev = "/"; continue;
    }
    if ("([{".includes(c)) { depth++; if (c === "{") opened = true; }
    if (")]}".includes(c)) { depth--; if (isFn && c === "}" && depth === 0 && opened) return text.slice(at, i + 1); }
    if (!isFn && c === ";" && depth === 0) return text.slice(at, i + 1);
    if (!/\s/.test(c)) prev = c;
  }
  throw new Error(`หาจุดจบไม่เจอ: ${start}`);
}
const fn = (code, name, params = [], args = []) => new Function(...params, `${code}\nreturn ${name};`)(...args);

const core = await (async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mls-sync-"));
  fs.copyFileSync(path.join(SRC, "release", "releaseCore.js"), path.join(tmp, "releaseCore.mjs"));
  fs.copyFileSync(path.join(SRC, "metrics.js"), path.join(tmp, "metrics.mjs"));
  return { rc: await import(pathToFileURL(path.join(tmp, "releaseCore.mjs")).href), mt: await import(pathToFileURL(path.join(tmp, "metrics.mjs")).href) };
})();

const out = {};
const station = read("Station.jsx"), app = read("App.jsx"), main = read("main.jsx"), sb = read("supabase.js");

// 1) ป้ายในหมายเหตุของแถวปล่อย: สำเนาย่อในหน้าเครื่อง = ตัวเต็มใน releaseCore
{
  const sGlass = fn(grab(station, "const glassOfNote = "), "glassOfNote");
  const sAddr = fn(grab(station, "const addrsFromNote = "), "addrsFromNote");
  const G = core.rc.GLASS_TAG, A = core.rc.ADDR_TAG;
  const notes = [null, "", "อื่นๆ", `${G} UA0928 @ 09-N-254`, `${G} UA0928`, `${G}  UA 09 @ 1-A @ 2-B · ใบ: GLASS`, `x · ${G} P-1@Z9 · ${A} a, b`,
    `${A} 09-n-254, 09-N-255\n09-N-256`, `${A}`, `หมายเหตุ · ${A}  a ,, b `, `${G} P-2 @ Q · ${A} 1-a`, core.rc.addrNote(["1-a", "2-b"])];
  out.glass = notes.map((n) => ({ note: n, station: sGlass(n), core: core.rc.glassOfNote(n) }));
  out.addr = notes.map((n) => ({ note: n, station: sAddr(n), core: core.rc.addrsFromNote(n) }));
  out.tags = { glass: G, addr: A, stationGlassTag: /const TAG = "([^"]+)"/.exec(grab(station, "const glassOfNote = "))[1], stationAddrTag: /const TAG = "([^"]+)"/.exec(grab(station, "const addrsFromNote = "))[1] };
}

// 2) op_type → หน้าปลายทาง: ตารางในหน้า Setup (App) = แผนกที่หน้าเครื่องเลือกจริง (Station)
{
  const DEST = fn(grab(app, "const OP_TYPE_DEST = "), "OP_TYPE_DEST");
  const opDept = fn(grab(station, "function opDept(o) "), "opDept");
  const META = fn(grab(station, "const DEPT_META = "), "DEPT_META");
  const types = [...app.slice(app.indexOf("const OP_TYPES = ["), app.indexOf("];", app.indexOf("const OP_TYPES = ["))).matchAll(/value: "([a-z_]+)"/g)].map((m) => m[1]);
  out.dest = { types, destKeys: Object.keys(DEST), metaPaths: Object.values(META).map((m) => m.path),
    rows: [...new Set([...types, ...Object.keys(DEST), "อื่น", null])].map((ty) => ({ ty, dest: (DEST[ty] || DEST.machining).path, dept: opDept({ op_type: ty }), station: META[opDept({ op_type: ty })]?.path ?? null })) };
}

// 3) คีย์จับคู่ log → แถว Part (App drill-down) = คีย์ที่ partOpMatrix ใช้รวมกลุ่ม
{
  const partKeyOf = fn(grab(app, "const partKeyOf = "), "partKeyOf", ["logPart"], [core.mt.logPart]);
  const pm = (id) => ({ part_no: id, part_name: id + " name" });
  const logs = [
    { id: 1, release_id: 10, release_order: "R-1", part_unit: { release_id: 10, part_master: pm("A") }, operation: { name: "CUT" }, quantity: 2, status: "finished", scanned_at: "2026-01-01T00:00:01Z" },
    { id: 2, release_id: null, release_order: "R-1", part_unit: { release_id: 10, part_master: pm("A") }, operation: { name: "DRILL" }, quantity: 1, status: "finished", scanned_at: "2026-01-01T00:00:02Z" },
    { id: 3, release_id: null, release_order: "R-2", part_master: pm("B"), operation: { name: "CUT" }, quantity: 1, status: "finished", scanned_at: "2026-01-01T00:00:03Z" },
    { id: 4, release_id: null, release_order: null, part_master: pm("B"), operation: { name: "CUT" }, quantity: 1, status: "finished", scanned_at: "2026-01-01T00:00:04Z" },
    { id: 5, release_id: 11, release_order: "R-1", part_unit: null, operation: { name: "CUT" }, quantity: 3, status: "in_progress", scanned_at: "2026-01-01T00:00:05Z" },
    { id: 6, release_id: 10, release_order: "R-1", part_unit: { release_id: 10, part_master: pm("C") }, operation: null, quantity: 1, status: "finished", scanned_at: "2026-01-01T00:00:06Z" },
    { id: 7, release_id: 12, part_unit: { release_id: 99, part_master: pm("A") }, operation: { name: "CUT" }, quantity: 1, status: "finished", scanned_at: "2026-01-01T00:00:07Z" },
    { id: 8, release_id: 13, release_order: "R-1", part_unit: { release_id: 13, part_master: pm("A") }, operation: { name: "CUT" }, quantity: 1, status: "finished", scanned_at: "2026-01-01T00:00:08Z" },
  ];
  const m = core.mt.partOpMatrix(logs, ["CUT", "DRILL"]);
  out.partKey = { logs: logs.map((l) => ({ id: l.id, key: partKeyOf(l) })), parts: m.parts.map((p) => `${p.releaseId || p.releaseOrder}|${p.partNo}`) };
}

// 4) ออฟไลน์ห้ามล้างแคช / ถอน service worker (3 ไฟล์) — ออนไลน์ + ไม่มีชุดแอปในแคช ต้องล้างจริง (กันเทสว่างเปล่า)
async function runOffline(make, { online, shell = false, retry = null }) {
  const log = { reload: 0, delete: 0, unregister: 0, online: 0 };
  const store = new Map(retry == null ? [] : [["mls-load-retry", String(retry)]]);
  const timers = [];
  const env = {
    window: {}, location: { reload: () => { log.reload++; } },
    navigator: { onLine: online, serviceWorker: { getRegistrations: async () => [{ unregister: async () => { log.unregister++; } }] } },
    caches: { match: async (k) => (shell && k === "/__mls-shell-meta" ? {} : undefined), keys: async () => ["a", "b"], delete: async () => { log.delete++; } },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    localStorage: { getItem: () => null }, document: { getElementById: () => null }, console: { warn() {} },
    setTimeout: (f) => { timers.push(f); },
  };
  env.window.caches = env.caches;
  env.window.addEventListener = (ev) => { if (ev === "online") log.online++; };
  const run = make(env);
  await run();
  for (let k = 0; k < 3 && timers.length; k++) { const t = timers.shift(); await t(); await new Promise((r) => setTimeout(r, 5)); }
  await new Promise((r) => setTimeout(r, 20));
  return log;
}
{
  const P = ["window", "navigator", "caches", "location", "sessionStorage", "localStorage", "document", "console", "setTimeout"];
  const bind = (code, name) => (env) => fn(code, name, P, P.map((p) => env[p]));
  const heal = bind(grab(main, "const healOnce = () => "), "healOnce");
  const chunk = bind(grab(main, "function onChunkError(e) "), "onChunkError");
  const stn = bind(grab(station, "function stnHardReload(auto = false) "), "stnHardReload");
  const mls = bind(grab(app, "function mlsHardReload(auto = false) "), "mlsHardReload");
  const cases = {
    "main.healOnce": (o) => (env) => () => heal(env)(),
    "main.onChunkError": (o) => (env) => () => chunk(env)(new Error("x")),
    "Station.stnHardReload(false)": () => (env) => () => stn(env)(false),
    "Station.stnHardReload(true)": () => (env) => () => stn(env)(true),
    "App.mlsHardReload(false)": () => (env) => () => mls(env)(false),
    "App.mlsHardReload(true)": () => (env) => () => mls(env)(true),
  };
  out.offline = {};
  for (const [k, mk] of Object.entries(cases)) {
    const retry = k === "main.onChunkError" ? 1 : null;
    out.offline[k] = {
      offline: await runOffline(mk(), { online: false, retry }),
      onlineShell: await runOffline(mk(), { online: true, shell: true, retry }),
      onlineNoShell: await runOffline(mk(), { online: true, shell: false, retry }),
    };
  }
}

// 5) นับก่อนลบ: อ่านพลาด / ได้ null ต้องโยน error (ห้ามถือว่า 0 → ด่านยืนยันลบหาย)
{
  const missing = fn(grab(sb, "function isMissingFnErr(error, fnName) "), "isMissingFnErr");
  const mkSb = (rpcRes, counts) => {
    let n = 0;
    const q = () => { const r = counts[Math.min(n++, counts.length - 1)]; const b = { select: () => b, eq: () => b, neq: () => b, gt: () => b, then: (ok, bad) => Promise.resolve(r).then(ok, bad) }; return b; };
    return { rpc: async () => rpcRes, from: q };
  };
  const P = ["supabase", "isMissingFnErr", "console"];
  const impact = (s) => fn(grab(sb, "export async function getProjectImpact(projectId) ").replace(/^export /, ""), "getProjectImpact", P, [s, missing, { warn() {} }]);
  const station = (s) => fn(grab(sb, "export async function countReleaseStationRecords(releaseId) ").replace(/^export /, ""), "countReleaseStationRecords", P, [s, missing, { warn() {} }]);
  const res = async (f) => { try { return { ok: await f() }; } catch (e) { return { err: e?.code || e?.message || String(e) }; } };
  const gone = { error: { code: "PGRST202", message: "Could not find the function" } };
  const good = { count: 5, error: null };
  out.impact = {
    rpcData: await res(() => impact(mkSb({ data: { part_count: 3, release_count: 2, unit_count: 9, scanned_count: 4, station_records: 7, station_pieces: 8 }, error: null }, [good]))(1)),
    rpcError: await res(() => impact(mkSb({ data: null, error: { code: "57014", message: "statement timeout" } }, [good]))(1)),
    countsOk: await res(() => impact(mkSb(gone, [good, good, good, good]))(1)),
    countError: await res(() => impact(mkSb(gone, [good, { count: null, error: { message: "fetch failed" } }, good, good]))(1)),
    countNull: await res(() => impact(mkSb(gone, [good, good, good, { count: null, error: null }]))(1)),
    stationOk: await res(() => station(mkSb(null, [{ count: 4, error: null }]))(1)),
    stationError: await res(() => station(mkSb(null, [{ count: null, error: { message: "fetch failed" } }]))(1)),
    stationNull: await res(() => station(mkSb(null, [{ count: null, error: null }]))(1)),
  };
}

process.stdout.write(JSON.stringify(out));
