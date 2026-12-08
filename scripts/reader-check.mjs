// ★ 2026-11-30 ผู้ใช้: "ข้อ 2" — ชุดทดสอบตัวอ่านแบบ (readShopPdf) กับแบบจริงทั้งโฟลเดอร์ · กันแก้ไฟล์หนึ่งแล้วไปพังอีกไฟล์
//
//   node scripts/reader-check.mjs --save          เก็บผลอ่านปัจจุบันเป็นค่าตั้งต้น (.sim/reader-baseline.jsonl — ไม่ขึ้น GitHub: มีข้อมูลแบบจริง)
//   node scripts/reader-check.mjs                 อ่านทุกไฟล์ด้วยตัวอ่านตอนนี้ แล้วเทียบกับค่าตั้งต้น → บอกไฟล์ที่ผลเปลี่ยน (ช่องไหน เดิม → ใหม่)
//   ตัวเลือก: --dir <โฟลเดอร์ PDF> (ค่าเริ่ม D:/pdf หรือ env PDF_DIR) · --only <คำในชื่อไฟล์> · --base <ไฟล์ค่าตั้งต้น> · --max <จำนวนบรรทัดที่โชว์>
//            --core <ไฟล์ releaseCore.js> = ใช้ตัวอ่านจากไฟล์อื่นแทน src (เช่น git show <commit>:src/release/releaseCore.js > old.js)
//   ผลเปลี่ยน = exit code 1 (ใช้ต่อในสคริปต์อื่นได้) · ผลเปลี่ยนที่ตั้งใจ (แก้ตัวอ่านให้ถูกขึ้น) → ตรวจรายการแล้วรัน --save ใหม่
import fs from "fs"; import os from "os"; import path from "path"; import { createRequire } from "module"; import { pathToFileURL, fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const opt = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const SAVE = argv.includes("--save");
const DIR = opt("--dir", process.env.PDF_DIR || "D:/pdf");
const ONLY = opt("--only");
const BASE = opt("--base", path.join(ROOT, ".sim", "reader-baseline.jsonl"));
const MAX = Number(opt("--max", 200));
const CORE = opt("--core", path.join(ROOT, "src", "release", "releaseCore.js"));   // ทดลองตัวอ่านอีกไฟล์ (เช่น ฉบับเก่าจาก git) โดยไม่แตะ src

if (!fs.existsSync(DIR)) { console.error(`ไม่พบโฟลเดอร์แบบ: ${DIR} (ใส่ --dir หรือ env PDF_DIR)`); process.exit(2); }
const require = createRequire(path.join(ROOT, "package.json"));
const warn0 = console.warn, log0 = console.log; console.warn = () => {}; console.log = () => {};   // pdfjs เตือนเรื่อง canvas (ไม่ได้ใช้วาดภาพ) — ไม่ต้องโชว์
const pdfjsLib = require("pdfjs-dist/legacy/build/pdf.js");
console.warn = warn0; console.log = log0;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "reader-check-"));
fs.copyFileSync(CORE, path.join(tmp, "releaseCore.mjs"));   // โค้ดของแอปไม่มี "type": "module" → คัดลอกเป็น .mjs ชั่วคราว
const core = await import(pathToFileURL(path.join(tmp, "releaseCore.mjs")).href);

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.pdf$/i.test(e.name) ? [path.join(d, e.name)] : []));
const files = walk(DIR).map((f) => path.relative(DIR, f).split(path.sep).join("/")).filter((f) => !ONLY || f.toUpperCase().includes(ONLY.toUpperCase())).sort();

// ค่าที่เก็บ/เทียบต่อไฟล์ (ค่าที่ไหลเข้าแอป: เบอร์ ชนิด หัวกระดาษ แผ่นหลายเบอร์ BOM คำเตือน)
const T = ["PART NO.", "REV.", "LENGTH", "HEIGHT", "INV.CODE", "M.D.", "DEVELOP", "FINISH", "DESC", "BOM_OF"];
async function readOne(rel) {
  try {
    const d = await core.readShopPdf(pdfjsLib, new Uint8Array(fs.readFileSync(path.join(DIR, rel))), path.basename(rel));
    const t = d.title || {};
    return { f: rel, code: d.code ?? null, kind: d.kind ?? null, title: Object.fromEntries(T.map((k) => [k, t[k] ?? null])),
      family: d.family ? d.family.map((x) => [x["PART NO."] ?? null, x.LENGTH ?? null, x["INV.CODE"] ?? null, x.DEVELOP ?? null]) : null,
      bom: (d.bom || []).map((r) => [r.code ?? null, r.qty ?? null, r.len ?? null, r.ht ?? null]), site: d.site ? d.site.map((r) => [r.code ?? null, r.qty ?? null, r.len ?? null]) : null,
      hw: d.hw ? d.hw.map((r) => [r.code ?? null, r.qty ?? null]) : null, warn: d.warn_read || [] };   // ★ 2026-12-08 ตาราง Site Item / สกรู: เก็บทุกแถว (เดิมนับแค่จำนวนแถว → แบบพิมพ์ย่อที่ความยาวผิด / สกรูหาย ไม่ถูกจับ)
  } catch (e) { return { f: rel, error: String(e?.message || e) }; }
}

const out = []; const t0 = Date.now();
for (let i = 0; i < files.length; i++) {
  out.push(await readOne(files[i]));
  if ((i + 1) % 500 === 0) process.stderr.write(`  อ่านแล้ว ${i + 1}/${files.length}\n`);
}
fs.rmSync(tmp, { recursive: true, force: true });
const secs = Math.round((Date.now() - t0) / 1000);

if (SAVE) {
  fs.mkdirSync(path.dirname(BASE), { recursive: true });
  fs.writeFileSync(BASE, out.map((r) => JSON.stringify(r)).join("\n") + "\n");
  console.log(`เก็บค่าตั้งต้นแล้ว: ${out.length} ไฟล์ (${secs} วินาที) → ${BASE}`);
  process.exit(0);
}
if (!fs.existsSync(BASE)) { console.error(`ยังไม่มีค่าตั้งต้น — รัน: node scripts/reader-check.mjs --save (ด้วยตัวอ่านที่ถือว่าถูก)`); process.exit(2); }
const base = new Map(fs.readFileSync(BASE, "utf8").split(/\r?\n/).filter(Boolean).map((l) => { const r = JSON.parse(l); return [r.f, r]; }));

// เทียบทีละช่อง → "ช่อง: เดิม → ใหม่"
const S = (v) => (v == null ? "—" : typeof v === "string" ? v : JSON.stringify(v));
function diff(a, b) {
  const d = [];
  if (a.error || b.error) { if (S(a.error) !== S(b.error)) d.push(`error: ${S(a.error)} → ${S(b.error)}`); return d; }
  for (const k of ["code", "kind", "site", "hw"]) if (S(a[k]) !== S(b[k])) d.push(`${k}: ${S(a[k])} → ${S(b[k])}`);
  for (const k of T) if (S(a.title?.[k]) !== S(b.title?.[k])) d.push(`${k}: ${S(a.title?.[k])} → ${S(b.title?.[k])}`);
  if (S(a.family) !== S(b.family)) d.push(`แผ่นหลายเบอร์: ${(a.family || []).length} → ${(b.family || []).length} เบอร์ ${S((b.family || []).map((x) => x[0]))}`);
  if (S(a.bom) !== S(b.bom)) {
    const ka = new Map((a.bom || []).map((r) => [S(r[0]), r])), kb = new Map((b.bom || []).map((r) => [S(r[0]), r]));
    const gone = [...ka.keys()].filter((k) => !kb.has(k)), added = [...kb.keys()].filter((k) => !ka.has(k)), chg = [...kb.keys()].filter((k) => ka.has(k) && S(ka.get(k)) !== S(kb.get(k)));
    d.push(`BOM: ${(a.bom || []).length} → ${(b.bom || []).length} แถว${gone.length ? ` · หาย ${gone.join(", ")}` : ""}${added.length ? ` · เพิ่ม ${added.join(", ")}` : ""}${chg.length ? ` · เปลี่ยน ${chg.map((k) => `${k} ${S(ka.get(k).slice(1))}→${S(kb.get(k).slice(1))}`).join(", ")}` : ""}`);
  }
  if (S(a.warn) !== S(b.warn)) d.push(`คำเตือน: ${S(a.warn)} → ${S(b.warn)}`);
  return d;
}
const changed = [], added = [];
for (const r of out) { const b = base.get(r.f); if (!b) { added.push(r.f); continue; } const d = diff(b, r); if (d.length) changed.push([r.f, d]); }
const now = new Set(out.map((r) => r.f)); const missing = ONLY ? [] : [...base.keys()].filter((f) => !now.has(f));
const errs = out.filter((r) => r.error);

console.log(`อ่าน ${out.length} ไฟล์ (${secs} วินาที) · ตรงกับค่าตั้งต้น ${out.length - changed.length - added.length} · ผลเปลี่ยน ${changed.length} · ไฟล์ใหม่ ${added.length} · ไฟล์ที่หายไป ${missing.length} · อ่านไม่ได้ ${errs.length}`);
let n = 0;
for (const [f, d] of changed) { if (n++ >= MAX) { console.log(`… อีก ${changed.length - MAX} ไฟล์ (ใส่ --max เพื่อดูเพิ่ม)`); break; } console.log(`\n✎ ${f}`); for (const x of d) console.log(`    ${x}`); }
if (added.length) console.log(`\nไฟล์ใหม่ (ยังไม่มีในค่าตั้งต้น): ${added.slice(0, 20).join(", ")}${added.length > 20 ? " …" : ""}`);
if (missing.length) console.log(`\nไฟล์ที่หายไปจากโฟลเดอร์: ${missing.slice(0, 20).join(", ")}${missing.length > 20 ? " …" : ""}`);
if (errs.length) console.log(`\nอ่านไม่ได้: ${errs.slice(0, 20).map((r) => `${r.f} (${r.error})`).join(", ")}`);
if (changed.length) console.log(`\nถ้าผลที่เปลี่ยนถูกต้องตามที่ตั้งใจแก้ → รัน node scripts/reader-check.mjs --save เพื่อเก็บเป็นค่าตั้งต้นใหม่`);
process.exit(changed.length || errs.length ? 1 : 0);
