// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-12-08 ผู้ใช้ "ตอนปริ้นทำให้โหลดเร็วกว่านี้ 3 เท่า" — ปุ่ม PDF ของ Packing List
//   เดิม: เปิดหน้า HTML (1 บั้ง / หน้า) แล้วสั่งพิมพ์ → Chrome ต้องจัดหน้า ~180 element ต่อหน้า (1,695 หน้า ≈ 305,000 element) ก่อนขึ้นตัวอย่าง = รอนาน
//   ใหม่: สร้างไฟล์ PDF เองในเครื่อง (เส้น + ตัวอักษร Helvetica — ความกว้างเท่า Arial) หน้าตาเดียวกับหน้าพิมพ์เดิม → เปิดในตัวดู PDF ของเบราว์เซอร์ พิมพ์ / บันทึกได้ทันที
//   ไม่ใช้ไลบรารีเพิ่ม · ข้อความที่มีตัวอักษรนอก Latin (เช่น ภาษาไทย) Helvetica วาดไม่ได้ → canEncode() = false ให้ผู้เรียกใช้หน้าพิมพ์ HTML แบบเดิมแทน
//   ขนาด / ตำแหน่งตามหน้าพิมพ์เดิม (packingListHtml): A4 ขอบ 12 / 9 มม. · หัว 15 + 9 + 9 + 9 มม. · หัวตาราง 15 มม. · แถว 9.3 มม. (อย่างน้อย 11 แถว) · TOTAL 10.5 มม.
//   รายการเยอะเกินหน้า: แถวเตี้ยลงได้ถึง 5.5 มม. · ยังไม่พอ = ต่อหน้าถัดไป (หัวซ้ำ · TOTAL / น้ำหนักอยู่หน้าสุดท้ายของบั้ง)
// ══════════════════════════════════════════════════════════════════════════
import { MIN_ROWS, packFoot, LOOSE_COLS, colWeight, DEC2 } from "./packingListForm.js";

const MM = 72 / 25.4, PX = 0.75;                 // 1 มม. / 1 px (CSS) เป็นพอยต์
const PW = 595.28, PH = 841.89;                  // A4 (pt)
const ML = 9 * MM, MT = 12 * MM, CW = PW - 2 * ML;   // ขอบซ้าย / บน · ความกว้างเนื้อหา
const COLS = (() => { const w = [8.3, 13.3, 12, 14.7, 25.7, 12.9, 12.9, 10.7, 12.7, 13.8]; const s = w.reduce((a, b) => a + b, 0); let x = 0; return w.map((v) => { const c = { x, w: (v / s) * CW }; x += c.w; return c; }); })();
const HEAD = ["No.", "Unit No.", "Bunk Position", "Address Sequence", "Description", "Width mm", "Height mm", "Sqm", "Quantity Unit", "Weight (Lbs)"];

// ความกว้างตัวอักษร Helvetica / Helvetica-Bold (AFM มาตรฐาน · ต่อ 1000) ตัวที่ 32–126 · ตัวอื่น = 556
const W_R = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_B = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
export function textWidth(s, size, bold = false) {
  const t = bold ? W_B : W_R; let w = 0;
  for (const ch of String(s)) { const c = ch.charCodeAt(0); w += c >= 32 && c <= 126 ? t[c - 32] : 556; }
  return (w * size) / 1000;
}

// WinAnsi: Latin-1 + เครื่องหมายที่พบบ่อย · ตัวอื่น (ไทย ฯลฯ) วาดไม่ได้
const WIN = { "€": 128, "‚": 130, "„": 132, "…": 133, "‘": 145, "’": 146, "“": 147, "”": 148, "•": 149, "–": 150, "—": 151, "™": 153 };
const encChar = (ch) => { const c = ch.charCodeAt(0); return c < 256 && (c >= 32 || c === 9) && !(c >= 127 && c < 160) ? c : WIN[ch] ?? null; };
export function canEncode(pages) {
  const ok = (v) => { for (const ch of String(v == null ? "" : v)) if (encChar(ch) == null) return false; return true; };
  return (pages || []).every((p) => [p.bunk, p.elev, p.level, p.project, p.title, p.foot && p.foot.size].every(ok)
    && (p.cols || []).every((c) => ok(c.h))
    && (p.rows || []).every((r) => [r.unit, r.pos, r.addr, r.desc, r.uom, ...(r.cells || [])].every(ok)));
}
const pdfStr = (s) => { let o = "("; for (const ch of String(s)) { const c = encChar(ch) ?? 63; const b = String.fromCharCode(c); o += b === "(" || b === ")" || b === "\\" ? "\\" + b : b; } return o + ")"; };

const f2 = (v) => (v == null || v === "" ? "" : Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fv = (v) => (v == null || v === "" ? "" : Number.isInteger(Number(v)) ? String(v) : String(Math.round(Number(v) * 100) / 100));
const n2 = (v) => (Math.round(v * 100) / 100).toString();

// วาดหนึ่งหน้า → คำสั่ง PDF (ข้อความ latin1)
function Canvas() {
  const out = [];
  const Y = (y) => n2(PH - y);
  return {
    out,
    rect(x, y, w, h, fill) { if (fill) out.push(`${/rg$/.test(fill) ? fill : fill + " g"} ${n2(x)} ${Y(y + h)} ${n2(w)} ${n2(h)} re f 0 g`); out.push(`${n2(x)} ${Y(y + h)} ${n2(w)} ${n2(h)} re S`); },
    line(x1, y1, x2, y2) { out.push(`${n2(x1)} ${Y(y1)} m ${n2(x2)} ${Y(y2)} l S`); },
    // ข้อความในกล่อง: ยาวเกิน = ย่อตัวลง (ไม่ต่ำกว่า 55%) แล้วตัดท้าย
    text(s, x, y, w, h, { size = 11, bold = false, align = "center", pad = 3 * PX } = {}) {
      let t = String(s == null ? "" : s); if (!t) return;
      const room = Math.max(1, w - 2 * pad); let sz = size;
      if (textWidth(t, sz, bold) > room) sz = Math.max(size * 0.55, (size * room) / textWidth(t, size, bold));
      while (t.length > 1 && textWidth(t, sz, bold) > room) t = t.slice(0, -1);
      const tw = textWidth(t, sz, bold);
      const tx = align === "left" ? x + pad : align === "right" ? x + w - pad - tw : x + (w - tw) / 2;
      const ty = y + h / 2 + sz * 0.35;
      out.push(`BT /${bold ? "F2" : "F1"} ${n2(sz)} Tf ${n2(tx)} ${Y(ty)} Td ${pdfStr(t)} Tj ET`);
    },
    // ★ 2026-12-08 ผู้ใช้ "เล็กจนมองไม่เห็น" — Description ยาว: ขึ้นบรรทัดใหม่ในช่อง (2–3 บรรทัด) ก่อน · ยังไม่พอค่อยย่อ (ไม่ต่ำกว่า minSize) · สุดท้ายตัดท้าย …
    fit(s, x, y, w, h, { size = 9.75, minSize = 7, bold = false } = {}) {
      const t = String(s == null ? "" : s).trim(); if (!t) return;
      const room = w - 4 * PX;
      const wrapAt = (sz) => { const lines = []; let cur = "";
        for (let word of t.split(/\s+/)) {
          while (textWidth(word, sz, bold) > room && word.length > 1) {   // คำยาวกว่าช่อง → ตัดเป็นท่อน
            let k = word.length; while (k > 1 && textWidth(word.slice(0, k), sz, bold) > room) k--;
            if (cur) { lines.push(cur); cur = ""; } lines.push(word.slice(0, k)); word = word.slice(k);
          }
          const nx = cur ? cur + " " + word : word;
          if (cur && textWidth(nx, sz, bold) > room) { lines.push(cur); cur = word; } else cur = nx;
        }
        if (cur) lines.push(cur); return lines; };
      let sz = size, lines = wrapAt(sz);
      while (sz > minSize && lines.length * sz * 1.12 > h - 2) { sz = Math.max(minSize, sz - 0.25); lines = wrapAt(sz); }
      const maxL = Math.max(1, Math.floor((h - 2) / (sz * 1.12)));
      if (lines.length > maxL) { lines = lines.slice(0, maxL); let lastL = lines[maxL - 1] + "…"; while (lastL.length > 1 && textWidth(lastL, sz, bold) > room) lastL = lastL.slice(0, -2) + "…"; lines[maxL - 1] = lastL; }
      const lh = sz * 1.12, top = y + (h - lh * lines.length) / 2;
      lines.forEach((ln, i) => this.text(ln, x, top + i * lh, w, lh, { size: sz, bold, pad: 2 * PX }));
    },
    // หัวตาราง: ตัดคำเป็นหลายบรรทัด (white-space: normal)
    wrap(s, x, y, w, h, { size = 9.4, bold = false } = {}) {
      const room = w - 4 * PX; const lines = []; let cur = "";
      for (const word of String(s).split(/\s+/).filter(Boolean)) { const nx = cur ? cur + " " + word : word; if (cur && textWidth(nx, size, bold) > room) { lines.push(cur); cur = word; } else cur = nx; }
      if (cur) lines.push(cur);
      const lh = size * 1.15, top = y + (h - lh * lines.length) / 2;
      lines.forEach((ln, i) => this.text(ln, x, top + i * lh, w, lh, { size, bold, pad: 2 * PX }));
    },
  };
}
const span = (c0, n) => ({ x: ML + COLS[c0].x, w: COLS.slice(c0, c0 + n).reduce((a, c) => a + c.w, 0) });

function drawBox(p) {
  const L = !!p.loose; const ft = p.foot || packFoot(null, p.wt);
  // ★ 2026-12-08 กล่อง loose: คอลัมน์ตามไฟล์จริงของกล่อง (p.cols) · กว้างตามชนิดช่อง · หัวตารางพื้นเหลืองเหมือนไฟล์จริง
  const lcols = L ? p.cols || LOOSE_COLS : null;
  const lx = L ? (() => { const ws = lcols.map((c) => colWeight(c.k)); const sw = ws.reduce((a, b) => a + b, 0); let x = ML; return ws.map((w) => { const o = { x, w: (w / sw) * CW }; x += o.w; return o; }); })() : null;
  const cfmt = (c, v) => (v == null || v === "" ? "" : typeof v === "number" ? (DEC2.has(c.k) ? f2(v) : fv(v)) : String(v));
  const H1 = 15 * MM, HR = 9 * MM, TH = 15 * MM, TOT = 10.5 * MM, FOOT = 3 * 14 * MM;
  const avail = PH - 2 * MT - (H1 + 3 * HR) - TH;
  const rows = p.rows || []; const nAll = Math.max(MIN_ROWS, rows.length);
  // แถวต่อหน้า: สูง 9.3 มม. → เตี้ยลงได้ถึง 5.5 มม. · ยังไม่พอ = หลายหน้า
  let rh = Math.min(9.3 * MM, (avail - TOT - FOOT) / nAll); const minH = 5.5 * MM;
  const chunks = [];
  if (rh >= minH) chunks.push([0, nAll]);
  else { rh = minH; const per = Math.floor((avail - TOT - FOOT) / rh), perMid = Math.floor(avail / rh); let i = 0;
    while (nAll - i > per) { chunks.push([i, i + perMid]); i += perMid; } chunks.push([i, nAll]); }
  return chunks.map(([a, b], ci) => {
    const c = Canvas(); c.out.push("0.75 w"); let y = MT; const last = ci === chunks.length - 1;
    const hdr = (k, v, h, bold = true) => { const l = span(0, 7), r = span(7, 3); c.rect(l.x, y, l.w, h); c.rect(r.x, y, r.w, h);
      c.text(k, l.x, y, l.w, h, { size: 17 * PX, bold, align: "left", pad: 6 * PX }); c.text(v, r.x, y, r.w, h, { size: 17 * PX, bold: true }); y += h; };
    if (L) {
      hdr("BOX NO.", p.bunk, H1); hdr("LOCATION:", p.elev, HR); hdr("LEVEL", p.level, HR);
      const s1 = span(0, 2), s2 = span(2, 5), s3 = span(7, 3);
      [s1, s2, s3].forEach((s) => c.rect(s.x, y, s.w, HR));
      c.text("PROJECT NO.", s1.x, y, s1.w, HR, { size: 17 * PX, bold: true, align: "left", pad: 6 * PX });
      // ★ 2026-12-08 จำลอง Release ครบวงจร: ชื่องาน / ชื่อโปรเจคยาว (เช่น "Barrington Plaza Building B") เดิมย่อแล้วยังโดนตัดท้ายเงียบ ๆ → ขึ้น 2 บรรทัดในช่องก่อน แล้วค่อยย่อ
      c.fit(p.title, s2.x, y, s2.w, HR, { size: 17 * PX, minSize: 7, bold: true }); c.fit(p.project, s3.x, y, s3.w, HR, { size: 17 * PX, minSize: 7, bold: true }); y += HR;
    } else {
      hdr("BUNK NO.", p.bunk, H1); hdr("ELEVATION", p.elev, HR); hdr("LEVEL", p.level, HR);
      const l = span(0, 7), r = span(7, 3); c.rect(l.x, y, l.w, HR); c.rect(r.x, y, r.w, HR);
      c.text("PROJECT.", l.x, y, l.w, HR, { size: 17 * PX, bold: true, align: "left", pad: 6 * PX }); c.fit(p.project, r.x, y, r.w, HR, { size: 17 * PX, minSize: 7, bold: true }); y += HR;
    }
    // หัวตาราง (พื้นเทา)
    let col = 0;
    if (L) lcols.forEach((h, j) => { const s = lx[j]; c.rect(s.x, y, s.w, TH, "1 1 0.6 rg"); c.wrap(h.h, s.x, y, s.w, TH, { size: 12.5 * PX }); });
    else for (const t of HEAD) { const s = span(col, 1); c.rect(s.x, y, s.w, TH, "0.851"); c.wrap(t, s.x, y, s.w, TH, { size: 12.5 * PX }); col += 1; }
    y += TH;
    // แถวรายการ
    const fs = Math.min(15 * PX, rh * 0.62), fsd = Math.min(13 * PX, rh * 0.6);
    for (let k = a; k < b; k++) {
      const x = rows[k];
      if (L) { lcols.forEach((h, j) => { const s = lx[j]; const v = x ? cfmt(h, x.cells[j]) : ""; c.rect(s.x, y, s.w, rh);
        if (h.k === "desc" || h.k === "x") c.fit(v, s.x, y, s.w, rh, { size: fsd, minSize: Math.min(7, fsd) }); else c.text(v, s.x, y, s.w, rh, { size: fs }); }); y += rh; continue; }
      const cells = (x ? [x.no, x.unit, x.pos, x.addr, [x.desc, 1, "d"], fv(x.w), fv(x.h), x.sqm != null ? f2(x.sqm) : "", fv(x.qty), x.wt != null ? f2(x.wt) : ""] : Array(10).fill("")).map((v) => (Array.isArray(v) ? v : [v, 1]));
      col = 0;
      for (const [v, n, d] of cells) { const s = span(col, n); c.rect(s.x, y, s.w, rh); if (d) c.fit(v, s.x, y, s.w, rh, { size: fsd, minSize: Math.min(7, fsd) }); else c.text(v, s.x, y, s.w, rh, { size: fs }); col += n; }
      y += rh;
    }
    if (last) {
      // TOTAL
      if (L) { const t0 = lcols.findIndex((h) => h.k === "qty" || h.k === "wt"); const pre = t0 < 0 ? lcols.length : t0;
        const box = (x0, x1, v) => { c.rect(x0, y, x1 - x0, TOT); c.text(v, x0, y, x1 - x0, TOT, { size: 16 * PX }); };
        if (pre > 1) { box(lx[0].x, lx[1].x, ""); box(lx[1].x, lx[pre - 1].x + lx[pre - 1].w, "TOTAL"); } else if (pre === 1) box(lx[0].x, lx[0].x + lx[0].w, "TOTAL");
        lcols.slice(pre).forEach((h, j) => { const s = lx[pre + j]; box(s.x, s.x + s.w, h.k === "qty" ? fv(p.qty) : h.k === "wt" && p.wt ? f2(p.wt) : ""); });
      } else { const tc = [["", 1], ["TOTAL", 6], [f2(p.sqm), 1], [fv(p.qty), 1], [p.wt ? f2(p.wt) : "", 1]];
        col = 0; for (const [v, n] of tc) { const s = span(col, n); c.rect(s.x, y, s.w, TOT); c.text(v, s.x, y, s.w, TOT, { size: 16 * PX }); col += n; } }
      y += TOT;
      // Total Kg. / Lbs (N.W.) · (G.W.) · Bunk Size — grid 22% 18% 9% 18% 9% 14% (ช่องว่าง 6px)
      const gap = 6 * PX; const grid = (pcts) => { let x = ML; return pcts.map((pc) => { const g = { x, w: (CW * pc) / 100 }; x += g.w + gap; return g; }); };   // คอลัมน์ % ของความกว้าง + ช่องว่าง 6px (เหมือน CSS grid เดิม)
      const g6 = grid([22, 18, 9, 18, 9, 14]); const fz = 16 * PX;
      const wl = (vals, cols, wide) => { y += 7 * MM; const h = 7 * MM;
        vals.forEach(([v, kind], i) => { const g = cols[i]; if (kind === "b") { c.line(g.x, y + h, g.x + g.w, y + h); c.text(v, g.x, y, g.w, h, { size: fz }); }
          else c.text(v, g.x, y, g.w, h, { size: fz, align: i === 0 ? (wide ? "right" : "center") : "left", pad: 0 }); });
        y += h; };
      wl([["Total"], [ft.nw ? f2(ft.nw[0]) : "", "b"], ["Kg."], [ft.nw ? f2(ft.nw[1]) : "", "b"], ["Lbs"], ["(N.W.)"]], g6);
      wl([["Total"], [ft.gw ? f2(ft.gw[0]) : "", "b"], ["Kg."], [ft.gw ? f2(ft.gw[1]) : "", "b"], ["Lbs"], ["(G.W.)"]], g6);
      wl([[L ? "Box Size" : "Bunk Size"], [ft.size || "", "b"]], grid([22, 36]), true);
    } else c.text(`${p.bunk} — continued on next page`, ML, y, CW, 6 * MM, { size: 9, align: "right", pad: 0 });
    return c.out.join("\n");
  });
}

// pages = packingListPages(...) → Uint8Array ของไฟล์ PDF · deflate (ถ้าให้มา) = ฟังก์ชันบีบอัด Uint8Array → Uint8Array (zlib) ใช้ตอนอยู่ในเบราว์เซอร์
export async function packingListPdf(pages, { title = "Packing List", deflate = null } = {}) {
  const streams = (pages || []).flatMap(drawBox);
  const enc = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
  const parts = []; const offs = []; let len = 0;
  const push = (u) => { parts.push(u); len += u.length; };
  const obj = (id, body) => { offs[id] = len; push(enc(`${id} 0 obj\n`)); for (const b of [].concat(body)) push(typeof b === "string" ? enc(b) : b); push(enc("\nendobj\n")); };
  push(enc("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"));
  const nP = streams.length; const pageId = (i) => 6 + i * 2, contId = (i) => 7 + i * 2;
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${nP} /Kids [${streams.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`);
  obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  obj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  obj(5, `<< /Title ${pdfStr(title)} /Producer (Artclad Production) >>`);
  for (let i = 0; i < nP; i++) {
    obj(pageId(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contId(i)} 0 R >>`);
    let data = enc(streams[i]); let filt = "";
    if (deflate) { try { data = await deflate(data); filt = " /Filter /FlateDecode"; } catch { data = enc(streams[i]); filt = ""; } }
    obj(contId(i), [`<< /Length ${data.length}${filt} >>\nstream\n`, data, "\nendstream"]);
  }
  const nObj = 6 + nP * 2; const xref = len;
  let x = `xref\n0 ${nObj}\n0000000000 65535 f \n`;
  for (let id = 1; id < nObj; id++) x += `${String(offs[id]).padStart(10, "0")} 00000 n \n`;
  push(enc(x + `trailer\n<< /Size ${nObj} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  const out = new Uint8Array(len); let o = 0; for (const u of parts) { out.set(u, o); o += u.length; }
  return out;
}

// บีบอัดด้วย CompressionStream("deflate") ของเบราว์เซอร์ (= zlib · ใช้กับ /FlateDecode ได้) · ไม่มี = ไม่บีบ
export async function browserDeflate(u8) {
  if (typeof CompressionStream === "undefined") throw new Error("no CompressionStream");
  const cs = new CompressionStream("deflate"); const w = cs.writable.getWriter(); w.write(u8); w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}
