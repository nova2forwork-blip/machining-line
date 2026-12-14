// npm run api-check — เทียบชื่อที่โค้ดหน้าเว็บเรียกฐานข้อมูล กับโครงสร้างจริงในฐาน (ตรวจแบบไม่เปิดหน้าเว็บ)
//
//   .rpc("ชื่อ", { p_a, p_b })        → มีฟังก์ชันนี้ไหม · มี overload ที่รับพารามิเตอร์ชุดนี้ไหม (ชื่อเกิน / ขาดตัวที่ไม่มีค่าตั้งต้น)
//                                       · anon เรียกได้ไหม (เว็บใช้ anon key เสมอ — ล็อกอินด้วยรหัสพนักงาน)
//   .from("ตาราง").select("a, b") / .eq("c") / .in / .order / .or("c.eq.1") / .insert({...}) / .update({...}) / .upsert(..., { onConflict })
//                                     → มีตาราง / view นี้ไหม · มีคอลัมน์ทุกตัวไหม
//   (supabase.storage.from("bucket") ไม่นับ · ตาราง embed ใน select เช่น part_master(code) ไม่ตรวจคอลัมน์ข้างใน)
//
// ใช้:
//   node scripts/api-check.mjs                       โค้ดในเครื่อง (src/) เทียบฐานในเครื่อง (supabase start)
//   node scripts/api-check.mjs --ref=go-live-sec     โค้ดของ tag / commit นั้น (อ่านจาก git ไม่แตะไฟล์ในเครื่อง)
//   node scripts/api-check.mjs --db=prod_rehearsal   ฐานอื่นใน postgres เครื่องเดียวกัน (เช่นฐานสำเนาของ npm run rehearse)
//   --json                                           พิมพ์ผลเป็น JSON (ให้สคริปต์อื่นอ่าน)
//
// วิธีอ่านพารามิเตอร์: แกะ AST ด้วย espree (ตัวเดียวกับ eslint) · ตามตัวแปร const / let ในฟังก์ชันเดียวกัน · `...(x ? {..} : {})`
//   = ส่งบางครั้ง · ตามไม่ได้ (เช่นชื่อฟังก์ชันประกอบจากตัวแปร) = นับเป็น "ตรวจไม่ได้" ไม่นับว่าผิด
// อ่านฐานอย่างเดียว (read only) · ต่อได้เฉพาะ 127.0.0.1 / localhost · ไม่พิมพ์ข้อมูลในตาราง มีแต่ชื่อฟังก์ชัน / ตาราง / คอลัมน์
// ผล: exit 0 = ตรงทั้งหมด · 1 = มีจุดไม่ตรง · 2 = ต่อฐานไม่ได้ / อ่านโค้ดไม่ได้
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (k, d = "") => { const a = argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const REF = opt("ref"), DBNAME = opt("db"), JSON_OUT = argv.includes("--json");
const DB_URL0 = process.env.LOOK_DB_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const need = (name) => { for (const b of [path.join(ROOT, "package.json"), path.join(ROOT, ".sim", "package.json")]) { try { return createRequire(b)(name); } catch { /* ถัดไป */ } } return null; };

// ── โค้ด ──
function sources() {
  if (!REF) {
    const out = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(jsx?|mjs)$/.test(e.name)) out.push({ file: path.relative(ROOT, p).replace(/\\/g, "/"), text: fs.readFileSync(p, "utf8") }); } };
    walk(path.join(ROOT, "src")); return out;
  }
  const git = (a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
  return git(["ls-tree", "-r", "--name-only", REF, "src"]).split("\n").filter((f) => /\.(jsx?|mjs)$/.test(f)).map((file) => ({ file, text: git(["show", `${REF}:${file}`]) }));
}

const espree = need("espree");
if (!espree) { console.error("ไม่มีแพ็กเกจ espree (มากับ eslint) — npm install"); process.exit(2); }

function parse(text, file) {
  const ast = espree.parse(text, { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true }, loc: true });
  const all = [];
  (function link(n, parent) {
    if (!n || typeof n.type !== "string") return;
    n.parent = parent; all.push(n);
    for (const k of Object.keys(n)) {
      if (k === "parent" || k === "loc" || k === "range") continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach((c) => link(c, n)); else if (v && typeof v.type === "string") link(v, n);
    }
  })(ast, null);
  return { ast, all, file };
}

const isFn = (n) => /Function/.test(n.type);
const scopeOf = (n) => { for (let p = n.parent; p; p = p.parent) if (isFn(p) || p.type === "Program") return p; return null; };
function within(scope, pred) {   // ทุก node ใน scope (ไม่ลงฟังก์ชันซ้อน ยกเว้น scope ที่เป็นฟังก์ชันเอง)
  const out = [];
  (function go(n) {
    if (!n || typeof n.type !== "string") return;
    if (n !== scope && isFn(n)) return;
    if (pred(n)) out.push(n);
    for (const k of Object.keys(n)) { if (k === "parent" || k === "loc") continue; const v = n[k]; if (Array.isArray(v)) v.forEach(go); else if (v && typeof v.type === "string") go(v); }
  })(scope);
  return out;
}
function declOf(id) {   // หา const / let X = ... จาก scope ในสุดออกไป
  for (let s = scopeOf(id); s; s = scopeOf(s)) {
    const d = within(s, (n) => n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.id.name === id.name);
    if (d.length) return { init: d[0].init, scope: s };
    if (s.type === "Program") break;
  }
  return null;
}

// ★ ตามผู้เรียก: ค่าที่มาจากพารามิเตอร์ของฟังก์ชันห่อ (เช่น rpcReport(name, args) · lotTrashRpc(fn, ..)) → แทนด้วย argument
//   ของผู้เรียกแต่ละจุด (ENV = { ชื่อพารามิเตอร์ → node ของผู้เรียก }) · ตามชั้นเดียว
let ENV = null;
const fromEnv = (n) => { if (!ENV || !ENV.has(n.name) || declOf(n)) return undefined; const v = ENV.get(n.name), keep = ENV; ENV = null; return { v, done: () => { ENV = keep; } }; };

// คีย์ของ object ที่ส่ง → { def: คีย์ที่ส่งแน่ ๆ, opt: คีย์ที่ส่งบางครั้ง, unknown }
const K = (def = [], opt = [], unknown = false) => ({ def: new Set(def), opt: new Set(opt), unknown });
function keysOf(n, depth = 0) {
  if (!n) return K();
  if (depth > 8) return K([], [], true);
  switch (n.type) {
    case "ObjectExpression": {
      const r = K();
      for (const p of n.properties) {
        if (p.type === "SpreadElement") { const s = keysOf(p.argument, depth + 1); s.def.forEach((k) => r.def.add(k)); s.opt.forEach((k) => r.opt.add(k)); r.unknown ||= s.unknown; continue; }
        if (p.computed) { r.unknown = true; continue; }
        r.def.add(p.key.type === "Identifier" ? p.key.name : String(p.key.value));
      }
      return r;
    }
    case "ConditionalExpression": return merge(keysOf(n.consequent, depth + 1), keysOf(n.alternate, depth + 1));
    case "LogicalExpression": {
      const right = keysOf(n.right, depth + 1);
      if (n.operator === "&&") return K([], [...right.def, ...right.opt], right.unknown);
      return merge(keysOf(n.left, depth + 1), right);
    }
    case "Identifier": {
      if (n.name === "undefined") return K();
      const e = fromEnv(n); if (e) { const r = keysOf(e.v, depth + 1); e.done(); return r; }
      const d = declOf(n); if (!d || !d.init) return K([], [], true);
      const r = keysOf(d.init, depth + 1);
      // X.p_foo = ... / X["p_foo"] = ... ภายหลัง = ส่งบางครั้ง
      for (const a of within(d.scope, (m) => m.type === "AssignmentExpression" && m.left.type === "MemberExpression" && m.left.object.type === "Identifier" && m.left.object.name === n.name)) {
        const pr = a.left.property; if (!a.left.computed && pr.type === "Identifier") r.opt.add(pr.name); else if (pr.type === "Literal") r.opt.add(String(pr.value));
      }
      return r;
    }
    case "Literal": return n.value == null || n.value === false ? K() : K([], [], true);
    case "ArrayExpression": { const r = K(); n.elements.forEach((e) => { const s = keysOf(e, depth + 1); s.def.forEach((k) => r.def.add(k)); s.opt.forEach((k) => r.opt.add(k)); r.unknown ||= s.unknown; }); return r; }
    default: return K([], [], true);
  }
}
function merge(a, b) {
  const def = [...a.def].filter((k) => b.def.has(k));
  const opt = [...a.def, ...a.opt, ...b.def, ...b.opt].filter((k) => !def.includes(k));
  return K(def, opt, a.unknown || b.unknown);
}
// ค่าข้อความ: "x" · `x` · ตัวแปร const ที่เป็นข้อความ · a ? "x" : "y" → [..] | null
function strings(n, depth = 0) {
  if (!n || depth > 6) return null;
  if (n.type === "Literal" && typeof n.value === "string") return [n.value];
  if (n.type === "TemplateLiteral" && !n.expressions.length) return [n.quasis[0].value.cooked];
  if (n.type === "ConditionalExpression") { const a = strings(n.consequent, depth + 1), b = strings(n.alternate, depth + 1); return a && b ? [...a, ...b] : null; }
  if (n.type === "Identifier") { const e = fromEnv(n); if (e) { const r = strings(e.v, depth + 1); e.done(); return r; } const d = declOf(n); return d && d.init ? strings(d.init, depth + 1) : null; }
  if (n.type === "BinaryExpression" && n.operator === "+") { const a = strings(n.left, depth + 1), b = strings(n.right, depth + 1); return a && b ? a.flatMap((x) => b.map((y) => x + y)) : null; }
  return null;
}

// ข้อความแบบหลวม (select / or): `a${x ? "!inner" : ""}b` → แทน ${..} ด้วยค่าแรกที่ตามได้ หรือว่าง
function loose(n) {
  const s = strings(n); if (s) return s;
  if (n?.type !== "TemplateLiteral") return null;
  return [n.quasis.map((q, i) => q.value.cooked + (i < n.expressions.length ? (strings(n.expressions[i]) || [""])[0] : "")).join("")];
}

// select("a, b:c, rel(x, y), al:tbl!fk(z), d::text, e->>f, *") → [{ rel: null | ชื่อตารางที่ embed, col }]
//   embed: ตรวจคอลัมน์ข้างในด้วย ถ้าชื่อ rel เป็นตารางในฐาน (ชื่อ FK / คอลัมน์ที่ใช้ embed แทนชื่อตาราง = ข้าม)
function splitTop(s) {
  const out = []; let depth = 0, cur = "";
  for (const ch of s + ",") {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  return out.filter(Boolean);
}
function selectCols(s, rel = null) {
  return splitTop(s).flatMap((it) => {
    const em = /^(?:\w+:(?!:))?(\w+)(?:!\w+)*\s*\(([\s\S]*)\)$/.exec(it);
    if (em) return selectCols(em[2], em[1]).map((x) => (x.rel === em[1] || x.rel == null ? { ...x, rel: em[1] } : x));
    if (it === "*" || it.startsWith("...") || it.includes("(")) return [];
    let c = it.replace(/^\w+:(?!:)/, "");              // alias:
    c = c.replace(/::\w+$/, "").split(/->>?/)[0].trim(); // ::cast · json path
    return /^\w+$/.test(c) ? [{ rel, col: c }] : [];
  });
}
const orCols = (s) => s.split(",").map((x) => x.trim().split(".")[0]).filter((c) => /^\w+$/.test(c) && !["and", "or", "not"].includes(c));

const COL_METHODS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in", "contains", "containedBy", "order", "not", "filter", "textSearch", "overlaps", "rangeGt", "rangeLt"]);

function fnInfo(node, wanted) {   // ฟังก์ชันที่ห่อ node และมีพารามิเตอร์ชื่อที่ต้องการ (เดินออกไปทีละชั้น): ชื่อ + รายชื่อพารามิเตอร์
  let f = scopeOf(node);
  const pn = (x) => (x.type === "Identifier" ? x.name : x.type === "AssignmentPattern" && x.left.type === "Identifier" ? x.left.name : null);
  while (f && f.type !== "Program" && wanted && !f.params.some((x) => wanted.has(pn(x)))) f = scopeOf(f);
  if (!f || f.type === "Program") return null;
  const name = f.id?.name || (f.parent?.type === "VariableDeclarator" && f.parent.id.type === "Identifier" ? f.parent.id.name : null);
  if (!name) return null;
  return { f, name, params: f.params.map(pn) };
}
// ทางสำรอง: ฟังก์ชันนี้มี .rpc ตัวก่อนหน้า และเช็ก "ยังไม่ติดตั้งฟังก์ชัน" (isMissingFnErr / missingFn) → คืนชื่อ rpc ตัวก่อนหน้า
function primaries(n) {
  const sc = scopeOf(n); if (!sc || sc.type === "Program") return [];
  if (!within(sc, (m) => m.type === "Identifier" && /missingfn/i.test(m.name)).length) return [];
  return within(sc, (m) => m !== n && m.type === "CallExpression" && m.callee.type === "MemberExpression" && m.callee.property.name === "rpc" && m.loc.start.line < n.loc.start.line)
    .flatMap((m) => strings(m.arguments[0]) || []);
}
function collect(srcs) {
  const rpcs = [], tables = [], skipped = [];
  const parsed = srcs.map((s) => { try { return { s, P: parse(s.text, s.file) }; } catch (e) { throw new Error(`อ่าน ${s.file} ไม่ได้: ${e.message}`); } });
  const callers = new Map();   // ชื่อฟังก์ชัน → [{ call, file }]
  for (const { s, P } of parsed) for (const n of P.all) if (n.type === "CallExpression" && n.callee.type === "Identifier") {
    if (!callers.has(n.callee.name)) callers.set(n.callee.name, []); callers.get(n.callee.name).push({ call: n, file: s.file });
  }
  // แตกเป็นกรณีตามผู้เรียก: [{ env, via }] (ไม่มีผู้เรียก / ไม่ใช่ฟังก์ชันห่อ = [{ env: null }])
  const idsIn = (n) => { const out = new Set(); (function go(m) { if (!m || typeof m.type !== "string") return; if (m.type === "Identifier") out.add(m.name); for (const k of Object.keys(m)) { if (k === "parent" || k === "loc") continue; const v = m[k]; if (Array.isArray(v)) v.forEach(go); else if (v && typeof v.type === "string") go(v); } })(n); return out; };
  const cases = (node) => {
    const fi = fnInfo(node, new Set(node.arguments.flatMap((a) => [...idsIn(a)]))); const cs = fi && (callers.get(fi.name) || []);
    if (!cs || !cs.length) return [{ env: null, via: "" }];
    return cs.map((c) => ({ env: new Map(fi.params.map((p, i) => [p, c.call.arguments[i]]).filter(([p, a]) => p && a)), via: ` (ผู้เรียก ${c.file}:${c.call.loc.start.line})` }));
  };
  for (const { s, P } of parsed) {
    for (const n of P.all) {
      if (n.type !== "CallExpression" || n.callee.type !== "MemberExpression" || n.callee.computed) continue;
      const m = n.callee.property.name, at = `${s.file}:${n.loc.start.line}`;
      if (m === "rpc") {
        let names = strings(n.arguments[0]), k = keysOf(n.arguments[1]);
        if (names && !k.unknown) { const pr = primaries(n); for (const name of names) rpcs.push({ at, name, def: [...k.def], opt: [...k.opt], unknown: false, primaries: pr }); continue; }
        let any = false;
        for (const c of cases(n)) {
          ENV = c.env; const nm = strings(n.arguments[0]) || names, kk = keysOf(n.arguments[1]), pr = primaries(n); ENV = null;
          if (!nm) continue; any = true;
          for (const name of nm) rpcs.push({ at: at + c.via, name, def: [...kk.def], opt: [...kk.opt], unknown: kk.unknown, primaries: pr });
        }
        if (!any) skipped.push(`${at} rpc ชื่อประกอบจากตัวแปร`);
      } else if (m === "from") {
        const obj = n.callee.object;
        if (obj.type === "MemberExpression" && obj.property.name === "storage") continue;   // storage.from("bucket")
        if (obj.type === "CallExpression") continue;   // ไม่ใช่ supabase.from (เช่น Array.from(...) จะไม่มี object แบบนี้)
        if (obj.type === "Identifier" && ["Array", "Object", "Buffer", "Uint8Array"].includes(obj.name)) continue;
        let names = strings(n.arguments[0]);
        if (!names) { names = [...new Set(cases(n).flatMap((c) => { ENV = c.env; const v = strings(n.arguments[0]); ENV = null; return v || []; }))]; }
        if (!names.length) { skipped.push(`${at} from ชื่อตารางจากตัวแปร`); continue; }
        const cols = []; const unk = [];
        // เดินออกไปตาม chain: from(..).select(..).eq(..)...
        for (let cur = n; cur.parent && cur.parent.type === "MemberExpression" && cur.parent.object === cur && cur.parent.parent?.type === "CallExpression"; cur = cur.parent.parent) {
          const meth = cur.parent.property.name, args = cur.parent.parent.arguments, line = cur.parent.parent.loc.start.line;
          const push = (c, how, rel = null) => { const d = /^(\w+)\.(\w+)$/.exec(c); if (d) cols.push({ col: d[2], rel: d[1], how, line }); else cols.push({ col: c, rel, how, line }); };   // "rel.col" = กรองตาราง embed
          if (meth === "select") { const v = loose(args[0]); if (v) v.forEach((x) => selectCols(x).forEach((c) => push(c.col, "select", c.rel))); else if (args[0]) unk.push("select"); }
          else if (COL_METHODS.has(meth)) { const v = strings(args[0]); if (v) v.forEach((c) => /^\w+(\.\w+)?$/.test(c) && push(c, meth)); else unk.push(meth); }
          else if (meth === "or") { const v = loose(args[0]); if (v) v.forEach((x) => orCols(x).forEach((c) => push(c, "or"))); else unk.push("or"); }
          else if (meth === "match") { const k = keysOf(args[0]); [...k.def, ...k.opt].forEach((c) => push(c, "match")); if (k.unknown) unk.push("match"); }
          else if (["insert", "update", "upsert"].includes(meth)) {
            const k = keysOf(args[0]); [...k.def, ...k.opt].forEach((c) => push(c, meth)); if (k.unknown) unk.push(meth);
            const oc = args[1]?.type === "ObjectExpression" && args[1].properties.find((p) => p.key?.name === "onConflict");
            if (oc) { const v = strings(oc.value); if (v) v.forEach((x) => x.split(",").forEach((c) => push(c.trim(), "onConflict"))); }
          }
        }
        for (const name of names) tables.push({ at, name, cols, unknown: unk });
      }
    }
  }
  return { rpcs, tables, skipped };
}

// ── ฐาน ──
async function schema() {
  const pg = need("pg");
  if (!pg) { console.error("ไม่มีแพ็กเกจ pg — cd .sim && npm install pg"); process.exit(2); }
  const u = new URL(DB_URL0.replace(/^postgresql:/, "http:"));
  if (!["127.0.0.1", "localhost"].includes(u.hostname)) { console.error(`ตรวจได้เฉพาะฐานในเครื่อง — ได้ ${u.hostname}`); process.exit(2); }
  const url = DBNAME ? DB_URL0.replace(/\/[^/?]*(\?|$)/, `/${DBNAME}$1`) : DB_URL0;
  const db = new pg.Client(url);
  try { await db.connect(); } catch (e) { console.error("ต่อฐานในเครื่องไม่ได้ (supabase start แล้วหรือยัง?): " + e.message); process.exit(2); }
  try {
    await db.query("set default_transaction_read_only = on");
    const fns = (await db.query(`
      select p.proname as name, p.pronargdefaults as ndef,
             coalesce(array(select coalesce(nullif(p.proargnames[i], ''), '') from generate_series(1, coalesce(array_length(p.proallargtypes, 1), p.pronargs)) i
                            where coalesce(p.proargmodes[i], 'i') in ('i', 'b', 'v') order by i), '{}') as args,
             array(select format_type(t, null) from unnest(p.proargtypes) t) as types,
             has_function_privilege('anon', p.oid, 'execute') as anon
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`)).rows;
    const cols = (await db.query(`select table_name as t, column_name as c from information_schema.columns where table_schema = 'public'`)).rows;
    const rels = (await db.query(`select c.relname as t, has_table_privilege('anon', c.oid, 'select') as anon_sel from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','v','m','p','f')`)).rows;
    return { fns, cols, rels, db: (await db.query("select current_database() d")).rows[0].d };
  } finally { await db.end().catch(() => {}); }
}

function check({ rpcs, tables }, S) {
  const byFn = new Map(); for (const f of S.fns) { if (!byFn.has(f.name)) byFn.set(f.name, []); byFn.get(f.name).push(f); }
  const colsOf = new Map(); for (const r of S.cols) { if (!colsOf.has(r.t)) colsOf.set(r.t, new Set()); colsOf.get(r.t).add(r.c); }
  const relSet = new Set(S.rels.map((r) => r.t));
  const bad = [], unsure = [], fallbacks = [];
  for (const c of rpcs) {
    const ovs = byFn.get(c.name);
    if (!ovs) { bad.push(`${c.at} rpc ${c.name}: ไม่มีฟังก์ชันนี้ในฐาน`); continue; }
    const sent = [...c.def, ...c.opt];
    const fit = ovs.filter((o) => {
      if (o.args.length === 1 && o.args[0] === "" && /json/.test(o.types[0] || "")) return true;   // รับ body ทั้งก้อน
      const req = o.args.slice(0, o.args.length - o.ndef);
      return sent.every((k) => o.args.includes(k)) && req.every((k) => c.def.includes(k) || c.unknown);   // ตามได้ไม่ครบ = ตัดสินได้แค่ "ชื่อเกิน"
    });
    if (!fit.length) {
      const why = ovs.map((o) => {
        const extra = sent.filter((k) => !o.args.includes(k)), req = o.args.slice(0, o.args.length - o.ndef).filter((k) => !c.def.includes(k));
        return [extra.length && `ฐานไม่มีพารามิเตอร์ ${extra.join(", ")}`, req.length && `ขาด ${req.join(", ")}${req.some((k) => c.opt.includes(k)) ? " (ส่งบางกรณี)" : ""}`].filter(Boolean).join(" · ");
      });
      bad.push(`${c.at} rpc ${c.name}: ${[...new Set(why)].join(" | ")}`);
      continue;
    }
    if (!fit.some((o) => o.anon)) {
      // ทางสำรองของฟังก์ชันใหม่ที่ anon เรียกได้ = ไม่ถูกเรียกจริงบนฐานนี้ (ปิดสิทธิ์ตัวเก่าไว้ได้ ตั้งใจ)
      const prim = (c.primaries || []).filter((x) => (byFn.get(x) || []).some((o) => o.anon));
      if (prim.length) fallbacks.push(`${c.at} rpc ${c.name}: anon เรียกไม่ได้ แต่เป็นทางสำรองของ ${prim.join(", ")} (มีในฐานและ anon เรียกได้)`);
      else bad.push(`${c.at} rpc ${c.name}: anon ไม่มีสิทธิ์ EXECUTE (เว็บเรียกด้วย anon)`);
    }
    if (c.unknown) unsure.push(`${c.at} rpc ${c.name}: ตามพารามิเตอร์ได้บางส่วน`);
  }
  for (const t of tables) {
    if (!relSet.has(t.name)) { bad.push(`${t.at} from ${t.name}: ไม่มีตาราง / view นี้ในฐาน`); continue; }
    for (const c of t.cols) {
      const tb = c.rel || t.name;
      if (c.rel && !relSet.has(c.rel)) continue;   // embed ด้วยชื่อ FK / คอลัมน์ — ไม่ใช่ชื่อตาราง
      if (!(colsOf.get(tb) || new Set()).has(c.col)) bad.push(`${t.at.split(":")[0]}:${c.line} ${c.rel ? `${t.name} → ${tb}` : tb}.${c.col}: ไม่มีคอลัมน์นี้ (${c.how})`);
    }
    t.unknown.forEach((u) => unsure.push(`${t.at} from ${t.name}: ${u} ตามค่าไม่ได้`));
  }
  return { bad: [...new Set(bad)], unsure: [...new Set(unsure)], fallbacks: [...new Set(fallbacks)] };
}

let C;
try { C = collect(sources()); } catch (e) { console.error(e.message); process.exit(2); }
const S = await schema();
const R = check(C, S);
const res = {
  ref: REF || "ไฟล์ในเครื่อง", db: S.db,
  rpcCalls: C.rpcs.length, rpcNames: new Set(C.rpcs.map((x) => x.name)).size,
  tableCalls: C.tables.length, columnRefs: C.tables.reduce((a, t) => a + t.cols.length, 0), embedRefs: C.tables.reduce((a, t) => a + t.cols.filter((c) => c.rel).length, 0),
  bad: R.bad, fallbacks: R.fallbacks.length, fallbackList: R.fallbacks, unsure: R.unsure.length, unsureList: R.unsure, skipped: C.skipped,
};
if (JSON_OUT) console.log(JSON.stringify(res));
else {
  console.log(`api-check · โค้ด ${res.ref} · ฐาน ${res.db}`);
  console.log(`rpc ${res.rpcCalls} จุด (${res.rpcNames} ฟังก์ชัน) · from ${res.tableCalls} จุด (${res.columnRefs} คอลัมน์ · ในตาราง embed ${res.embedRefs}) · ตามค่าไม่ได้ ${res.unsure + C.skipped.length} จุด${res.fallbacks ? ` · ทางสำรองที่ anon เรียกไม่ได้ (ไม่ถูกใช้) ${res.fallbacks}` : ""}`);
  if (R.bad.length) { console.log(`✗ ไม่ตรง ${R.bad.length} จุด`); R.bad.forEach((b) => console.log("  - " + b)); }
  else console.log("✓ ชื่อฟังก์ชัน พารามิเตอร์ ตาราง คอลัมน์ ตรงกับฐานทั้งหมด");
  if (argv.includes("--verbose")) [...R.fallbacks, ...R.unsure, ...C.skipped].forEach((u) => console.log("  ? " + u));
}
process.exitCode = R.bad.length ? 1 : 0;
