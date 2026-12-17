// ป้ายแบบบล็อกทุกแผนก (src/labels.js · blockLabel: ซับ · แผง · กระจก · บั้ง): สลับแบบตามขนาดป้าย · ป้ายชนิดถูก
//   ไม่ล้น / ไม่ชน 1 OF N / ไม่สูงเกินป้าย · ค่าว่างไม่มีหัวลอย · ถอด QR ได้ตรงรหัส
//   ทุกโหมด (1 ป้าย/หน้า · A4 · พิมพ์รหัสใต้ป้าย) · ป้ายจำลอง ไม่แตะฐาน
import jsQR from "jsqr";
import { buildLabelsHtml } from "/src/labels.js";
import { qrSvgString } from "/src/qrSvgString.js";

const P = { projCode: "DEMO-01", projName: "DEMO TOWER ONE", projectNumber: "DEMO-01", projectName: "DEMO TOWER ONE" };
const LONG_PROJ = "อาคารทดสอบ ระยะที่ 3 ฝั่งทิศเหนือ ชื่อยาวมาก";
const sub = (id, o) => ({ id, kind: "sub", qr_code: "QR-SUB-" + id, _label: { ...P, sub: true, partNo: "SAAL13-001", mdf: "0", mdfNo: "0", relNo: "P-002", qtyText: "1 OF 4", ...o } });
const pnl = (id, o) => ({ id, kind: "pnl", qr_code: "QR-PNL-" + id, _label: { ...P, partNo: "UA2007", addr: "09-N-254", panel: true, relNo: "P-003", qtyText: "1 OF 2", ...o } });
const gls = (id, o) => ({ id, kind: "gls", qr_code: "QR-GLS-" + id, _label: { ...P, partNo: "GL2-5003", panelNo: "UA2007", panelAddr: "09-N-254", relNo: "P-004", qtyText: "1 OF 1", ...o } });
const bk = (id, n, o = {}) => ({ id, kind: "bk", qr_code: "QR-BK-" + id, _label: { ...P, sub: true, bunk: { no: "BB-L01-C05", level: "L01", elev: "EAST", count: n, projCode: "DEMO-01",
  items: Array.from({ length: n }, (_, i) => ({ pos: "ABCDEFGHIJ"[i], addr: `01-E-${i + 1}` })), ...o } } });
const UNITS = [
  sub("a", {}),
  sub("long", { partNo: "SAHZ06-005-SUB-ASSEMBLY-EXTRA-LONG-X", relNo: "P-100 (L13-L15)", mdf: "MDF-0099", mdfNo: "MDF-0099", qtyText: "128 OF 1200" }),
  sub("nomdf", { mdf: "", mdfNo: "-" }),
  sub("dash", { mdf: "-", mdfNo: "-" }),
  sub("norel", { relNo: "" }),
  sub("none", { mdf: null, mdfNo: "-", relNo: "" }),
  sub("lot", { qtyText: "12 PCS" }),
  sub("noof", { qtyText: "" }),
  sub("thai", { partNo: "ซับทดสอบ-01", projName: LONG_PROJ }),
  pnl("p", {}),
  pnl("noaddr", { addr: "", partNo: "UA2007-LONGER-NAME-01", qtyText: "12 OF 120" }),
  pnl("longproj", { projName: "DEMO TOWER ONE — PODIUM AND CAR PARK BUILDING EXTENSION PHASE 2" }),
  gls("g", {}),
  gls("noof", { qtyText: "", panelNo: "UA2007-TEMPERED-LAMINATED-12" }),
  bk("b2", 2), bk("b4", 4), bk("b8", 8), bk("b10", 10, { elev: "" }),
  { id: "mc", kind: "mc", qr_code: "QR-MC", _label: { ...P, partNo: "AL19-001 A", mdfNo: "12", relNo: "P-005", qtyText: "3 OF 10" } },
];
const KIND = { sub: "SUB", pnl: "ASSY", gls: "GLASS", bk: "PACK" };
const MODES = [
  { mode: "roll" }, { mode: "sheet" }, { mode: "roll", showCode: true }, { mode: "sheet", showCode: true },
];
const SIZES = [{ widthMm: 75, heightMm: 40, block: true }, { widthMm: 90, heightMm: 30, block: true }, { widthMm: 90, heightMm: 40, block: true },
  { widthMm: 76, heightMm: 12, block: false }, { widthMm: 90, heightMm: 15, block: false }];

const midWant = (u) => {
  const L = u._label;
  if (u.kind === "sub") return [["MDF NO.", L.mdf], ["REL NO.", L.relNo]].map(([k, v]) => [k, String(v ?? "").trim()]).filter(([, v]) => v && v !== "-").map(([k, v]) => `${k} ${v}`).join("·");
  if (u.kind === "pnl") return `ADDRESS ${L.addr || "-"}`;
  if (u.kind === "gls") return `PANEL ${L.panelNo}`;
  return "ZONE: " + [L.bunk.level, L.bunk.elev].filter(Boolean).join(" · ");
};
const ofWant = (u) => (u.kind === "bk" ? `${u._label.bunk.count} PCS` : u.kind === "pnl" && u._label.addr ? "" : u._label.qtyText || "");
const over = (el) => el.scrollWidth > el.clientWidth + 0.5;

async function render(html) {
  const f = document.createElement("iframe");
  f.style.cssText = "width:1000px;height:800px;border:0";
  document.body.appendChild(f);
  const w = f.contentWindow; w.__noPrint = true;
  w.document.open(); w.document.write(html); w.document.close();
  await new Promise((res) => { const tick = () => (w.document.readyState === "complete" ? setTimeout(res, 0) : setTimeout(tick, 5)); tick(); });
  return f;
}

async function decode(svg) {
  const src = svg.includes("xmlns=") ? svg : svg.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
  const img = new Image();
  await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(src); });
  const n = 300, pad = 30, c = document.createElement("canvas"); c.width = c.height = n + pad * 2;
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingEnabled = false; g.drawImage(img, pad, pad, n, n);
  const d = g.getImageData(0, 0, c.width, c.height);
  return jsQR(d.data, d.width, d.height)?.data ?? null;
}

function checkBlock(u, el, bad) {
  const box = el.querySelector(".pinfo"), ph = box.querySelector(".ph"), sr = box.querySelector(".sr"), of = sr.querySelector(".pof");
  const kb = ph.querySelector(".kb"), cols = [...sr.querySelectorAll(".scol")];
  if (kb?.textContent !== KIND[u.kind]) bad.push(`${u.id}: ป้ายชนิด "${kb?.textContent}"`);
  if (over(ph) || over(sr) || [...box.querySelectorAll(".pv, .bkc")].some(over)) bad.push(`${u.id}: ข้อความล้นแนวนอน`);
  if (box.textContent.includes("…")) bad.push(`${u.id}: มี …`);
  const p1r = ph.querySelector(".p1").getBoundingClientRect(), kbr = kb?.getBoundingClientRect();
  if (kbr && kbr.top < p1r.bottom - 0.5 && p1r.right > kbr.left + 0.5) bad.push(`${u.id}: ชื่อชนป้ายชนิด`);
  if (kbr && kbr.right > ph.getBoundingClientRect().right + 0.5) bad.push(`${u.id}: ป้ายชนิดเกินขอบ`);
  if (of && cols.length && of.getBoundingClientRect().left < cols[cols.length - 1].getBoundingClientRect().right - 0.5) bad.push(`${u.id}: ชน 1 OF N`);
  if ((of?.textContent || "") !== ofWant(u)) bad.push(`${u.id}: จำนวน "${of?.textContent || ""}" ≠ "${ofWant(u)}"`);
  const mid = u.kind === "bk" ? sr.querySelector(".zn")?.textContent || "" : cols.map((c) => `${c.querySelector(".scap").textContent} ${c.querySelector(".pv").textContent}`).join("·");
  if (mid !== midWant(u)) bad.push(`${u.id}: แถวกลาง "${mid}" ≠ "${midWant(u)}"`);
  if (u.kind === "bk") {
    const n = u._label.bunk.count, cells = box.querySelectorAll(".bkc:not(.bkmore)").length, more = box.querySelector(".bkmore")?.textContent || "";
    if (cells !== Math.min(n, 8) || more !== (n > 8 ? `+${n - 8}` : "")) bad.push(`${u.id}: ช่องตำแหน่ง ${cells} ${more}`);
  }
  const chip = box.querySelector(".pj .chip"), pjn = box.querySelector(".pjn");
  if (chip?.textContent !== "[DEMO-01]") bad.push(`${u.id}: รหัสโปรเจค "${chip?.textContent}"`);
  if (u._label.projName === P.projName && Math.abs(pjn.getBoundingClientRect().top - chip.getBoundingClientRect().top) > chip.getBoundingClientRect().height) bad.push(`${u.id}: ชื่อโปรเจคไม่อยู่บรรทัดเดียวกับรหัส`);
  const kids = box.children, a = kids[0], b = kids[kids.length - 1];
  if (b.offsetTop + b.offsetHeight - a.offsetTop > box.clientHeight + 0.5) bad.push(`${u.id}: สูงเกินป้าย`);
  const lr = el.getBoundingClientRect(), br = box.getBoundingClientRect(), qr = el.querySelector(".qf").getBoundingClientRect();
  if (br.right > lr.right + 0.5 || qr.right > br.left + 0.5) bad.push(`${u.id}: QR / ข้อความเกินขอบหรือทับกัน`);
}

export async function run() {
  const out = [];
  const t = async (name, fn) => { try { out.push({ name, ok: true, info: (await fn()) ?? null }); } catch (e) { out.push({ name, ok: false, info: String((e && e.stack) || e).slice(0, 600) }); } };

  for (const sz of SIZES) for (const m of MODES) {
    const name = `${m.mode}_${sz.widthMm}x${sz.heightMm}${m.showCode ? "_code" : ""}`;
    await t(name, async () => {
      const f = await render(buildLabelsHtml(UNITS, { title: "t", widthMm: sz.widthMm, heightMm: sz.heightMm, ...m }, (u) => qrSvgString(`pq-${u.id}`, u.qr_code)));
      const doc = f.contentDocument, lbls = [...doc.querySelectorAll(".grid > .lbl")], bad = [];
      if (lbls.length !== UNITS.length) throw new Error(`ป้าย ${lbls.length} ≠ ${UNITS.length}`);
      UNITS.forEach((u, i) => {
        const el = lbls[i], block = !!el.querySelector(".pinfo");
        if (block !== (sz.block && u.kind !== "mc")) bad.push(`${u.id}: แบบ${block ? "บล็อก" : "แถวเดิม"} ผิดขนาด`);
        if (block) checkBlock(u, el, bad);
        if (block && m.showCode && el.querySelector(".pcode")?.textContent !== u.qr_code) bad.push(`${u.id}: รหัสใต้ป้ายหาย`);
      });
      f.remove();
      if (bad.length) throw new Error(bad.slice(0, 8).join(" | "));
      return { labels: lbls.length };
    });
  }
  for (const [w, hh] of [[75, 40], [90, 30]]) {
    await t(`qr_decodes_to_code_${w}x${hh}`, async () => {
      const f = await render(buildLabelsHtml(UNITS, { title: "t", widthMm: w, heightMm: hh, mode: "roll" }, (u) => qrSvgString(`pq-${u.id}`, u.qr_code)));
      const svgs = [...f.contentDocument.querySelectorAll(".grid > .lbl .qr svg")].map((s) => s.outerHTML);
      f.remove();
      const got = await Promise.all(svgs.map(decode));
      const bad = UNITS.map((u, i) => (got[i] === u.qr_code ? null : `${u.id}: ${got[i]}`)).filter(Boolean);
      if (bad.length) throw new Error("ถอด QR ไม่ตรง: " + bad.join(" · "));
      return { decoded: got.length };
    });
  }
  return out;
}
