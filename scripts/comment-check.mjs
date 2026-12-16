// ตรวจคอมเมนต์ "ห้ามแย่ลง" — ดูเฉพาะคอมเมนต์ที่เพิ่มใหม่ใน src/ (ของเดิมไม่ตก) · verify ด่าน lint เรียกตัวนี้ต่อจาก eslint
//
// ใช้:
//   node scripts/comment-check.mjs                 เทียบกับฐานที่เลือกให้เอง (ด้านล่าง)
//   node scripts/comment-check.mjs --base=<rev>    เทียบกับ commit / tag ที่ระบุ
//   node scripts/comment-check.mjs --json          ผลเป็น JSON { ok, base, baseWhy, files, issues: [{ file, line, rule, message, text }] }
//   node scripts/comment-check.mjs --root=<dir>    ตรวจ repo อื่น (ใช้ในเทส)
// exit 0 = ผ่าน · 1 = มีคอมเมนต์ใหม่ผิดกติกา · 2 = ทำงานไม่ได้ (เช่น ไม่ใช่ git repo)
//
// ฐานเทียบ: branch ที่มี upstream → merge-base(HEAD, @{u}) = งานที่ยังไม่ push + ที่ยังไม่ commit
//           ไม่มี upstream / detached HEAD (rehearse เช็กเอาต์ tag) → HEAD = เฉพาะที่ยังไม่ commit
// "ใหม่" = บรรทัดที่ diff บอกว่าเพิ่ม และข้อความคอมเมนต์ (ตัดช่องว่าง) ไม่มีอยู่ใน src/ ของฐาน → ย้าย / ย่อหน้าใหม่ไม่ตก
//
// กติกา (ต่อบรรทัดคอมเมนต์ใหม่):
//   stamp       ★ · วันที่ (ปี-เดือน-วัน) · "ตรวจรอบ" / "รอบ 12 (D)" · sim-test · คำพูดผู้ใช้ในเครื่องหมายคำพูด → ประวัติไปอยู่ commit / docs/correction-log.md
//   dead-code   โค้ดที่ปิดไว้ชัดเจน (parse ได้ + ลงท้าย ; หรือขึ้นต้นด้วย const / return / if … หรือเป็นแท็ก JSX) · ไม่นับ JSDoc และตัวอย่างหลัง "ตัวอย่าง:" / "ใช้:"
//   disable     eslint-disable ต้องมี "-- เหตุผล"
//   too-long    ก้อนคอมเมนต์ใหม่เกิน 4 บรรทัด (หัวไฟล์ 10)
//   needs-test  "ต้องตรงกับ / ห้ามแก้ / ห้ามย้าย / ต้องมาก่อน …" ต้องอ้าง "เทส: test_xx" ที่มีไฟล์จริงใน tests/
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k) => { const a = argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(opt("root") || path.join(HERE, ".."));
const AS_JSON = argv.includes("--json");

function loadEspree() {
  for (const base of [path.join(HERE, "..", "package.json"), path.join(ROOT, "package.json")]) {
    try { return createRequire(base)("espree"); } catch { /* ลองที่ถัดไป */ }
  }
  throw new Error("ไม่พบ espree (npm install)");
}
const espree = loadEspree();

const git = (args, { allowFail = false } = {}) => {
  try { return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { if (allowFail) return null; throw e; }
};

export const LIMIT_BLOCK = 4;
export const LIMIT_HEADER = 10;
const SRC_RE = /^src\/.*\.(js|jsx|mjs|css)$/;
const THAI = /[฀-๿]/;
const STAMP_RE = /★|\b20\d\d-\d\d-\d\d\b|ตรวจรอบ|รอบ\s*\d+\s*\([A-Z]\d*\)|\bsim-test\b|ผู้ใช้\s*(สั่ง|ขอ|บอก|ถาม)?\s*[:：]?\s*["“]/i;
const SYNC_RE = /ต้องตรงกับ|ต้องเหมือนกับ|ห้ามแก้|อย่าแก้|ห้ามย้าย|อย่าย้าย|ต้องมาก่อน|ห้ามสลับลำดับ/;
const TEST_REF_RE = /เทส:\s*(?:tests\/)?(test_\w+?)(?:\.py)?(?:\b|$)/g;
const EXAMPLE_RE = /(ตัวอย่าง|วิธีใช้|ใช้\s*:|usage|example|e\.g\.)/i;
const CODE_START_RE = /^(const|let|var|return|if|for|while|switch|import|export|await|function|class|throw|try|else)\b/;

// ── ฐานเทียบ ──
function pickBase() {
  const forced = opt("base");
  if (forced) return { base: git(["rev-parse", "--verify", `${forced}^{commit}`]).trim(), why: `--base=${forced}` };
  if (git(["symbolic-ref", "-q", "HEAD"], { allowFail: true }) == null) return { base: "HEAD", why: "detached HEAD → เทียบกับ HEAD" };
  const up = git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], { allowFail: true });
  if (up == null) return { base: "HEAD", why: "ไม่มี upstream → เทียบกับ HEAD" };
  const mb = git(["merge-base", "HEAD", "@{u}"], { allowFail: true });
  if (mb == null) return { base: "HEAD", why: `หา merge-base กับ ${up.trim()} ไม่ได้ → เทียบกับ HEAD` };
  return { base: mb.trim(), why: `merge-base กับ ${up.trim()}` };
}

// ── บรรทัดที่เพิ่ม: { file → Set(เลขบรรทัดในไฟล์ปัจจุบัน) } ──
function addedLines(base) {
  const out = new Map();
  const diff = git(["diff", "--no-color", "--no-ext-diff", "-U0", "--diff-filter=AMR", base, "--", "src"]);
  let file = null;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+++ ")) { file = l.startsWith("+++ b/") ? l.slice(6).replace(/\r$/, "") : null; continue; }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h && file && SRC_RE.test(file)) {
      const start = +h[1], n = h[2] == null ? 1 : +h[2];
      if (!out.has(file)) out.set(file, new Set());
      for (let i = 0; i < n; i++) out.get(file).add(start + i);
    }
  }
  for (const f of git(["ls-files", "--others", "--exclude-standard", "--", "src"]).split("\n").map((s) => s.trim()).filter((s) => SRC_RE.test(s))) {
    const n = fs.readFileSync(path.join(ROOT, f), "utf8").split(/\r?\n/).length;
    out.set(f, new Set(Array.from({ length: n }, (_, i) => i + 1)));
  }
  return out;
}

// ข้อความคอมเมนต์หนึ่งบรรทัด ตัดเครื่องหมายและช่องว่าง
export const norm = (s) => String(s).replace(/^\s*(\{?\/\*+|\/\/+|\*+(?!\/))/, "").replace(/\*\/\}?\s*$/, "").replace(/\s+/g, " ").trim();

// ชิ้นคอมเมนต์ทั้งหมดใน src/ ของฐาน (หลวม: เก็บทั้งบรรทัดและส่วนหลัง // หรือ /*) — ใช้แค่ยกเว้น ไม่ได้ใช้จับ
function baseFragments(base) {
  const set = new Set();
  const files = git(["ls-tree", "-r", "--name-only", base, "--", "src"]).split("\n").filter((f) => SRC_RE.test(f));
  if (!files.length) return set;
  const raw = execFileSync("git", ["cat-file", "--batch"], { cwd: ROOT, input: files.map((f) => `${base}:${f}`).join("\n") + "\n", maxBuffer: 512 << 20 }).toString("utf8");
  for (const line of raw.split(/\r?\n/)) {
    const t = norm(line); if (t) set.add(t);
    for (const m of line.matchAll(/(\/\/|\/\*)(.*)$/g)) { const u = norm(m[2]); if (u) set.add(u); }
  }
  return set;
}

// คอมเมนต์ของไฟล์ปัจจุบัน → ก้อน (// ติดกันที่อยู่บรรทัดของตัวเอง = ก้อนเดียว) · แต่ละบรรทัด { line, text }
function commentGroups(file, src) {
  const lines = src.split(/\r?\n/);
  let comments;
  let firstCode = Infinity;
  if (file.endsWith(".css")) {
    comments = [];
    const re = /\/\*([\s\S]*?)\*\//g; let m;
    while ((m = re.exec(src))) comments.push({ type: "Block", value: m[1], line: src.slice(0, m.index).split("\n").length });
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
    const idx = stripped.search(/\S/); if (idx >= 0) firstCode = stripped.slice(0, idx).split("\n").length;
  } else {
    const r = espree.parse(src, { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true }, comment: true, tokens: true, loc: true });
    comments = r.comments.map((c) => ({ type: c.type, value: c.value, line: c.loc.start.line }));
    if (r.tokens.length) firstCode = r.tokens[0].loc.start.line;
  }
  const groups = [];
  for (const c of comments) {
    const own = /^\s*(\/\/|\/\*|\{\/\*|\*)/.test(lines[c.line - 1] || "");
    const parts = c.value.split(/\r?\n/).map((v, i) => ({ line: c.line + i, text: norm(v), raw: v }));
    const prev = groups[groups.length - 1];
    if (prev && c.type === "Line" && prev.type === "Line" && prev.own && own && prev.lines[prev.lines.length - 1].line === c.line - 1) prev.lines.push(...parts);
    else groups.push({ type: c.type, own, jsdoc: c.type === "Block" && c.value.startsWith("*"), header: c.line < firstCode, lines: parts });
  }
  return groups;
}

export function looksLikeDeadCode(text) {
  const s = text.trim();
  if (!s || THAI.test(s) || s.startsWith("@") || /^eslint|^global\s/.test(s)) return false;
  const jsx = /^<([A-Za-z][\w.]*)\b[^]*(\/>|<\/\1>)$/.test(s);
  if (!(CODE_START_RE.test(s) || jsx || (s.endsWith(";") && /[=(.[]/.test(s)))) return false;
  for (const src of [s, `(${s})`, `async function _() {${s}\n}`, `async function _() {${s}\n}}`]) {
    try { espree.parse(src, { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } }); return true; } catch { /* ลองแบบถัดไป */ }
  }
  return false;
}

export function checkGroups(file, groups, isNew, testExists) {
  const issues = [];
  const add = (line, rule, message, text) => issues.push({ file, line, rule, message, text: String(text).slice(0, 160) });
  for (const g of groups) {
    const fresh = g.lines.filter((p) => p.text && isNew(p.line, p.text));
    if (!fresh.length) continue;
    const limit = g.header ? LIMIT_HEADER : LIMIT_BLOCK;
    if (fresh.length > limit) add(fresh[0].line, "too-long", `คอมเมนต์ใหม่ ${fresh.length} บรรทัด (เกิน ${limit}) — ย่อเหลือเหตุผลสั้นๆ ที่เหลือไป docs/ หรือเทส`, fresh[0].text);
    const whole = g.lines.map((p) => p.text).join(" ");
    const refs = [...whole.matchAll(TEST_REF_RE)].map((m) => m[1]);
    let example = false;
    for (const p of g.lines) {
      const isFresh = fresh.includes(p);
      if (isFresh && STAMP_RE.test(p.text)) add(p.line, "stamp", "ประวัติในคอมเมนต์ (★ / วันที่ / รอบ / คำพูดผู้ใช้) — ย้ายไปข้อความ commit หรือ docs/correction-log.md", p.text);
      if (isFresh && /eslint-disable/.test(p.text) && !/--\s*\S/.test(p.text)) add(p.line, "disable", "eslint-disable ต้องมีเหตุผลต่อท้าย: -- เหตุผล", p.text);
      if (isFresh && !g.jsdoc && !example && looksLikeDeadCode(p.text)) add(p.line, "dead-code", "โค้ดที่ปิดไว้ — ลบทิ้ง (ดูของเดิมได้จาก git)", p.text);
      if (isFresh && SYNC_RE.test(p.text) && !refs.some(testExists)) add(p.line, "needs-test", "กติกา \"ห้ามแก้ / ต้องตรงกับ\" → เขียนเป็นเทส แล้วอ้าง เทส: test_xx ในคอมเมนต์นี้", p.text);
      if (EXAMPLE_RE.test(p.text)) example = true;
    }
  }
  return issues;
}

export function run() {
  if (git(["rev-parse", "--is-inside-work-tree"], { allowFail: true }) == null) return { ok: false, fatal: `ไม่ใช่ git repo: ${ROOT}` };
  const { base, why } = pickBase();
  const added = addedLines(base);
  const issues = [];
  const skipped = [];
  if (added.size) {
    const known = baseFragments(base);
    const testsDir = path.join(ROOT, "tests");
    const testExists = (name) => fs.existsSync(path.join(testsDir, `${name}.py`));
    for (const [file, set] of added) {
      const abs = path.join(ROOT, file);
      if (!fs.existsSync(abs)) continue;
      let groups;
      try { groups = commentGroups(file, fs.readFileSync(abs, "utf8")); }
      catch (e) { skipped.push(`${file}: อ่านโค้ดไม่ได้ (${e.message}) — ด่าน build จะฟ้องเอง`); continue; }
      issues.push(...checkGroups(file, groups, (line, text) => set.has(line) && !known.has(text), testExists));
    }
  }
  issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { ok: issues.length === 0, base, baseWhy: why, files: added.size, issues, skipped };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let res;
  try { res = run(); } catch (e) { res = { ok: false, fatal: e.message.split("\n")[0] }; }
  if (AS_JSON) console.log(JSON.stringify(res));
  else if (res.fatal) console.log(`ตรวจคอมเมนต์ไม่ได้: ${res.fatal}`);
  else {
    for (const i of res.issues) console.log(`${i.file}:${i.line} [${i.rule}] ${i.message}\n    ${i.text}`);
    for (const s of res.skipped) console.log(`ข้าม ${s}`);
    console.log(res.ok ? `✓ คอมเมนต์ใหม่ผ่าน (${res.files} ไฟล์ · ${res.baseWhy})` : `✗ คอมเมนต์ใหม่ผิดกติกา ${res.issues.length} จุด (${res.baseWhy})`);
  }
  process.exit(res.fatal ? 2 : res.ok ? 0 : 1);
}
