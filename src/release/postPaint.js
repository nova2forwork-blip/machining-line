// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-12-01 ผู้ใช้: "DO Post Paint ทำเลย" · "สีมาจาก take off"
//   ใบส่งพ่นสี / ชุบ Chromate ไปบริษัทข้างนอก (DO Post Paint) จากของที่ปล่อยในล็อต — ฟอร์มเดียวกับไฟล์จริงใน Y:\<โปรเจค>\Post Paint\
//     ชีต Chromate (คิดน้ำหนัก): Item │ Part No. │ Description │ Dim A │ Dim B │ Kg/pc │ Qty (Pcs) │ Total Kg. │ Remark
//     ชีตพ่นสี F1 / F2 / PC (คิดพื้นที่): Item │ Part No. │ Description │ Dim A │ Dim B │ Qty (Pcs) │ Total Area │ Remark
//     ท้ายชีต "Painting : <สี>" (สีจากตาราง Colour Code Legend ใน take-off) + APPROVED BY
//   แยกชีตตาม Finish ของพาร์ท (ในแบบ: F1 / F2 / F5 …) → หาคำอธิบายจาก legend: ตรงรหัส หรือรหัสอยู่ในวงเล็บ ("A = (F2) 2-COAT VALSPAR WHITE")
//     CHROMATE = คิดกก. · MILL FINISH / ANODISED = ไม่ส่ง · สีอื่น = คิดพื้นที่ · ตั้งเองได้ต่อโปรเจค (project_finishes.mode)
//   ★ ผู้ใช้: "แต่สีสุดท้ายจะดูที่แบบ ต้องให้สั่งมาเป็น D ก็ตาม" → สี / ชีต = Finish ในแบบเท่านั้น (ไม่ยืมรหัสสีของ INV)
//   ★ ผู้ใช้: สีอ่านจาก "FINISH:" ในหัวกระดาษแบบพาร์ท (fin = { เบอร์: "F5" } จากแถว LIB · p.ff = อ่านจากแบบพาร์ทแล้ว)
//     ยังไม่ได้อ่านแบบพาร์ท → ใช้ช่อง FINISH ในตารางของแผง / ซับไปก่อน (บอกในเหตุผล)
//   เลือกพาร์ทให้ก่อน (แก้ได้ในหน้าต่าง): ส่งทุกตัวที่แบบมีสี / Chromate — ยกเว้น INV ที่ยืนยันได้ว่ามาเป็นผิวเดียวกับแบบแล้ว
//     (เส้นที่สั่งมาเป็นสีนั้น PRE PAINT / มาชุบ Chromate แล้ว · X… = POST PAINT ต้องส่ง) · INV มาสีอื่น / MILL / ไม่รู้สี = ส่งพ่นตามแบบ
//   ขนาด: งานแผ่น Dim A × Dim B = แผ่นคลี่ (DEVELOP SIZE) · เส้น Dim A = ความยาว · Dim B (พ่นสี) = ขอบพ่นสี มม. (พื้นที่พ่นสีต่อเมตร × 1000)
//   น้ำหนัก: แผ่น = แผ่นคลี่ × กก./ตร.ม. · เส้น = Weight/M × ความยาว · ไม่มี = น้ำหนัก/ชิ้นของแถวที่ปล่อย
//   ไฟล์นี้ไม่แตะ DOM / ฐานข้อมูล → ทดสอบใน node ได้
// ══════════════════════════════════════════════════════════════════════════

const T = (v) => String(v == null ? "" : v).replace(/\s+/g, " ").trim();
const U = (v) => T(v).toUpperCase();
const NC = (v) => U(v).replace(/\s+/g, "");
const pos = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
const r4 = (n) => (n == null ? null : Math.round(n * 10000) / 10000);

// รหัส Finish ของพาร์ท ("F2,F3" = หลายผิว → ตัวแรก · "SF2" ใช้ตามนั้น)
export function finishCodeOf(f) { const m = /[A-Z]{1,3}\d{0,2}[A-Z]?/.exec(U(f).replace(/\s+/g, "")); return m ? m[0] : ""; }

// รหัส → { code, desc, kind: chromate | mill | anod | paint | unknown, mode: kg | area | skip, post }
//   legend = [{ code, desc, mode? }] (take-off + ที่ตั้งเองในหน้าต่าง DO)
export function finishInfo(code, legend) {
  const c = U(code); const L = legend || [];
  if (!c) return { code: "", desc: "", kind: "unknown", mode: "area", post: false };
  const hit = L.find((g) => U(g.code) === c && T(g.desc)) || L.find((g) => new RegExp(`\\(\\s*${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\)`, "i").test(T(g.desc))) || L.find((g) => U(g.code) === c);
  const desc = hit ? T(hit.desc) : "";
  const kind = /CHROMATE/i.test(desc) ? "chromate" : /MILL/i.test(desc) ? "mill" : /ANODI/i.test(desc) ? "anod" : desc ? "paint" : "unknown";
  const auto = kind === "chromate" ? "kg" : kind === "mill" || kind === "anod" ? "skip" : "area";
  const own = (L.find((g) => U(g.code) === c && g.mode) || {}).mode;
  return { code: c, desc, kind, mode: own || auto, post: /POST/i.test(desc) || /^X/.test(c) };
}

// ★ รหัสสีจากรหัส INV เอง (take-off "Inventory code Legend": MF 01 100 A → A = Colour Code)
//   23HZ01600A+B = สี A + B (โปรไฟล์ 2 สี) · AL09560D = D · DA122350 (ลงท้ายตัวเลข) = ไม่มี · รับเฉพาะรหัสที่มีใน legend
export function invColours(inv, legend) {
  const m = /^(.*\d)([A-Z]{1,2})((?:\+[A-Z]{1,2})*)$/.exec(NC(inv)); if (!m) return [];
  const codes = new Set((legend || []).map((g) => U(g.code)));
  return [m[2], ...m[3].split("+").filter(Boolean)].filter((c) => codes.has(c));
}

// ผิวเดียวกันไหม (Finish ของแบบ F5 = ZINC CHROMATE · INV สี C = ZINC CHROMATE → ของมาชุบแล้ว)
function sameFinish(a, b) {
  if (!a || !b) return false;
  if (a.code && a.code === b.code) return true;
  if (a.kind === "chromate" && b.kind === "chromate") return true;
  if (a.desc && b.desc && U(a.desc) === U(b.desc)) return true;
  const inP = (d, c) => c && new RegExp(`\\(\\s*${c}\\s*\\)`, "i").test(d || "");
  return inP(b.desc, a.code) || inP(a.desc, b.code);
}

// rows = แถวที่ปล่อยในล็อต (releasedOf: { code, kind, qty, material, length_mm, unit_weight, mod_cancelled_at })
// parts = need.parts ({ code, d, l, inv, bw, bh, f }) · mats = Map(INV → { wpm, wpm2, paint, finish }) · legend = [{ code, desc, mode }]
// → { groups: [{ key, code, desc, kind, mode, on, rows: [{ code, d, a, b, kg, qty, on, why, sheet }] }], noFinish }
export function buildPostPaint({ rows, parts, mats, legend, fin }) {
  const finBy = new Map(Object.entries(fin || {}).map(([k, v]) => [NC(k), T(v)]));
  const pBy = new Map((parts || []).map((p) => [NC(p.code), p]));
  const mOf = (inv) => (inv && mats ? mats.get(NC(inv)) || mats.get(NC(inv).replace(/^[A-Z]\d{5}-/, "")) || null : null);   // INV ในแบบมีรหัสโปรเจคนำหน้า (A10035-DA150350)
  const groups = new Map();
  for (const r of rows || []) {
    if (r.kind !== "part" || r.mod_cancelled_at || !(Number(r.qty) > 0)) continue;
    const p = pBy.get(NC(r.code)) || {};
    const inv = T(r.material || p.inv); const m = mOf(inv) || {};
    const sheet = !!(pos(p.bw) && pos(p.bh));
    const fTitle = finBy.get(NC(r.code)) || (p.ff ? T(p.f) : "");   // FINISH: ในหัวกระดาษแบบพาร์ท
    const fRaw = fTitle || T(p.f); const fc = finishCodeOf(fRaw);    // สีสุดท้าย = ตามแบบ
    const fromTable = !fTitle && !!fc;
    const fi = finishInfo(fc, legend);
    // สีที่สั่ง INV มา: ช่อง Finish (Color) ใน take-off → ไม่มีค่อยอ่านจากรหัส INV (ตัวอักษรท้าย) · 2 สี = ตรงสีไหนของแบบก็ได้
    const invCodes = m.finish ? [U(m.finish)] : invColours(inv, legend);
    const invFis = invCodes.map((c) => finishInfo(c, legend));
    const invFi = invFis.find((x) => sameFinish(fi, x)) || invFis[0] || null;
    const invFin = invCodes.join("+");
    const a = sheet ? pos(p.bw) : pos(r.length_mm) || pos(p.l);
    const paintMm = pos(m.paint) ? r4(Number(m.paint) * 1000) : null;
    const b = sheet ? pos(p.bh) : paintMm;
    const kg = sheet && pos(m.wpm2) ? r4((p.bw * p.bh / 1e6) * Number(m.wpm2)) : pos(m.wpm) && a ? r4(Number(m.wpm) * a / 1000) : pos(r.unit_weight);
    // ส่งไหม (ค่าเริ่ม)
    let on, why;
    const own = (legend || []).some((g) => U(g.code) === fi.code && g.mode);
    const invTxt = invFin ? `INV ${inv} สั่งมาเป็น ${invFin}${invFi && invFi.desc ? ` (${invFi.desc.slice(0, 40)})` : ""}` : "";
    if (fi.mode === "skip") { on = false; why = fi.kind === "mill" ? "แบบเป็น MILL FINISH ไม่ต้องส่ง" : fi.kind === "anod" ? "แบบเป็น ANODISED ไม่ส่งพ่น" : "ตั้งไว้ว่าไม่ส่ง"; }
    else if (!fc) { on = false; why = `แบบไม่ระบุ Finish${invTxt ? ` · ${invTxt}` : ""} — ดูแบบแล้วติ๊กเอง`; }
    else if (fi.kind === "unknown" && !own) { on = false; why = `Finish ${fc} ไม่มีใน Colour Code Legend (take-off) — ตั้งสี / วิธีคิดของชีตนี้ก่อน`; }
    else if (invFi && !invFi.post && sameFinish(fi, invFi)) { on = false; why = `${invTxt} = ผิวเดียวกับแบบแล้ว`; }
    else if (fi.kind === "chromate" || fi.mode === "kg") { on = true; why = `แบบเป็น Chromate${invTxt ? ` · ${invTxt}` : ""}`; }
    else if (sheet) { on = true; why = "งานแผ่น (ตัดจากแผ่นเปล่า) → พ่นตามแบบ"; }
    else if (invTxt) { on = true; why = `${invTxt} → พ่นตามแบบ ${fc}`; }
    else { on = true; why = inv ? `ไม่รู้สีที่สั่ง INV ${inv} → ถือว่าต้องพ่นตามแบบ ${fc}` : `พ่นตามแบบ ${fc}`; }
    if (fromTable) why += " · สีจากตารางของแผง / ซับ (ยังไม่ได้อ่าน FINISH ของแบบพาร์ท)";
    const key = fi.code || "-";
    const g = groups.get(key) || groups.set(key, { key, code: fi.code, desc: fi.desc, kind: fi.kind, mode: fi.mode === "skip" ? (fi.kind === "chromate" ? "kg" : "area") : fi.mode, skip: fi.mode === "skip", rows: [] }).get(key);
    const ex = g.rows.find((x) => NC(x.code) === NC(r.code) && x.a === a && x.b === b);
    if (ex) { ex.qty += Number(r.qty); continue; }
    // kb / kr = ที่มาของ กก./ชิ้น (แก้ Dim A / B แล้วคิดน้ำหนักใหม่ตาม): m2 = กก./ตร.ม. × แผ่นคลี่ · m = กก./ม. × ยาว
    const kb = sheet && pos(m.wpm2) ? { kb: "m2", kr: Number(m.wpm2) } : !sheet && pos(m.wpm) && a ? { kb: "m", kr: Number(m.wpm) } : {};
    g.rows.push({ code: r.code, d: T(p.d), inv, a, b, kg, qty: Number(r.qty), on, why, sheet, f: fRaw, fsrc: fTitle ? "part" : fc ? "table" : "", ...kb });
  }
  const order = { chromate: 0, paint: 1, unknown: 2, mill: 3, anod: 4 };
  const out = [...groups.values()].map((g) => ({ ...g, rows: g.rows.sort((x, y) => String(x.code).localeCompare(String(y.code), "en", { numeric: true })), on: g.rows.some((x) => x.on) }));
  out.sort((x, y) => (x.code ? 0 : 1) - (y.code ? 0 : 1) || (order[x.kind] ?? 9) - (order[y.kind] ?? 9) || x.key.localeCompare(y.key, "en", { numeric: true }));
  return { groups: out };
}

// ยอดรวมของชีต (เฉพาะแถวที่ติ๊ก) · พื้นที่ = Dim A × Dim B × จำนวน ÷ 1,000,000
// ★ 2026-12-02 ผู้ใช้ "แก้ Dim A / B / จำนวนในหน้าต่าง DO Post Paint" (เดิมต้องไปแก้ใน Excel)
//   field = a | b | kg | qty | rm (Remark) · ค่าที่ระบบคิดเก็บใน o · ช่องว่าง = กลับไปใช้ค่าที่ระบบคิด · ed = ช่องที่แก้
//   แก้ Dim A / B → กก./ชิ้น คิดใหม่ตามสูตรเดิม (kb) ถ้ายังไม่ได้แก้ กก./ชิ้น เอง · ตัวเลขผิด / ติดลบ = ไม่รับ (คืนแถวเดิม)
export function editPostPaintRow(r, field, raw) {
  const o = r.o || { a: r.a, b: r.b, kg: r.kg, qty: r.qty };
  const x = { ...r, o, ed: { ...(r.ed || {}) } };
  if (field === "rm") { x.rm = T(raw); if (x.rm) x.ed.rm = 1; else delete x.ed.rm; return x; }
  if (!["a", "b", "kg", "qty"].includes(field)) return r;
  const s = String(raw ?? "").replace(/,/g, "").trim();
  if (s === "") { x[field] = o[field]; delete x.ed[field]; }
  else { const n = Number(s); if (!Number.isFinite(n) || n < 0) return r; x[field] = field === "qty" ? Math.round(n) : r4(n); x.ed[field] = 1; }
  if (!x.ed.kg && field !== "qty") x.kg = x.kb === "m2" && x.a && x.b ? r4((x.a * x.b / 1e6) * x.kr) : x.kb === "m" && x.a ? r4(x.kr * x.a / 1000) : o.kg;
  return x;
}

export function postPaintTotals(g) {
  const rs = (g.rows || []).filter((x) => x.on);
  const qty = rs.reduce((s, x) => s + (Number(x.qty) || 0), 0);
  const kg = rs.reduce((s, x) => s + (x.kg ? x.kg * x.qty : 0), 0);
  const area = rs.reduce((s, x) => s + (x.a && x.b ? (x.a * x.b * x.qty) / 1e6 : 0), 0);
  return { n: rs.length, qty, kg: Math.round(kg * 100) / 100, area: Math.round(area * 1000) / 1000, noKg: rs.filter((x) => !x.kg).length, noB: rs.filter((x) => !x.b).length };
}

// ชื่อชีต: Chromate · F2 · … (ไม่เกิน 31 ตัว · ห้ามอักษรพิเศษของ Excel)
export function sheetNameOf(g) { return (g.mode === "kg" && g.kind === "chromate" ? `Chromate ${g.code || ""}` : g.code || "ไม่ระบุ Finish").replace(/[\\/?*[\]:]/g, "-").trim().slice(0, 31); }

// Excel (ExcelJS) — 1 ชีตต่อ Finish ที่มีแถวติ๊ก · meta = { project, po, ro, date, doNo, sub }
export function buildPostPaintWorkbook(ExcelJS, { meta = {}, groups = [] }) {
  const wb = new ExcelJS.Workbook(); wb.creator = "Artclad Production";
  const used = new Set();
  for (const g of groups) {
    const rs = (g.rows || []).filter((x) => x.on); if (!rs.length || g.skip) continue;
    let name = sheetNameOf(g); for (let i = 2; used.has(name); i++) name = `${sheetNameOf(g).slice(0, 27)} (${i})`; used.add(name);
    const ws = wb.addWorksheet(name, { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } } });
    const kgMode = g.mode === "kg";
    const cols = kgMode ? ["Item", "Part No.", "Description", "Dim A", "Dim B", "Kg/pc", "Qty (Pcs)", "Total Kg.", "Remark"] : ["Item", "Part No.", "Description", "Dim A", "Dim B", "Qty (Pcs)", "Total Area", "Remark"];
    const widths = kgMode ? [6, 18, 34, 10, 10, 9, 9, 11, 16] : [6, 18, 34, 10, 10, 9, 11, 16];
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    const bold = { bold: true, size: 11 };
    ws.getCell("A1").value = "ARTCLAD (THAILAND) CO., LTD."; ws.getCell("A1").font = { bold: true, size: 13 };
    ws.getCell("A2").value = kgMode ? "DELIVERY ORDER — POST TREATMENT (CHROMATE)" : "DELIVERY ORDER — POST PAINT"; ws.getCell("A2").font = bold;
    ws.getCell("A4").value = `PROJECT : ${T(meta.project)}`; ws.getCell("A4").font = bold;
    ws.getCell(kgMode ? "F4" : "E4").value = meta.po ? `PO# ${T(meta.po)}` : "PO# ";
    ws.getCell("A5").value = `REL : ${T(meta.ro)}`; ws.getCell("A5").font = bold;
    ws.getCell("A6").value = `DATE : ${T(meta.date)}`;
    ws.getCell(kgMode ? "H6" : "G6").value = "DO NO."; ws.getCell(kgMode ? "I6" : "H6").value = T(meta.doNo);
    if (meta.sub) { ws.getCell("C7").value = T(meta.sub); ws.getCell("C7").font = bold; }
    const hr = ws.getRow(8); hr.values = cols; hr.font = { bold: true }; hr.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; hr.height = 30;
    const box = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
    let ri = 9;
    rs.forEach((x, i) => {
      const area = x.a && x.b ? r4((x.a * x.b * x.qty) / 1e6) : null;
      const vals = kgMode ? [i + 1, x.code, x.d, x.a, x.b, x.kg, x.qty, x.kg ? Math.round(x.kg * x.qty * 100) / 100 : null, x.rm || meta.ro || ""]
        : [i + 1, x.code, x.d, x.a, x.b, x.qty, area, x.rm || meta.ro || ""];
      const row = ws.getRow(ri++); row.values = vals;
      row.getCell(3).alignment = { wrapText: true, vertical: "middle" };
    });
    const t = postPaintTotals(g);
    const tr = ws.getRow(ri); tr.getCell(kgMode ? 6 : 5).value = "TOTAL"; tr.getCell(kgMode ? 7 : 6).value = t.qty; tr.getCell(kgMode ? 8 : 7).value = kgMode ? t.kg : t.area; tr.font = { bold: true };
    for (let r = 8; r <= ri; r++) for (let c = 1; c <= cols.length; c++) ws.getRow(r).getCell(c).border = box;
    for (let r = 9; r <= ri; r++) { ws.getRow(r).getCell(4).numFmt = "#,##0.##"; ws.getRow(r).getCell(5).numFmt = "#,##0.##"; if (kgMode) { ws.getRow(r).getCell(6).numFmt = "#,##0.00"; ws.getRow(r).getCell(8).numFmt = "#,##0.00"; } else ws.getRow(r).getCell(7).numFmt = "#,##0.000"; }
    ws.getCell(`A${ri + 2}`).value = `Painting : ${g.desc || (kgMode ? "CHROMATE" : g.code || "")}`; ws.getCell(`A${ri + 2}`).font = bold;
    ws.getCell(`A${ri + 4}`).value = "APPROVED BY.____________________"; ws.getCell(`E${ri + 4}`).value = "RECEIVED BY.____________________";
  }
  if (!wb.worksheets.length) wb.addWorksheet("DO").getCell("A1").value = "ไม่มีรายการที่เลือก";
  return wb;
}
