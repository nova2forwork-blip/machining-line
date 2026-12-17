// ─── QR / Part label printing engine ──────────────────────────────────────
// Renders "PART LABEL" at true physical size (mm) using @page + CSS mm units,
// so the print matches the stated size exactly regardless of printer DPI.
// Layout ตามสเปก: ป้าย 76 × 12 มม., QR 10 มม. ทางซ้าย, ข้อความ Arial (2/3 มม.)
//   [QR] | PROJECT NUMBER      MDF NO. -
//        | PROJECT NAME        REL NO. P-001 (L01-L04)
//        | PART NUMBER (ใหญ่)              1 OF 100

import { qrSvgString } from "./qrSvgString.js";

export const LABEL_PRESETS = [
  { value: "76x12", label: "7.6 × 1.2 ซม. (Part Label)", w: 76, h: 12 },
  { value: "60x10", label: "6 × 1 ซม.", w: 60, h: 10 },
  { value: "90x15", label: "9 × 1.5 ซม.", w: 90, h: 15 },
  { value: "90x30", label: "9 × 3 ซม. (ป้ายแผง)", w: 90, h: 30 },   // ★ 2026-11-19 ป้ายแผงแบบของเราเอง: QR + ชื่อแผง · ADDR · โปรเจค
  { value: "90x40", label: "9 × 4 ซม. (ป้ายบั้ง)", w: 90, h: 40 },   // ★ 2026-12-07 ป้ายบั้ง แบบ C: QR ใหญ่ · เลขบั้ง · ที่อยู่แผง A B C D · โปรเจค ชั้น ด้าน
  { value: "custom", label: "กำหนดเอง (มม.)", w: null, h: null },
];

// ★ 2026-12-07 ผู้ใช้ "แบบ C ออกแบบตำแหน่งใหม่ ให้เห็นชัด สแกนง่าย 9*4" — ข้อมูลป้ายบั้งจาก part_master ของบั้ง (kind = package)
//   pkg_manifest = แผงในบั้ง [{ position, address_seq, unit_no, install_seq }] · pkg_meta = { bunk_no, level, elevation }
//   ไม่มี level / elevation ในหัวบั้ง → เดาจากที่อยู่แผง (09-N-254 → L09 · NORTH) · คืน null ถ้าไม่ใช่บั้ง
const ELEV_FULL = { N: "NORTH", S: "SOUTH", E: "EAST", W: "WEST" };
export function bunkLabelInfo(part = {}, proj = {}) {
  if (!part || part.kind !== "package") return null;
  const meta = part.pkg_meta || {};
  const man = Array.isArray(part.pkg_manifest) ? part.pkg_manifest : [];
  const items = man.map((m) => ({ pos: String(m.position || "").trim().toUpperCase(), addr: String(m.address_seq || "").trim().toUpperCase(), unit: String(m.unit_no || "").trim().toUpperCase(), seq: Number(m.install_seq) || 0 }))
    .filter((m) => m.pos || m.addr || m.unit)
    .sort((a, b) => a.pos.localeCompare(b.pos, "en", { numeric: true }) || a.seq - b.seq || a.addr.localeCompare(b.addr, "en", { numeric: true }));
  const uniq = (xs) => [...new Set(xs.filter(Boolean))];
  const fromAddr = items.map((m) => /^(\d{1,3})-([NSEW])-/i.exec(m.addr)).filter(Boolean);
  const level = String(meta.level || "").trim() || uniq(fromAddr.map((x) => "L" + x[1].padStart(2, "0"))).join(" / ");
  const elev = String(meta.elevation || "").trim() || uniq(fromAddr.map((x) => ELEV_FULL[x[2].toUpperCase()])).join(" / ");
  return { no: String(meta.bunk_no || part.part_no || "").trim(), items, level, elev, count: items.length, projCode: proj.code || "", projName: proj.name || "" };
}

// ป้ายเกินที่การ์ดบนจอมี: แบ่งให้ worker หลายตัวเข้ารหัส QR พร้อมกัน · worker ล้ม / ใช้ไม่ได้ = ทำต่อในเธรดหลักทีละก้อน (เว้นจังหวะให้จอยังขยับ)
export async function qrSvgMap(units, { chunk = 400, maxWorkers = 8 } = {}) {
  const items = units.map((u) => [`pq-${u.id}`, u.qr_code]);
  const out = new Array(items.length);
  const starts = [];
  for (let i = 0; i < items.length; i += chunk) starts.push(i);
  let next = 0;
  const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
  const nW = typeof Worker === "undefined" ? 0 : Math.max(1, Math.min(maxWorkers, cores - 1, starts.length));
  const runWorker = () => new Promise((resolve) => {
    let w;
    try { w = new Worker(new URL("./qrSvg.worker.js", import.meta.url), { type: "module" }); } catch { resolve(); return; }
    const done = () => { w.terminate(); resolve(); };
    const send = () => { if (next >= starts.length) { done(); return; } const s = starts[next++]; w.postMessage({ job: s, items: items.slice(s, s + chunk) }); };
    w.onmessage = (e) => { const { job, svgs } = e.data; for (let i = 0; i < svgs.length; i++) out[job + i] = svgs[i]; send(); };
    w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); done(); };
    w.onmessageerror = done;
    send();
  });
  await Promise.all(Array.from({ length: nW }, runWorker));
  for (let s = 0; s < items.length; s += chunk) {
    let miss = false;
    for (let i = s; i < Math.min(s + chunk, items.length); i++) if (out[i] === undefined) { out[i] = qrSvgString(items[i][0], items[i][1]); miss = true; }
    if (miss) await new Promise((r) => setTimeout(r, 0));
  }
  return new Map(units.map((u, i) => [u.id, out[i]]));
}

// Collect the outerHTML of hidden, pre-rendered <QRCodeSVG id="pq-{id}">
// elements so the print document doesn't need React at all.
function collectQrSvg(unitId) {
  const el = document.getElementById(`pq-${unitId}`);
  return el ? el.outerHTML : "";
}

// ★ 2026-10-12: แยกสร้าง HTML ออกมา (ใช้ทั้งพิมพ์จริง + ทำภาพตัวอย่าง) · getSvg(u) = SVG ของ QR
export function buildLabelsHtml(units, opts = {}, getSvg = (u) => collectQrSvg(u.id)) {
  const {
    widthMm = 76,
    heightMm = 12,
    mode = "sheet", // "sheet" (A4 grid) | "roll" (one label per page — thermal printers)
    title = "Part Labels",
    showCode = false,   // ★ 2026-11-11 พิมพ์รหัส QR (ตัวอักษร) เป็นแถบเล็กใต้ป้าย — เดิมตัวเลือก "แสดงรหัสใต้ QR" มีผลแค่บนจอ
  } = opts;
  // มีแถบรหัส: เนื้อป้ายเดิมย่อเหลือ 84% ของความสูง (สัดส่วนเดิมทุกอย่าง) · อีก 16% ล่าง = บรรทัดรหัส · ขนาดป้ายรวมเท่าเดิม
  const fullH = heightMm;
  const codeH = showCode ? fullH * 0.16 : 0;
  const bodyH = fullH - codeH;

  // ขนาดสัมพัทธ์กับความสูงป้าย เพื่อให้ย่อ/ขยายป้ายแล้วสัดส่วนคงเดิม
  // ★ 2026-11-18 sim-test SIM4: ป้ายเกือบจัตุรัส (เช่น กำหนดเอง 20 × 20 มม.) — QR เต็มความสูง = กว้างกว่าที่ว่างในป้าย (หักขอบซ้าย-ขวา 1.4 มม.) → ถูกตัดขอบ สแกนไม่ออก
  //   ป้ายที่ไม่เหลือที่ให้ข้อความ (เหลือน้อยกว่า 8 มม.) = ป้าย "QR อย่างเดียว": QR ย่อให้พอดี เว้นขอบขาวรอบ 5% และอยู่กลางป้าย · ป้ายยาวตามปกติไม่เปลี่ยน
  const innerW = widthMm - 2.8;
  const qrOnly = innerW - bodyH < 8;
  const qrMm = (qrOnly ? Math.max(1, Math.min(bodyH, innerW) * 0.9) : bodyH).toFixed(2);
  const fSmall = (bodyH * 0.17).toFixed(2);
  const fProj = (bodyH * 0.17 * 1.3).toFixed(2);   // ★ 2026-10-12: เลขโปรเจค / ชื่อโปรเจค ใหญ่ขึ้น 30% (มีที่ว่างเหลือ)
  // ★ 2026-10-12: Part No. ใหญ่ขึ้น + ฐานตัวอักษรชิดขอบล่างของ QR (เดิม 0.27 × สูง ลอยกลาง)
  //   สคริปต์ย่อทีละนิดถ้าเบอร์ยาวจนล้นช่อง (ไม่ตัด "…")
  const fBig = (bodyH * 0.27 * 1.66).toFixed(2);   // ★ 2026-10-12: Part No. ใหญ่ขึ้น 66% จากเดิม (0.27 × สูง)
  // ★ 2026-10-12: ฝั่งขวา (MDF / REL / 1 OF 6) ย่อลง 15% → Part No. ได้ที่กว้างขึ้น
  const fMed = (bodyH * 0.23 * 0.85).toFixed(2);   // MDF NO. / REL NO.
  const fQty = fMed;
  const rowMm = (Math.max(Number(fMed), Number(fProj)) * 1.2).toFixed(2);     // ★ ระยะบรรทัดของ 2 แถวบน (ซ้าย/ขวาเท่ากัน → ตรงระดับกัน)                                   // 1 OF 6 — ★ ขนาดเท่า MDF NO. (เดิมเล็กไป มองไม่เห็น)

  // ★ 2026-11-19 ผู้ใช้: "ออกแบบ QR code ของเราเอง มี ชื่อแผง address ชื่อและรหัสโปรเจค" — ป้ายแผงแบบบล็อก (QR ซ้าย · ข้อความเรียง 4 บรรทัดทางขวา)
  //   ใช้เมื่อเป็นป้ายแผงรายใบ (รู้ที่อยู่ของแผงใบนั้น) และป้ายสูงพอ (≥ 20 มม.) และกว้างพอให้ข้อความ (เหลือ ≥ 25 มม. ข้าง QR) · ป้ายเตี้ย (7.6 × 1.2) ยังใช้แบบแถวเดียวเดิม
  //     บรรทัด 1 ชื่อแผง (ตัวใหญ่หนา)   2 ADDR: ที่อยู่   3 รหัสโปรเจค   4 ชื่อโปรเจค (ยาว = ย่อตัวอักษรให้พอดี)
  //     ★ ผู้ใช้ 2026-11-19: "เอาพวกนี้ออก ทั้งแผงกับกระจก" → ไม่มีบรรทัดเลขล็อต · ลำดับ · MDF แล้ว (เปิด "แสดงรหัสใต้ QR" = มีบรรทัดรหัส QR แทน)
  const blockOk = heightMm >= 20 && innerW - heightMm >= 25;
  const pbQr = (heightMm * 0.84).toFixed(2);
  // ★ 2026-11-19 ผู้ใช้: "ออกแบบให้สวยงามด้วย · ป้ายกระจก ADDR เอาออก"
  //   โครงเดียวกันทั้งป้ายแผงและป้ายกระจก (พิมพ์ขาว-ดำ): QR ซ้าย │ เส้นตั้ง │ ข้อความ 3 ชั้น คั่นด้วยเส้นบาง
  //     ชั้น 1  หัวเล็ก (PANEL / GLASS) + ชื่อตัวใหญ่หนา
  //     ชั้น 2  หัวเล็ก (ADDRESS / PANEL) + ค่า
  //     ชั้น 3  รหัสโปรเจคในแถบดำตัวขาว + ชื่อโปรเจค (ยาว = ย่อตัวอักษรให้พอดี)
  //   เปิด "แสดงรหัสใต้ QR" = มีบรรทัดรหัส QR เล็ก ๆ ต่อท้าย (ใช้แยกใบด้วยตา)
  // ★ 2026-11-19 (รอบ 2) ผู้ใช้: "เอา panel glass ออก และทำให้ชื่อโปรเจคไม่โดนตัด ให้เห็นเต็ม"
  //   → ไม่มีหัวเล็ก PANEL / GLASS แล้ว (ป้ายแผงยังมีหัว ADDRESS บอกว่าบรรทัดนั้นคือที่อยู่) · ชื่อโปรเจคต่อจากแถบรหัส ยาวก็ขึ้นบรรทัดใหม่ได้ ไม่ตัดด้วย …
  // mid = แถวกลางของป้ายซับ (MDF / REL + 1 OF N ในแถวเดียว) แทนหัว ADDRESS + ค่า · ไม่ส่ง mid = แผง / กระจก ได้ HTML เดิมทุกตัวอักษร
  const blockLabel = (u, L, svg, { name, cap2, value, of = "", mid = null }) => `<div class="lbl pb">
      <div class="qr pbq">${svg}</div>
      <div class="pinfo">
        <div class="p1">${escapeHtml(name || "")}</div>
        <div class="rule"></div>${mid != null ? `
        <div class="sr"><div class="pv">${mid}</div>${of ? `<span class="pof">${escapeHtml(of)}</span>` : ""}</div>` : `${cap2 ? `
        <div class="cap">${cap2}${of ? `<span class="pof">${escapeHtml(of)}</span>` : ""}</div>` : ""}
        <div class="pv">${escapeHtml(value || "-")}</div>`}
        <div class="rule"></div>
        <div class="pj">${L.projCode ? `<span class="chip">${escapeHtml(L.projCode)}</span>` : ""}<span class="pjn">${escapeHtml(L.projName || "")}</span></div>${showCode ? `
        <div class="pcode">${escapeHtml(u.qr_code || "")}</div>` : ""}
      </div>
    </div>`;
  // ★ 2026-12-07 ป้ายบั้ง (แบบ C · 9 × 4 ซม.): QR ใหญ่เกือบเต็มความสูง (สแกนง่าย มีขอบขาวรอบ) │ เลขบั้งตัวใหญ่สุด
  //   ใต้เลขบั้ง = ช่องตำแหน่ง A B C D (ตัวอักษรในกล่องดำ + ที่อยู่แผง) · ล่างสุด = แถบรหัสโปรเจค + ชั้น · ด้าน · จำนวนแผง
  const bunkOk = heightMm >= 25 && innerW - heightMm >= 30;
  const bunkBlock = (u, B, svg) => {
    const cells = B.items.slice(0, 8).map((m) => `<div class="bkc"><span class="bkp">${escapeHtml(m.pos || "·")}</span><span class="bka">${escapeHtml(m.addr || m.unit || "")}</span></div>`).join("");
    const more = B.items.length > 8 ? `<div class="bkc bkmore">+${B.items.length - 8}</div>` : "";
    const facts = [B.level, B.elev, B.count ? `${B.count} PCS` : ""].filter(Boolean).join(" · ");
    return `<div class="lbl bk">
      <div class="qr bkq">${svg}</div>
      <div class="bkinfo">
        <div class="bkno">${escapeHtml(B.no)}</div>
        ${cells ? `<div class="bkgrid g4${B.items.length <= 4 ? " few" : ""}">${cells}${more}</div>` : ""}
        <div class="bkft">${B.projCode ? `<span class="chip">${escapeHtml(B.projCode)}</span>` : ""}<span class="bkf">${escapeHtml(facts)}</span></div>${showCode ? `
        <div class="pcode">${escapeHtml(u.qr_code || "")}</div>` : ""}
      </div>
    </div>`;
  };
  const panelBlock = (u, L, svg) => blockLabel(u, L, svg, { name: L.partNo, cap2: "ADDRESS", value: L.addr, of: L.qtyText || "" });   // ★ 2026-12-10 SIM6: แผงไม่มีที่อยู่ 2 ใบหน้าตาเหมือนกัน → มี 1 OF N
  const glassBlock = (u, L, svg) => blockLabel(u, L, svg, { name: L.partNo, cap2: "", value: L.panelNo });
  // ค่าว่าง / "-" ไม่แสดงหัวของมัน และไม่มีจุดคั่นค้าง · เทส: test_69_sub_label
  const subMid = (L) => [["MDF NO.", L.mdf], ["REL NO.", L.relNo]]
    .map(([k, v]) => [k, String(v ?? "").trim()]).filter(([, v]) => v && v !== "-")
    .map(([k, v]) => `<span class="k">${k}</span> ${escapeHtml(v)}`).join('<span class="sep">·</span>');
  const subBlock = (u, L, svg) => blockLabel(u, L, svg, { name: L.partNo, mid: subMid(L), of: L.qtyText || "" });
  const labelCells = units.map((u) => {
    const svg = getSvg(u);
    const L = u._label || {};
    if (L.bunk && bunkOk) return bunkBlock(u, L.bunk, svg);
    if (L.panelNo && blockOk) return glassBlock(u, L, svg);
    if ((L.addr || L.panel) && !L.panelNo && blockOk) return panelBlock(u, L, svg);
    if (L.sub && blockOk) return subBlock(u, L, svg);
    return `<div class="lbl${showCode ? " wc" : ""}${qrOnly ? " qo" : ""}">${showCode ? '<div class="lrow">' : ""}
      <div class="qr">${svg}</div>
      <div class="body">
        <div class="col left">
          <div class="c num">${escapeHtml(L.projectNumber || "")}</div>
          <div class="c name">${escapeHtml(L.projectName || "")}</div>
          <div class="c part">${escapeHtml(L.partNo || "")}</div>
        </div>
        <div class="vline"></div>
        <div class="col right">
          <div class="kv">${L.panelNo
            /* ★ 2026-11-19 ป้ายกระจก: แบบแผง แทน MDF (ผู้ใช้: "ป้ายกระจก ADDR เอาออก" — ที่อยู่ยังผูกอยู่ใน QR ใช้ตรวจตอนสแกน) */
            ? `
            <span class="k">PANEL</span><span class="v">${escapeHtml(L.panelNo)}</span>
            <span class="k">REL NO.</span><span class="v">${escapeHtml(L.relNo || "-")}</span>`
            : L.addr
            /* ★ 2026-11-19 ป้ายแผง (รายใบ): ที่อยู่ของแผงใบนี้ แทนบรรทัด MDF (MDF ย้ายไปต่อท้ายรหัสโปรเจค) */
            ? `
            <span class="k">ADDR.</span><span class="v">${escapeHtml(L.addr)}</span>
            <span class="k">REL NO.</span><span class="v">${escapeHtml(L.relNo || "-")}</span>`
            : `
            <span class="k">MDF NO.</span><span class="v">${escapeHtml(L.mdfNo || "-")}</span>
            <span class="k">REL NO.</span><span class="v">${escapeHtml(L.relNo || "-")}</span>`}
          </div>
          <div class="c qty">${escapeHtml(L.qtyText || "")}</div>
        </div>
      </div>${showCode ? `</div><div class="lcode">${escapeHtml(u.qr_code || "")}</div>` : ""}
    </div>`;
  }).join("");

  const labelCss = `
    .lbl {
      width: ${widthMm}mm; height: ${heightMm}mm;
      display: flex; align-items: center; gap: 1.5mm;
      padding: 0 1.4mm; box-sizing: border-box; overflow: hidden;
      font-family: Arial, 'Helvetica Neue', sans-serif; color: #000;
      page-break-inside: avoid;
    }
    .lbl.wc { flex-direction: column; align-items: stretch; gap: 0; }
    .lbl.wc .lrow { display: flex; align-items: center; gap: 1.5mm; height: ${bodyH.toFixed(2)}mm; min-height: 0; }
    .lcode { height: ${codeH.toFixed(2)}mm; line-height: ${codeH.toFixed(2)}mm; font-size: ${(codeH * 0.78).toFixed(2)}mm; font-family: 'Courier New', ui-monospace, monospace; font-weight: 700;
             letter-spacing: .02em; white-space: nowrap; overflow: hidden; color: #000; }
    .qr { width: ${qrMm}mm; height: ${qrMm}mm; flex-shrink: 0; }
    /* ป้ายแผง / ป้ายกระจก แบบบล็อก */
    .lbl.pb { gap: ${(heightMm * 0.07).toFixed(2)}mm; padding: 0 ${(heightMm * 0.07).toFixed(2)}mm; }
    .lbl.pb .qr.pbq { width: ${pbQr}mm; height: ${pbQr}mm; }
    .pinfo { flex: 1; min-width: 0; align-self: stretch; margin: ${(heightMm * 0.06).toFixed(2)}mm 0; padding-left: ${(heightMm * 0.07).toFixed(2)}mm; border-left: 0.3mm solid #000;
             display: flex; flex-direction: column; justify-content: center; color: #000; }
    .pinfo > div { white-space: nowrap; overflow: hidden; }
    .pinfo .cap { font-size: ${(heightMm * 0.062).toFixed(2)}mm; font-weight: 700; letter-spacing: .16em; line-height: 1.15; }
    .pinfo .p1 { font-size: ${(heightMm * 0.24).toFixed(2)}mm; font-weight: 800; letter-spacing: .01em; line-height: 1.02; }
    .pinfo .pv { font-size: ${(heightMm * 0.165).toFixed(2)}mm; font-weight: 700; line-height: 1.05; }
    .pinfo .rule { height: 0; border-top: 0.2mm solid #000; margin: ${(heightMm * 0.03).toFixed(2)}mm 0 ${(heightMm * 0.025).toFixed(2)}mm; flex-shrink: 0; }
    .pinfo .pj { white-space: normal; overflow: visible; line-height: 1.1; font-size: ${(heightMm * 0.1).toFixed(2)}mm; }   /* รหัส + ชื่อโปรเจค ใช้ขนาดเดียวกัน (em) → ย่อพร้อมกันได้ */
    .pinfo .chip { display: inline-block; vertical-align: baseline; background: #000; color: #fff; font-size: 1em; font-weight: 800; letter-spacing: .02em; line-height: 1;
                   padding: 0.2em 0.4em; border-radius: 0.25em; white-space: nowrap; }
    .pinfo .cap { display: flex; align-items: baseline; }
    .pinfo .pof { margin-left: auto; font-size: 2em; font-weight: 800; letter-spacing: 0; }   /* 1 OF N ชิดขวาบรรทัด ADDRESS */
    /* แถวกลางป้ายซับ: 1 OF N ไม่ย่อ ไม่ถูกเบียด · MDF / REL ยาว = ตัวย่ออักษร (fitParts จับ .pinfo .pv) ย่อเฉพาะฝั่งซ้าย */
    .pinfo .sr { display: flex; align-items: baseline; gap: ${(heightMm * 0.09).toFixed(2)}mm; }
    .pinfo .sr .pv { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; font-size: ${(heightMm * 0.14).toFixed(2)}mm; }
    .pinfo .sr .k { font-size: 0.6em; font-weight: 700; letter-spacing: .08em; }
    .pinfo .sr .sep { margin: 0 0.4em; font-weight: 400; }
    .pinfo .sr .pof { flex-shrink: 0; margin-left: 0; font-size: ${(heightMm * 0.124).toFixed(2)}mm; }
    .pinfo .pjn { display: block; margin-top: 0.18em; font-size: 1em; font-weight: 600; line-height: 1.15; overflow-wrap: anywhere; }   /* ★ ผู้ใช้: "ย้ายลงไปบรรทัดล่างก็ได้" — ชื่อโปรเจคอยู่บรรทัดของตัวเองใต้แถบรหัส (ยาว = ขึ้นบรรทัดต่อ / ย่อ ไม่ตัด) */
    .pinfo .pcode { font-size: ${(heightMm * 0.07).toFixed(2)}mm; font-family: 'Courier New', ui-monospace, monospace; font-weight: 700; margin-top: ${(heightMm * 0.02).toFixed(2)}mm; }
    /* ป้ายบั้ง (แบบ C) */
    .lbl.bk { gap: ${(heightMm * 0.05).toFixed(2)}mm; padding: 0 ${(heightMm * 0.05).toFixed(2)}mm; }
    .lbl.bk .qr.bkq { width: ${(heightMm * 0.85).toFixed(2)}mm; height: ${(heightMm * 0.85).toFixed(2)}mm; }
    .bkinfo { flex: 1; min-width: 0; align-self: stretch; margin: ${(heightMm * 0.05).toFixed(2)}mm 0; padding-left: ${(heightMm * 0.06).toFixed(2)}mm; border-left: 0.4mm solid #000;
              display: flex; flex-direction: column; justify-content: space-between; color: #000; }
    .bkno { font-size: ${(heightMm * 0.2).toFixed(2)}mm; font-weight: 800; line-height: 1; letter-spacing: .01em; white-space: nowrap; overflow: hidden; padding-bottom: ${(heightMm * 0.03).toFixed(2)}mm; border-bottom: 0.4mm solid #000; }
    .bkgrid { display: grid; grid-template-columns: 1fr; row-gap: ${(heightMm * 0.018).toFixed(2)}mm; font-size: ${(heightMm * 0.095).toFixed(2)}mm; }   /* (เดิม ≤ 4 แผงเรียงลง 1 คอลัมน์) */
    .bkgrid.g4 { grid-template-columns: 1fr 1fr; column-gap: ${(heightMm * 0.04).toFixed(2)}mm; font-size: ${(heightMm * 0.075).toFixed(2)}mm; }   /* ★ 2026-12-07 ผู้ใช้ "เอาแบบนี้" (ภาพบั้ง 6 แผง) → 2 คอลัมน์ทุกบั้ง: A B / C D / E F */
    /* ★ 2026-12-10 ผู้ใช้ "ช่องว่างเยอะเกิน" (บั้ง 4 แผง) → ตารางที่อยู่ขยายเต็มช่องกลาง · ≤ 4 แผง ตัวใหญ่ขึ้น */
    .bkgrid { flex: 1; align-content: space-evenly; margin: ${(heightMm * 0.02).toFixed(2)}mm 0; }
    .bkgrid.g4.few { font-size: ${(heightMm * 0.12).toFixed(2)}mm; }
    .bkc { display: flex; align-items: center; gap: 0.35em; white-space: nowrap; overflow: hidden; min-width: 0; line-height: 1.15; }
    .bkp { display: inline-block; min-width: 1.25em; text-align: center; background: #000; color: #fff; font-weight: 800; line-height: 1.2; border-radius: 0.15em; }
    .bka { font-weight: 700; }   /* ไม่ซ่อนล้นที่ตัวเอง → ตัวย่ออักษร (fitParts) วัดได้จาก .bkc */
    .bkmore { font-weight: 700; }
    .bkft { display: flex; align-items: center; gap: 0.4em; white-space: nowrap; overflow: hidden; font-size: ${(heightMm * 0.09).toFixed(2)}mm; padding-top: ${(heightMm * 0.025).toFixed(2)}mm; border-top: 0.2mm solid #000; }
    .bkft .chip { background: #000; color: #fff; font-weight: 800; line-height: 1; padding: 0.2em 0.4em; border-radius: 0.25em; }
    .bkf { font-weight: 700; }
    .bkinfo .pcode { font-size: ${(heightMm * 0.06).toFixed(2)}mm; font-family: 'Courier New', ui-monospace, monospace; font-weight: 700; }
    .lbl.qo, .lbl.qo .lrow { justify-content: center; gap: 0; }
    .lbl.qo .body { display: none; }
    .qr svg { width: 100%; height: 100%; display: block; shape-rendering: crispEdges; }
    /* ห้าม !important ทับ fill ทั้งหมด — เดิมทำให้ "พื้นหลัง QR ดำ" กลายเป็นกล่องดำทึบ
       QRCodeSVG วาดพื้นหลังขาว + โมดูลดำมาให้อยู่แล้ว จึงปล่อยตามค่าเดิม (ดำล้วนคมชัด) */
    .qr svg path[fill="#FFFFFF"], .qr svg rect[fill="#FFFFFF"] { fill: #fff; }
    .body {
      flex: 1; height: 100%; display: flex;
      gap: 1.2mm; align-items: center; min-width: 0;
    }
    /* ★ 2026-10-12: จัดเป็นตาราง 3 แถวร่วมกันทั้งซ้าย-ขวา (ให้คนงานอ่าน Part No. ได้ไกล + ดูเป็นระเบียบ)
         แถว 1: เลขโปรเจค   ↔ MDF NO.
         แถว 2: ชื่อโปรเจค   ↔ REL NO.        (สองแถวบนใช้ระยะบรรทัดเท่ากัน → อยู่ระดับเดียวกันพอดี)
         แถว 3: Part No.    ↔ 1 OF 6         (ฐานตัวอักษรชิดขอบล่าง QR ทั้งคู่) */
    .body .col { display: flex; flex-direction: column; min-width: 0; gap: 0; align-self: stretch; }
    .body .col.left { flex: 1; }
    .body .col.right { flex-shrink: 0; align-items: stretch; }
    /* เส้นแบ่งกลางระหว่างข้อมูลโปรเจค (ซ้าย) กับ MDF/REL (ขวา) */
    .vline { width: 0.2mm; align-self: stretch; margin: 0.3mm 0; background: #000; flex-shrink: 0; }
    .c { font-size: ${fSmall}mm; line-height: ${rowMm}mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #000; }
    .c.num, .c.name { font-size: ${fProj}mm; }
    .c.num { letter-spacing: .01em; }
    .c.part { font-size: ${fBig}mm; font-weight: 700; letter-spacing: 0; line-height: 1;
              margin-top: auto; margin-bottom: -0.13em; text-overflow: clip; }   /* -0.13em = ฐานตัวอักษรชิดขอบล่าง QR (Arial · เผื่อขอบโค้งของ 0/8) */
    /* MDF / REL: คอลัมน์ชื่อ (M,R) ตรงกัน · คอลัมน์ค่าตรงกัน · ระยะบรรทัดเท่าฝั่งซ้าย */
    .kv { display: grid; grid-template-columns: auto auto; column-gap: 0.8mm; row-gap: 0; align-items: baseline; }
    .kv .k, .kv .v { font-size: ${fMed}mm; line-height: ${rowMm}mm; white-space: nowrap; color: #000; }
    .kv .k { font-weight: 600; }
    .kv .v { font-weight: 700; overflow: hidden; text-overflow: ellipsis; }
    .c.qty { font-size: ${fQty}mm; line-height: 1; margin-top: auto; margin-bottom: -0.13em; padding-top: 0.6mm;
             border-top: 0.2mm solid #000; font-weight: 700; text-align: right; }
  `;

  const sheetCss = `
    @page { size: A4; margin: 8mm; }
    body { margin: 0; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, ${widthMm}mm); gap: 3mm; justify-content: start; }
  `;
  // 1 ป้าย/หน้า · ขนาดป้ายจริง + เผื่อขอบ 1 มม. รอบด้าน (กันกรอบ/มุมมนโดนตัดตอนพิมพ์)
  // ป้ายถัดไปขึ้นหน้าใหม่ · ตั้ง Scale=100% + Margins=None ในกล่องพิมพ์
  const pad = 1;                                  // มม. เผื่อขอบกันโดนตัด
  const pageW = (widthMm + pad * 2).toFixed(2);
  const pageH = (heightMm + pad * 2).toFixed(2);
  const rollCss = `
    @page { size: ${pageW}mm ${pageH}mm; margin: 0; }
    html, body { margin: 0 !important; padding: 0 !important; width: ${pageW}mm; background: #fff; }
    .grid { display: block; margin: 0; padding: 0; width: ${pageW}mm; }
    .lbl {
      width: ${widthMm}mm; height: ${heightMm}mm; margin: ${pad}mm auto;
      page-break-after: always; break-after: page; page-break-inside: avoid;
    }
    .lbl:last-child { page-break-after: auto; break-after: auto; }
  `;

  const html = `<!DOCTYPE html>
<html lang="th"><head><meta charset="UTF-8" />
<title>${escapeHtml(title)}</title>
<style>
  /* บังคับพิมพ์สีให้ตรงเป๊ะทุกองค์ประกอบ — กัน QR ขึ้น "เงาเทาซ้อน"/สีจาง
     เวลาเบราว์เซอร์พยายามประหยัดหมึก หรือ "Background graphics" ไม่ได้ติ๊ก */
  * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  html, body { background: #fff; }
  /* QR = ขาว-ดำล้วน ห้ามมีเงา/ฟิลเตอร์/โปร่งใส (กันเงาเทาซ้อน) */
  .qr, .qr svg, .qr svg * { box-shadow: none !important; filter: none !important; opacity: 1 !important; }
  ${labelCss}
  ${mode === "roll" ? rollCss : sheetCss}
</style>
</head><body>
<div class="grid">${labelCells}</div>
<script>
  // ปิดหน้าต่างนี้เองทั้งตอนกด "Save" และ "Cancel" — กันหน้าต่างพิมพ์ค้างซ้อนกัน
  var closed = false;
  function closeSelf(){ if (closed) return; closed = true; try { window.close(); } catch (e) {} }
  window.onafterprint = closeSelf;               // ยิงเมื่อปิดกล่องพิมพ์ (เซฟหรือยกเลิก)
  // ★ 2026-10-12: Part No. ยาวจนล้นช่อง → ย่อทีละ 3% จนพอดี (ไม่ต่ำกว่า 45% ของขนาดเริ่ม)
  // อ่านขนาดทุกป้ายก่อน แล้วค่อยย่อพร้อมกันเป็นรอบ: ย่อแล้ววัดทีละใบ = เบราว์เซอร์จัดหน้าใหม่ทั้งเอกสารทุกครั้ง (18,769 ป้าย ≈ 2 นาที)
  //   ขนาดสุดท้ายต้องเท่าการย่อทีละใบทุกใบ (แต่ละป้ายไม่กระทบความกว้าง / สูงของป้ายอื่น) · เทส: test_lblfit_002_same_sizes_as_one_by_one
  var STEP = 0.97;
  function stepRounds(act, over){
    for (;;) {
      var go = [], i, s;
      for (i = 0; i < act.length; i++) { s = act[i]; if (over(s) && s.f > s.base * s.lim && s.n < 60) go.push(s); }
      if (!go.length) return;
      for (i = 0; i < go.length; i++) { s = go[i]; s.f *= STEP; s.el.style.fontSize = s.f + 'px'; s.n++; }
      act = go;
    }
  }
  function fitParts(){
    var els = document.querySelectorAll('.c.part, .pinfo .p1, .pinfo .pv, .pinfo .pcode, .bkno, .bkc, .bkft'), st = [], jump = [], i, s, k;
    for (i = 0; i < els.length; i++) {
      var el = els[i], base = parseFloat(getComputedStyle(el).fontSize);
      var lim = el.closest && (el.closest('.pinfo') || el.closest('.bkinfo')) ? 0.3 : 0.45;   // ป้ายแบบบล็อก: ตัวอักษรเริ่มใหญ่กว่า จึงยอมให้ย่อได้มากกว่า · ชื่อแผง / กระจก ต้องครบเสมอ   // ป้ายแบบบล็อก: ตัวอักษรเริ่มใหญ่กว่า จึงยอมให้ย่อได้มากกว่า
      st.push({ el: el, base: base, f: base, n: 0, lim: lim });
    }
    for (i = 0; i < st.length; i++) { s = st[i]; s.sw = s.el.scrollWidth; s.cw = s.el.clientWidth; }
    // กระโดดไปใกล้ขนาดที่พอดี (กว้างแปรตามขนาดตัวอักษร · เผื่อ 2 ขั้น) แล้วตรวจว่าขั้นก่อนหน้ายังล้นจริง — ไม่ล้น = เริ่มย่อใบนั้นใหม่จากขนาดเดิม
    for (i = 0; i < st.length; i++) {
      s = st[i]; if (!(s.sw > s.cw + 0.5)) continue;
      k = Math.ceil(Math.log((s.cw + 0.5) / s.sw) / Math.log(STEP)) - 2;
      while (s.n < k && s.f > s.base * s.lim && s.n < 60) { s.prev = s.f; s.f *= STEP; s.n++; }
      if (s.n) { jump.push(s); s.el.style.fontSize = s.prev + 'px'; }
    }
    for (i = 0; i < jump.length; i++) { s = jump[i]; s.ok = s.el.scrollWidth > s.el.clientWidth + 0.5; }
    for (i = 0; i < jump.length; i++) {
      s = jump[i];
      if (s.ok) s.el.style.fontSize = s.f + 'px';
      else { s.f = s.base; s.n = 0; s.el.style.fontSize = ''; }
    }
    stepRounds(st, function (s) { return s.el.scrollWidth > s.el.clientWidth + 0.5; });
  }
  // แถวโปรเจค (รหัสในแถบดำ + ชื่อ): ชื่อยาว = ขึ้นบรรทัดใหม่ได้ · ถ้ารวมแล้วสูงเกินป้าย → ย่อแถวโปรเจคทีละ 3% จนพอดี (ไม่ตัดชื่อด้วย …)
  function fitProject(){
    var boxes = document.querySelectorAll('.pinfo'), st = [];
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i], row = box.querySelector('.pj'); if (!row) continue;
      var base = parseFloat(getComputedStyle(row).fontSize);
      st.push({ box: box, el: row, kids: box.children, base: base, f: base, n: 0, lim: 0.4 });
    }
    var tall = function (s) { var a = s.kids[0], b = s.kids[s.kids.length - 1]; return b.offsetTop + b.offsetHeight - a.offsetTop; };   // offset* = หน่วยเดียวกับ clientHeight (ไม่เพี้ยนเมื่อหน้าถูกย่อ / ขยาย)
    stepRounds(st, function (s) { return tall(s) > s.box.clientHeight + 0.5; });
  }
  window.onload = function () {
    fitParts(); fitProject();
    if (window.__noPrint) return;
    setTimeout(function () {
      window.print();                            // Chrome จะค้างตรงนี้จนกว่าจะปิดกล่อง
      setTimeout(closeSelf, 300);                // เผื่อ onafterprint ไม่ยิง (เช่นกด Cancel) → ปิดเอง
    }, 120);
  };
</script>
</body></html>`;
  return html;
}

export function printLabels(units, opts = {}) {
  if (!units || units.length === 0) return;
  const html = buildLabelsHtml(units, opts, opts.getSvg);
  const w = opts.win && !opts.win.closed ? opts.win : window.open("", "_blank", "width=1000,height=700");
  if (!w) { alert("เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — กรุณาอนุญาต popup แล้วลองใหม่"); return; }
  // ★ 2026-12-10 หน้าต่างที่เปิดไว้ก่อน (มีข้อความ "กำลังเตรียมป้าย…") ต้องล้างก่อน — เดิมเขียนต่อท้าย = หน้าแรกเป็นข้อความนั้น + โครงหน้าเพี้ยน (พรีวิวช้า)
  w.document.open();
  w.document.write(html);
  w.document.close();
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}
