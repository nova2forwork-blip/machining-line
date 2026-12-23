// npm run verify — ตรวจงานทั้งหมดตามลำดับ ด่านไหนตก = หยุดตรงนั้น แล้วบอกว่าตกเพราะอะไร
//
// ด่าน (ตามลำดับ):
//   1 lint    ตรวจความเรียบร้อยของโค้ด (eslint · warning ก็นับว่าตก) + คอมเมนต์ใหม่ใน src/ (scripts/comment-check.mjs)
//   2 build   ประกอบแอป (vite build ลง .sim/verify/dist — ไม่ทับ dist/ ที่หน้าเครื่องใช้อยู่)
//   3 pytest  ชุดทดสอบอัตโนมัติ (มีเทสถูกข้าม = ตก เพราะแปลว่ามีส่วนที่ยังไม่ได้ทดสอบ)
//   4 sql     ฐานข้อมูลในเครื่องตรงกับไฟล์ขึ้นจริง (รัน go-live-2-check.sql ต้องได้ ✓ ครบ — อ่านอย่างเดียว)
//   5 smoke   เปิดหน้าจอจริง 4 หน้าด้วย npm run look (ห้ามมี console error / request พัง / NaN / ล้นจอ)
//   ยังไม่มี: DB reset และ type check — รอ baseline schema (ดู WAITING ด้านล่าง)
//
// ใช้:
//   npm run verify                    ทุกด่าน
//   npm run verify -- --only=sql      เฉพาะบางด่าน (คั่นด้วย , เช่น --only=lint,build)
//   npm run verify -- --json          พิมพ์ผลเป็น JSON แทนข้อความ
// ผล: .sim/verify/result.json + log ของแต่ละด่าน .sim/verify/<ด่าน>.log · exit 0 = ผ่านทุกด่าน · 1 = ไม่ผ่าน
// ต้องมี: .sim/pyenv (pytest) · supabase start · dev server (npm run dev:https) สำหรับด่าน smoke
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { batch3Replaced, b2AfterBatch3, sec2Replaced, batch4Replaced, checkAfterReplaced } from "./b3-replaced.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, ".sim", "verify");
const argv = process.argv.slice(2);
const opt = (k, d) => { const a = argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const AS_JSON = argv.includes("--json");
const ONLY = opt("only") ? opt("only").split(",").map((s) => s.trim()) : null;
const SMOKE_MACHINE = opt("machine", process.env.VERIFY_MACHINE || "CT-001");
const DB_URL = process.env.LOOK_DB_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";   // ค่ามาตรฐานของ supabase start (ในเครื่องเท่านั้น)

const WAITING = [
  { id: "db-reset", name: "ล้างฐานข้อมูลแล้วสร้างใหม่จากไฟล์ (DB reset)", reason: "รอ baseline schema" },
  { id: "typecheck", name: "ตรวจชนิดข้อมูลของโค้ด (type check)", reason: "รอ baseline schema" },
];

// ── ตัวช่วย ──
function run(stageId, cmd, args, { timeoutMin = 10, env = {} } = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: timeoutMin * 60000,
    env: { ...process.env, PYTHONIOENCODING: "utf-8", FORCE_COLOR: "0", NO_COLOR: "1", ...env } });
  const out = (r.stdout || "") + (r.stderr ? "\n" + r.stderr : "");
  fs.writeFileSync(path.join(OUT, `${stageId}.log`), `$ ${cmd} ${args.join(" ")}\n\n${out}`);
  return { code: r.status, out, stdout: r.stdout || "", timedOut: r.error?.code === "ETIMEDOUT", spawnError: r.error && r.error.code !== "ETIMEDOUT" ? r.error.message : null };
}
const rel = (f) => path.relative(ROOT, f).replace(/\\/g, "/");
const lastLines = (s, n) => s.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean).slice(-n);
function need(name) {
  for (const base of [path.join(ROOT, "package.json"), path.join(ROOT, ".sim", "package.json")]) {
    try { return createRequire(base)(name); } catch { /* ลองที่ถัดไป */ }
  }
  return null;
}

// ── ด่าน ── แต่ละตัวคืน { ok, summary (ประโยคเดียวที่คนทั่วไปอ่านเข้าใจ), details: [...] }
const STAGES = [
  {
    id: "lint", name: "ตรวจความเรียบร้อยของโค้ด (lint)",
    run() {
      const r = run("lint", process.execPath, [path.join(ROOT, "node_modules/eslint/bin/eslint.js"), ".", "--max-warnings=0", "-f", "json"]);
      if (r.spawnError) return { ok: false, summary: `เปิด eslint ไม่ได้: ${r.spawnError}`, details: [] };
      let files;
      try { files = JSON.parse(r.stdout); } catch { return { ok: r.code === 0, summary: r.code === 0 ? "ผ่าน" : "eslint ทำงานไม่จบ", details: lastLines(r.out, 8) }; }
      const errs = files.reduce((a, f) => a + f.errorCount, 0), warns = files.reduce((a, f) => a + f.warningCount, 0);
      const details = files.flatMap((f) => f.messages.map((m) => `${rel(f.filePath)}:${m.line} ${m.ruleId || ""} — ${m.message}`)).slice(0, 10);
      if (errs || warns || r.code !== 0) return { ok: false, summary: `พบโค้ดที่ผิดกติกา ${errs + warns} จุด (error ${errs} · warning ${warns})`, details };
      // คอมเมนต์ใหม่ใน src/ (ห้ามแย่ลง) — กติกาอยู่หัวไฟล์ scripts/comment-check.mjs
      const c = run("lint-comments", process.execPath, [path.join(ROOT, "scripts/comment-check.mjs"), "--json"]);
      let cc;
      try { cc = JSON.parse(c.stdout); } catch { return { ok: false, summary: "ตรวจคอมเมนต์ทำงานไม่จบ", details: lastLines(c.out, 8) }; }
      if (cc.fatal) return { ok: false, summary: `ตรวจคอมเมนต์ไม่ได้: ${cc.fatal}`, details: [] };
      if (!cc.ok) return { ok: false, summary: `คอมเมนต์ใหม่ผิดกติกา ${cc.issues.length} จุด (${cc.baseWhy})`, details: cc.issues.slice(0, 10).map((i) => `${i.file}:${i.line} [${i.rule}] ${i.message}`) };
      return { ok: true, summary: `ไม่พบจุดผิด (ตรวจ ${files.length} ไฟล์ · คอมเมนต์ใหม่ผ่าน)`, details: [] };
    },
  },
  {
    id: "build", name: "ประกอบแอปให้พร้อมใช้งาน (build)",
    run() {
      const dist = path.join(OUT, "dist");
      const r = run("build", process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist, "--emptyOutDir", "--logLevel", "warn"]);
      if (r.timedOut) return { ok: false, summary: "ประกอบแอปนานเกินกำหนด (10 นาที)", details: [] };
      if (r.code === 0 && fs.existsSync(path.join(dist, "index.html"))) return { ok: true, summary: "ประกอบแอปได้ ไม่มี error", details: [] };
      const errLines = r.out.split(/\r?\n/).filter((l) => /error|could not resolve|failed|cannot|unexpected/i.test(l) && !/^\s*at /.test(l)).map((l) => l.trim()).slice(0, 8);
      return { ok: false, summary: "ประกอบแอปไม่สำเร็จ — แอปจะเปิดไม่ได้ถ้าเอาขึ้นไป", details: errLines.length ? errLines : lastLines(r.out, 8) };
    },
  },
  {
    id: "pytest", name: "ชุดทดสอบอัตโนมัติ (pytest)",
    run() {
      const py = [".sim/pyenv/Scripts/python.exe", ".sim/pyenv/bin/python"].map((p) => path.join(ROOT, p)).find((p) => fs.existsSync(p));
      if (!py) return { ok: false, summary: "ไม่มีชุดเครื่องมือ pytest ในเครื่อง (.sim/pyenv) — ดูวิธีติดตั้งใน tests/README.md", details: [] };
      const r = run("pytest", py, ["-m", "pytest", "tests", "-q", "-rfE", "--no-header", "--tb=line", "-p", "no:cacheprovider"], { timeoutMin: 20, env: { COLUMNS: "400" } });   // กว้างพอให้ชื่อเทส + assert ไม่ถูกตัด
      if (r.timedOut) return { ok: false, summary: "ชุดทดสอบนานเกินกำหนด (20 นาที)", details: lastLines(r.out, 5) };
      const tail = lastLines(r.out, 3).join(" ");
      const num = (k) => +((tail.match(new RegExp(`(\\d+) ${k}`)) || [])[1] || 0);
      const passed = num("passed"), failed = num("failed") + num("error"), skipped = num("skipped");
      const failedNames = r.out.split(/\r?\n/).filter((l) => /^(FAILED|ERROR) /.test(l)).map((l) => l.replace(/^(FAILED|ERROR) /, "").trim()).slice(0, 10);
      if (failed || (r.code !== 0 && !skipped)) {
        return { ok: false, summary: `เทสไม่ผ่าน ${failed || "?"} ข้อ จาก ${(passed + failed).toLocaleString()} ข้อ`, details: failedNames.length ? failedNames : lastLines(r.out, 8) };
      }
      if (skipped) return { ok: false, summary: `ถูกข้าม ${skipped} ข้อ (มักเพราะ Supabase ในเครื่องไม่ได้เปิด) — ส่วนนั้นยังไม่ได้ทดสอบ`, details: [] };
      if (!passed) return { ok: false, summary: "ไม่เห็นผลเทสเลย", details: lastLines(r.out, 8) };
      return { ok: true, summary: `ผ่านครบ ${passed.toLocaleString()} ข้อ`, details: [] };
    },
  },
  {
    id: "sql", name: "ฐานข้อมูลในเครื่องตรงกับไฟล์ขึ้นจริง (SQL check)",
    async run() {
      const pg = need("pg");
      if (!pg) return { ok: false, summary: "ไม่มีแพ็กเกจ pg — ติดตั้งใน .sim: cd .sim && npm install pg", details: [] };
      const host = new URL(DB_URL.replace(/^postgresql:/, "http:")).hostname;
      if (!["127.0.0.1", "localhost"].includes(host)) return { ok: false, summary: `ตรวจได้เฉพาะ Supabase ในเครื่อง — ได้ ${host}`, details: [] };
      const file = path.join(ROOT, "go-live-2-check.sql");
      const db = new pg.Client(DB_URL);
      try { await db.connect(); } catch (e) { return { ok: false, summary: "ต่อ Supabase ในเครื่องไม่ได้ (supabase start แล้วหรือยัง?)", details: [e.message] }; }
      try {
        await db.query("set default_transaction_read_only = on");   // ไฟล์ตรวจอ่านอย่างเดียว — กันไว้อีกชั้น
        const res = await db.query(fs.readFileSync(file, "utf8"));
        const rows = (Array.isArray(res) ? res.at(-1) : res).rows.map((x) => Object.values(x).filter(Boolean).join(" · "));
        fs.writeFileSync(path.join(OUT, "sql.log"), rows.join("\n") + "\n");
        // ★ 2026-12-15 (#5): แถวของชุด 2 ที่ชุด 3 แทนแล้ว (ประกาศ gone_fn ใน go-live-3-check) ไม่นับว่าไม่ตรง
        // sec2: ชื่อที่ sec2 แทนแล้วก็ยอม (ชนกับชุด 2 เฉพาะตัวที่ชุด 3 แทนอยู่แล้ว · test_62 pin)
        const b2 = b2AfterBatch3(rows, [...batch3Replaced(ROOT), ...sec2Replaced(ROOT), ...batch4Replaced(ROOT)]);
        const head = b2.ok ? "✓ " + b2.summary : (rows[0] || "");
        // ★ 2026-12-14 go-live-sec: ไฟล์แบบ PDF ต้องล็อกด้วยตั๋ว — ฐานในเครื่องต้องรัน go-live-sec.sql แล้วด้วย
        const sec = await db.query(fs.readFileSync(path.join(ROOT, "go-live-sec-check.sql"), "utf8"));
        const secRows = (Array.isArray(sec) ? sec.at(-1) : sec).rows;
        const secSum = secRows.find((x) => Number(x.n) === 99)?.ok || "";
        fs.appendFileSync(path.join(OUT, "sql.log"), secRows.map((x) => `${x.ok} ${x.name}`).join("\n") + "\n");
        if (!secSum.startsWith("✓")) return { ok: false, summary: `go-live-sec-check.sql ${secSum} — ฐานในเครื่องยังไม่ได้รัน go-live-sec.sql`, details: secRows.filter((x) => x.ok === "✗").map((x) => x.name) };
        // ★ 2026-12-14 ชุด 3: มีไฟล์ตรวจของชุด 3 แล้ว → ฐานในเครื่องต้องรัน migration ชุด 3 ครบด้วย
        let b3Txt = "";
        const b3File = path.join(ROOT, "go-live-3-check.sql");
        // sec2 (#15): มีไฟล์ตรวจ sec2 แล้ว → ฐานในเครื่องต้องรัน go-live-sec2.sql แล้วด้วย
        //   go-live-3-check ยอม ✗ "เวอร์ชันเก่า" เฉพาะฟังก์ชันที่ sec2 แทน (แถว fn ใน go-live-sec2-check) เมื่อ go-live-sec2-check ✓
        const s2File = path.join(ROOT, "go-live-sec2-check.sql");
        let s2Txt = "";
        if (fs.existsSync(s2File)) {
          const s2 = await db.query(fs.readFileSync(s2File, "utf8"));
          const s2Rows = (Array.isArray(s2) ? s2.at(-1) : s2).rows.map((x) => Object.values(x).filter(Boolean).join(" · "));
          fs.appendFileSync(path.join(OUT, "sql.log"), s2Rows.join("\n") + "\n");
          if (!(s2Rows[0] || "").startsWith("✓")) return { ok: false, summary: `go-live-sec2-check.sql ${s2Rows[0] || "?"} — ฐานในเครื่องยังไม่ได้รัน go-live-sec2.sql`, details: s2Rows.slice(1, 9) };
          s2Txt = ` · go-live-sec2 ${s2Rows[0].replace(/^✓\s*/, "")}`;
        }
        if (fs.existsSync(b3File)) {
          const b3 = await db.query(fs.readFileSync(b3File, "utf8"));
          const b3Rows = (Array.isArray(b3) ? b3.at(-1) : b3).rows.map((x) => Object.values(x).filter(Boolean).join(" · "));
          fs.appendFileSync(path.join(OUT, "sql.log"), b3Rows.join("\n") + "\n");
          const b3r = s2Txt ? checkAfterReplaced(b3Rows, [...sec2Replaced(ROOT), ...batch4Replaced(ROOT)], " sec2 / ชุด 4 ") : { ok: (b3Rows[0] || "").startsWith("✓"), summary: (b3Rows[0] || "?").replace(/^✓\s*/, ""), left: b3Rows.slice(1) };
          if (!b3r.ok) return { ok: false, summary: `go-live-3-check.sql ${b3Rows[0] || "?"} — ฐานในเครื่องยังไม่ได้รัน migration ชุด 3 ล่าสุด`, details: (b3r.left || []).slice(0, 8) };
          b3Txt = ` · go-live-3 ${b3r.summary}`;
        }
        b3Txt += s2Txt;
        const b4File = path.join(ROOT, "go-live-4-check.sql");
        if (fs.existsSync(b4File)) {
          const b4 = await db.query(fs.readFileSync(b4File, "utf8"));
          const b4Rows = (Array.isArray(b4) ? b4.at(-1) : b4).rows.map((x) => Object.values(x).filter(Boolean).join(" · "));
          fs.appendFileSync(path.join(OUT, "sql.log"), b4Rows.join("\n") + "\n");
          if (!(b4Rows[0] || "").startsWith("✓")) return { ok: false, summary: `go-live-4-check.sql ${b4Rows[0] || "?"} — ฐานในเครื่องยังไม่ได้รัน go-live-4.sql`, details: b4Rows.slice(1) };
          b3Txt += ` · go-live-4 ${b4Rows[0].replace(/^✓\s*/, "")}`;
        }
        // ★ 2026-12-14 api-check: ทุก .rpc / .from ในโค้ดตอนนี้ ต้องมีฟังก์ชัน / พารามิเตอร์ / ตาราง / คอลัมน์ในฐานในเครื่อง
        const ac = run("api-check", process.execPath, [path.join(ROOT, "scripts", "api-check.mjs"), "--json"], { timeoutMin: 3 });
        let api = null; try { api = JSON.parse(ac.stdout.trim().split("\n").pop()); } catch { /* อ่านผลไม่ได้ */ }
        if (!api) return { ok: false, summary: "api-check รันไม่ได้", details: lastLines(ac.out, 4) };
        if (api.bad.length) return { ok: false, summary: `api-check: โค้ดเรียกฐานไม่ตรง ${api.bad.length} จุด (ชื่อฟังก์ชัน / พารามิเตอร์ / ตาราง / คอลัมน์)`, details: api.bad.slice(0, 10) };
        const apiTxt = ` · api-check rpc ${api.rpcCalls} จุด / from ${api.tableCalls} จุด ตรงทั้งหมด`;
        if (head.startsWith("✓")) return { ok: true, summary: `${head.replace(/^✓\s*/, "")} (ฟังก์ชัน ตาราง คอลัมน์ สิทธิ์ ตรงกับ go-live-2-check.sql) · go-live-sec ${secSum.replace(/^✓\s*/, "")}` + apiTxt + b3Txt, details: [] };
        return { ok: false, summary: `ไม่ตรง ${rows.length - 1} รายการ (${head}) — ฐานในเครื่องยังไม่ได้รัน migration ล่าสุด หรือไฟล์ตรวจยังไม่ได้อัปเดต`, details: rows.slice(1, 11) };
      } catch (e) {
        return { ok: false, summary: "รันไฟล์ตรวจ SQL ไม่สำเร็จ", details: [e.message] };
      } finally { await db.end().catch(() => {}); }
    },
  },
  {
    id: "smoke", name: "เปิดหน้าจอจริงดูว่าไม่พัง (smoke test ด้วย look)",
    run() {
      const set = "verify-smoke";
      const r = run("smoke", process.execPath, [path.join(ROOT, "scripts/look.mjs"), "smoke", set, `--machine=${SMOKE_MACHINE}`], { timeoutMin: 10 });
      const repFile = path.join(ROOT, ".sim", "look", set, "report.json");
      if (r.code === 2 || !fs.existsSync(repFile) || fs.statSync(repFile).mtimeMs < START) {
        return { ok: false, summary: "เปิดหน้าจอไม่ได้ (dev server หรือ Supabase ในเครื่องไม่ได้เปิด?)", details: lastLines(r.out, 4) };
      }
      const rep = JSON.parse(fs.readFileSync(repFile, "utf8"));
      const probs = [];
      let pages = 0;
      for (const [id, bySize] of Object.entries(rep.shots)) for (const [sz, x] of Object.entries(bySize)) {
        pages++;
        const at = `${id} (${sz})`;
        if (x.error) { probs.push(`${at}: ถ่ายภาพไม่ได้ — ${x.error}`); continue; }
        x.consoleErrors.forEach((e) => probs.push(`${at}: console error — ${e}`));
        x.badRequests.forEach((e) => probs.push(`${at}: request พัง — ${e}`));
        if (x.nanOnScreen) probs.push(`${at}: มี NaN / undefined บนจอ`);
        if (x.hScroll) probs.push(`${at}: หน้าล้นจอแนวนอน (กว้าง ${x.pageWidth}px)`);
      }
      if (!probs.length) return { ok: true, summary: `เปิด ${pages} หน้าได้ปกติ ไม่มี error (ภาพอยู่ .sim/look/${set}/)`, details: [] };
      return { ok: false, summary: `พบปัญหา ${probs.length} จุดบนหน้าจอจริง`, details: probs.slice(0, 10) };
    },
  },
];

// ── รัน ──
const START = Date.now();
fs.mkdirSync(OUT, { recursive: true });
const git = (a) => { const r = spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }); return (r.stdout || "").trim(); };
const result = {
  ok: false, at: new Date().toISOString(), branch: git(["rev-parse", "--abbrev-ref", "HEAD"]), commit: git(["rev-parse", "--short", "HEAD"]),
  uncommittedFiles: git(["status", "--porcelain"]).split("\n").filter(Boolean).length,
  only: ONLY, stoppedAt: null, stages: [], waiting: WAITING,
};
const selected = STAGES.filter((s) => !ONLY || ONLY.includes(s.id));
if (ONLY && !selected.length) { console.error(`ไม่รู้จักด่าน ${ONLY.join(",")} — มี ${STAGES.map((s) => s.id).join(" · ")}`); process.exit(2); }
for (const [i, s] of selected.entries()) {
  if (result.stoppedAt) { result.stages.push({ id: s.id, name: s.name, status: "not_run", summary: "ยังไม่ได้รัน (ด่านก่อนหน้าไม่ผ่าน)", details: [] }); continue; }
  if (!AS_JSON) process.stdout.write(`${i + 1}/${selected.length} ด่าน ${STAGES.indexOf(s) + 1} ${s.name} … `);
  const t0 = Date.now();
  let r;
  try { r = await s.run(); } catch (e) { r = { ok: false, summary: "ด่านนี้ทำงานผิดพลาดเอง: " + e.message, details: [] }; }
  const secs = Math.round((Date.now() - t0) / 1000);
  result.stages.push({ id: s.id, name: s.name, status: r.ok ? "pass" : "fail", seconds: secs, summary: r.summary, details: r.details, log: rel(path.join(OUT, `${s.id}.log`)) });
  if (!AS_JSON) console.log(r.ok ? `ผ่าน (${secs} วิ)` : `ไม่ผ่าน (${secs} วิ)`);
  if (!r.ok) result.stoppedAt = s.id;
}
result.ok = !result.stoppedAt;
result.seconds = Math.round((Date.now() - START) / 1000);
fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(result, null, 2));

// ── ข้อความสั้นสำหรับคนทั่วไป ──
const mins = (s) => (s >= 60 ? `${Math.floor(s / 60)} นาที ${s % 60} วินาที` : `${s} วินาที`);
const lines = [];
const num = (id) => STAGES.findIndex((s) => s.id === id) + 1;   // เลขด่านจริง (1–5) แม้ใช้ --only
if (result.ok) lines.push(`✓ ผ่านทุกด่าน (${result.stages.length}/${result.stages.length}) ใช้เวลา ${mins(result.seconds)}${ONLY ? " — รันเฉพาะบางด่าน" : " — บอกว่างานเสร็จได้"}`);
else {
  const f = result.stages.find((s) => s.status === "fail");
  lines.push(`✗ ไม่ผ่าน — ตกด่านที่ ${num(f.id)} "${f.name}" → ยังห้ามบอกว่างานเสร็จ`);
}
lines.push("");
result.stages.forEach((s) => {
  const mark = { pass: "✓", fail: "✗", not_run: "·" }[s.status];
  lines.push(`${mark} ${num(s.id)}. ${s.name}: ${s.summary}`);
  s.details.forEach((d) => lines.push(`     - ${d}`));
});
lines.push("", `ยังไม่มีในการตรวจ: ${WAITING.map((w) => w.name).join(" · ")} — ${WAITING[0].reason}`);
lines.push(`ผลเต็ม (JSON): ${rel(path.join(OUT, "result.json"))}${result.stoppedAt ? ` · log ของด่านที่ตก: ${rel(path.join(OUT, result.stoppedAt + ".log"))}` : ""}`);
if (result.uncommittedFiles) lines.push(`หมายเหตุ: ตรวจจากไฟล์ในเครื่องที่ยังไม่ได้ commit ${result.uncommittedFiles} ไฟล์ด้วย`);
console.log(AS_JSON ? JSON.stringify(result, null, 2) : "\n" + lines.join("\n"));
process.exitCode = result.ok ? 0 : 1;
