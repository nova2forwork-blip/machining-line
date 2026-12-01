// ══════════════════════════════════════════════════════════════════════════
// ซับ / พาร์ท ของโปรเจค — office ลงแบบซับ/พาร์ท (PDF) แยกหมวดไว้ที่โปรเจค
//   Release ลงแค่แผง → แผงไหนใช้ซับ/พาร์ทตัวไหน ระบบดึงจากที่นี่ไปใส่ใน Release ให้เอง
//   เก็บ: part_master + BOM ของซับ (ในระบบเดิม) + หมวด/งานซับ/ใบงาน (แถว LIB ใน release_plans)
// ══════════════════════════════════════════════════════════════════════════
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useUndoState } from "../undo.js";
import Icon from "../icons.jsx";
import { askConfirm } from "../confirm.jsx";
import { dwgRev, NC, ncmp, nf, nlen, findKey, isStar, PART_CATS, QR_CATS, PART_DESTS, UNCAT, ruleCat, ruleDest, destLabel, readPdfFiles, buildBom, makeCatOf, findLatest, newerRevOf, suspectLen, pdfDocWarnings, pdfBatchWarnings, planningInv, planningInvFill } from "./releaseCore.js";
import { Pill, SubKids } from "./releaseUi.jsx";
import FileBrowser from "./FileBrowser.jsx";
import "./release-wizard.css";
import "./i18n-release.js";   // คำแปลอังกฤษของหน้า Release

const EMPTY = { panels: {}, subs: {}, parts: {} };

export default function ProjectLib({ projectId, projectCode, api, user, onBack, onSaved, demoTools = null }) {
  // ★ 2026-11-12 R5: โฟลเดอร์ PDF ของโปรเจคนี้ (รหัสซ้ำหลายตึก = แยกโฟลเดอร์)
  const [pdfFolder, setPdfFolder] = useState("");
  useEffect(() => { let alive = true; if (api.pdfFolderOf) api.pdfFolderOf(projectId, projectCode).then((f) => { if (alive) setPdfFolder(f); }).catch(() => {}); return () => { alive = false; }; }, [api, projectId, projectCode]);
  const [lib, setLib] = useState(null);
  const [state, setState] = useState({ s: "loading" });
  const [pdfs, setPdfs] = useState([]);
  // ★ 2026-11-04 หมวด / งานซับ / ใบงาน / โหมดหมวด = state เดียวที่ Ctrl+Z ย้อนได้ (แก้หลายอย่างพร้อมกัน = 1 ขั้น)
  const [ov, setOv, resetOvHist] = useUndoState({ catOv: {}, procOv: {}, destOv: {}, partMode: "auto", partGroups: [] }, { label: "หมวด / งานของซับ / ใบงาน", coalesceMs: 300 });
  const { catOv, procOv, destOv, partMode, partGroups } = ov;
  const field = (k) => (u) => setOv((o) => ({ ...o, [k]: typeof u === "function" ? u(o[k]) : u }));
  const setCatOv = field("catOv"), setProcOv = field("procOv"), setDestOv = field("destOv"), setPartMode = field("partMode"), setPartGroups = field("partGroups");
  const [grpFilter, setGrpFilter] = useState("ALL");
  const [tab, setTab] = useState("sub");
  const [q, setQ] = useState("");
  const [onlyNoKids, setOnlyNoKids] = useState(false);   // กรอง: ซับที่ยังไม่มีแบบ (ไม่มีเบอร์ลูก)
  const [reading, setReading] = useState(null);
  const [drag, setDrag] = useState(false);
  const [saving, setSaving] = useState({ busy: false, msg: "", err: "", done: null });
  const [open, setOpen] = useState({});   // ซับที่กางดูเบอร์ลูก
  const fileRef = useRef(null);
  // ★ 2026-12-01 ผู้ใช้: "ทำนำเข้า INV" — INV ของพาร์ทจากไฟล์ planning (Release P-xxx.xlsx บน Y:) · เติมเฉพาะพาร์ทที่ยังไม่มี INV · ตรวจก่อนใช้
  const [invOv, setInvOv] = useState({});        // code → { m, l? } ที่เลือกใช้แล้ว (ยังไม่บันทึก)
  const [invImp, setInvImp] = useState(null);    // { file, sheets, n, list:[{ code, inv, invs, l, libL, have, use, why }] } | { err } | { busy }
  const invRef = useRef(null);
  const dirty = pdfs.length > 0 || Object.keys(invOv).length > 0 || saving.done === false;

  useEffect(() => {
    let alive = true; setState({ s: "loading" });
    api.loadBomLibrary(projectId).then((l) => { if (!alive) return; setLib(l || EMPTY); const ov0 = (l && l.ov) || {}; setOv({ catOv: ov0.catOv || {}, procOv: ov0.procOv || {}, destOv: ov0.destOv || {}, partMode: ov0.partMode || "auto", partGroups: ov0.partGroups || [] }); setTimeout(resetOvHist, 0); setState({ s: "ok" }); })
      .catch((e) => { if (alive) { setLib(EMPTY); setState({ s: "err", err: String(e?.message || e) }); } });
    return () => { alive = false; };
  }, [api, projectId]);

  // คลังรวม = ของเดิมในระบบ + PDF ที่เพิ่งอัพ (ทับค่าเดิมของเบอร์นั้น)
  const bom = useMemo(() => {
    const b = buildBom({ lib: lib || EMPTY, pdfs, ack: {}, useLib: true });
    for (const [c, v] of Object.entries(invOv)) { const k = findKey(b.parts, c); if (!k) continue; const p = b.parts[k]; if (p.m || p.binv) continue; b.parts[k] = { ...p, m: v.m, l: p.l ?? v.l ?? null, invFrom: "planning" }; }
    return b;
  }, [lib, pdfs, invOv]);
  async function readPlanning(list) {
    const f = [...(list || [])].find((x) => /\.(xlsx|xlsm|xls)$/i.test(x.name)); if (!f) { setInvImp({ err: "เลือกไฟล์ planning เป็น Excel (.xlsx) — เช่น Release P-022.xlsx ในโฟลเดอร์ Release Production บน Y:" }); return; }
    setInvImp({ busy: true, file: f.name });
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(new Uint8Array(await f.arrayBuffer()), { type: "array" });
      const sheets = wb.SheetNames.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, blankrows: false, raw: true }) }));
      const plan = planningInv(sheets);
      if (!plan.rows.length) { setInvImp({ err: `${f.name}: ไม่พบชีตที่มีหัว "RELEASE: P-…" และคอลัมน์ Code / Material` }); return; }
      const base = buildBom({ lib: lib || EMPTY, pdfs, ack: {}, useLib: true });
      const list = planningInvFill(base.parts, plan).filter((x) => !invOv[x.code]);
      setInvImp({ file: f.name, sheets: plan.sheets, n: plan.rows.length, list });
    } catch (e) { setInvImp({ err: `อ่าน ${f.name} ไม่ได้: ${e?.message || e}` }); }
  }
  function applyInv() {
    const use = (invImp?.list || []).filter((x) => x.use && x.why !== "diff");
    setInvOv((o) => { const n = { ...o }; for (const x of use) n[x.code] = { m: x.inv, ...(x.libL == null && x.l != null ? { l: x.l } : {}) }; return n; });
    setReading({ warn: `เติม INV จากไฟล์ planning ${use.length} เบอร์แล้ว — ตรวจในแท็บพาร์ท แล้วกด "บันทึก" (Release เดิมกด "อัปเดต BOM จากคลัง" เพื่อดึงไปใช้)` });
    setInvImp(null);
  }
  // ไฟล์ PDF ที่เก็บไว้ในระบบ (path อยู่ในแถว LIB) → ปุ่ม "PDF" เปิดดูต้นฉบับ · ปุ่ม "อ่านซ้ำ" อ่านใหม่จากไฟล์เดิม
  const pdfOf = useMemo(() => new Map(((lib && lib.pdfs) || []).filter((x) => x.path).map((x) => [NC(x.code), x])), [lib]);
  async function openPdf(code) {
    const e = pdfOf.get(NC(code)); if (!e || !api.getLibPdfUrl) return;
    const w = window.open("", "_blank");
    try { const url = await api.getLibPdfUrl(e.path); if (api.showPdfTab) api.showPdfTab(w, url, code); else if (w) w.location.href = url; } catch (err) { setReading({ err: "เปิดไฟล์ PDF ไม่ได้: " + (err?.message || err) }); }
  }
  async function rereadStored() {
    const list = [...pdfOf.values()]; if (!list.length || !api.downloadLibPdf) return;
    setReading({ n: 0, of: list.length });
    try {
      const files = []; let n = 0;
      for (const e of list) { files.push(await api.downloadLibPdf(e.path, (e.file || (e.code + ".pdf")).replace(/ › .*$/, ""))); setReading({ n: ++n, of: list.length }); }
      const got = (await readPdfFiles(files)).filter((d) => d.kind === "sub" || d.kind === "part");
      setPdfs((old) => { const names = new Set(got.map((d) => d.file)); return [...old.filter((d) => !names.has(d.file)), ...got]; });
      setReading({ warn: `อ่านซ้ำจากไฟล์ที่เก็บไว้ ${got.length} ไฟล์แล้ว — ตรวจแล้วกด "บันทึก" เพื่ออัปเดตข้อมูล` });
    } catch (err) { setReading({ err: "อ่านซ้ำไม่ได้: " + (err?.message || err) }); }
  }
  // ★ 2026-11-30 ข้อ 3: ตรวจแบบที่อัพรอบนี้ทีละไฟล์ (เบอร์อ่านไม่ได้ · ไม่มีความยาว / INV · เบอร์ไม่ตรงกรอบชื่อ · แผ่นคลี่ใหญ่กว่าแผ่น · ไฟล์ซ้ำต่าง Rev) ก่อนกดบันทึก
  const pdfWarn = useMemo(() => { const batch = pdfBatchWarnings(pdfs); return pdfs.map((d) => ({ d, ws: [...pdfDocWarnings(d, projectId), ...(batch.get(d.file) || [])] })).filter((x) => x.ws.length); }, [pdfs, projectId]);
  const srcOf = (code) => (pdfs.some((d) => NC(d.code) === NC(code)) ? "pdf" : "lib");
  const catOf = useMemo(() => makeCatOf(bom, catOv, { partMode, partGroups }), [bom, catOv, partMode, partGroups]);
  const subs = useMemo(() => Object.entries(bom.subs).map(([code, s]) => ({ code, ...s, items: (s.items || []).filter((it) => (it[4] || "") !== "ยกเลิก") })).sort((a, b) => ncmp(a.code, b.code)), [bom]);
  const parts = useMemo(() => Object.entries(bom.parts).map(([code, p]) => ({ code, ...p, cat: catOf(code, p.k || "part") })).sort((a, b) => ncmp(a.code, b.code)), [bom, catOf]);
  const catCount = useMemo(() => { const m = new Map(); for (const p of parts) m.set(p.cat, (m.get(p.cat) || 0) + 1); return m; }, [parts]);
  const onGroupChange = (patch) => { if (patch.partMode !== undefined) setPartMode(patch.partMode); if (patch.partGroups !== undefined) setPartGroups(patch.partGroups); if (patch.catOv !== undefined) setCatOv(patch.catOv); if (patch.destOv !== undefined) setDestOv(patch.destOv); };
  const usedIn = useMemo(() => { const m = new Map(); for (const s of subs) for (const it of s.items) (m.get(NC(it[1])) || m.set(NC(it[1]), []).get(NC(it[1]))).push(s.code); return m; }, [subs]);
  const Q = q.trim().toUpperCase();
  const has = (...xs) => !Q || xs.some((x) => String(x || "").toUpperCase().includes(Q));

  async function addFiles(list) {
    const files = [...list].filter((f) => /\.(pdf|csv)$/i.test(f.name)); if (!files.length) return;   // ★ 2026-12-01 BOM ซับจาก CSV
    setReading({ n: 0, of: files.length });
    try {
      const all = await readPdfFiles(files, (n, of) => setReading({ n, of }));
      // ★ 2026-11-03 รุ่นเก่ากว่าที่มีในคลัง (วาง "X A" ทั้งที่มี "X B") → ข้าม ใช้รุ่นล่าสุดเสมอ
      const older = all.filter((d) => d.kind === "part" && newerRevOf(bom.parts, d.code));
      const got = all.filter((d) => (d.kind === "sub" || d.kind === "part") && !older.includes(d)); const skip = all.filter((d) => !(d.kind === "sub" || d.kind === "part"));
      setPdfs((old) => { const names = new Set(got.map((d) => d.file)); return [...old.filter((d) => !names.has(d.file)), ...got]; });
      const olderTxt = older.length ? `รุ่นเก่ากว่าในคลัง ${older.length} ไฟล์ ไม่เอาทับ (${older.slice(0, 4).map((d) => `${d.code} → มี ${newerRevOf(bom.parts, d.code)} แล้ว`).join(", ")})` : "";
      if (!skip.length && olderTxt) { setReading({ warn: olderTxt }); return; }
      setReading(skip.length ? { warn: (olderTxt ? olderTxt + " · " : "") + `ข้าม ${skip.length} ไฟล์ (${skip.map((d) => d.kind === "panel" ? "แบบแผง " + d.code : "อ่านไม่ออก " + d.file).slice(0, 4).join(", ")}) — แบบแผงลงที่ "ปล่อยงานใหม่"` } : null);
    } catch (e) { setReading({ err: "โหลดตัวอ่าน PDF ไม่ได้: " + (e?.message || e) }); }
  }
  const setCat = (codes, v) => setCatOv((o) => { const n = { ...o }; for (const c of codes) { if (!v || v === UNCAT) delete n[c]; else n[c] = v; } return n; });

  async function goBack() {
    if (saving.busy) return;
    if (pdfs.length && !(await askConfirm({ title: "มี PDF ใหม่ที่ยังไม่บันทึก", message: `PDF ใหม่ ${pdfs.length} ไฟล์ยังไม่ได้กด "บันทึก" — ถ้ากลับตอนนี้ไฟล์จะหาย ต้องอัพใหม่`, tone: "warn", confirmText: "กลับ (ทิ้งไฟล์)", cancelText: "อยู่ต่อ" }))) return;
    onBack();
  }

  async function save() {
    if (saving.busy) return;
    const nNew = pdfs.length;
    if (!(await askConfirm({ title: "บันทึกซับ / พาร์ท ของโปรเจค?", message: [`ซับ ${nf(subs.length)} เบอร์ · พาร์ท ${nf(parts.length)} เบอร์`, nNew ? `PDF ใหม่ ${nNew} ไฟล์ → สร้าง/อัปเดตเบอร์ + BOM ซับในระบบ` : "ไม่มี PDF ใหม่ — บันทึกเฉพาะหมวด / งานซับ / ใบงาน", Object.keys(invOv).length ? `INV จากไฟล์ planning ${Object.keys(invOv).length} เบอร์ (เติมเฉพาะที่ยังว่าง)` : "", "Release ที่สร้างใหม่จะดึงจากคลังนี้ · Release เดิมที่ยังไม่มี BOM จะดึงให้เมื่อเปิด"].join("\n"), tone: "warn", confirmText: "บันทึก", cancelText: "กลับ" }))) return;
    setSaving({ busy: true, msg: "เริ่มบันทึก…", err: "", done: null });
    try {
      const r = await api.saveLibrary({ projectId, projectCode, bom: { panels: {}, subs: bom.subs, parts: bom.parts }, newCodes: new Set(pdfs.map((d) => NC(d.code))), catOv, procOv, destOv, partMode, partGroups, catOf, pdfs: pdfs.map((d) => ({ file: d.file, kind: d.kind, code: d.code, famOf: d.famOf, _file: d._file, rev: dwgRev(d) })), by: user?.name || "" }, (m) => setSaving((s) => ({ ...s, msg: m })));
      setSaving({ busy: false, msg: "", err: "", done: true, errors: r?.errors || [] });
      setPdfs([]); setInvOv({});
      let reloadErr = "";
      const l = await api.loadBomLibrary(projectId).catch((e) => { reloadErr = String(e?.message || e); return null; });
      if (l) setLib(l); else setSaving({ busy: false, msg: "", err: "", done: true, errors: [...(r?.errors || []), `บันทึกแล้ว แต่โหลดคลังกลับมาไม่ได้ (${reloadErr || "ไม่ทราบสาเหตุ"}) — กด F5 เพื่อรีเฟรช`] });
      if (onSaved) onSaved(r);
    } catch (e) { setSaving({ busy: false, msg: "", err: e?.message || String(e), done: false }); }
  }

  const grpNames = [...new Set([...partGroups.map((g) => g.name || g), ...PART_CATS, UNCAT])];
  const grpOrder = new Map(grpNames.map((k, i) => [k, i]));
  const catOpts = (partMode === "setting" ? [...partGroups.map((g) => g.name || g)] : PART_CATS).filter((k) => k !== "SUB-ASSEMBLY PART");
  const isGlass = (p) => p.cat === "GLASS";
  const partRows = parts.filter((p) => (tab === "glass" ? isGlass(p) : !isGlass(p))).filter((p) => has(p.code, p.d, p.m || p.binv, p.cat)).sort((a, b) => ((grpOrder.get(a.cat) ?? 99) - (grpOrder.get(b.cat) ?? 99)) || ncmp(a.code, b.code));
  const noKids = (s) => !s.items.length && !(s.full || []).length;   // ยังไม่เคยลงแบบ PDF ของซับนี้ (มีแต่ชื่อเบอร์ที่แผง/ซับแม่อ้างถึง)
  const noKidSubs = subs.filter(noKids);
  const subRows = subs.filter((s) => (has(s.code, s.d) || s.items.some((it) => has(it[1]))) && (!(onlyNoKids && noKidSubs.length) || noKids(s)));
  let lastCat = null;
  const nPdfSub = pdfs.filter((d) => d.kind === "sub").length, nPdfPart = pdfs.filter((d) => d.kind === "part").length;

  return (
    <div className="rw pl">
      <div className="page-head rw-head">
        <div>
          <div className="rw-crumb"><button type="button" className="rw-link" onClick={goBack}>โปรเจค {projectCode}</button> <span>/</span> ซับ / พาร์ท ของโปรเจค</div>
          <div className="page-title">ซับ / พาร์ท ของโปรเจค {projectCode}</div>
          <div className="page-sub">ลงแบบซับ (SA…) และแบบพาร์ทไว้ที่โปรเจค แยกหมวด · Release ลงแค่แผง แล้วระบบดึงซับ/พาร์ทที่แผงใช้จากที่นี่ให้เอง</div>
        </div>
        <div className="rw-head-right">
          <button type="button" className="btn btn-ghost" onClick={goBack} disabled={saving.busy}><Icon name="arrowLeft" size={14} /> กลับ</button>
          <button type="button" className="btn btn-accent" onClick={save} disabled={saving.busy || state.s !== "ok"}>{saving.busy ? saving.msg : "บันทึก"}</button>
        </div>
      </div>

      <div className="card rw-card">
        <div className={`rw-drop ${drag ? "drag" : ""}`} role="button" tabIndex={0}
          onClick={() => fileRef.current?.click()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileRef.current?.click(); } }}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}>
          <div className="rw-drop-ic"><Icon name="plus" size={20} /></div>
          <div><b>ลาก PDF แบบซับ / แบบพาร์ท มาวาง หรือกดเพื่อเลือก</b><span>หลายไฟล์พร้อมกันได้ · ระบบอ่าน BILL OF MATERIALS + หัวกระดาษ · ไฟล์เบอร์เดิม = อัปเดตค่าเดิม</span></div>
          <input ref={fileRef} type="file" accept="application/pdf,.pdf,.csv,text/csv" multiple hidden data-testid="lib-pdf-input" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        </div>
        {pdfWarn.length ? <details className="rw-msg warn rw-pdfwarn" open={pdfWarn.length <= 8}><summary><b>{`⚠ ตรวจแบบที่อัพ: ${nf(pdfWarn.length)} ไฟล์ควรดูก่อนบันทึก`}</b> <span className="small">{`(จาก ${nf(pdfs.length)} ไฟล์ · ค่าที่ไม่มี / ไม่ตรง ต้องกรอกเองหลังบันทึก)`}</span></summary>
          <ul>{pdfWarn.map(({ d, ws }) => <li key={d.file}><b className="rw-mono">{d.code || d.file}</b> <span className="rw-muted small">{d.file}</span>{ws.map((w, j) => <div key={j} className={w.lvl === "bad" ? "rl-cxq" : ""}>{w.lvl === "bad" ? "✗" : "⚠"} {w.msg}</div>)}</li>)}</ul></details> : null}
        {invImp ? (invImp.err ? <div className="rw-msg bad">✗ {invImp.err} <button type="button" className="rw-link" onClick={() => setInvImp(null)}>ปิด</button></div>
          : invImp.busy ? <div className="rw-msg info">{`กำลังอ่าน ${invImp.file}…`}</div>
          : <div className="rw-msg info rw-invimp" data-testid="inv-review">
            <div><b>{`นำเข้า INV จาก ${invImp.file}`}</b> <span className="rw-muted small">{`ชีต ${invImp.sheets.join(", ")} · ในไฟล์ ${nf(invImp.n)} เบอร์ · เติมได้ ${nf(invImp.list.filter((x) => x.why !== "diff").length)} เบอร์ที่ยังไม่มี INV · ต่างจากคลัง ${nf(invImp.list.filter((x) => x.why === "diff").length)} (ไม่เปลี่ยน)`}</span></div>
            {invImp.list.length ? <div className="table-wrap rw-tw" style={{ maxHeight: "45vh", marginTop: 6 }}><table className="data-table rw-table">
              <thead><tr><th>ใช้</th><th>CODE</th><th>INV ในไฟล์ planning</th><th>INV ในคลัง</th><th className="r">LENGTH คลัง</th><th className="r">LENGTH planning</th></tr></thead>
              <tbody>{invImp.list.map((x, i) => (
                <tr key={x.code} className={x.why === "diff" ? "rw-muted" : x.why === "multi" ? "rl-review-warn" : ""}>
                  <td>{x.why === "diff" ? <span className="small">ไม่เปลี่ยน</span> : <input type="checkbox" checked={!!x.use} aria-label={`ใช้ INV ของ ${x.code}`} onChange={(e) => setInvImp((v) => ({ ...v, list: v.list.map((y, j) => (j === i ? { ...y, use: e.target.checked } : y)) }))} />}</td>
                  <td className="rw-mono"><b>{x.code}</b></td>
                  <td className="rw-mono">{x.invs.length > 1 && x.why !== "diff" ? <select className="input" value={x.inv} onChange={(e) => setInvImp((v) => ({ ...v, list: v.list.map((y, j) => (j === i ? { ...y, inv: e.target.value, use: true } : y)) }))}>{x.invs.map((c) => <option key={c} value={c}>{c}</option>)}</select> : x.inv}{x.invs.length > 1 ? <div className="small rw-muted">{`ในไฟล์มี ${x.invs.length} ค่า — เลือกเอง`}</div> : null}</td>
                  <td className="rw-mono">{x.have || <span className="rw-muted">—</span>}</td>
                  <td className="r rw-num">{nlen(x.libL)}</td>
                  <td className={`r rw-num ${x.libL != null && x.l != null && Math.abs(x.libL - x.l) > 0.6 ? "rl-cxq" : ""}`}>{nlen(x.l)}</td>
                </tr>))}</tbody></table></div> : <div className="small" style={{ marginTop: 6 }}>ไม่มีพาร์ทในคลังที่ต้องเติม INV จากไฟล์นี้ (ในคลังมี INV ครบ หรือเบอร์ไม่ตรงกัน)</div>}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 8 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInvImp(null)}>ยกเลิก</button>
              <button type="button" className="btn btn-accent btn-sm" data-testid="inv-apply" disabled={!invImp.list.some((x) => x.use && x.why !== "diff")} onClick={applyInv}>{`ใช้ ${nf(invImp.list.filter((x) => x.use && x.why !== "diff").length)} เบอร์`}</button>
            </div>
          </div>) : null}
        {reading ? <div className={`rw-msg ${reading.err ? "bad" : reading.warn ? "warn" : "info"}`}>{reading.err || reading.warn || `กำลังอ่าน PDF ${reading.n}/${reading.of}…`}</div> : null}
        {state.s === "err" ? <div className="rw-msg bad">✗ โหลดคลังของโปรเจคไม่ได้: {state.err}</div> : null}
        {/* ★ 2026-11-11 ความยาวน่าสงสัยในคลัง (เลขฟุตที่ตัวอ่านรุ่นเก่าอ่านเป็นมม.) — วางแบบซ้ำที่หน้านี้แล้วบันทึก = แก้ที่ต้นทาง ใบใหม่จะได้ค่าถูก */}
        {(() => { const sp = [...parts.filter((p) => (p.k || "part") === "part"), ...subs].filter((x) => suspectLen(x.l)); return sp.length ? (
          <div className="rw-msg warn">⚠ <b>ความยาวน่าสงสัย {sp.length} เบอร์</b> — เป็นเลขจำนวนเต็มน้อย ๆ อาจเป็น "จำนวนฟุต" ที่อ่านผิดจากแบบ (เช่น 3'-5 1/2" → 3) · วางไฟล์แบบของเบอร์เหล่านี้อีกครั้งแล้วกดบันทึก เพื่อแก้ในคลัง
            <div className="rw-mono small" style={{ marginTop: 6, display: "flex", flexWrap: "wrap", gap: "2px 14px" }}>{sp.slice(0, 60).map((x) => <span key={x.code}>{x.code} = {x.l}</span>)}{sp.length > 60 ? <span>… อีก {sp.length - 60}</span> : null}</div>
          </div>) : null; })()}
        {saving.err ? <div className="rw-msg bad">✗ บันทึกไม่สำเร็จ — {saving.err}</div> : null}
        {saving.done ? <div className="rw-msg ok">✓ บันทึกแล้ว{saving.errors?.length ? ` · ⚠ ${saving.errors.join(" · ")}` : ""}</div> : null}
        <div className="rw-tools">
          <span className="rw-muted small">{state.s === "loading" ? "กำลังโหลด…" : <>ในโปรเจค: ซับ <b>{nf(subs.length)}</b> · พาร์ท <b>{nf(parts.length)}</b> เบอร์{pdfs.length ? <> · PDF ใหม่ {pdfs.length} ไฟล์ (ซับ {nPdfSub} · พาร์ท {nPdfPart}) <Pill tone="mod">ยังไม่บันทึก</Pill></> : null}</>}</span>
          {pdfs.length ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPdfs([])}>เอา PDF ใหม่ออก</button> : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => invRef.current?.click()} disabled={state.s !== "ok"} data-testid="inv-import" title="อ่านรหัสวัตถุดิบ (INV) ของพาร์ทจากไฟล์ planning (Release P-xxx.xlsx ชีตที่หัว RELEASE: P-… มีคอลัมน์ Code / Material) — เติมเฉพาะพาร์ทที่ยังไม่มี INV">📥 นำเข้า INV จากไฟล์ planning</button>
          <input ref={invRef} type="file" accept=".xlsx,.xlsm,.xls" hidden data-testid="inv-import-input" onChange={(e) => { readPlanning(e.target.files); e.target.value = ""; }} />
          {Object.keys(invOv).length ? <><Pill tone="mod">{`INV จาก planning ${nf(Object.keys(invOv).length)} เบอร์ · ยังไม่บันทึก`}</Pill> <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInvOv({})}>เอา INV ที่นำเข้าออก</button></> : null}
          {pdfOf.size && api.downloadLibPdf ? <button type="button" className="btn btn-ghost btn-sm" onClick={rereadStored} disabled={!!reading && !reading.err && !reading.warn} title="อ่านข้อมูลใหม่จากไฟล์ PDF ที่เก็บไว้ในระบบ (ไม่ต้องอัพซ้ำ)">↻ อ่านซ้ำจากไฟล์ที่เก็บไว้ ({pdfOf.size})</button> : null}
          {demoTools?.libPdfs ? demoTools.libPdfs(setPdfs) : null}
        </div>
        <div className="rl-tabs" role="tablist">
          {[["sub", "ซับ (Sub-Assembly)", subs.length, "รายการซับ + ลูกใน BOM (งานพับ/เชื่อม/ยิง เลือกตอนปล่อยใน Release)"], ["part", "พาร์ท", parts.filter((p) => !isGlass(p)).length, "แยกหมวดตามกติกาเบอร์ · เบอร์ที่มี * = SITE ITEM"], ["glass", "กระจก (Glass)", parts.filter(isGlass).length, "รายการกระจก · ใบเบิก ไม่มี QR"], ...(api.listStorage ? [["files", "📁 ไฟล์", null, "โฟลเดอร์ PDF แบบ + รูปถ่ายแพ็ก"]] : [])].map(([k, l, n, th]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={`rl-tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}><b>{l}</b><small>{n == null ? th : `${nf(n)} เบอร์ · ${th}`}</small></button>))}
        </div>
        {tab === "files" ? (
          <FileBrowser api={api} roots={[
            { key: "pdf", name: "PDF แบบซับ / พาร์ท", bucket: "release-pdfs", prefix: (pdfFolder || projectCode).replace(/[^A-Za-z0-9._-]+/g, "_"), note: `ไฟล์ต้นฉบับที่อัพไว้ของโปรเจค ${projectCode} · แยก sub / part${pdfFolder && pdfFolder !== projectCode ? " · รหัสนี้มีหลายตึก — โฟลเดอร์ของตึกนี้ (ไฟล์ที่อัพก่อนแยกตึกอยู่ในโฟลเดอร์ " + projectCode + ")" : ""}` },
            // ★ R5: รหัสนี้มีหลายตึก → ไฟล์ที่อัพก่อนแยกตึกอยู่ในโฟลเดอร์รหัสเดิม (ใช้ร่วมกันทุกตึก) — โชว์ให้เห็นด้วย
            ...(pdfFolder && pdfFolder !== projectCode ? [{ key: "pdf-old", name: "PDF ก่อนแยกตึก (ใช้ร่วมกัน)", bucket: "release-pdfs", prefix: projectCode.replace(/[^A-Za-z0-9._-]+/g, "_"), note: `ไฟล์ที่อัพไว้ก่อนแยกโฟลเดอร์ตามตึก — ทุกโปรเจครหัส ${projectCode} ใช้ร่วมกัน · อัพใหม่จะเก็บในโฟลเดอร์ของตึกนี้` }] : []),
            { key: "photo", name: "รูปถ่าย (แพ็ก)", bucket: "packing-photos", prefix: "", note: "รูปที่ถ่ายตอนแพ็ก" },
          ]} />
        ) : (<>
        <div className="rl-tools">
          <input className="input rw-search" style={{ marginTop: 0 }} placeholder="ค้นหาเบอร์ / description / INV" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {tab === "sub" && noKidSubs.length ? (
          <div className="rw-msg warn rl-nokids">
            <span>⚠ ซับ <b>{nf(noKidSubs.length)}</b> เบอร์ ยังไม่มีเบอร์ลูก — ยังไม่ได้ลงแบบ PDF ของซับเหล่านี้ (ในระบบมีแค่ชื่อเบอร์ที่แผง/ซับแม่อ้างถึง) · ลาก PDF ของซับมาวางด้านบน แล้วกด "บันทึก"</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOnlyNoKids((v) => !v)}>{onlyNoKids ? "ดูซับทั้งหมด" : "ดูเฉพาะที่ยังไม่มีแบบ"}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { try { navigator.clipboard.writeText(noKidSubs.map((x) => x.code).join("\n")); setReading({ warn: `คัดลอกรายชื่อซับที่ยังไม่มีแบบ ${noKidSubs.length} เบอร์แล้ว` }); } catch (_) { setReading({ err: "คัดลอกไม่ได้" }); } }}>คัดลอกรายชื่อ</button>
          </div>
        ) : null}
        <div className="table-wrap rw-tw rl-tw">
          {tab === "sub" ? (
            <table className="data-table rw-table">
              <thead><tr><th className="r">NO.</th><th>CODE</th><th>DESCRIPTION</th><th className="r">LENGTH</th><th>ที่มา</th></tr></thead>
              <tbody>{subRows.slice(0, 600).map((s, i) => { const path = "L|" + s.code; return (
                <Fragment key={s.code}>
                <tr>
                  <td className="r rw-num">{i + 1}</td>
                  <td className="rw-mono"><button type="button" className="rw-tg" onClick={() => setOpen((o) => ({ ...o, [path]: !o[path] }))} aria-expanded={!!open[path]} title={open[path] ? "ย่อ" : "ขยายดูเบอร์ลูก"}>{open[path] ? "▾" : "▸"}</button><b>{s.code}</b>{isStar(s.code) ? <> <Pill tone="warn">*</Pill></> : null}</td>
                  <td className="rl-desc"><span>{s.d}</span></td>
                  <td className="r rw-num">{nlen(s.l)}</td>
                  <td>{srcOf(s.code) === "pdf" ? <Pill tone="ok">PDF ใหม่</Pill> : <Pill tone="info">ในระบบ</Pill>}{noKids(s) ? <> <Pill tone="warn">ยังไม่มีแบบ</Pill></> : null}{pdfOf.has(NC(s.code)) && api.getLibPdfUrl ? <> <button type="button" className="rw-link" onClick={() => openPdf(s.code)} title="เปิดไฟล์ PDF ต้นฉบับ">PDF</button></> : null}</td>
                </tr>
                {open[path] ? <SubKids lib={bom} code={s.code} path={path} depth={1} open={open} setOpen={setOpen} seen={[NC(s.code)]} compact /> : null}
                </Fragment>); })}</tbody>
            </table>
          ) : (
            <table className="data-table rw-table rt-allparts">
              <thead><tr><th className="r">NO.</th><th>CODE</th><th>DESCRIPTION</th><th className="r">LENGTH</th><th>INV / MATERIAL</th><th>ที่มา</th></tr></thead>
              <tbody>{partRows.slice(0, 2000).flatMap((p, i) => {
                const rows = [];
                if (p.cat !== lastCat) { lastCat = p.cat; rows.push(<tr key={"g" + p.cat} className="rt-grp"><td colSpan={6}><b>{p.cat}</b> <span className="rw-muted small">{nf(partRows.filter((x) => x.cat === p.cat).length)} เบอร์</span>{p.cat === UNCAT ? <> <Pill tone="warn">รอจัดหมวด</Pill></> : !PART_CATS.includes(p.cat) ? <> <Pill tone="mod">หมวดที่ตั้งเอง</Pill></> : null}</td></tr>); }
                const qr = p.k !== "hw" && QR_CATS.has(PART_CATS.includes(p.cat) ? p.cat : ruleCat(p.code, p.k || "part")); const u = usedIn.get(NC(p.code)) || [];
                rows.push(
                  <tr key={p.code}>
                    <td className="r rw-num">{i + 1}</td>
                    <td className="rw-mono"><b>{p.code}</b>{isStar(p.code) ? <> <Pill tone="warn">*</Pill></> : null}</td>
                    <td className="rl-desc"><span>{p.d}</span></td>
                    <td className="r rw-num">{nlen(p.l)}</td>
                    <td className="rw-mono rt-inv">{p.binv || p.m || <span className="rw-muted">—</span>}{p.invFrom === "planning" ? <> <Pill tone="mod" title="INV จากไฟล์ planning — ยังไม่บันทึก">planning</Pill></> : null}</td>
                                        <td>{srcOf(p.code) === "pdf" ? <Pill tone="ok">PDF ใหม่</Pill> : <Pill tone="info">ในระบบ</Pill>}{(() => { const lt = findLatest(bom.parts, p.code); return lt && lt !== p.code ? <> <Pill tone="warn" title="มีรุ่นใหม่กว่าของเบอร์นี้ — เวลาปล่อยงาน/แตกลูกซับ ระบบใช้รุ่นล่าสุด">รุ่นเก่า → {lt}</Pill></> : null; })()}{pdfOf.has(NC(p.code)) && api.getLibPdfUrl ? <> <button type="button" className="rw-link" onClick={() => openPdf(p.code)} title="เปิดไฟล์ PDF ต้นฉบับ">PDF</button></> : null}</td>
                  </tr>);
                return rows;
              })}</tbody>
            </table>
          )}
          {(tab === "sub" ? subRows : partRows).length === 0 ? <div className="rw-muted small" style={{ padding: 14 }}>{state.s === "loading" ? "กำลังโหลด…" : q ? "ไม่พบ" : tab === "glass" ? "ยังไม่มีกระจก — กระจกมาจาก BOM ของซับ/แผง (เบอร์ GL…) หรือย้ายพาร์ทมาหมวด GLASS" : "ยังไม่มี — อัพ PDF แบบซับ/พาร์ทด้านบน"}</div> : null}
        </div>
        </>)}
        {dirty ? <div className="rw-muted small" style={{ padding: "8px 12px" }}>มี PDF ใหม่ที่ยังไม่บันทึก — กด "บันทึก" มุมขวาบน</div> : null}
      </div>
    </div>
  );
}
