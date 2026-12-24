// npm run rehearse — ซ้อมขึ้นจริง 2 ชุด บนสำเนาข้อมูลจริงใน Supabase ในเครื่อง (คำสั่งเดียว)
//
// ขั้น (ตามลำดับ · ตกขั้นไหนหยุดตรงนั้น · เก็บกวาดทุกครั้ง):
//   1 restore    กู้ dump (.sim/prod-dump/roles.sql schema.sql data.sql) ลงฐานชั่วคราว prod_rehearsal ใน container ของ supabase start
//                + go-live-local-storage.sql 2 รอบ (policy ของ Storage ที่ Cloud มีแต่ dump ไม่รวม = ขั้นแรกของเครื่อง local จริง)
//   2 counts     นับแถวในฐานเทียบกับในไฟล์ dump ทุกตาราง (ต้องตรงทุกตาราง)
//   3 batch1     รัน go-live-1.sql (หยุดที่ error แรก) → go-live-1-check.sql ต้อง ✓ ครบ · เทียบจำนวนแถวก่อน/หลัง
//   4 web1-db1   เว็บรุ่นชุด 1 (build จาก commit ตัดชุด 1) เปิดทุกเมนู + หน้าเครื่อง + จอ TV กับฐานหลังชุด 1 = ค่าตั้งต้น
//                + เขียนจริงแบบเว็บชุด 1 (writeSuite: ล็อกอิน · สแกน · ซิงค์ซ้ำ · คิวออฟไลน์เก่า · วัสดุ เพิ่ม/แก้/ลบ · BOM) ต้องผ่านครบ
//   5 batch2     รัน go-live-2.sql 2 รอบ (รอบสองต้องไม่เปลี่ยนจำนวนแถว = รันซ้ำได้) → go-live-2-check.sql ต้อง ✓ ครบ
//   6 sec        รัน go-live-sec.sql 2 รอบ (แพตช์ล็อกไฟล์แบบ PDF ด้วยตั๋ว) → go-live-sec-check.sql ต้อง ✓ 8/8 · แถวข้อมูลไม่เปลี่ยน
//   7 anon       go-live-anon-check.sql: สิทธิ์ของ anon (ตาราง / คอลัมน์รหัส / bucket / ฟังก์ชันที่เขียนได้) ต้อง ✓ ครบ
//                (ตรวจที่นี่เพราะฐาน dev ในเครื่องให้ anon สิทธิ์เต็ม — ผลในเครื่องเชื่อไม่ได้)
//   8 sec-rollback  go-live-sec-rollback.sql 2 รอบ: ไม่ error · แถวข้อมูลไม่เปลี่ยน · policy / ฟังก์ชันตั๋วหาย · policy อื่นของ Storage อยู่ครบ
//                แล้วใส่ go-live-sec.sql กลับ ต้อง ✓ 8/8 (ขั้นถัดไปจึงรันบนฐานที่มีแพตช์)
//   9 rollback   เว็บรุ่นชุด 1 กับฐานหลังชุด 2 + sec (= ถ้าต้องถอยกลับเฉพาะเว็บ) ต้องไม่มีปัญหาใหม่เทียบกับขั้น 4 + เขียนจริงแบบเว็บชุด 1 ผ่านครบ
//  11 batch3     (มี go-live-3.sql) รัน 2 รอบ · รอบสองไม่เปลี่ยน · แถวข้อมูลไม่เปลี่ยน · go-live-3-check ✓ + go-live-2-check / anon-check ยัง ✓
//  12 web2-db3   ถอยกลับชุด 3 = เว็บขั้น 10 (--web2) กับฐานหลังชุด 3 · smoke + api-check
//  13 web3-db3   (เมื่อมี --web2) เว็บรุ่นปัจจุบันกับฐานหลังชุด 3 · smoke + api-check
//  14 sec2      (มี go-live-sec2.sql · ขึ้นหลังชุด 3) รัน 2 รอบ · แถวข้อมูลไม่เปลี่ยน (ยกเว้น sessions / ตั๋วของบัญชีปิด) · นับ session ที่ถูกตัด
//                go-live-sec2-check ✓ · go-live-3-check ✗ เฉพาะตัวที่ sec2 แทน · go-live-2-check / sec / anon เหมือนก่อน sec2
//  15 sec2-rollback  ถอย 2 รอบ → go-live-3-check ✓ ครบเป๊ะ · ชุด 2 / sec กลับเป็นแบบหลังชุด 3 · ตัวช่วย / trigger หาย → ใส่ sec2 กลับ
//  16 sec2-session   ผ่าน PostgREST: session ที่ถูกแทน → คิวรับ · หน้าเครื่องสด / ออฟฟิศไม่รับ · ปิดบัญชี → heartbeat disabled · คิวไม่รับ · เปิดคืนต้องล็อกอินใหม่
//  17 web2-db4  เว็บ --web2 (แช่แข็ง) กับฐานหลัง sec2 · smoke + api-check + เขียนจริงแบบเว็บชุด 1
//  18 web3-db4  (เมื่อมี --web2) เว็บรุ่นปัจจุบันกับฐานหลัง sec2 · smoke + api-check
//  10 web2-db2   เว็บรุ่นปัจจุบัน (ไฟล์ในเครื่อง · หรือ --web2=<commit/tag>) กับฐานหลังชุด 2 + sec ต้องไม่มีคำขอ API พัง
//                + api-check: ทุก .rpc / .from ในโค้ดรุ่นนั้น ต้องมีฟังก์ชัน / พารามิเตอร์ / ตาราง / คอลัมน์ในฐานสำเนาจริง (scripts/api-check.mjs)
//
// ใช้:  npm run rehearse  [-- --dump=.sim/prod-dump] [--b1=fc4ca9a] [--web2=go-live-sec] [--keep] [--json]
//   --web2  build เว็บขั้น 10 จาก commit / tag (ก่อนขึ้นจริงใช้ --web2=go-live-sec = เว็บที่จะปล่อยจริง ไม่ใช่งานชุด 3 บน local-test)
//   --keep  ไม่ลบฐาน prod_rehearsal ตอนจบ (ไว้ตรวจต่อ — ลบเองด้วย drop database prod_rehearsal)
// ผล: .sim/rehearse/result.json + ข้อความสรุปสั้น · exit 0 = ผ่านทุกขั้น
//
// ความปลอดภัย / ข้อมูลจริง:
//   - ทำงานใน container ของ supabase start (docker) เท่านั้น ไม่ต่ออินเทอร์เน็ต ไม่แตะฐาน postgres ที่ใช้พัฒนา (ยกเว้นอ่านโครง auth/storage)
//   - ไม่พิมพ์เนื้อข้อมูล: รายงานแค่ชื่อตาราง จำนวนแถว ชื่อ RPC สถานะ HTTP และ error ระดับโครงสร้าง (error ของ data.sql นับจำนวนอย่างเดียว)
//   - บัญชีทดสอบ (สุ่มรหัส) สร้างเฉพาะในฐาน prod_rehearsal ซึ่งถูกลบตอนจบ · PostgREST ชั่วคราวใช้ค่าตั้งของ supabase ในเครื่อง (อ่านตอนรัน ไม่เก็บในไฟล์)
// ต้องมี: supabase start · ไฟล์ dump ใน .sim/prod-dump (ไม่ขึ้น git) · playwright (ใน .sim) · node_modules ของโปรเจกต์
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { batch3Replaced, b2AfterBatch3, sec2Replaced, batch4Replaced, batch4Created, checkAfterReplaced } from "./b3-replaced.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (k, d) => { const a = argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const flag = (k) => argv.includes(`--${k}`);
const DUMP = path.resolve(ROOT, opt("dump", ".sim/prod-dump"));
const B1 = opt("b1", "fc4ca9a");
const W2 = opt("web2", "");   // ★ 2026-12-14 เว็บขั้นสุดท้ายจาก commit / tag (เช่น --web2=go-live-sec) แทนไฟล์ในเครื่อง
const KEEP = flag("keep"), AS_JSON = flag("json");
const DBC = "supabase_db_machining-line", RESTC = "supabase_rest_machining-line";
const DB = "prod_rehearsal", CT = "/tmp/rehearse";
const OUT = path.join(ROOT, ".sim", "rehearse");
const TMP = path.join(os.tmpdir(), "mls-rehearse-" + crypto.randomBytes(3).toString("hex"));
const REST_NAME = "mls_rehearse_rest";
const START = Date.now();
fs.mkdirSync(OUT, { recursive: true });
const log = (s) => { if (!AS_JSON) process.stdout.write(s); };

// ── ตัวช่วย docker / psql ──
function sh(cmd, args, o = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024, timeout: (o.min || 30) * 60000, input: o.input, cwd: o.cwd || ROOT, env: { ...process.env, ...(o.env || {}) } });
  return { code: r.status, out: r.stdout || "", err: (r.stderr || "") + (r.error ? "\n" + r.error.message : "") };
}
function psql(db, { sql, file, user = "postgres", stop = true, fmt = [] }) {
  const a = ["exec", "-i", DBC, "psql", "-X", "-q", "-U", user, "-h", "localhost", "-d", db, "-v", `ON_ERROR_STOP=${stop ? 1 : 0}`, ...fmt, "-f", file || "-"];
  return sh("docker", a, { input: sql });
}
const q1 = (db, sql, user) => { const r = psql(db, { sql, user, fmt: ["-tA", "-F", "|"] }); if (r.code !== 0) throw new Error(firstErr(r.err) || "psql ล้ม"); return r.out.trim(); };
const errLines = (s) => s.split(/\r?\n/).filter((l) => /\bERROR:/.test(l)).map((l) => l.replace(/^psql:[^:]*:\d+:\s*/, "").replace(/^ERROR:\s*/, "").trim());
const firstErr = (s) => errLines(s)[0] || "";
const tally = (a) => [...a.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map())].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k));
function cpIn(local, name) { const r = sh("docker", ["cp", local, `${DBC}:${CT}/${name}`]); if (r.code !== 0) throw new Error(`docker cp ${name}: ${r.err.trim()}`); return `${CT}/${name}`; }

async function snapshot() {
  const tables = q1(DB, "select n.nspname||'.'||c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname in ('public','storage','auth') order by 1").split("\n").filter(Boolean);
  const sql = tables.map((t) => { const [s, n] = t.split("."); return `select '${t}', count(*) from "${s}"."${n}"`; }).join(" union all ");
  return new Map(q1(DB, sql).split("\n").filter(Boolean).map((l) => { const [t, n] = l.split("|"); return [t, +n]; }));
}
const diffSnap = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter((t) => a.get(t) !== b.get(t)).map((t) => `${t}: ${a.get(t) ?? "ไม่มี"} → ${b.get(t) ?? "ไม่มี"}`);

function runCheck(file) {
  const r = psql(DB, { file: cpIn(path.join(ROOT, file), path.basename(file)), fmt: ["-tA", "-F", " · "] });
  if (r.code !== 0) return { ok: false, head: "รันไฟล์ตรวจไม่ได้: " + firstErr(r.err), rows: [] };
  const rows = r.out.split("\n").map((s) => s.replace(/( · )+$/, "").trim()).filter(Boolean);
  return { ok: (rows[0] || "").startsWith("✓"), head: rows[0] || "(ไม่มีผล)", rows: rows.slice(1, 11), all: rows };
}
function runBundle(file) {
  const t0 = Date.now();
  const r = psql(DB, { file: cpIn(path.join(ROOT, file), path.basename(file)) });
  return { ok: r.code === 0, secs: Math.round((Date.now() - t0) / 1000), errors: tally(errLines(r.err)).slice(0, 8) };
}

// นับแถวในไฟล์ dump (บล็อก COPY) — อ่านทีละบรรทัด ไม่เก็บเนื้อข้อมูล
async function dumpCounts(file) {
  const m = new Map(); let t = null, n = 0;
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const l of rl) {
    if (t === null) { const mm = /^COPY ([^ ]+) /.exec(l); if (mm) { t = mm[1].replace(/"/g, ""); n = 0; } continue; }
    if (l === "\\.") { m.set(t, (m.get(t) || 0) + n); t = null; continue; }
    n++;
  }
  return m;
}

// ── เว็บรุ่นชุด 1 / รุ่นปัจจุบัน + PostgREST ชั่วคราว ──
function buildWeb(label, srcDir) {
  const out = path.join(TMP, "web-" + label);
  const r = sh(process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--outDir", out, "--emptyOutDir", "--logLevel", "error"], { cwd: srcDir, min: 10 });
  if (r.code !== 0 || !fs.existsSync(path.join(out, "index.html"))) throw new Error(`build เว็บ ${label} ไม่ผ่าน: ${(r.err || r.out).trim().split("\n").slice(-3).join(" ")}`);
  return out;
}
function prepareSource(ref = B1, label = "b1") {
  const src = path.join(TMP, "src-" + label);
  fs.mkdirSync(src, { recursive: true });
  const tar = path.join(TMP, label + ".tar");
  let r = sh("git", ["archive", "--format=tar", "-o", tar, ref]); if (r.code !== 0) throw new Error(`git archive ${ref}: ${r.err.trim()}`);
  r = sh("tar", ["-xf", label + ".tar", "-C", "src-" + label], { cwd: TMP });   // ชื่อสั้น: tar บน Windows อ่าน "C:" เป็นชื่อเครื่อง
  if (r.code !== 0) throw new Error(`แตกไฟล์ ${ref} ไม่ได้: ` + r.err.trim());
  fs.copyFileSync(path.join(ROOT, ".env.local"), path.join(src, ".env.local"));   // ค่า same-origin + anon key ของ supabase ในเครื่อง
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(src, "node_modules"), "junction");
  return src;
}
let restPort = 0;
async function startRest() {
  const info = JSON.parse(sh("docker", ["inspect", RESTC, "--format", "{{json .}}"]).out || "null");
  if (!info) throw new Error(`ไม่พบ container ${RESTC} (supabase start แล้วหรือยัง?)`);
  const env = info.Config.Env.map((e) => (e.startsWith("PGRST_DB_URI=") ? e.replace(/\/[^/?]+(\?|$)/, `/${DB}$1`) : e))
    .filter((e) => !e.startsWith("PGRST_DB_SCHEMAS=")).concat(["PGRST_DB_SCHEMAS=public"]);
  const envFile = path.join(TMP, "rest.env"); fs.writeFileSync(envFile, env.join("\n") + "\n");
  sh("docker", ["rm", "-f", REST_NAME]);
  const net = Object.keys(info.NetworkSettings.Networks)[0];
  const r = sh("docker", ["run", "-d", "--rm", "--name", REST_NAME, "--network", net, "--env-file", envFile, "-p", "127.0.0.1::3000", info.Config.Image]);
  fs.rmSync(envFile, { force: true });
  if (r.code !== 0) throw new Error("เปิด PostgREST ชั่วคราวไม่ได้: " + r.err.trim());
  restPort = +(/:(\d+)\s*$/.exec(sh("docker", ["port", REST_NAME, "3000"]).out.trim().split("\n")[0]) || [])[1];
  for (let i = 0; i < 60; i++) { if (await httpOk(`http://127.0.0.1:${restPort}/`)) return; await new Promise((s) => setTimeout(s, 500)); }
  throw new Error("PostgREST ชั่วคราวไม่ตอบ");
}
const httpOk = (u) => new Promise((ok) => { const q = http.get(u, (r) => { r.resume(); ok(r.statusCode < 500); }); q.on("error", () => ok(false)); q.setTimeout(2000, () => { q.destroy(); ok(false); }); });
function reloadRest() { sh("docker", ["kill", "-s", "SIGUSR1", REST_NAME]); return new Promise((s) => setTimeout(s, 1500)); }

let accounts = null;
function makeAccounts() {
  const machine = q1(DB, "select id from machines order by code limit 1");
  if (!machine) throw new Error("ฐานสำเนาไม่มีเครื่องจักรสักเครื่อง — ทดสอบหน้าเครื่องไม่ได้");
  const mk = (code, role, m) => ({ code, pw: crypto.randomBytes(9).toString("base64url"), role, m });
  accounts = { admin: mk("TMP-RB-ADM", "admin", null), op: mk("TMP-RB-OP", "operator", machine) };
  const sql = Object.values(accounts).map((a) => `insert into employees(code,name,role,active,password_hash,multi_session,machine_id) values('${a.code}','ซ้อมขึ้นจริง','${a.role}',true,extensions.crypt('${a.pw}',extensions.gen_salt('bf',8)),true,${a.m ? `'${a.m}'` : "null"}) on conflict (code) do update set password_hash=excluded.password_hash, active=true, role=excluded.role, machine_id=excluded.machine_id;`).join("\n");
  const r = psql(DB, { sql }); if (r.code !== 0) throw new Error("สร้างบัญชีทดสอบในฐานสำเนาไม่ได้: " + firstErr(r.err));
}

// ★ 2026-12-14 ซ้อมถอยกลับแบบ "เขียนจริง": เรียก RPC ที่เว็บชุด 1 (fc4ca9a) ใช้เขียนข้อมูล ด้วยพารามิเตอร์รูปแบบเดียวกับโค้ดรุ่นนั้น
//   (src/supabase.js @fc4ca9a: recordMachineWork · คิวออฟไลน์ flushQueue · saveMaterial · deleteMaterial · setBom · auth.js verify_login)
//   ผ่าน PostgREST ชั่วคราวของฐานสำเนา (anon แบบเดียวกับเว็บ) · เขียนเฉพาะฐานสำเนา · รายงานแค่จำนวน / เหตุผล ไม่มีเนื้อข้อมูล
async function rpcRest(fn, body) {
  const r = await fetch(`http://127.0.0.1:${restPort}/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* ไม่ใช่ JSON */ }
  return { status: r.status, data: j, err: r.ok ? null : `HTTP ${r.status} ${j?.code || ""} ${String(j?.message || t).slice(0, 100)}` };
}
async function writeSuite(off) {
  const out = []; const chk = (name, cond, extra = "") => out.push({ name, ok: !!cond, extra: cond ? "" : extra });
  const login = async (a) => { const r = await rpcRest("verify_login", { p_code: a.code, p_password: a.pw }); return (Array.isArray(r.data) ? r.data[0]?.token : r.data?.token) || null; };
  const op = await login(accounts.op), adm = await login(accounts.admin);
  chk("ล็อกอิน operator + admin (verify_login)", op && adm);
  if (!op || !adm) return out;
  const n = (sql) => Number(q1(DB, sql) || 0);
  // หน้าเครื่อง: payload แบบ recordMachineWork @fc4ca9a
  const mw = (qr, cid, at) => rpcRest("record_machine_work", { p_token: op, p_qr: qr, p_quantity: 1, p_material_length: null, p_process_seconds: 5, p_status: "inprocess", p_client_id: cid, p_recorded_at: at, p_operation_id: null });
  const qrs = q1(DB, `select qr_code from part_units where qr_code is not null order by qr_code limit 40 offset ${off}`).split("\n").filter(Boolean);
  let hit = null, httpErr = []; const reasons = {};
  for (const qr of qrs) {
    const r = await mw(qr, crypto.randomUUID(), new Date().toISOString());
    if (r.err) { httpErr.push(r.err); continue; }
    if (r.data?.ok) { hit = qr; break; }
    reasons[r.data?.reason || "?"] = (reasons[r.data?.reason || "?"] || 0) + 1;
  }
  chk("หน้าเครื่อง record_machine_work: ไม่มีคำขอพัง", !httpErr.length, tally(httpErr).slice(0, 2).join(" / "));
  chk("หน้าเครื่อง record_machine_work: บันทึกงานได้จริง", hit, `ลอง ${qrs.length} ป้าย · เหตุผล ${JSON.stringify(reasons)}`);
  if (hit) {
    const cid = crypto.randomUUID(), at = new Date().toISOString();
    const c0 = n("select count(*) from machine_records"); const a = await mw(hit, cid, at);
    const c1 = n("select count(*) from machine_records"); const b = await mw(hit, cid, at);
    const c2 = n("select count(*) from machine_records");
    chk("ซิงค์ซ้ำ client_id เดิม: ไม่เกิดแถวซ้ำ", a.data?.ok && !b.err && c1 > c0 && c2 === c1, `ครั้งแรก +${c1 - c0} · ครั้งที่สอง +${c2 - c1} ${b.err || ""}`);
    // คิวออฟไลน์รุ่นเก่า: งานที่สแกนไว้ 3 วันก่อน ส่งตอนนี้ (flushQueue ส่ง { ...item.machineWork, p_token })
    const cidOld = crypto.randomUUID(), old = new Date(Date.now() - 3 * 86400e3).toISOString();
    const q = await mw(hit, cidOld, old);
    const kept = q1(DB, `select count(*) from machine_records where client_id = '${cidOld}' and abs(extract(epoch from recorded_at - '${old}'::timestamptz)) < 1`);
    chk("คิวออฟไลน์ (สแกน 3 วันก่อน): บันทึกได้ · เวลาเดิมไม่เปลี่ยน", q.data?.ok && Number(kept) > 0, q.err || q.data?.reason || `แถวที่เวลาตรง ${kept}`);
    const sc = crypto.randomUUID(), s0 = n("select count(*) from scan_logs");
    const s1r = await rpcRest("record_scan_by_qr_idem", { p_token: op, p_qr: hit, p_client_id: sc }); const s1 = n("select count(*) from scan_logs");
    const s2r = await rpcRest("record_scan_by_qr_idem", { p_token: op, p_qr: hit, p_client_id: sc }); const s2 = n("select count(*) from scan_logs");
    chk("คิวออฟไลน์ record_scan_by_qr_idem: ไม่พัง · ส่งซ้ำไม่ซ้ำ", !s1r.err && !s2r.err && s2 === s1, `${s1r.err || s2r.err || ""} ครั้งแรก +${s1 - s0} ครั้งที่สอง +${s2 - s1}`);
  }
  // ออฟฟิศ: วัสดุ (saveMaterial base @fc4ca9a) เพิ่ม → แก้ → ลบ
  const pid = q1(DB, "select id from projects order by created_at limit 1");
  const base = { p_token: adm, p_id: null, p_project_id: pid, p_inv: "ZZRB-" + crypto.randomBytes(3).toString("hex"), p_wpm: "1.5", p_len: "6000", p_qty: "2", p_note: null };
  const m1 = await rpcRest("material_save", base); const mid = m1.data?.row?.id;
  chk("ออฟฟิศ material_save เพิ่มวัสดุ", m1.data?.ok && mid, m1.err || JSON.stringify(m1.data).slice(0, 80));
  if (mid) {
    const m2 = await rpcRest("material_save", { ...base, p_id: mid, p_len: "5800" });
    const len = q1(DB, `select coalesce(length_mm::text, '') from materials where id = '${mid}'`).trim();
    chk("ออฟฟิศ material_save แก้วัสดุ", m2.data?.ok, m2.err || JSON.stringify(m2.data).slice(0, 80) + " len=" + len);
    const m3 = await rpcRest("material_delete", { p_token: adm, p_id: mid });
    chk("ออฟฟิศ material_delete ลบวัสดุ", !m3.err && m3.data?.ok !== false && n(`select count(*) from materials where id = '${mid}'`) === 0, m3.err || JSON.stringify(m3.data).slice(0, 80));
  }
  // ออฟฟิศ: BOM (setBom @fc4ca9a) ส่งชุดเดิมกลับ → จำนวนลูกเท่าเดิม
  const parent = q1(DB, "select parent_pm_id from bom_components group by 1 order by count(*) desc, 1 limit 1");
  if (parent) {
    const comps = JSON.parse(q1(DB, `select json_agg(json_build_object('child_pm_id', child_pm_id, 'qty', qty) order by seq, id) from bom_components where parent_pm_id = '${parent}'`));
    const b0 = n(`select count(*) from bom_components where parent_pm_id = '${parent}'`);
    const r = await rpcRest("authz_set_bom", { p_token: adm, p_parent_pm_id: parent, p_components: comps });
    const b1 = n(`select count(*) from bom_components where parent_pm_id = '${parent}'`);
    chk("ออฟฟิศ authz_set_bom บันทึก BOM ชุดเดิม", !r.err && r.data?.ok !== false && b1 === b0, r.err || `${JSON.stringify(r.data).slice(0, 60)} ลูก ${b0}→${b1}`);
  } else chk("ออฟฟิศ authz_set_bom: มี BOM ให้ทดสอบ", false, "ฐานไม่มี bom_components");
  return out;
}
const suiteText = (s) => `${s.filter((x) => x.ok).length}/${s.length}`;

// เปิดเว็บ (dist) ผ่านเซิร์ฟเวอร์เล็ก ๆ ที่ส่ง /rest/v1 ต่อไป PostgREST ชั่วคราว → กดทุกเมนู + จอ TV + หน้าเครื่อง
//   เก็บเฉพาะ: คำขอ API ที่ตอบ ≥ 400 (ชื่อ RPC / ตาราง + สถานะ + code), page error, console error — ไม่เก็บข้อมูลในหน้า
async function smoke(dist) {
  const req = createRequire(path.join(ROOT, ".sim", "package.json"));
  const { chromium } = req("playwright");
  const MIME = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
  const srv = http.createServer((rq, rs) => {
    if (rq.url.startsWith("/rest/v1/")) {
      const p = http.request({ host: "127.0.0.1", port: restPort, path: rq.url.slice(8), method: rq.method, headers: { ...rq.headers, host: "127.0.0.1:" + restPort } }, (r) => { rs.writeHead(r.statusCode, r.headers); r.pipe(rs); });
      p.on("error", () => { rs.writeHead(502); rs.end(); }); rq.pipe(p); return;
    }
    if (/^\/(auth|storage|realtime|functions)\/v1\//.test(rq.url)) { rs.writeHead(404); rs.end(); return; }   // ซ้อมเฉพาะฐานข้อมูล (ไม่มีไฟล์ Storage)
    let f = path.join(dist, decodeURIComponent(rq.url.split("?")[0]));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, "index.html");
    rs.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(rs);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const o = { okCalls: 0, endpoints: new Set(), bad: [], pageerr: [], console: [], visited: [] };
  const browser = await chromium.launch();
  const session = async (fn) => {
    const ctx = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    p.on("response", async (r) => {
      const u = new URL(r.url()); if (!u.pathname.startsWith("/rest/v1/")) return;
      const k = u.pathname.slice(8);
      if (r.status() < 400) { o.okCalls++; o.endpoints.add(k); return; }
      let code = ""; try { const j = await r.json(); code = String((j && (j.code || j.message)) || "").slice(0, 60); } catch { /* ignore */ }
      o.bad.push(`${r.status()} ${r.request().method()} ${k} ${code}`.trim());
    });
    p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|\/(auth|storage|realtime)\/v1\//.test(m.text())) o.console.push(m.text().replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").slice(0, 140)); });
    p.on("pageerror", (e) => o.pageerr.push(String(e.message).slice(0, 140)));
    try { await fn(p); } catch (e) { o.pageerr.push("SCRIPT " + String(e.message).split("\n")[0].slice(0, 140)); }
    await ctx.close();
  };
  const settle = (p, ms = 3000) => p.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {}).then(() => p.waitForTimeout(ms));
  try {
    await session(async (p) => {
      await p.goto(base + "/"); await p.waitForTimeout(1500);
      await p.fill('input[placeholder="รหัสพนักงาน"]', accounts.admin.code); await p.fill("input[type=password]", accounts.admin.pw); await p.click("text=เข้าสู่ระบบ");
      await settle(p);
      for (const m of ["โปรเจค", "ปล่อยงาน (Release)", "พิมพ์ QR / ป้าย", "รายงานข้อมูลสแกน", "ตรวจงานประกอบ", "Packing List", "รายงานสรุป", "สรุปเครื่องจักร", "สรุป Part", "รายงานปัญหาเครื่อง", "บันทึก Material", "ตั้งค่า"]) {
        const loc = p.getByText(m, { exact: true }).first();
        if (!(await loc.count())) { o.visited.push(m + " (ไม่มีเมนูนี้ในรุ่นนี้)"); continue; }
        await loc.click({ timeout: 8000 }).catch(() => {}); await settle(p); o.visited.push(m);
      }
      await p.goto(base + "/dashboard"); await settle(p, 4000); o.visited.push("/dashboard");
    });
    await session(async (p) => {
      await p.goto(base + "/station"); await p.waitForTimeout(2000);
      await p.locator("form input:not([type=password])").first().fill(accounts.op.code); await p.fill("input[type=password]", accounts.op.pw);
      await p.locator("form button[type=submit], form button").last().click();
      await settle(p, 4000);
      o.visited.push("/station" + ((await p.locator("input[type=password]").count()) ? " (เข้าไม่ได้ — ยังอยู่หน้า login)" : ""));
    });
  } finally { await browser.close(); srv.close(); }
  return { okCalls: o.okCalls, endpoints: o.endpoints.size, bad: tally(o.bad), pageerr: tally(o.pageerr), console: tally(o.console), visited: o.visited };
}
const smokeProblems = (s) => [...s.bad.map((x) => "API " + x), ...s.pageerr.map((x) => "page error " + x), ...s.console.map((x) => "console " + x), ...s.visited.filter((v) => /เข้าไม่ได้/.test(v))];

// ── ขั้น ──
const dirty = sh("git", ["status", "--porcelain", "--untracked-files=no"]).out.split("\n").filter(Boolean).length;   // ไฟล์ที่แก้แต่ยังไม่ commit (เว็บรุ่นปัจจุบัน / ไฟล์ SQL อ่านจากไฟล์ในเครื่อง)
const result = { ok: false, at: new Date().toISOString(), b1: B1, head: sh("git", ["rev-parse", "--short", "HEAD"]).out.trim(), dirtyFiles: dirty, dump: path.relative(ROOT, DUMP).replace(/\\/g, "/"), stages: [], stoppedAt: null };
let snap0, snap1, web1, web2, base1;   // snap1 = หลังชุด 1
const STAGES = [
  { id: "restore", name: "กู้สำเนาข้อมูลจริงลงฐานชั่วคราว", async run() {
    for (const f of ["roles.sql", "schema.sql", "data.sql"]) if (!fs.existsSync(path.join(DUMP, f))) return { ok: false, summary: `ไม่มีไฟล์ ${f} ใน ${result.dump} — dump ข้อมูลจริงก่อน (ดู GO-LIVE.md)` };
    if (sh("docker", ["inspect", DBC, "--format", "{{.State.Running}}"]).out.trim() !== "true") return { ok: false, summary: `container ${DBC} ไม่ได้เปิด — supabase start ก่อน` };
    sh("docker", ["exec", DBC, "sh", "-c", `rm -rf ${CT} && mkdir -p ${CT}`]);
    for (const f of ["roles.sql", "schema.sql", "data.sql"]) cpIn(path.join(DUMP, f), f);
    // ★ 2026-12-14 ตัด CREATE POLICY ของฐาน dev ออก — policy ของ Storage ในสำเนาต้องมาจาก migration เท่านั้น
    //   (เดิมติด policy ของเครื่องมาด้วย → สำเนาดูเหมือนมี policy ที่ฐานจริงยังไม่มี · และ policy ที่อ้างฟังก์ชันใหม่ทำให้กู้ไม่ผ่าน)
    let r = sh("docker", ["exec", DBC, "sh", "-c", `pg_dump -U supabase_admin -h localhost -d postgres -s -n auth -n storage | sed '/^CREATE POLICY/,/;$/d' > ${CT}/authstorage.sql`]);
    if (r.code !== 0) return { ok: false, summary: "อ่านโครง auth / storage จากฐานในเครื่องไม่ได้", details: [r.err.trim()] };
    r = psql("postgres", { user: "supabase_admin", sql: `drop database if exists ${DB} with (force); create database ${DB};` });
    if (r.code !== 0) return { ok: false, summary: "สร้างฐานชั่วคราวไม่ได้", details: [firstErr(r.err)] };
    psql(DB, { user: "supabase_admin", stop: false, sql: `create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions; create extension if not exists "uuid-ossp" with schema extensions; do $$begin create publication supabase_realtime; exception when duplicate_object then null; end$$;` });
    const det = []; let unexpected = 0;
    for (const f of ["authstorage", "roles", "schema", "data"]) {
      const rr = psql(DB, { user: "supabase_admin", stop: false, file: `${CT}/${f}.sql` });
      const errs = errLines(rr.err);
      if (f === "data") { if (errs.length) { unexpected += errs.length; det.push(`data.sql: error ${errs.length} (ไม่แสดงข้อความ เพราะอาจมีข้อมูลจริง)`); } continue; }
      // ที่คาดไว้: role / ของ supabase ที่มีอยู่แล้วในเครื่อง · pg_cron / vault (ไม่มีใน supabase ในเครื่อง — งานตั้งเวลาไม่ได้ซ้อม)
      const bad = errs.filter((e) => !/already exists|pg_cron|schema "cron"|cron\.|vault|can only create extension in database postgres|must be owner|permission denied to (alter|grant)|reserved/i.test(e));
      unexpected += bad.length;
      if (errs.length) det.push(`${f}.sql: error ${errs.length}${bad.length ? ` (ไม่คาดไว้ ${bad.length}: ${tally(bad).slice(0, 4).join(" / ")})` : " (คาดไว้ทั้งหมด: มีอยู่แล้ว / pg_cron / vault)"}`);
    }
    psql("postgres", { user: "supabase_admin", sql: `alter database ${DB} owner to postgres;` });
    // ★ 2026-12-14 dump ของ Cloud ไม่รวม policy ของ Storage → go-live-local-storage.sql (ขั้นแรกของเครื่อง local จริง) · รัน 2 รอบ = รันซ้ำได้
    for (const round of [1, 2]) {
      const b = runBundle("go-live-local-storage.sql");
      if (!b.ok) { unexpected += b.errors.length || 1; det.push(`go-live-local-storage.sql รอบ ${round}: ${b.errors.join(" / ")}`); break; }
      if (round === 2) det.push(`go-live-local-storage.sql 2 รอบ: policy ของ Storage ${q1(DB, "select count(*) from pg_policies where schemaname='storage'")} ตัว`);
    }
    return { ok: !unexpected, summary: unexpected ? `กู้ไม่สะอาด: error ที่ไม่คาดไว้ ${unexpected} จุด` : "กู้ครบ ไม่มี error ที่ไม่คาดไว้", details: det };
  } },
  { id: "counts", name: "นับแถวทุกตารางเทียบกับไฟล์ dump", async run() {
    const file = await dumpCounts(path.join(DUMP, "data.sql"));
    snap0 = await snapshot();
    const bad = [...file].filter(([t, n]) => snap0.get(t.includes(".") ? t : "public." + t) !== n).map(([t, n]) => `${t}: ไฟล์ ${n} · ฐาน ${snap0.get(t.includes(".") ? t : "public." + t) ?? "ไม่มีตาราง"}`);
    const rows = [...file.values()].reduce((a, b) => a + b, 0);
    return { ok: !bad.length, summary: bad.length ? `ไม่ตรง ${bad.length} ตาราง` : `ตรงทุกตาราง (${file.size} ตาราง · ${rows.toLocaleString()} แถว)`, details: bad.slice(0, 10) };
  } },
  { id: "batch1", name: "รันชุด 1 (go-live-1.sql) + ตรวจ", async run() {
    const b = runBundle("go-live-1.sql");
    if (!b.ok) return { ok: false, summary: "go-live-1.sql หยุดที่ error", details: b.errors };
    const c = runCheck("go-live-1-check.sql");
    snap1 = await snapshot();
    const ch = diffSnap(snap0, snap1);
    return { ok: c.ok, summary: `รันผ่านใน ${b.secs} วิ · ตรวจ ${c.head}${ch.length ? ` · จำนวนแถวเปลี่ยน ${ch.length} ตาราง (ตารางใหม่ / เติมค่าตั้งต้น)` : " · จำนวนแถวเดิมทุกตาราง"}`, details: [...c.rows, ...ch.slice(0, 8)] };
  } },
  { id: "web1-db1", name: "เว็บรุ่นชุด 1 กับฐานหลังชุด 1 (ค่าตั้งต้น)", async run() {
    web1 = buildWeb("b1", prepareSource());
    await startRest(); makeAccounts();
    base1 = await smoke(web1);
    const w = await writeSuite(0);   // ค่าตั้งต้น: วิธีเขียนแบบเว็บชุด 1 ต้องใช้ได้กับฐานชุด 1 ก่อน (ไม่งั้นการเทียบหลังชุด 2 ไม่มีความหมาย)
    const bad = w.filter((x) => !x.ok);
    return { ok: !bad.length, summary: `เปิด ${base1.visited.length} หน้า · API ปกติ ${base1.okCalls} ครั้ง (${base1.endpoints} ชนิด) · ปัญหาที่มีอยู่เดิม ${smokeProblems(base1).length} · เขียนจริงแบบเว็บชุด 1 ${suiteText(w)}`,
      details: [...bad.map((x) => `✗ ${x.name}: ${x.extra}`), ...smokeProblems(base1).slice(0, 8)] };
  } },
  { id: "batch2", name: "รันชุด 2 (go-live-2.sql) 2 รอบ + ตรวจ", async run() {
    const sPre = await snapshot();   // ถ่ายหลังขั้น 4 (บัญชีทดสอบ / ล็อกอิน) — ความต่างที่รายงานจึงมาจากชุด 2 เท่านั้น
    const b = runBundle("go-live-2.sql");
    if (!b.ok) return { ok: false, summary: "go-live-2.sql หยุดที่ error (รอบ 1)", details: b.errors };
    const s2 = await snapshot();
    const b2 = runBundle("go-live-2.sql");
    if (!b2.ok) return { ok: false, summary: "go-live-2.sql รันซ้ำไม่ได้ (รอบ 2)", details: b2.errors };
    const s3 = await snapshot();
    const rerun = diffSnap(s2, s3).filter((x) => !/public\.(sessions|audit_log)\b/.test(x));
    const c = runCheck("go-live-2-check.sql");
    await reloadRest();
    const ch = diffSnap(sPre, s2);
    return { ok: c.ok && !rerun.length, summary: `รอบ 1 ${b.secs} วิ · รอบ 2 ${b2.secs} วิ${rerun.length ? ` · รอบ 2 เปลี่ยนจำนวนแถว ${rerun.length} ตาราง (รันซ้ำไม่ปลอดภัย)` : " · รอบ 2 ไม่เปลี่ยนอะไร"} · ตรวจ ${c.head}`, details: [...c.rows, ...rerun, ...ch.slice(0, 6).map((x) => "ชุด 2 เปลี่ยน " + x)] };
  } },
  // ★ 2026-12-14 go-live-sec: แพตช์ความปลอดภัยไฟล์แบบ (ขึ้นรอบเดียวกับชุด 1+2) — รัน 2 รอบ (รันซ้ำได้) + ไฟล์ตรวจ 8/8
  { id: "sec", name: "รันแพตช์ความปลอดภัย (go-live-sec.sql) 2 รอบ + ตรวจ", async run() {
    const s0 = await snapshot();
    const b = runBundle("go-live-sec.sql");
    if (!b.ok) return { ok: false, summary: "go-live-sec.sql หยุดที่ error (รอบ 1)", details: b.errors };
    const b2 = runBundle("go-live-sec.sql");
    if (!b2.ok) return { ok: false, summary: "go-live-sec.sql รันซ้ำไม่ได้ (รอบ 2)", details: b2.errors };
    const ch = diffSnap(s0, await snapshot()).filter((x) => !/public\.(sessions|audit_log|upload_tickets)\b/.test(x));
    const rows = q1(DB, fs.readFileSync(path.join(ROOT, "go-live-sec-check.sql"), "utf8")).split("\n");
    const sum = (rows.find((l) => l.startsWith("99|")) || "").split("|")[1] || "(ไม่มีผล)";
    await reloadRest();
    return { ok: sum.startsWith("✓") && !ch.length, summary: `${sum} · แถวข้อมูลไม่เปลี่ยน${ch.length ? ` ✗ (${ch.length} ตาราง)` : ""}`,
      details: [...rows.filter((l) => /\|✗\|/.test(l)).map((l) => l.split("|")[2]), ...ch.slice(0, 5)] };
  } },
  // ★ 2026-12-14 ด่านสิทธิ์ anon บนสำเนาข้อมูลจริง (ฐาน dev ในเครื่องให้ anon สิทธิ์เต็ม = ตรวจที่นั่นไม่ได้)
  { id: "anon", name: "สิทธิ์ของ anon (คนถือ anon key) หลังชุด 1+2+sec", async run() {
    const c = runCheck("go-live-anon-check.sql");
    return { ok: c.ok, summary: c.head, details: c.rows.filter((l) => l.includes("✗")) };
  } },
  // ★ 2026-12-14 ซ้อมถอยแพตช์ (ถ้าทดสอบ S1–S4 หลังขึ้นไม่ผ่าน): go-live-sec-rollback.sql 2 รอบ → ต้องไม่ error · แถวข้อมูลไม่เปลี่ยน
  //   · policy + ฟังก์ชันตั๋วหายจริง (anon ข้อ 7 ✗ = กลับไปเหมือนฐานของเว็บ c37dc79) · policy อื่นของ Storage ยังอยู่ครบ · แล้วใส่แพตช์กลับ ต้อง 8/8 อีกครั้ง
  { id: "sec-rollback", name: "ซ้อมถอยแพตช์ (go-live-sec-rollback.sql) 2 รอบ แล้วใส่กลับ", async run() {
    const pols = () => q1(DB, "select coalesce(string_agg(policyname, ',' order by policyname), '') from pg_policies where schemaname='storage'").split(",");
    const secSum = () => (q1(DB, fs.readFileSync(path.join(ROOT, "go-live-sec-check.sql"), "utf8")).split("\n").find((l) => l.startsWith("99|")) || "").split("|")[1] || "(ไม่มีผล)";
    const T = "mls release-pdfs need ticket";
    const s0 = await snapshot(), keep = pols().filter((x) => x && x !== T);
    for (const round of [1, 2]) { const b = runBundle("go-live-sec-rollback.sql"); if (!b.ok) return { ok: false, summary: `go-live-sec-rollback.sql error (รอบ ${round})`, details: b.errors }; }
    const ch = diffSnap(s0, await snapshot()).filter((x) => !/public\.(sessions|audit_log|upload_tickets)\b/.test(x));
    const p1 = pols(), lost = keep.filter((x) => !p1.includes(x)), gone = !p1.includes(T);
    const fns = q1(DB, "select count(*) from pg_proc where proname in ('release_pdf_ticket','_release_pdf_ticket_ok')");
    const a7 = runCheck("go-live-anon-check.sql").rows.find((l) => /(^|\D)7\. /.test(l)) || "";
    const offSum = secSum();
    const b = runBundle("go-live-sec.sql");
    if (!b.ok) return { ok: false, summary: "ใส่ go-live-sec.sql กลับหลังถอยไม่ได้", details: b.errors };
    const back = secSum(); await reloadRest();
    const ok = gone && fns === "0" && !lost.length && !ch.length && a7.includes("✗") && back.startsWith("✓");
    return { ok, summary: `ถอย 2 รอบไม่ error · policy ตั๋ว${gone ? "หาย" : "ยังอยู่ ✗"} · ฟังก์ชันตั๋วเหลือ ${fns} · ตรวจแพตช์ระหว่างถอย ${offSum} · anon ข้อ 7 ${a7.includes("✗") ? "✗ (กลับเหมือนฐานของ c37dc79 ตามคาด)" : "ไม่ตก ✗"} · policy อื่นของ Storage ${lost.length ? `หาย ${lost.length} ✗` : `อยู่ครบ ${keep.length}`} · แถวข้อมูล${ch.length ? `เปลี่ยน ${ch.length} ✗` : "ไม่เปลี่ยน"} → ใส่กลับ ${back}`,
      details: [...lost.map((x) => "policy หาย: " + x), ...ch.slice(0, 5)] };
  } },
  { id: "rollback", name: "ถอยกลับ: เว็บรุ่นชุด 1 กับฐานหลังชุด 2", async run() {
    const s = await smoke(web1);
    const before = new Set(smokeProblems(base1)), now = smokeProblems(s), fresh = now.filter((x) => !before.has(x));
    const w = await writeSuite(40);   // ★ เขียนจริงแบบเว็บชุด 1 บนฐานหลังชุด 2 + sec (ป้ายชุดใหม่ ไม่ซ้ำกับขั้น 4)
    const bad = w.filter((x) => !x.ok);
    return { ok: !fresh.length && !bad.length, summary: `${fresh.length ? `มีปัญหาใหม่ ${fresh.length} จุด เทียบกับก่อนรันชุด 2` : `เปิดดูได้เหมือนเดิม · API ปกติ ${s.okCalls} ครั้ง · ไม่มีปัญหาใหม่`} · เขียนจริงแบบเว็บชุด 1 ${suiteText(w)}`,
      details: [...bad.map((x) => `✗ ${x.name}: ${x.extra}`), ...fresh.slice(0, 10)] };
  } },
  { id: "web2-db2", name: W2 ? `เว็บรุ่น ${W2} กับฐานหลังชุด 2 + sec` : "เว็บรุ่นปัจจุบันกับฐานหลังชุด 2", async run() {
    web2 = W2 ? buildWeb("w2", prepareSource(W2, "w2")) : buildWeb("head", ROOT);
    const s = await smoke(web2);
    const p = smokeProblems(s);
    // ★ 2026-12-14 ชื่อฟังก์ชัน / พารามิเตอร์ / ตาราง / คอลัมน์ ทุกจุดในโค้ดเว็บรุ่นนี้ ต้องมีในฐานสำเนา (scripts/api-check.mjs · อ่านอย่างเดียว)
    const ac = sh(process.execPath, [path.join(ROOT, "scripts", "api-check.mjs"), `--db=${DB}`, "--json", ...(W2 ? [`--ref=${W2}`] : [])]);
    let api = null; try { api = JSON.parse(ac.out.trim().split("\n").pop()); } catch { /* อ่านผลไม่ได้ */ }
    if (!api) p.push("api-check รันไม่ได้: " + (ac.err || ac.out).trim().split("\n")[0]);
    else p.push(...api.bad.map((b) => "api-check: " + b));
    const apiTxt = api ? ` · api-check rpc ${api.rpcCalls} จุด / from ${api.tableCalls} จุด (${api.columnRefs} คอลัมน์) ไม่ตรง ${api.bad.length}` : "";
    return { ok: !p.length, summary: (p.length ? `พบปัญหา ${p.length} จุด` : `เปิด ${s.visited.length} หน้า · API ปกติ ${s.okCalls} ครั้ง (${s.endpoints} ชนิด) · ไม่มีปัญหา`) + apiTxt, details: p.slice(0, 10) };
  } },
  // ★ 2026-12-14 ชุด 3 (มี go-live-3.sql = มี migration หลัง tag go-live-2) — ซ้อมบนฐานหลังชุด 2 + sec
  ...(fs.existsSync(path.join(ROOT, "go-live-3.sql")) ? [
    { id: "batch3", name: "รันชุด 3 (go-live-3.sql) 2 รอบ + ตรวจ (ชุด 2 ยังต้องครบ)", async run() {
      const sPre = await snapshot();
      const b = runBundle("go-live-3.sql");
      if (!b.ok) return { ok: false, summary: "go-live-3.sql หยุดที่ error (รอบ 1)", details: b.errors };
      const s2 = await snapshot();
      const b2 = runBundle("go-live-3.sql");
      if (!b2.ok) return { ok: false, summary: "go-live-3.sql รันซ้ำไม่ได้ (รอบ 2)", details: b2.errors };
      const rerun = diffSnap(s2, await snapshot()).filter((x) => !/public\.(sessions|audit_log)\b/.test(x));
      const c3 = runCheck("go-live-3-check.sql"), c2 = runCheck("go-live-2-check.sql"), ca = runCheck("go-live-anon-check.sql");   // สิทธิ์ anon ต้องยังครบหลังชุด 3
      // ★ 2026-12-15 (#5): แถวของชุด 2 ที่ชุด 3 แทนแล้ว (gone_fn ใน go-live-3-check) ไม่นับว่าไม่ตรง
      { const b = b2AfterBatch3(c2.all, batch3Replaced(ROOT)); c2.ok = b.ok; c2.head = b.ok ? "✓ " + b.summary : c2.head; c2.rows = b.ok ? [] : b.left; }
      await reloadRest();
      const chAll = diffSnap(sPre, s2).filter((x) => !/public\.(sessions|audit_log)\b/.test(x));
      // ★ 2026-12-15 (#2): ตารางใหม่ที่ว่าง ("ไม่มี → 0") = ชุด 3 สร้างตาราง ไม่ใช่ข้อมูลเดิมเปลี่ยน → แสดงเป็นข้อมูล ไม่ตก
      const fresh = chAll.filter((x) => /: ไม่มี → 0$/.test(x)), ch = chAll.filter((x) => !fresh.includes(x));
      return { ok: c3.ok && c2.ok && ca.ok && !rerun.length && !ch.length,
        summary: `รอบ 1 ${b.secs} วิ · รอบ 2 ${b2.secs} วิ${rerun.length ? ` · รอบ 2 เปลี่ยนจำนวนแถว ${rerun.length} ตาราง` : " · รอบ 2 ไม่เปลี่ยนอะไร"} · ชุด 3 ${c3.head} · ชุด 2 ${c2.head} · anon ${ca.head}${ch.length ? ` · แถวข้อมูลเปลี่ยน ${ch.length} ตาราง ✗` : " · แถวข้อมูลไม่เปลี่ยน"}${fresh.length ? ` · ตารางใหม่ (ว่าง) ${fresh.length}` : ""}`,
        details: [...c3.rows.filter((l) => l.includes("✗")), ...c2.rows.filter((l) => l.includes("✗")), ...ca.rows.filter((l) => l.includes("✗")), ...rerun.slice(0, 5), ...ch.slice(0, 5), ...fresh.map((x) => "ตารางใหม่ " + x)] };
    } },
    { id: "web2-db3", name: `ถอยกลับชุด 3: เว็บรุ่น ${W2 || "ปัจจุบัน"} กับฐานหลังชุด 3`, async run() {
      const r = await webCheck(web2, W2);
      return { ok: !r.problems.length, summary: r.summary, details: r.problems.slice(0, 12) };
    } },
    ...(W2 ? [{ id: "web3-db3", name: "เว็บรุ่นปัจจุบัน (ชุด 3) กับฐานหลังชุด 3", async run() {
      const r = await webCheck(headWeb(), "", batch4Created(ROOT));
      return { ok: !r.problems.length, summary: r.summary, details: r.problems.slice(0, 12) };
    } }] : []),
  ] : []),
  // sec2 (#15): session ที่ถูกแทน / บัญชีปิด — ขึ้นหลังชุด 3 (1 → 2 → sec → 3 → sec2)
  ...(fs.existsSync(path.join(ROOT, "go-live-sec2.sql")) && fs.existsSync(path.join(ROOT, "go-live-3.sql")) ? [
    { id: "sec2", name: "รันแพตช์ sec2 (go-live-sec2.sql) 2 รอบ + ตรวจทุกชุด", async run() {
      const cnt = q1(DB, `select
        (select count(*) from sessions s join employees e on e.id = s.employee_id
          where e.active is not true and (s.superseded_at is null or coalesce(s.expires_at, now() + interval '1 hour') > now())),
        (select count(*) from sessions s join employees e on e.id = s.employee_id
          where e.active and s.superseded_at is not null and coalesce(s.expires_at, now() + interval '1 hour') > now()),
        (select count(*) from upload_tickets t join employees e on e.id = t.employee_id where e.active is not true)`).split("|").map(Number);
      const sPre = await snapshot();
      const b = runBundle("go-live-sec2.sql");
      if (!b.ok) return { ok: false, summary: "go-live-sec2.sql หยุดที่ error (รอบ 1)", details: b.errors };
      const s1 = await snapshot();
      const b2 = runBundle("go-live-sec2.sql");
      if (!b2.ok) return { ok: false, summary: "go-live-sec2.sql รันซ้ำไม่ได้ (รอบ 2)", details: b2.errors };
      const rerun = diffSnap(s1, await snapshot()).filter((x) => !/public\.(sessions|audit_log)\b/.test(x));
      const ch = diffSnap(sPre, s1).filter((x) => !/public\.(sessions|audit_log|upload_tickets)\b/.test(x));
      const c = sec2Checks();
      await reloadRest();
      return { ok: c.ok && !rerun.length && !ch.length,
        summary: `รอบ 1 ${b.secs} วิ · รอบ 2 ${b2.secs} วิ${rerun.length ? ` · รอบ 2 เปลี่ยนจำนวนแถว ${rerun.length} ตาราง` : " · รอบ 2 ไม่เปลี่ยนอะไร"}`
          + ` · ตัด session ของบัญชีที่ปิดอยู่แล้ว ${cnt[0]} · session ที่ถูกแทนซึ่งเสียสิทธิ์ออฟฟิศ / หน้าเครื่องสด ${cnt[1]} · ลบตั๋วของบัญชีปิด ${cnt[2]} · ${c.summary}`,
        details: [...c.bad, ...rerun.slice(0, 5), ...ch.slice(0, 5)] };
    } },
    { id: "sec2-rollback", name: "ซ้อมถอย sec2 (go-live-sec2-rollback.sql) 2 รอบ แล้วใส่กลับ", async run() {
      const sPre = await snapshot();
      for (const round of [1, 2]) { const b = runBundle("go-live-sec2-rollback.sql"); if (!b.ok) return { ok: false, summary: `go-live-sec2-rollback.sql error (รอบ ${round})`, details: b.errors }; }
      const ch = diffSnap(sPre, await snapshot()).filter((x) => !/public\.(sessions|audit_log)\b/.test(x));
      const c3 = runCheck("go-live-3-check.sql"), c2 = runCheck("go-live-2-check.sql"), s2 = runCheck("go-live-sec2-check.sql");
      const b2 = b2AfterBatch3(c2.all, batch3Replaced(ROOT));   // หลังถอย: ชุด 2 กลับเป็นแบบหลังชุด 3 (ไม่ยอมชื่อของ sec2)
      const sec = secSum();
      const left = Number(q1(DB, "select (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('_mls_queue_employee', '_mls_employee_disabled_cut'))"
        + " + (select count(*) from pg_trigger where tgname = 'employees_disabled_cut')"));
      const back = runBundle("go-live-sec2.sql");
      const s2b = runCheck("go-live-sec2-check.sql"); await reloadRest();
      const ok = c3.ok && b2.ok && sec.startsWith("✓") && !s2.ok && !left && !ch.length && back.ok && s2b.ok;
      return { ok, summary: `ถอยแล้ว: go-live-3 ${c3.head.replace(/^✓\s*/, "")} · go-live-2 ${b2.summary} · sec ${sec} · sec2-check ${s2.head} · ตัวช่วย / trigger ที่เหลือ ${left}`
          + `${ch.length ? ` · แถวข้อมูลเปลี่ยน ${ch.length} ตาราง` : " · แถวข้อมูลไม่เปลี่ยน"} · ใส่กลับ: ${back.ok ? "ไม่ error" : "error"} · sec2-check ${s2b.head}`,
        details: [...c3.rows.filter((l) => l.includes("✗")), ...(b2.left || []), ...ch.slice(0, 5), ...back.errors] };
    } },
    { id: "sec2-session", name: "session ที่ถูกแทน / บัญชีปิด หลัง sec2 (ผ่าน PostgREST แบบหน้าเว็บ)", async run() {
      const out = []; const chk = (name, cond, extra = "") => out.push({ name, ok: !!cond, extra: cond ? "" : extra });
      const login = async (a) => { const r = await rpcRest("verify_login", { p_code: a.code, p_password: a.pw }); return (Array.isArray(r.data) ? r.data[0]?.token : r.data?.token) || null; };
      const unauth = (r) => /unauthorized/.test(r.err || "") || r.data?.reason === "unauthorized";
      const opId = q1(DB, `select id from employees where code = '${accounts.op.code}'`);
      const adm = await login(accounts.admin), op1 = await login(accounts.op);
      chk("ล็อกอิน operator + admin", adm && op1);
      if (!adm || !op1) return { ok: false, summary: "ล็อกอินบัญชีทดสอบไม่ได้", details: [] };
      q1(DB, `update sessions set superseded_at = now() where token = '${op1}'`);   // = มีเครื่องอื่นล็อกอินแทน
      const hb1 = await rpcRest("session_heartbeat", { p_token: op1 });
      chk("ถูกแทน: heartbeat superseded · ไม่ disabled", hb1.data?.superseded === true && hb1.data?.disabled === false, JSON.stringify(hb1.data));
      const qrs = q1(DB, "select qr_code from part_units where qr_code is not null order by qr_code limit 20 offset 120").split("\n").filter(Boolean);
      const mw = (tok, qr) => rpcRest("record_machine_work", { p_token: tok, p_qr: qr, p_quantity: 1, p_material_length: null, p_process_seconds: 5, p_status: "inprocess", p_client_id: crypto.randomUUID(), p_recorded_at: new Date().toISOString(), p_operation_id: null });
      const q1r = await mw(op1, qrs[0] || "NO-QR");
      chk("ถูกแทน: คิว record_machine_work ยังรับ (ไม่ตอบ unauthorized)", !q1r.err && !unauth(q1r), q1r.err || q1r.data?.reason);
      const ping = await rpcRest("station_ping", { p_token: op1, p_info: {} });
      chk("ถูกแทน: หน้าเครื่องสด station_ping ไม่รับ", unauth(ping), ping.err || JSON.stringify(ping.data));
      const off = await rpcRest("authz_list_multi_session", { p_token: op1 });
      chk("ถูกแทน: ออฟฟิศ (_require) ไม่รับ", unauth(off), off.err || "ผ่าน");
      const op2 = await login(accounts.op);
      const off2 = await rpcRest("authz_list_multi_session", { p_token: op2 });
      chk("ล็อกอินใหม่: ออฟฟิศ (_require) รับ", op2 && !off2.err, off2.err);
      const dis = await rpcRest("set_employee_active", { p_token: adm, p_id: opId, p_active: false });
      chk("admin ปิดบัญชี (set_employee_active)", !dis.err, dis.err);
      const hb2 = await rpcRest("session_heartbeat", { p_token: op2 });
      chk("บัญชีปิด: heartbeat disabled + expired", hb2.data?.disabled === true && hb2.data?.expired === true, JSON.stringify(hb2.data));
      const q2r = await mw(op2, qrs[1] || "NO-QR");
      chk("บัญชีปิด: คิวไม่รับ", unauth(q2r), q2r.err || JSON.stringify(q2r.data));
      const live = Number(q1(DB, `select count(*) from sessions where employee_id = '${opId}' and (superseded_at is null or expires_at > now())`));
      chk("บัญชีปิด: session ทุกตัวถูกตัด", live === 0, `เหลือ ${live}`);
      chk("บัญชีปิด: ล็อกอินไม่ได้", !(await login(accounts.op)));
      const en = await rpcRest("set_employee_active", { p_token: adm, p_id: opId, p_active: true });
      const hb3 = await rpcRest("session_heartbeat", { p_token: op2 });
      const op3 = await login(accounts.op);
      chk("เปิดคืน: token เดิมไม่ฟื้น · ล็อกอินใหม่ได้", !en.err && hb3.data?.expired === true && op3, en.err || JSON.stringify(hb3.data));
      const bad = out.filter((x) => !x.ok);
      return { ok: !bad.length, summary: `ผ่าน ${out.length - bad.length}/${out.length} ข้อ`, details: bad.map((x) => `✗ ${x.name}: ${x.extra}`) };
    } },
    { id: "web2-db4", name: `เว็บรุ่น ${W2 || "ปัจจุบัน"} กับฐานหลัง sec2 (+ เขียนจริงแบบเว็บชุด 1)`, async run() {
      const r = await webCheck(web2, W2);
      const w = await writeSuite(80); const bad = w.filter((x) => !x.ok);
      return { ok: !r.problems.length && !bad.length, summary: `${r.summary} · เขียนจริง ${w.length - bad.length}/${w.length} ข้อ`,
        details: [...bad.map((x) => `✗ ${x.name}: ${x.extra}`), ...r.problems.slice(0, 12)] };
    } },
    ...(W2 ? [{ id: "web3-db4", name: "เว็บรุ่นปัจจุบันกับฐานหลัง sec2", async run() {
      const r = await webCheck(headWeb(), "", batch4Created(ROOT));
      return { ok: !r.problems.length, summary: r.summary, details: r.problems.slice(0, 12) };
    } }] : []),
  ] : []),
  ...(fs.existsSync(path.join(ROOT, "go-live-4.sql")) && fs.existsSync(path.join(ROOT, "go-live-sec2.sql")) ? [
    { id: "b4", name: "รันชุด 4 (go-live-4.sql) 2 รอบ · ถอย 2 รอบ · ใส่กลับ + ตรวจทุกชุด", async run() {
      const sPre = await snapshot(), fails = [];
      const go = (f, what) => { const b = runBundle(f); if (!b.ok) fails.push(`${f} (${what})`, ...b.errors); };
      go("go-live-4.sql", "รอบ 1"); go("go-live-4.sql", "รอบ 2");
      go("go-live-4-rollback.sql", "รอบ 1"); go("go-live-4-rollback.sql", "รอบ 2");
      const back = sec2Checks(), off = runCheck("go-live-4-check.sql");
      go("go-live-4.sql", "ใส่กลับ");
      const c = sec2Checks(batch4Replaced(ROOT)), b4 = runCheck("go-live-4-check.sql");
      const ch = diffSnap(sPre, await snapshot()).filter((x) => !/public\.(sessions|audit_log|scan_archive)\b/.test(x));
      await reloadRest();
      return { ok: !fails.length && back.ok && !off.ok && c.ok && b4.ok && !ch.length,
        summary: `go-live-4-check ${b4.head} · ${c.summary} · ถอยแล้ว: ${back.ok ? "กลับเป็นหลัง sec2 ครบ" : "ไม่ครบ"} · ${ch.length ? `แถวข้อมูลเปลี่ยน ${ch.length} ตาราง` : "แถวข้อมูลไม่เปลี่ยน"}`,
        details: [...fails, ...back.bad, ...c.bad, ...b4.rows.filter((l) => l.includes("✗")), ...ch.slice(0, 5)] };
    } },
    { id: "web2-db5", name: `เว็บรุ่น ${W2 || "ปัจจุบัน"} กับฐานหลังชุด 4 (+ เขียนจริงแบบเว็บชุด 1)`, async run() {
      const r = await webCheck(web2, W2);
      const w = await writeSuite(160); const bad = w.filter((x) => !x.ok);
      return { ok: !r.problems.length && !bad.length, summary: `${r.summary} · เขียนจริง ${w.length - bad.length}/${w.length} ข้อ`,
        details: [...bad.map((x) => `✗ ${x.name}: ${x.extra}`), ...r.problems.slice(0, 12)] };
    } },
    ...(W2 ? [{ id: "web3-db5", name: "เว็บรุ่นปัจจุบันกับฐานหลังชุด 4", async run() {
      const r = await webCheck(headWeb(), "");
      return { ok: !r.problems.length, summary: r.summary, details: r.problems.slice(0, 12) };
    } }] : []),
  ] : []),
];

// sec2: ผลไฟล์ตรวจทุกชุดบนฐานหลัง sec2 (ชุด 2 / 3 ยอม ✗ เฉพาะตัวที่ชุดหลังประกาศว่าแทนแล้ว)
function secSum() {
  return (q1(DB, fs.readFileSync(path.join(ROOT, "go-live-sec-check.sql"), "utf8")).split("\n").find((l) => l.startsWith("99|")) || "").split("|")[1] || "(ไม่มีผล)";
}
function sec2Checks(later = []) {
  const c2 = runCheck("go-live-2-check.sql"), c3 = runCheck("go-live-3-check.sql"), s2 = runCheck("go-live-sec2-check.sql"), ca = runCheck("go-live-anon-check.sql");
  const b2 = b2AfterBatch3(c2.all, [...batch3Replaced(ROOT), ...sec2Replaced(ROOT), ...later]);
  const b3 = checkAfterReplaced(c3.all, [...sec2Replaced(ROOT), ...later], later.length ? " sec2 / ชุด 4 " : " sec2 ");
  const sec = secSum();
  return { ok: b2.ok && b3.ok && s2.ok && ca.ok && sec.startsWith("✓"),
    summary: `sec2-check ${s2.head} · go-live-3 ${b3.summary} · go-live-2 ${b2.summary} · sec ${sec} · anon ${ca.head}`,
    bad: [...s2.rows.filter((l) => l.includes("✗")), ...(b3.left || []), ...(b2.left || []), ...ca.rows.filter((l) => l.includes("✗"))] };
}
let webHead = null;
function headWeb() { return webHead || (webHead = buildWeb("head", ROOT)); }

// เปิดหน้าเว็บทุกเมนู + api-check ของโค้ดรุ่นนั้น (ใช้ร่วมกับขั้นชุด 3)
// later = ฟังก์ชันของชุดที่ยังไม่ได้รันในขั้นนี้ (SQL ขึ้นก่อนเว็บ) → rpc ที่ยังไม่มีให้แสดงเป็นข้อมูล ไม่ตก · ขั้น web3-db5 ตรวจแบบไม่ยอม
async function webCheck(web, ref, later = []) {
  const s = await smoke(web);
  const p = smokeProblems(s);
  const ac = sh(process.execPath, [path.join(ROOT, "scripts", "api-check.mjs"), `--db=${DB}`, "--json", ...(ref ? [`--ref=${ref}`] : [])]);
  let api = null; try { api = JSON.parse(ac.out.trim().split("\n").pop()); } catch { /* อ่านผลไม่ได้ */ }
  if (!api) p.push("api-check รันไม่ได้: " + (ac.err || ac.out).trim().split("\n")[0]);
  const wait = api ? api.bad.filter((b) => { const m = b.match(/ rpc (\w+): ไม่มีฟังก์ชันนี้ในฐาน$/); return m && later.includes(m[1]); }) : [];
  if (api) p.push(...api.bad.filter((b) => !wait.includes(b)).map((b) => "api-check: " + b));
  const apiTxt = api ? ` · api-check rpc ${api.rpcCalls} จุด / from ${api.tableCalls} จุด ไม่ตรง ${api.bad.length - wait.length}${wait.length ? ` · รอชุดถัดไป ${wait.length}` : ""}` : "";
  return { problems: p, summary: (p.length ? `พบปัญหา ${p.length} จุด` : `เปิด ${s.visited.length} หน้า · API ปกติ ${s.okCalls} ครั้ง · ไม่มีปัญหา`) + apiTxt };
}

function cleanup() {
  sh("docker", ["rm", "-f", REST_NAME]);
  if (!KEEP) psql("postgres", { user: "supabase_admin", sql: `drop database if exists ${DB} with (force);` });
  sh("docker", ["exec", DBC, "rm", "-rf", CT]);   // สำเนา dump ใน container
  const jns = ["b1", "w2"].map((l) => path.join(TMP, "src-" + l, "node_modules"));
  for (const jn of jns) try { if (fs.lstatSync(jn)) fs.rmdirSync(jn); } catch { /* ไม่มี */ }   // ลบแค่ทางลัด (junction) ไม่แตะ node_modules จริง
  if (jns.every((jn) => !fs.existsSync(jn))) fs.rmSync(TMP, { recursive: true, force: true });
  if (!fs.existsSync(path.join(ROOT, "node_modules", "vite"))) console.error("⚠ node_modules ของโปรเจกต์หาย — npm install ใหม่");
}

try {
  for (const [i, s] of STAGES.entries()) {
    if (result.stoppedAt) { result.stages.push({ id: s.id, name: s.name, status: "not_run", summary: "ยังไม่ได้รัน (ขั้นก่อนหน้าไม่ผ่าน)", details: [] }); continue; }
    log(`${i + 1}/${STAGES.length} ${s.name} … `);
    const t0 = Date.now(); let r;
    try { r = await s.run(); } catch (e) { r = { ok: false, summary: "ขั้นนี้ทำงานผิดพลาด: " + e.message.split("\n")[0] }; }
    const secs = Math.round((Date.now() - t0) / 1000);
    result.stages.push({ id: s.id, name: s.name, status: r.ok ? "pass" : "fail", seconds: secs, summary: r.summary, details: r.details || [] });
    log(r.ok ? `ผ่าน (${secs} วิ)\n` : `ไม่ผ่าน (${secs} วิ)\n`);
    if (!r.ok) result.stoppedAt = s.id;
  }
} finally { cleanup(); }
result.ok = !result.stoppedAt;
result.seconds = Math.round((Date.now() - START) / 1000);
result.kept = KEEP ? DB : null;
fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(result, null, 2));

const L = [];
const mins = (s) => (s >= 60 ? `${Math.floor(s / 60)} นาที ${s % 60} วินาที` : `${s} วินาที`);
if (result.ok) L.push(`✓ ซ้อมผ่านทุกขั้น (${STAGES.length}/${STAGES.length}) ใช้เวลา ${mins(result.seconds)} — ชุด 1 = ${B1} · ชุด 2 = ${dirty ? `ไฟล์ในเครื่อง (${result.head} + แก้ยังไม่ commit ${dirty} ไฟล์ — ยังไม่ใช่ผลของ commit นั้นพอดี)` : `commit ${result.head} พอดี (ไม่มีไฟล์ค้าง)`}`);
else { const f = result.stages.find((s) => s.status === "fail"); L.push(`✗ ซ้อมไม่ผ่าน — ตกขั้นที่ ${STAGES.findIndex((s) => s.id === f.id) + 1} "${f.name}"`); }
L.push("");
result.stages.forEach((s, i) => { L.push(`${{ pass: "✓", fail: "✗", not_run: "·" }[s.status]} ${i + 1}. ${s.name}: ${s.summary}`); s.details.forEach((d) => L.push(`     - ${d}`)); });
L.push("", `ไม่ได้ซ้อม: ไฟล์ใน Storage (PDF / รูป) · งานตั้งเวลา pg_cron · ล็อกอินแบบ Supabase Auth`, `ผลเต็ม (JSON): ${path.relative(ROOT, path.join(OUT, "result.json")).replace(/\\/g, "/")}${KEEP ? ` · เก็บฐาน ${DB} ไว้ (ลบเองเมื่อเสร็จ)` : " · ลบฐานสำเนาแล้ว"}`);
console.log(AS_JSON ? JSON.stringify(result, null, 2) : "\n" + L.join("\n"));
process.exitCode = result.ok ? 0 : 1;
