// ป้ายซับแบบใหม่ (src/labels.js · subBlock): สลับแบบตามขนาดป้าย · ไม่ล้น / ไม่ชน 1 OF N · ค่าว่างไม่มีจุดคั่นค้าง · ถอด QR ได้ตรงรหัส
//   ทุกโหมด (1 ป้าย/หน้า · A4 · พิมพ์รหัสใต้ป้าย) · ป้ายจำลอง ไม่แตะฐาน
import jsQR from "jsqr";
import { buildLabelsHtml } from "/src/labels.js";
import { qrSvgString } from "/src/qrSvgString.js";

const P = { projCode: "DEMO-01", projName: "DEMO TOWER ONE", projectNumber: "DEMO-01", projectName: "DEMO TOWER ONE" };
const sub = (id, o) => ({ id, qr_code: "QR-SUB-" + id, _label: { ...P, sub: true, partNo: "SAAL13-001", mdf: "0", mdfNo: "0", relNo: "P-002", qtyText: "1 OF 4", ...o } });
const SUBS = [
  sub("a", {}),
  sub("long", { partNo: "SAHZ06-005-SUB-ASSEMBLY-EXTRA-LONG-X", relNo: "P-100 (L13-L15)", mdf: "MDF-0099", mdfNo: "MDF-0099", qtyText: "128 OF 1200" }),
  sub("nomdf", { mdf: "", mdfNo: "-" }),
  sub("dash", { mdf: "-", mdfNo: "-" }),
  sub("norel", { relNo: "" }),
  sub("none", { mdf: null, mdfNo: "-", relNo: "" }),
  sub("lot", { qtyText: "12 PCS" }),
  sub("noof", { qtyText: "" }),
  sub("thai", { partNo: "ซับทดสอบ-01", projName: "อาคารทดสอบ ระยะที่ 3 ฝั่งทิศเหนือ ชื่อยาวมาก" }),
];
const OTHERS = [
  { id: "pnl", qr_code: "QR-PNL", _label: { ...P, partNo: "UA2007", addr: "09-N-254", panel: true, relNo: "P-003", qtyText: "1 OF 2" } },
  { id: "gls", qr_code: "QR-GLS", _label: { ...P, partNo: "GL2-5003", panelNo: "UA2007", panelAddr: "09-N-254", relNo: "P-004" } },
  { id: "mc", qr_code: "QR-MC", _label: { ...P, partNo: "AL19-001 A", mdfNo: "12", relNo: "P-005", qtyText: "3 OF 10" } },
  { id: "bk", qr_code: "QR-BK", _label: { ...P, sub: true, bunk: { no: "BB-L01-C05", level: "L01", elev: "EAST", count: 2, projCode: "DEMO-01", items: [{ pos: "A", addr: "01-E-1" }, { pos: "B", addr: "01-E-2" }] } } },
];
const MODES = [
  { mode: "roll" }, { mode: "sheet" }, { mode: "roll", showCode: true }, { mode: "sheet", showCode: true },
];
const SIZES = [{ widthMm: 90, heightMm: 30, block: true }, { widthMm: 76, heightMm: 12, block: false }, { widthMm: 90, heightMm: 15, block: false }];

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

export async function run() {
  const out = [];
  const t = async (name, fn) => { try { out.push({ name, ok: true, info: (await fn()) ?? null }); } catch (e) { out.push({ name, ok: false, info: String((e && e.stack) || e).slice(0, 600) }); } };
  const all = [...SUBS, ...OTHERS];

  for (const sz of SIZES) for (const m of MODES) {
    const name = `${m.mode}_${sz.widthMm}x${sz.heightMm}${m.showCode ? "_code" : ""}`;
    await t(name, async () => {
      const f = await render(buildLabelsHtml(all, { title: "t", widthMm: sz.widthMm, heightMm: sz.heightMm, ...m }, (u) => qrSvgString(`pq-${u.id}`, u.qr_code)));
      const doc = f.contentDocument, lbls = [...doc.querySelectorAll(".grid > .lbl")], bad = [];
      if (lbls.length !== all.length) throw new Error(`ป้าย ${lbls.length} ≠ ${all.length}`);
      all.forEach((u, i) => {
        const el = lbls[i], isSub = SUBS.includes(u), sr = el.querySelector(".sr");
        if (isSub && sz.block !== !!sr) bad.push(`${u.id}: แบบ${sr ? "ใหม่" : "เดิม"} ผิดขนาด`);
        if (!isSub && sr) bad.push(`${u.id}: ป้ายชนิดอื่นได้แถวของซับ`);
        if (u.id === "bk" && sz.heightMm >= 25 && !el.classList.contains("bk") && sz.widthMm - 2.8 - sz.heightMm >= 30) bad.push("bk: บั้งต้องได้ป้ายบั้งก่อนซับ");
        if (!sr) return;
        const pv = sr.querySelector(".pv"), of = sr.querySelector(".pof"), p1 = el.querySelector(".p1"), box = el.querySelector(".pinfo");
        if (pv.scrollWidth > pv.clientWidth + 0.5) bad.push(`${u.id}: MDF/REL ล้น`);
        if (p1.scrollWidth > p1.clientWidth + 0.5) bad.push(`${u.id}: เบอร์ซับล้น`);
        if (p1.textContent.includes("…") || pv.textContent.includes("…")) bad.push(`${u.id}: มี …`);
        if (of && of.getBoundingClientRect().left < pv.getBoundingClientRect().right - 0.5) bad.push(`${u.id}: ชน 1 OF N`);
        if (!!of !== !!u._label.qtyText) bad.push(`${u.id}: 1 OF N ${of ? "เกิน" : "หาย"}`);
        const kids = box.children, a = kids[0], b = kids[kids.length - 1];
        if (b.offsetTop + b.offsetHeight - a.offsetTop > box.clientHeight + 0.5) bad.push(`${u.id}: สูงเกินป้าย`);
        const txt = pv.textContent.replace(/\s+/g, " ").trim(), L = u._label;
        const want = [["MDF NO.", L.mdf], ["REL NO.", L.relNo]].map(([k, v]) => [k, String(v ?? "").trim()]).filter(([, v]) => v && v !== "-").map(([k, v]) => `${k} ${v}`).join("·");   // จุดคั่นเว้นระยะด้วย CSS (ไม่มีช่องว่างในข้อความ)
        if (txt !== want) bad.push(`${u.id}: แถวกลาง "${txt}" ≠ "${want}"`);
      });
      f.remove();
      if (bad.length) throw new Error(bad.slice(0, 8).join(" | "));
      return { labels: lbls.length };
    });
  }
  await t("qr_decodes_to_code", async () => {
    const f = await render(buildLabelsHtml(all, { title: "t", widthMm: 90, heightMm: 30, mode: "roll" }, (u) => qrSvgString(`pq-${u.id}`, u.qr_code)));
    const svgs = [...f.contentDocument.querySelectorAll(".grid > .lbl .qr svg")].map((s) => s.outerHTML);
    f.remove();
    const got = await Promise.all(svgs.map(decode));
    const bad = all.map((u, i) => (got[i] === u.qr_code ? null : `${u.id}: ${got[i]}`)).filter(Boolean);
    if (bad.length) throw new Error("ถอด QR ไม่ตรง: " + bad.join(" · "));
    return { decoded: got.length };
  });
  return out;
}
