// ย่อตัวอักษรในหน้าพิมพ์ป้าย (fitParts / fitProject ใน src/labels.js): ทำเป็นรอบ ต้องได้ขนาดเท่าการย่อทีละใบแบบเดิมทุกช่อง และต้องเร็วกว่ามาก
//   ตัวเทียบ (OLD) = โค้ดย่อทีละใบก่อนแก้ — ป้ายจำลองหลายแบบ ไม่แตะฐาน
import { buildLabelsHtml } from "/src/labels.js";

const OLD = `
  function oldFitParts(){
    var els = document.querySelectorAll('.c.part, .pinfo .p1, .pinfo .pv, .pinfo .pcode, .bkno, .bkc, .bkft');
    for (var i = 0; i < els.length; i++) {
      var el = els[i], base = parseFloat(getComputedStyle(el).fontSize), f = base, n = 0;
      var lim = el.closest && (el.closest('.pinfo') || el.closest('.bkinfo')) ? 0.3 : 0.45;
      while (el.scrollWidth > el.clientWidth + 0.5 && f > base * lim && n < 60) { f *= 0.97; el.style.fontSize = f + 'px'; n++; }
    }
  }
  function oldFitProject(){
    var boxes = document.querySelectorAll('.pinfo');
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i], row = box.querySelector('.pj'); if (!row) continue;
      var kids = box.children, n = 0, base = parseFloat(getComputedStyle(row).fontSize), f = base;
      var tall = function () { var a = kids[0], b = kids[kids.length - 1]; return b.offsetTop + b.offsetHeight - a.offsetTop; };
      while (tall() > box.clientHeight + 0.5 && f > base * 0.4 && n < 60) { f *= 0.97; row.style.fontSize = f + 'px'; n++; }
    }
  }
`;
const FIT = "fitParts(); fitProject();";
const SEL = ".c.part, .pinfo .p1, .pinfo .pv, .pinfo .pcode, .bkno, .bkc, .bkft, .pinfo .pj";
const SVG = '<svg height="82" width="82" viewBox="0 0 21 21"><path fill="#ffffff" d="M0,0 h21v21H0z" shape-rendering="crispEdges"></path><path fill="#000000" d="M0 0h7v1H0z" shape-rendering="crispEdges"></path></svg>';

const PARTS = ["AL01-002 A", "W1", "AN03-001 A", "BL01-033 A", "CW-UNIT-TYPE-A-000123-LEFT B", "AL18-012 AX-EXTRA", "MULLION-EXTRUSION-SECTION-7781-2 A", "ป้ายภาษาไทยยาวมากสำหรับทดสอบ-01"];
const NAMES = ["P", "DEMO TOWER ONE", "THE VERY LONG PROJECT NAME FOR CURTAIN WALL PACKAGE PHASE 2 BUILDING C", "อาคารสำนักงานใหญ่ ระยะที่ 3 ฝั่งทิศเหนือ"];
const ADDR = ["", "09-N-254", "13-E-0001-LONG-ADDRESS-SEGMENT"];

function units(n, kind) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const partNo = PARTS[i % PARTS.length] + (i % 3 ? "" : "-" + i), projName = NAMES[i % NAMES.length];
    const L = { projCode: "DEMO-" + (100 + (i % 7) * 111), projName, projectNumber: "DEMO-001" + (i % 2 ? " · MDF 12" : ""), projectName: projName,
      partNo, mdfNo: i % 4 ? "-" : "MDF-0099", relNo: "P-" + String(100 + (i % 90)) + (i % 5 ? "" : " (L13-L15)"), qtyText: `${(i % 400) + 1} OF ${400 + (i % 9) * 1000}` };
    if (kind === "panel") Object.assign(L, i % 2 ? { addr: ADDR[i % 3] || "-", panel: true } : { panelNo: "GL-" + i + (i % 3 ? "" : "-TEMPERED-LAMINATED"), panelAddr: "x" });
    if (kind === "bunk") L.bunk = { no: "BUNK-" + (i % 3 ? i : "000" + i + "-EXTRA-LONG-NUMBER"), level: "L09 / L10", elev: "NORTH", count: (i % 9) + 1, projCode: L.projCode,
      items: Array.from({ length: (i % 9) + 1 }, (_, k) => ({ pos: "ABCDEFGHI"[k], addr: k % 2 ? "09-N-" + (200 + k) + "-SEGMENT-LONGER" : "09-N-" + k, unit: "" })) };
    out.push({ id: "u" + i, qr_code: "QR-" + kind + "-" + i, _label: L });
  }
  return out;
}

const CASES = [
  { name: "roll_76x12", n: 160, kind: "", opts: { widthMm: 76, heightMm: 12, mode: "roll" } },
  { name: "sheet_76x12_code", n: 160, kind: "", opts: { widthMm: 76, heightMm: 12, mode: "sheet", showCode: true } },
  { name: "sheet_60x10", n: 120, kind: "", opts: { widthMm: 60, heightMm: 10, mode: "sheet" } },
  { name: "roll_90x15_code", n: 120, kind: "", opts: { widthMm: 90, heightMm: 15, mode: "roll", showCode: true } },
  { name: "roll_90x30_panel_glass", n: 120, kind: "panel", opts: { widthMm: 90, heightMm: 30, mode: "roll" } },
  { name: "sheet_90x30_panel_code", n: 120, kind: "panel", opts: { widthMm: 90, heightMm: 30, mode: "sheet", showCode: true } },
  { name: "roll_90x40_bunk", n: 90, kind: "bunk", opts: { widthMm: 90, heightMm: 40, mode: "roll" } },
  { name: "sheet_20x20_custom", n: 60, kind: "", qrOnly: true, opts: { widthMm: 20, heightMm: 20, mode: "sheet" } },
];

async function render(html) {
  const f = document.createElement("iframe");
  f.style.cssText = "width:1000px;height:700px;border:0";
  document.body.appendChild(f);
  const w = f.contentWindow; w.__noPrint = true;
  const t0 = performance.now();
  w.document.open(); w.document.write(html); w.document.close();
  await new Promise((res) => { const tick = () => (w.document.readyState === "complete" ? setTimeout(res, 0) : setTimeout(tick, 5)); tick(); });
  const ms = performance.now() - t0;
  const sizes = [...w.document.querySelectorAll(SEL)].map((el) => el.style.fontSize);
  f.remove();
  return { sizes, ms };
}
const withOld = (html) => {
  if (!html.includes(FIT)) throw new Error("หาบรรทัดเรียกย่อตัวอักษรใน onload ไม่เจอ");
  return html.replace(FIT, "oldFitParts(); oldFitProject();").replace("</script>", OLD + "</script>");
};

export async function run() {
  const out = [];
  const t = async (name, fn) => { try { out.push({ name, ok: true, info: (await fn()) ?? null }); } catch (e) { out.push({ name, ok: false, info: String((e && e.stack) || e).slice(0, 600) }); } };

  for (const c of CASES) {
    await t(c.name, async () => {
      const html = buildLabelsHtml(units(c.n, c.kind), { title: "t", ...c.opts }, () => SVG);
      const a = await render(withOld(html)), b = await render(html);
      if (a.sizes.length !== b.sizes.length) throw new Error(`จำนวนช่องไม่เท่ากัน ${a.sizes.length} ≠ ${b.sizes.length}`);
      const diff = a.sizes.map((s, i) => (s === b.sizes[i] ? null : `${i}: ${s} ≠ ${b.sizes[i]}`)).filter(Boolean);
      if (diff.length) throw new Error(`ขนาดตัวอักษรต่างจากการย่อทีละใบ ${diff.length} ช่อง: ${diff.slice(0, 5).join(" · ")}`);
      const shrunk = a.sizes.filter(Boolean).length;
      if (!shrunk && !c.qrOnly) throw new Error("ไม่มีช่องไหนถูกย่อ — ป้ายจำลองไม่ได้ทดสอบอะไร");   // ป้าย QR อย่างเดียว: ข้อความถูกซ่อน ไม่มีอะไรให้ย่อ
      return { cells: a.sizes.length, shrunk };
    });
  }
  await t("faster_than_one_by_one", async () => {
    const html = buildLabelsHtml(units(1200, ""), { title: "t", widthMm: 76, heightMm: 12, mode: "roll" }, () => SVG);
    const a = await render(withOld(html)), b = await render(html);
    if (!(b.ms * 3 < a.ms)) throw new Error(`ไม่เร็วขึ้นถึง 3 เท่า: ทีละใบ ${Math.round(a.ms)} ms · เป็นรอบ ${Math.round(b.ms)} ms`);
    return { oneByOneMs: Math.round(a.ms), roundsMs: Math.round(b.ms) };
  });
  return out;
}
