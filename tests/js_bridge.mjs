// สะพานให้ pytest เรียกฟังก์ชันคำนวณของแอป (src/release/releaseCore.js · orderSheet.js) ผ่าน node
// ใช้: node tests/js_bridge.mjs <ไฟล์ JSON ของ steps>  → พิมพ์ JSON ผลลัพธ์ทีละ step
//   step = { m: "core" | "order", fn: "ชื่อฟังก์ชัน", args: [...] }  ·  หลาย step ในโปรเซสเดียว = ใช้สถานะร่วมกันได้ (เช่น setMatLens แล้ว stockLen)
//   ค่าพิเศษ: { "$map": [[k, v], …] } = Map · { "$set": [...] } = Set · { "$ref": n } = ผลของ step ที่ n (เริ่ม 0)
// โค้ดของแอปไม่มี "type": "module" ใน package.json → คัดลอกเป็น .mjs ชั่วคราวก่อน import (ไม่แก้ไฟล์ใน src/)
import fs from "fs"; import os from "os"; import path from "path"; import { pathToFileURL, fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, "..", "src", "release");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mls-pytest-"));
fs.copyFileSync(path.join(src, "releaseCore.js"), path.join(tmp, "releaseCore.mjs"));
fs.writeFileSync(path.join(tmp, "orderSheet.mjs"), fs.readFileSync(path.join(src, "orderSheet.js"), "utf8").replace(/"\.\/releaseCore\.js"/g, '"./releaseCore.mjs"'));

fs.writeFileSync(path.join(tmp, "lotSheetExport.mjs"), fs.readFileSync(path.join(src, "lotSheetExport.js"), "utf8").replace(/"\.\/releaseCore\.js"/g, '"./releaseCore.mjs"'));   // ใบปล่อยของล็อต (m: "lot")
fs.writeFileSync(path.join(tmp, "planningExport.mjs"), fs.readFileSync(path.join(src, "planningExport.js"), "utf8").replace(/"\.\/releaseCore\.js"/g, '"./releaseCore.mjs"').replace(/"\.\/lotSheetExport\.js"/g, '"./lotSheetExport.mjs"'));   // ★ 2026-12-01 Excel แบบไฟล์ planning (m: "plan")
fs.copyFileSync(path.join(src, "..", "containerPlan.js"), path.join(tmp, "containerPlan.mjs"));
fs.copyFileSync(path.join(src, "..", "capacity.js"), path.join(tmp, "capacity.mjs"));             // ★ 2026-12-01 กำลังการผลิต (m: "cap")   // แผนลงตู้ (m: "cp")
fs.copyFileSync(path.join(src, "..", "packingListForm.js"), path.join(tmp, "packingListForm.mjs")); fs.copyFileSync(path.join(src, "..", "shipmentLoading.js"), path.join(tmp, "shipmentLoading.mjs"));   // ★ 2026-12-07 ฟอร์ม Shipment Loading (m: "sl")   // ★ 2026-12-07 ฟอร์ม Packing List (m: "pl")         // ส่งออกแผนแพ็ก (m: "px")
fs.copyFileSync(path.join(src, "..", "packingForms.js"), path.join(tmp, "packingForms.mjs"));
fs.copyFileSync(path.join(src, "..", "asmVerify.js"), path.join(tmp, "asmVerify.mjs"));   // หน้าตรวจงานประกอบ (m: "av")
fs.copyFileSync(path.join(src, "..", "packingView.js"), path.join(tmp, "packingView.mjs"));
fs.copyFileSync(path.join(src, "..", "keyGuard.js"), path.join(tmp, "keyGuard.mjs"));   // การ์ดยืนยันแบบ guard หน้าเครื่อง (m: "kg")   // หน้า Packing List (m: "pv")
fs.copyFileSync(path.join(src, "..", "asmProgress.js"), path.join(tmp, "asmProgress.mjs"));   // ความครบหน้าเครื่องซับ/แผง/แพ็ก (m: "ap")
fs.writeFileSync(path.join(tmp, "packingPdf.mjs"), fs.readFileSync(path.join(src, "..", "packingPdf.js"), "utf8").replace(/"\.\/packingListForm\.js"/g, '"./packingListForm.mjs"'));   // ★ 2026-12-08 PDF Packing List สร้างเอง (m: "pdf")
fs.copyFileSync(path.join(src, "..", "invTakeOff.js"), path.join(tmp, "invTakeOff.mjs"));
fs.copyFileSync(path.join(src, "postPaint.js"), path.join(tmp, "postPaint.mjs"));
fs.copyFileSync(path.join(src, "..", "metrics.js"), path.join(tmp, "metrics.mjs"));   // ★ 2026-12-02 น้ำหนักในรายงานสแกน (m: "mt")
fs.writeFileSync(path.join(tmp, "cutBendReport.mjs"), fs.readFileSync(path.join(src, "cutBendReport.js"), "utf8").replace(/"\.\/releaseCore\.js"/g, '"./releaseCore.mjs"'));   // ★ 2026-12-02 Daily Cutting & Bending (m: "cb")
fs.writeFileSync(path.join(tmp, "buildSheet.mjs"), fs.readFileSync(path.join(src, "buildSheet.js"), "utf8").replace(/"\.\/releaseCore\.js"/g, '"./releaseCore.mjs"'));   // ★ 2026-12-02 Build Sheet + Production Status (m: "bs")               // ★ 2026-12-01 DO Post Paint (m: "pp")       // take-off วัตถุดิบ → บันทึก Material (m: "to")     // ใบแพ็ก → ตารางแพ็กกิ้ง (m: "pf")

const mods = { mt: await import(pathToFileURL(path.join(tmp, "metrics.mjs")).href), core: await import(pathToFileURL(path.join(tmp, "releaseCore.mjs")).href), order: await import(pathToFileURL(path.join(tmp, "orderSheet.mjs")).href),
  cp: await import(pathToFileURL(path.join(tmp, "containerPlan.mjs")).href), pl: await import(pathToFileURL(path.join(tmp, "packingListForm.mjs")).href), sl: await import(pathToFileURL(path.join(tmp, "shipmentLoading.mjs")).href),
  pf: await import(pathToFileURL(path.join(tmp, "packingForms.mjs")).href), av: await import(pathToFileURL(path.join(tmp, "asmVerify.mjs")).href), pv: await import(pathToFileURL(path.join(tmp, "packingView.mjs")).href), kg: await import(pathToFileURL(path.join(tmp, "keyGuard.mjs")).href), ap: await import(pathToFileURL(path.join(tmp, "asmProgress.mjs")).href), pdf: await import(pathToFileURL(path.join(tmp, "packingPdf.mjs")).href), lot: await import(pathToFileURL(path.join(tmp, "lotSheetExport.mjs")).href),
  plan: await import(pathToFileURL(path.join(tmp, "planningExport.mjs")).href), cap: await import(pathToFileURL(path.join(tmp, "capacity.mjs")).href),
  to: await import(pathToFileURL(path.join(tmp, "invTakeOff.mjs")).href), pp: await import(pathToFileURL(path.join(tmp, "postPaint.mjs")).href), cb: await import(pathToFileURL(path.join(tmp, "cutBendReport.mjs")).href), bs: await import(pathToFileURL(path.join(tmp, "buildSheet.mjs")).href) };
// ไฟล์ Excel แบบ planning: สร้างด้วย ExcelJS จริง แล้วคืน ชื่อชีต + ค่าในชีต (ทดสอบหน้าตาไฟล์ได้โดยไม่ต้องเปิด Excel)
{ const req = (await import("module")).createRequire(path.join(here, "..", "package.json"));   // โหลด exceljs เฉพาะตอนเรียก (โหลดทุกครั้ง = เทสช้าลง 7 เท่า)
  mods.plan = { ...mods.plan, workbookSheets: (args) => buildSheets(mods.plan.buildPlanningWorkbook(req("exceljs"), args)) };
  mods.pp = { ...mods.pp, workbookSheets: (args) => buildSheets(mods.pp.buildPostPaintWorkbook(req("exceljs"), args)) };
  mods.lot = { ...mods.lot, workbookSheets: (args) => buildSheets(mods.lot.buildLotWorkbook(req("exceljs"), args)) };
  mods.cb = { ...mods.cb, workbookSheets: (model) => buildSheets(mods.cb.buildCutBendWorkbook(req("exceljs"), model)), workbookSummary: (args) => buildSheets(mods.cb.buildCutBendSummaryWorkbook(req("exceljs"), args)) };
  // PDF เป็น byte → ส่งกลับเป็นข้อความ latin1 ให้ pytest อ่านโครงสร้าง (ไม่บีบอัด)
  mods.pdf = { ...mods.pdf, pdfLatin1: async (pages, opt) => { const u = await mods.pdf.packingListPdf(pages, opt || {}); let t = ""; for (const b of u) t += String.fromCharCode(b); return t; } };
  mods.pl = { ...mods.pl, workbookSheets: (pages) => buildSheets(mods.pl.buildPackingListWorkbook(req("exceljs"), pages)) };
  mods.sl = { ...mods.sl, workbookSheets: (model) => buildSheets(mods.sl.buildShipmentWorkbook(req("exceljs"), model, { title: "Plan Ship T" })) };
  mods.bs = { ...mods.bs, workbookSheets: (model) => buildSheets(mods.bs.buildBuildSheetWorkbook(req("exceljs"), model)), sortRows: (rows) => [...rows].sort(mods.bs.buildRowCmp) }; }   // ★ 2026-12-01 Excel ใบปล่อย (ปุ่ม Excel ในหน้าตัวอย่าง)
// ★ 2026-12-01 PDF จำลอง: items = [{ str, x, y (เส้นฐาน), size }] → readShopPdf (ทดสอบการอ่านตาราง BOM ในแบบโดยไม่ต้องมีไฟล์ PDF จริง)
{ const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  // ★ 2026-12-09 ตัวหนังสือหมุน (rot: -90 = อ่านขึ้นบน · แบบ MARKING พิมพ์หมุนข้าง) + เส้นตรง lines [[x0, y0, x1, y1]] (เส้นขีดฆ่าแถวในตาราง) ผ่าน getOperatorList
  const OPS = { save: 10, restore: 11, transform: 12, moveTo: 13, lineTo: 14, curveTo: 15, curveTo2: 16, curveTo3: 17, closePath: 18, rectangle: 19, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, constructPath: 91 };
  const tf = (i) => { const z = i.size || 6; return i.rot === -90 ? [0, -z, z, 0, i.x, i.y] : [z, 0, 0, z, i.x, i.y]; };
  const fake = (items, lines = []) => ({ Util: { transform: mul, applyTransform: (p, m) => [p[0] * m[0] + p[1] * m[2] + m[4], p[0] * m[1] + p[1] * m[3] + m[5]] }, OPS, getDocument: () => ({ promise: Promise.resolve({ destroy() {}, getPage: async () => ({ getViewport: () => ({ transform: [1, 0, 0, 1, 0, 0], scale: 1 }), getTextContent: async () => ({ items: items.map((i) => ({ str: i.str, width: i.w ?? i.str.length * (i.size || 6) * 0.5, transform: tf(i) })) }),
    getOperatorList: async () => ({ fnArray: lines.map(() => OPS.constructPath), argsArray: lines.map((l) => [[OPS.moveTo, OPS.lineTo], [l[0], l[1], l[2], l[3]]]) }) }) }) }) });
  mods.core = { ...mods.core, makeCatOfCall: (bom, catOv, code, kind = "part", plan = null) => mods.core.makeCatOf(bom, catOv, plan)(code, kind), coverageCall: (units, bom, pdfs = []) => mods.core.coverage(units, bom, pdfs, mods.core.makeCatOf(bom, {}, null)) };   // ★ 2026-12-03 coverage (ซับ / พาร์ทที่แผงใช้)   // ★ 2026-12-02 หมวดของเบอร์ (makeCatOf คืนฟังก์ชัน)
  mods.core = { ...mods.core, shopPdfFromItems: (items, name, lines) => mods.core.readShopPdf(fake(items, lines || []), null, name || "fake.pdf") };
  // ★ 2026-12-08 แบบพิมพ์ย่อ: ตัวอ่านขอ viewport ขยายเท่าไร (ตัวหนังสือค่ากลาง < 7 → 12.6 / ค่ากลาง · ปกติ = ไม่ขยาย)
  mods.core.shopPdfScaleAsked = async (items) => { const f = fake(items); const asked = []; const gd = f.getDocument;
    f.getDocument = () => ({ promise: gd().promise.then((d) => ({ ...d, getPage: async () => { const pg = await d.getPage(); return { ...pg, getViewport: (o) => { asked.push(o && o.scale); return pg.getViewport(o); } }; } })) });
    await mods.core.readShopPdf(f, null, "fake.pdf"); return asked; }; }
function buildSheets(wb) { return wb.worksheets.map((ws) => { const rows = []; ws.eachRow({ includeEmpty: false }, (r) => { rows.push(r.values.slice(1).map((v) => (v && typeof v === "object" ? (v.richText ? v.richText.map((t) => t.text).join("") : v.result ?? String(v)) : v ?? null))); }); return { name: ws.name, rows }; }); }
const steps = JSON.parse(fs.readFileSync(process.argv[2], "utf8")).steps || [];
const out = [];
const dec = (v) => {
  if (Array.isArray(v)) return v.map(dec);
  if (v && typeof v === "object") {
    if ("$map" in v) return new Map(v.$map.map(([k, x]) => [dec(k), dec(x)]));
    if ("$set" in v) return new Set(v.$set.map(dec));
    if ("$ref" in v) return out[v.$ref].raw;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)]));
  }
  return v;
};
const enc = (k, v) => (v instanceof Map ? { $map: [...v] } : v instanceof Set ? { $set: [...v] } : typeof v === "function" ? undefined : v === undefined ? null : typeof v === "number" && !Number.isFinite(v) ? null : v);
for (const s of steps) {
  try {
    const f = mods[s.m || "core"][s.fn];
    if (s.get) { out.push({ ok: true, raw: f }); continue; }                 // ค่าคงที่ที่ export (เช่น KERF)
    if (typeof f !== "function") throw new Error(`ไม่มีฟังก์ชัน ${s.m || "core"}.${s.fn}`);
    out.push({ ok: true, raw: await f(...dec(s.args || [])) });   // ★ 2026-12-01 ฟังก์ชัน async (readShopPdf) ก็เรียกได้
  } catch (e) { out.push({ ok: false, error: String(e && e.message || e) }); }
}
process.stdout.write(JSON.stringify(out.map((o) => (o.ok ? { ok: true, value: o.raw } : o)), enc));
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
