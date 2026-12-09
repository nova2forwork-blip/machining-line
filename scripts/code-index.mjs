#!/usr/bin/env node
// สารบัญโค้ด — หาฟังก์ชัน / คอมโพเนนต์ / การเรียก RPC / ฟังก์ชัน SQL พร้อม ไฟล์:บรรทัด
// โดยไม่ต้องอ่านไฟล์ใหญ่ (App.jsx ~18,000 บรรทัด) ใช้คู่กับ subagent code-scout
//
// ใช้:
//   node scripts/code-index.mjs <ชื่อ> [ชื่อ...]        หาชื่อที่มีคำนี้ (ไม่สนตัวพิมพ์ · ใส่ /regex/ ได้)
//   node scripts/code-index.mjs --outline src/App.jsx [ลึก]   โครงไฟล์ (ค่าเริ่ม ลึก 1 = คอมโพเนนต์ชั้นบน)
//   ตัวเลือก: --exact (ชื่อตรงทั้งคำ) · --no-refs (ไม่หาที่ถูกเรียกใช้) · --max N (จำกัดบรรทัด ค่าเริ่ม 60)
//
// วิธีอ่านผล:
//   src/App.jsx:8640-8801 fn unreleaseSel  ⊂ ReleaseGroupDetail   = ฟังก์ชันอยู่บรรทัดไหนถึงไหน อยู่ในคอมโพเนนต์ไหน
//     rpc: …        = RPC ที่ฟังก์ชันนี้เรียกตรงๆ
//     ใช้ที่: …      = บรรทัดที่อ้างชื่อนี้ (onClick, การเรียก) พร้อมฟังก์ชันที่ครอบอยู่
//   sql authz_x  migration-….sql:42 (ล่าสุด)   = นิยามฟังก์ชันใน DB — ไฟล์ migration ใหม่สุดชนะ
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const rel = p => relative(ROOT, p).split("\\").join("/");

// ---------- ไฟล์ ----------
function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx?|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}
const jsFiles = walk(join(ROOT, "src"));
const sqlDate = n => (n.match(/(\d{4}-\d{2}-\d{2})/) || [, "0000-00-00"])[1];
const sqlFiles = readdirSync(ROOT)
  .filter(n => /^migration-.*\.sql$/.test(n))
  .sort((a, b) => sqlDate(a).localeCompare(sqlDate(b)) || a.localeCompare(b));
// สคีมาฐาน (เก่ากว่า migration ทั้งหมด) — schema.sql อยู่เฉพาะเครื่องนี้ ไม่ขึ้น git
for (const base of ["schema.sql", "supabase-schema.sql"].reverse()) if (existsSync(join(ROOT, base))) sqlFiles.unshift(base);

// ---------- แยกโครงไฟล์ JS ----------
const ID = "[A-Za-z_$][\\w$]*";
const PARAMS = "\\((?:[^()]|\\([^()]*\\))*\\)";
const RX = [
  ["fn", new RegExp(`^(\\s*)(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s*\\*?\\s*(${ID})\\s*\\(`)],
  ["fn", new RegExp(`^(\\s*)(?:export\\s+)?(?:const|let|var)\\s+(${ID})\\s*=\\s*(?:async\\s+)?(?:function\\b|${PARAMS}\\s*=>|${ID}\\s*=>|\\([^)]*$|(?:React\\.)?(?:useCallback|memo|forwardRef)\\()`)],
  ["memo", new RegExp(`^(\\s*)(?:const|let)\\s+(${ID})\\s*=\\s*(?:React\\.)?useMemo\\(`)],
  ["method", new RegExp(`^(\\s+)(?:async\\s+)?(?:static\\s+)?(${ID})\\s*${PARAMS}\\s*\\{\\s*(?://.*)?$`)],
  ["method", new RegExp(`^(\\s+)(${ID})\\s*:\\s*(?:async\\s+)?(?:function\\b|${PARAMS}\\s*=>|${ID}\\s*=>)`)],
];
const NOT_NAME = new Set("if for while switch catch function return else do try with typeof new await super constructor".split(" "));

// ตัดสตริง / คอมเมนต์ ออกก่อนนับวงเล็บปีกกา
function stripLine(s, st) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (st.block) { if (s[i] === "*" && s[i + 1] === "/") { st.block = false; i++; } continue; }
    const c = s[i];
    if (c === "/" && s[i + 1] === "*") { st.block = true; i++; continue; }
    if (c === "/" && s[i + 1] === "/") break;
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += s[j] === "\\" ? 2 : 1;
      if (j < s.length) { i = j; continue; }
    }
    out += c;
  }
  return out;
}

function parseJs(path) {
  const text = readFileSync(path, "utf8");
  const lines = text.split(/\r?\n/);
  const depthBefore = [], depthAfter = [], maxIn = [];
  const st = { block: false };
  let d = 0;
  for (const raw of lines) {
    depthBefore.push(d);
    let mx = d;
    for (const c of stripLine(raw, st)) {
      if (c === "{") { d++; if (d > mx) mx = d; } else if (c === "}") d--;
    }
    depthAfter.push(d); maxIn.push(mx);
  }
  const defs = [], rpcs = [];
  lines.forEach((raw, i) => {
    const t = raw.trimStart();
    if (t.startsWith("//") || t.startsWith("*")) return;
    for (const [kind, rx] of RX) {
      const m = raw.match(rx);
      if (!m || NOT_NAME.has(m[2])) continue;
      // หาบรรทัดจบจากวงเล็บปีกกา
      const d0 = depthBefore[i];
      let end = i, opened = false;
      const oneLiner = maxIn[i] === d0 && /;\s*(\/\/.*)?$/.test(raw);
      if (!oneLiner) {
        for (let j = i; j < lines.length; j++) {
          if (maxIn[j] > d0) opened = true;
          if (!opened && j - i > 6) break;
          if (opened && depthAfter[j] <= d0) { end = j; break; }
          end = j;
        }
        if (!opened) end = i;
      }
      defs.push({ kind, name: m[2], file: path, start: i + 1, end: end + 1 });
      break;
    }
    for (const m of raw.matchAll(/\brpc\(\s*["'`]([A-Za-z_]\w*)/g)) rpcs.push({ name: m[1], file: path, line: i + 1 });
  });
  return { path, lines, defs, rpcs };
}

// ฟังก์ชันที่ครอบบรรทัดนี้อยู่ (ชั้นในสุด)
function enclosing(defs, line) {
  let best = null;
  for (const d of defs) if (d.start <= line && line <= d.end && (!best || d.start >= best.start)) best = d;
  return best;
}
function parents(defs, d) {
  const chain = [];
  for (const p of defs) if (p !== d && p.start <= d.start && d.end <= p.end && p.kind !== "memo") chain.push(p);
  return chain.sort((a, b) => a.start - b.start);
}

// ---------- SQL ----------
function parseSql() {
  const out = [];
  for (const n of sqlFiles) {
    readFileSync(join(ROOT, n), "utf8").split(/\r?\n/).forEach((l, i) => {
      const m = l.match(/create\s+(?:or\s+replace\s+)?function\s+(?:"?public"?\.)?"?(\w+)"?\s*\(/i);
      if (m) out.push({ name: m[1], file: n, line: i + 1 });
    });
  }
  return out;
}

// ---------- คำสั่ง ----------
const args = process.argv.slice(2);
const flag = f => { const i = args.indexOf(f); if (i < 0) return false; args.splice(i, 1); return true; };
const opt = f => { const i = args.indexOf(f); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const exact = flag("--exact"), noRefs = flag("--no-refs");
const MAX = Number(opt("--max")) || 60;
const outlineFile = opt("--outline");

const out = [];
const emit = s => out.push(s);
const finish = () => {
  const shown = out.slice(0, MAX);
  console.log(shown.join("\n"));
  if (out.length > MAX) console.log(`… ตัดเหลือ ${MAX} จาก ${out.length} บรรทัด (ใส่ --max หรือคำที่เจาะจงขึ้น)`);
};

if (outlineFile) {
  const depth = Number(args[0]) || 1;
  const f = parseJs(join(ROOT, outlineFile));
  for (const d of f.defs) {
    const lv = parents(f.defs, d).length + 1;
    if (lv <= depth) emit(`${"  ".repeat(lv - 1)}${d.start}-${d.end} ${d.kind} ${d.name}`);
  }
  finish();
  console.log(`(${f.defs.length} ฟังก์ชันทั้งไฟล์ · ${f.lines.length} บรรทัด)`);
} else if (!args.length) {
  console.log("ใช้: node scripts/code-index.mjs <ชื่อ> [--exact] [--no-refs] [--max N]  |  --outline <ไฟล์> [ลึก]");
  process.exit(1);
} else {
  const files = jsFiles.map(parseJs);
  const sql = parseSql();
  for (const q of args) {
    const rx = /^\/.+\/$/.test(q) ? new RegExp(q.slice(1, -1), "i")
      : new RegExp(exact ? `^${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$` : q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    emit(`== ${q}`);
    let hits = 0;
    // นิยามใน DB
    const sqlNames = [...new Set(sql.filter(s => rx.test(s.name)).map(s => s.name))];
    for (const n of sqlNames) {
      const all = sql.filter(s => s.name === n);
      const last = all[all.length - 1];
      const older = all.length > 1 ? ` · ไฟล์เก่า: ${all.slice(0, -1).map(s => `${s.file}:${s.line}`).join(", ")}` : "";
      emit(`sql ${n}  ${last.file}:${last.line} (ล่าสุด${all.length > 1 ? ` จาก ${all.length} ไฟล์` : ""})${older}`);
      hits++;
    }
    // ที่เรียก RPC ชื่อนี้
    const rpcNames = new Set();
    for (const f of files) for (const r of f.rpcs) if (rx.test(r.name)) rpcNames.add(r.name);
    for (const n of rpcNames) {
      const sites = [];
      for (const f of files) for (const r of f.rpcs) if (r.name === n) {
        const e = enclosing(f.defs, r.line);
        sites.push(`${e ? e.name : "(ชั้นนอก)"} ${rel(f.path)}:${r.line}`);
      }
      emit(`rpc ${n} ← ${sites.join(" · ")}`);
      hits++;
    }
    // ฟังก์ชัน / คอมโพเนนต์ใน JS
    const matched = [];
    for (const f of files) for (const d of f.defs) if (rx.test(d.name)) matched.push([f, d]);
    for (const [f, d] of matched) {
      const chain = parents(f.defs, d).map(p => p.name);
      emit(`${rel(f.path)}:${d.start}-${d.end} ${d.kind} ${d.name}${chain.length ? `  ⊂ ${chain.join(" › ")}` : ""}`);
      hits++;
      const inner = f.rpcs.filter(r => r.line >= d.start && r.line <= d.end);
      if (inner.length && d.end - d.start < 400) emit(`    rpc: ${inner.map(r => `${r.name} (${r.line})`).join(", ")}`);
      if (!noRefs && matched.length <= 6) {
        const wrx = new RegExp(`(^|[^\\w$])${d.name.replace(/\$/g, "\\$")}(?![\\w$])`);
        const refs = [];
        for (const g of files) g.lines.forEach((l, i) => {
          if (g === f && i + 1 === d.start) return;
          const t = l.trimStart();
          if (t.startsWith("//") || t.startsWith("*") || !wrx.test(l)) return;
          if (/^\s*import\b/.test(l)) return;
          const e = enclosing(g.defs, i + 1);
          refs.push(`${rel(g.path) === rel(f.path) ? "" : rel(g.path) + ":"}${i + 1}${e && e !== d ? ` (${e.name})` : ""}`);
        });
        if (refs.length) emit(`    ใช้ที่ ${refs.length} จุด: ${refs.slice(0, 8).join(" · ")}${refs.length > 8 ? " · …" : ""}`);
      }
    }
    if (!hits) emit("  ไม่พบ — ลอง Grep ข้อความบนหน้าจอแทน");
  }
  finish();
}
