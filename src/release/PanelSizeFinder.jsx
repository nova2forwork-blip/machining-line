// ★ 2026-12-01 ขนาดแผง (กว้าง × สูง) ของ Release ที่บันทึกไปแล้ว — ใบที่สร้างก่อนมีตัวอ่าน "UNIT DIM" ยังไม่มีขนาด → ตร.ม. ในหน้า กำลังการผลิต ไม่นับ
//   กด → เลือกโฟลเดอร์ของโปรเจคในแชร์ไดร์ฟ (เหมือน "หาแบบที่ขาด") → ไล่แบบแผงที่ชื่อตรงกับแบบแผงในใบ → อ่าน UNIT DIM → โชว์ให้ตรวจ → ใช้ = เก็บใน BOM แผงของใบนี้
//   ไม่แตะจำนวน / ล็อต / QR · ไม่มีการเขียนอะไรลงไดร์ฟ
import { useRef, useState } from "react";
import { NC, nf, findKey, readPdfFilesBy, dwgRev, isOldDwgPath, dwgFileBase, dwgNameMatches, dwgSig, pickDwg } from "./releaseCore.js";

const FAB_DIR = /fab[a-z]*cation\s*drawing/i;
const pickerId = (code) => ("dwg-" + String(code || "x").replace(/[^A-Za-z0-9_-]+/g, "")).slice(0, 32);   // โฟลเดอร์เดียวกับ "หาแบบที่ขาด"

// แบบแผงในใบที่ยังไม่มีขนาด
export function panelsWithoutSize(plan) {
  const codes = [...new Set((plan.units || []).map((u) => String(u.unit || "").trim()).filter(Boolean))];
  return codes.filter((c) => { const k = findKey((plan.bom && plan.bom.panels) || {}, c); const p = k ? plan.bom.panels[k] : null; return !(p && Number(p.w) > 0 && Number(p.h) > 0); });
}

export default function PanelSizeFinder({ plan, onPlanChange, projectCode }) {
  const [st, setSt] = useState({ s: "idle" });   // idle | scan | read | review | done | err
  const [rows, setRows] = useState([]);
  const supported = typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
  const missing = panelsWithoutSize(plan);
  if (!missing.length && st.s === "idle") return null;

  async function run() {
    let dir;
    try { dir = await window.showDirectoryPicker({ id: pickerId(projectCode), mode: "read" }); }
    catch (e) { if (e && e.name === "AbortError") return; setSt({ s: "err", msg: "เปิดโฟลเดอร์ไม่ได้: " + (e?.message || e) }); return; }
    let root = dir;
    try { for await (const [name, h] of dir.entries()) if (h.kind === "directory" && FAB_DIR.test(name)) { root = h; break; } } catch { /* ใช้ที่เลือก */ }
    setSt({ s: "scan" });
    const files = [];
    const walk = async (d, prefix) => { for await (const [name, h] of d.entries()) { if (isOldDwgPath(name)) continue; if (h.kind === "directory") await walk(h, prefix + name + "/"); else if (/\.pdf$/i.test(name)) files.push({ name, path: prefix + name, h }); } };
    try { await walk(root, ""); } catch (e) { setSt({ s: "err", msg: "อ่านโฟลเดอร์ไม่ได้: " + (e?.message || e) }); return; }
    // ★ 2026-12-04 ผู้ใช้: "เร็วขึ้น 10 เท่า" — อ่านไฟล์ที่ชื่อตรงของทุกแผงพร้อมกันทีเดียว (เดิมอ่านทีละไฟล์) · ผลเหมือนเดิม
    const byPath = new Map();
    { const todo = [...new Map(missing.flatMap((code) => files.filter((f) => dwgNameMatches(f.name, code))).map((f) => [f.path, f])).values()];
      const got = await Promise.all(todo.map(async (f) => { try { return await f.h.getFile(); } catch { return null; } }));
      const ok = todo.map((f, i) => [f, got[i]]).filter(([, file]) => file);
      const per = await readPdfFilesBy(ok.map(([, file]) => file), (n) => setSt({ s: "read", n, code: "" }));
      ok.forEach(([f, file], i) => byPath.set(f.path, (per[i] || []).filter((d) => d.kind === "panel" || d.kind === "loose" || d.kind === "unknown").map((d) => ({ doc: d, cand: { path: f.path, mtime: file.lastModified, code: d.code, rev: dwgRev(d), tag: dwgFileBase(f.name).tag, sig: dwgSig(d) } })))); }
    const out = [];
    for (const code of missing) {
      const hits = files.filter((f) => dwgNameMatches(f.name, code)); const cands = [];
      for (const f of hits) for (const x of byPath.get(f.path) || []) cands.push(x);
      const sized = cands.filter((x) => x.doc.title && Number(x.doc.title.UNIT_W) > 0 && Number(x.doc.title.UNIT_H) > 0);
      const p = pickDwg(code, sized.map((x) => x.cand)); const best = p.best ? sized.find((x) => x.cand === p.best) : null;
      out.push({ code, w: best ? Number(best.doc.title.UNIT_W) : null, h: best ? Number(best.doc.title.UNIT_H) : null, path: best ? best.cand.path : "", files: hits.length, use: !!best });
    }
    setRows(out); setSt({ s: "review" });
  }
  function apply() {
    const use = rows.filter((r) => r.use && r.w && r.h); if (!use.length) return;
    const panels = { ...((plan.bom && plan.bom.panels) || {}) };
    for (const r of use) { const k = findKey(panels, r.code) || r.code; panels[k] = { ...(panels[k] || { d: "", items: [] }), w: r.w, h: r.h }; }
    onPlanChange({ ...plan, bom: { ...plan.bom, panels } });
    setSt({ s: "done", n: use.length }); setRows([]);
  }
  const found = rows.filter((r) => r.w && r.h);
  return (
    <div className="rw-dwgfind" data-testid="panel-size-finder">
      <div className="rw-dwgfind-h">
        <button type="button" className="btn btn-ghost btn-sm" onClick={run} disabled={!supported || st.s === "scan" || st.s === "read"} data-testid="panel-size-find"
          title={supported ? "เลือกโฟลเดอร์ของโปรเจคในแชร์ไดร์ฟ — อ่านขนาดแผงจากแบบแผง (UNIT DIM) ใช้คิดตารางเมตรงานประกอบ / แพ็ก" : "เบราว์เซอร์นี้เลือกโฟลเดอร์ไม่ได้ — ใช้ Chrome หรือ Edge"}>
          📐 {`อ่านขนาดแผงจากโฟลเดอร์แบบ (${nf(missing.length)} แบบยังไม่มีขนาด)`}
        </button>
        <span className="rw-muted small">{st.s === "scan" ? "กำลังไล่ไฟล์…" : st.s === "read" ? `กำลังอ่าน ${st.code} (${st.n})…` : st.s === "err" ? st.msg : st.s === "done" ? `ใส่ขนาดแผงแล้ว ${nf(st.n)} แบบ` : "ขนาดแผงใช้คิดตารางเมตรงานประกอบ / แพ็ก (หน้า กำลังการผลิต)"}</span>
      </div>
      {st.s === "review" ? (
        <div style={{ marginTop: 8 }}>
          <div className="table-wrap rw-tw" style={{ maxHeight: "40vh" }}>
            <table className="data-table rw-table">
              <thead><tr><th>ใช้</th><th>แบบแผง</th><th className="r">กว้าง (มม.)</th><th className="r">สูง (มม.)</th><th className="r">ตร.ม.</th><th>ไฟล์</th></tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={r.code}>
                  <td>{r.w ? <input type="checkbox" checked={r.use} aria-label={`ใช้ขนาด ${r.code}`} onChange={(e) => setRows((xs) => xs.map((x, j) => (j === i ? { ...x, use: e.target.checked } : x)))} /> : null}</td>
                  <td className="rw-mono"><b>{r.code}</b></td>
                  <td className="r rw-num">{r.w ? nf(r.w, 1) : "—"}</td><td className="r rw-num">{r.h ? nf(r.h, 1) : "—"}</td>
                  <td className="r rw-num">{r.w && r.h ? nf((r.w * r.h) / 1e6, 2) : "—"}</td>
                  <td className="small">{r.path || <span className="rw-muted">{r.files ? "แบบไม่มีป้าย UNIT DIM" : "ไม่พบไฟล์แบบ"}</span>}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 8 }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setRows([]); setSt({ s: "idle" }); }}>ยกเลิก</button>
            <button type="button" className="btn btn-accent btn-sm" disabled={!found.some((r) => r.use)} onClick={apply} data-testid="panel-size-apply">{`ใช้ขนาด ${nf(found.filter((r) => r.use).length)} แบบ`}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
