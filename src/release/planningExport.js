// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-12-01 ผู้ใช้: "planning จะให้ทำงานผ่านแอปเลย … จะ export excel แทน" + เลือก "เหมือนไฟล์ planning เดิม"
//   ไฟล์ Excel 1 ไฟล์ต่อ 1 Release หน้าตาตามไฟล์ planning เดิมบน Y:\<โปรเจค>\Release Production\Release P-xxx.xlsx:
//     Unit            — PANEL | จำนวนแผงต่อแบบ
//     <เลข Release>    — หัว PROJECT NAME / PROJECT CODE / RELEASE / Location/Zone
//                        Panel | Description | Quantity | U.M.1 | Rev | Code | Description | L | H | Material | L | Quantity | Sum | U.M.1 | A | B | C | D | USE | Remarks
//                        A = เส้นวัตถุดิบ ÷ L · B = ตัดได้กี่ชิ้นต่อเส้น · C = B × L · D = เศษต่อเส้น · USE = Sum ÷ B (จำนวนเส้น)
//     Cutting · Material Ext. · Bending · Material Bending · Steel · Material Steel · SUB A'ssy (…) · Assembly · Glass · Fixing
//                      — ใบปล่อยของแอป (lotSheetExport) ของทั้งใบ (ทุกแผง / ซับ / พาร์ทในใบ) ตั้งชื่อชีตแบบไฟล์เดิม
// ══════════════════════════════════════════════════════════════════════════
import { stockLen, sheetStockOf, addrKey, lotRows } from "./releaseCore.js";
import { buildLotModel, buildLotWorkbook } from "./lotSheetExport.js";

const r2 = (v) => (v == null || !Number.isFinite(Number(v)) ? "" : Math.round(Number(v) * 100) / 100);
export const PLANNING_HEAD = ["Panel", "Description", "Quantity", "U.M.1", "Rev", "Code", "Description", "L", "H", "Material", "L", "Quantity", "Sum", "U.M.1", "A", "B", "C", "D", "USE", "Remarks"];
// ชื่อชีตใบปล่อย (key ของใบในแอป) → ชื่อชีตในไฟล์ planning เดิม
export const PLANNING_SHEET_NAMES = {
  CUTTING: "Cutting", MAT: "Material Ext.", BENDING: "Bending", "MAT-BENDING": "Material Bending", STEEL: "Steel", "MAT-STEEL": "Material Steel",
  "ยิง": "SUB A'ssy (ยิง)", "เชื่อม": "SUB A'ssy (เชื่อม)", "พับ": "SUB A'ssy (พับ)", "Site Item": "SUB A'ssy (Site Item)", panel: "Assembly", GLASS: "Glass", FIXING: "Fixing", OTHER: "Other",
};

// แถวของชีต Release: types = [{ unit, desc, n, rows:[{ code, kind:"sub"|"part"|"hw", d, l, h, m, ml, per, uom, cx, rev }] }] (แบบเดียวกับหน้า BOM)
export function planningRows(types, plan) {
  const out = [];
  for (const T of types || []) {
    for (const r of T.rows || []) {
      if (r.cx) continue;   // ยกเลิกแล้ว (Modify) = ไม่อยู่ในไฟล์
      const per = Number(r.per) || 0; const sum = Math.round(per * (Number(T.n) || 0) * 1000) / 1000;
      const isSub = r.kind === "sub", isHw = r.kind === "hw";
      const sheet = !isSub && !isHw && r.m ? sheetStockOf(r.m, r.bw, plan && plan.projectId) : null;
      const L = Number(r.l) > 0 ? Number(r.l) : null;
      const stock = !isSub && !isHw && !sheet && r.m && L ? stockLen(r.m, r.ml, plan && plan.projectId).len : null;
      let A = "", B = "", C = "", D = "", USE = "";
      if (stock && L) { const a = stock / L; const b = Math.floor(a + 1e-9); A = r2(a); B = b; C = r2(b * L); D = r2(stock - b * L); USE = b > 0 ? r2(sum / b) : ""; }
      const uom = isSub ? "SET" : String(r.uom || "PCS").replace(/\.$/, "").toUpperCase();
      out.push([T.unit, T.desc || "", T.n, "SET", T.rev || "", r.code, r.d || "", L ?? "", Number(r.h) > 0 ? Number(r.h) : "", isSub ? "SUB" : r.m || (isHw ? r.d || "" : ""), stock ?? (sheet ? `${sheet.w} x ${sheet.l}` : ""),
        r2(per), r2(sum), uom, A, B, C, D, USE, sheet ? "แผ่น" : ""]);
    }
  }
  return out;
}

// ล็อตสมมติ = ทั้งใบ (ทุกที่อยู่ / ซับ / พาร์ทที่ยังไม่ยกเลิก) → ใช้ตัวสร้างใบปล่อยของแอปเดิม
export function wholeReleaseLot(plan, need) {
  const addrs = new Set((plan.units || []).filter((u) => !(need.cancelledAddr || {})[addrKey(u.addr)]).map((u) => String(u.addr || "").trim().toUpperCase()).filter(Boolean));
  const live = (list) => new Map((list || []).filter((x) => !x.cancelled && Number(x.qty) > 0).map((x) => [x.code, x.qty]));
  const rows = lotRows(plan, need, { addrs, subs: live(need.subs), parts: live(need.parts) }, plan.note || "").map((r) => ({ ...r, note: r.remark || "" }));
  return { no: plan.ro, date: plan.date || null, by: plan.by || "", rows };
}

// สร้างไฟล์ (ExcelJS ส่งเข้ามา → ทดสอบใน node ได้)
export function buildPlanningWorkbook(ExcelJS, { plan, need, types, userName = "", lang = "th", projectName = "", logo = null }) {
  const lot = wholeReleaseLot(plan, need);
  const args = { plan, need, lot, userName, lang, projectName, covers: false, logo };
  const wb = buildLotWorkbook(ExcelJS, args);
  // ชื่อชีตใบปล่อย → ชื่อแบบไฟล์ planning
  //   ExcelJS เทียบชื่อชีตแบบไม่สนตัวพิมพ์ ("GLASS" → "Glass" ชนกับตัวเอง) → เปลี่ยนเป็นชื่อชั่วคราวก่อน แล้วค่อยตั้งชื่อจริง
  const model = buildLotModel(args); const used = new Set(); const ren = [];
  model.sheets.forEach((sh, i) => { const ws = wb.getWorksheet(sh.name); if (!ws) return; ws.name = `__tmp${i}`; ren.push([ws, sh]); });
  for (const [ws, sh] of ren) {
    let nm = PLANNING_SHEET_NAMES[sh.key] || sh.name; while (used.has(nm.toLowerCase())) nm = nm.slice(0, 28) + "_2"; used.add(nm.toLowerCase());
    ws.name = nm;
  }
  const font = { name: "Tahoma", size: 10 };
  const zone = String(plan.note || "").trim();
  // ── Unit ──
  const wu = wb.addWorksheet("Unit"); wu.orderNo = -2;
  wu.addRow(["PANEL", zone || plan.ro]).font = { ...font, bold: true };
  for (const T of types || []) wu.addRow([T.unit, T.n]).font = font;
  wu.getColumn(1).width = 18; wu.getColumn(2).width = 12;
  // ── ชีต Release ──
  let rn = String(plan.ro || "Release").replace(/[\\/?*[\]:']/g, " ").slice(0, 31); while (used.has(rn.toLowerCase()) || rn.toLowerCase() === "unit") rn = rn.slice(0, 28) + "_2";
  const wr = wb.addWorksheet(rn, { views: [{ state: "frozen", ySplit: 5 }] }); wr.orderNo = -1;
  [`PROJECT NAME : ${projectName || plan.projectName || ""}`.trim(), `PROJECT CODE : ${plan.projectCode || ""}`, `RELEASE: ${plan.ro || ""}`, `Location/Zone: ${zone}`].forEach((t) => { wr.addRow([t]).font = { ...font, bold: true, size: 11 }; });
  const hr = wr.addRow(PLANNING_HEAD); hr.font = { ...font, bold: true }; hr.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  hr.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE6E9ED" } }; c.border = { bottom: { style: "thin" } }; });
  for (const row of planningRows(types, plan)) { const x = wr.addRow(row.map((v) => (v === "" ? null : v))); x.font = font; }
  [12, 22, 9, 7, 6, 16, 34, 9, 8, 16, 8, 9, 9, 7, 7, 6, 9, 8, 7, 12].forEach((w, i) => { wr.getColumn(i + 1).width = w; });
  wr.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: PLANNING_HEAD.length } };
  return wb;
}

export async function downloadPlanningWorkbook(args) {
  const mod = await import("exceljs/dist/exceljs.min.js");
  const ExcelJS = (mod && mod.Workbook) ? mod : (mod && mod.default && mod.default.Workbook) ? mod.default : (typeof window !== "undefined" && window.ExcelJS) || mod.default || mod;
  let logo = null;
  try { const base = (import.meta.env && import.meta.env.BASE_URL) || "/"; const r = await fetch(`${base}brand/artclad-company.png`); if (r.ok) logo = await r.arrayBuffer(); } catch { /* ไม่มีโลโก้ก็ยังออกไฟล์ได้ */ }
  const wb = buildPlanningWorkbook(ExcelJS, { ...args, logo });
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const p = args.plan || {}; const name = `Release ${p.ro || ""}${p.note ? ` (${p.note})` : ""}.xlsx`.replace(/[\\/:*?"<>|]+/g, "_");
  const url = URL.createObjectURL(blob); const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 0);
}
