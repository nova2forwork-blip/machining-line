// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-11-10 กล่องรับเอกสาร (Inbox) ของหน้าปล่อยงาน — ลากทุกอย่างมาวางที่เดียว ระบบอ่านแล้วบอกว่าต้องไปทำอะไรที่ใบไหน
//   รับ: ใบ Modify (FM(DE)-00) · ใบปะหน้า Release (FM(DE)-03) · แบบ PDF (แผง / ซับ / พาร์ท / แบบ Site Item + อุปกรณ์) — Excel หรือ PDF
//   จับคู่: ใบ Modify → Release ที่อ้างถึง (P-089) · ใบปะหน้า P-069 → ใบ P-069 ถ้ามี (เพิ่มรายการ) ไม่มี = สร้างใหม่
//           แบบที่ไม่มีใบกำกับ → ทุก Release ที่ใช้แบบนั้น (แผง/ซับใน BOM · พาร์ทในใบ) ให้เลือก
//   ผลลัพธ์ = ปุ่ม "เปิด Modify P-089 พร้อมไฟล์" / "เพิ่มรายการใน P-069" / "สร้าง Release P-069" → หน้าเดิมเปิดขึ้นพร้อมไฟล์ที่อ่านแล้ว
// ══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../icons.jsx";
import { dwgRev, NC, baseOf, findKey, findLatest, readPdfFiles, roKey, nf, nlen, buildBom, makeCatOf, newerRevOf, splitModify, refRoKey } from "./releaseCore.js";
import { readOrderFile, readOrderPdf } from "./orderSheet.js";
import { Pill } from "./releaseUi.jsx";
import "./release-wizard.css";
import "./i18n-release.js";

const keyOf = (x) => x.key || (x.file && x.file.name) || "";
const isSheetFile = (f) => /\.(xlsx?|xlsm)$/i.test(f.name);
// แบบนี้ใช้ใน Release ไหนบ้าง (แผง/ซับใน BOM · พาร์ทในคลังของใบ · แบบ loose = แผงในแบบตรงกับแผงของใบ)
function plansUsing(d, plans) {
  const hits = [];
  for (const p of plans || []) {
    const bom = p.bom || {}; let how = "";
    if (d.kind === "panel" && findKey(bom.panels || {}, d.code)) how = "แผง";
    else if (d.kind === "sub" && findKey(bom.subs || {}, d.code)) how = "ซับ";
    else if (d.kind === "part" && (findLatest(bom.parts || {}, d.code) || findKey(bom.parts || {}, d.code))) how = "พาร์ท";
    else if (d.kind === "loose" && (d.units || []).some((u) => findKey(bom.panels || {}, u.code))) how = "แผงในแบบ";
    if (how) hits.push({ plan: p, how });
  }
  return hits;
}
// ★ 2026-11-17 เทียบเบอร์ในใบ (ใบปะหน้า / ใบ Modify) กับเบอร์ของแบบ โดยไม่สน Rev — ใบเขียน "MAL132-5001" แต่แบบเป็น "MAL132-5001 A"
//   (เดิมเทียบตรงตัว → แบบไม่เข้าใบ กลายเป็นงาน "แบบ (ไม่มีใบกำกับ)" แยกอีกงาน)
const sameCode = (a, b) => NC(a) === NC(b) || baseOf(a) === baseOf(b);
const planLabel = (p) => `${p.ro}${p.projectCode ? ` (${p.projectCode})` : ""}`;
// ★ 2026-11-12 R6: เลข Release เดียวกันอยู่หลายโปรเจค (หลายตึก) → ให้ผู้ใช้เลือกเอง ไม่เดา
function ChoosePlan({ j, onPick, projects = [] }) {
  return (
    <div className="rw-inbox-job-b">
      <span className="rw-muted small">เลือกใบที่ใบนี้อ้างถึง: </span>
      {j.choices.map((p) => { const pj = projects.find((x) => x.id === p.projectId); return (
        <button key={p.id} type="button" className="btn btn-ghost btn-sm" onClick={() => onPick(p.id)}>{p.ro} · {p.projectCode || pj?.code || "?"}{pj?.name ? ` — ${pj.name}` : ""}</button>); })}
    </div>);
}

// docs/setDocs เก็บที่หน้าแม่ (ReleasePage) — เปิดใบไปทำแล้วกดกลับมา งานที่เหลือยังอยู่
// โปรเจคของแบบ: PROJECT NO. ในหัวกระดาษ (A10042-US) → เทียบรหัสโปรเจค · ไม่มี = ชื่อโปรเจค (SAMPLE PLAZA) เทียบชื่อ
function projectOfDrawing(d, projects) {
  const t = d.title || {}; const nm = String(t.PROJECT || "").trim().toLowerCase();
  for (const no of [NC(t.PROJECT_CODE || ""), NC(t.PROJECT_NO || "")].filter(Boolean)) { const base = no.replace(/-[A-Z]{2}$/, ""); const hit = projects.find((p) => NC(p.code) === no) || projects.find((p) => NC(p.code) === base || NC(p.code).startsWith(base + "-")); if (hit) return hit; }
  if (nm) { const hit = projects.find((p) => String(p.name || "").trim().toLowerCase() === nm) || projects.find((p) => nm && String(p.name || "").toLowerCase().includes(nm)); if (hit) return hit; }
  return null;
}
export default function ReleaseInbox({ plans = [], projects = [], api = null, userName = "", onOpenModify, onAddItems, onNewRelease, onOpenPlan, onBunk = null, onLibrarySaved = null, docs: docsIn, setDocs: setDocsIn, filterCode = "" }) {
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState("");
  const [docsLocal, setDocsLocal] = useState([]);     // { file, type: "modify"|"order"|"drawing"|"bad", data, note }
  const docs = docsIn || docsLocal, setDocs = setDocsIn || setDocsLocal;
  const [open, setOpen] = useState(() => !!(docsIn && docsIn.length));
  const ref = useRef(null);
  const [libPick, setLibPick] = useState({});   // job key → projectId ที่เลือกเก็บเข้าคลัง
  const [libMsg, setLibMsg] = useState({});     // job key → { busy | ok | err }
  // ★ 2026-11-12 เลข Release ซ้ำกันได้ข้ามโปรเจค (P-012 ของ A กับของ B) → จับคู่ด้วยรหัสโปรเจคในใบด้วย
  //   ในใบมีรหัสโปรเจค = ต้องตรง (ไม่ตรงเลย = ไม่จับคู่) · ไม่มีรหัส = จับได้เฉพาะเมื่อมีใบเลขนี้ใบเดียว (ซ้ำหลายโปรเจค = ไม่เดา)
  // ★ 2026-11-12 R6 (ทดสอบจำลอง): เดิมเทียบแบบขึ้นต้น (startsWith) → ใบของ A10035-AU ไปเปิด Modify ของ A10035-US ได้ · เลขซ้ำหลายโปรเจคขึ้น "ไม่พบ"
  //   ตอนนี้: รหัสเต็มในใบ (มี -AU/-US) = ต้องตรงเป๊ะ · มีแค่รหัสฐาน (A10035) = ตรงเป๊ะ หรือ A10035-xx · เหลือใบเดียว = จับคู่ · หลายใบ (หลายตึก / หลายโปรเจค) = ให้ผู้ใช้เลือก
  //   คืน { plan, choices }
  const byRo = (ro, prjCode = "", prjFull = "") => {
    const hit = (plans || []).filter((p) => roKey(p.ro) === roKey(ro)); const pc = NC(prjCode || ""), pf = NC(prjFull || "");
    const pcOf = (p) => NC(p.projectCode || "");
    const cand = pf ? hit.filter((p) => pcOf(p) === pf) : pc ? hit.filter((p) => pcOf(p) === pc || pcOf(p).startsWith(pc + "-")) : hit;
    // ★ 2026-11-18 sim-test: ตั้งตัวกรองโปรเจคไว้ (เช่น ตึก B) แล้ววางใบปะหน้า → เดิมจับไปใบของโปรเจคที่รหัสตรงในใบเสมอ ไม่สนตัวกรอง (เสี่ยงเพิ่มรายการผิดโปรเจค)
    //   มีตัวกรอง: ใบเลขเดียวกันในโปรเจคที่กรองอยู่มาก่อน · ไม่มีในโปรเจคนั้น = ไม่เลือกให้เอง ให้ผู้ใช้เลือกเองจากรายการ
    if (filterCode) { const inF = hit.filter((p) => pcOf(p) === NC(filterCode)); if (inF.length === 1) return { plan: inF[0], choices: [] }; return { plan: null, choices: inF.length ? inF : cand }; }
    return cand.length === 1 ? { plan: cand[0], choices: [] } : { plan: null, choices: cand };
  };
  const [roPick, setRoPick] = useState({});   // job key → plan id ที่ผู้ใช้เลือก (เลข Release ซ้ำหลายโปรเจค)
  const [relMap, setRelMap] = useState({});   // ★ 2026-12-03 ใบ Modify หลายใบ: job key → Map(เบอร์ → ใบที่ปล่อย) | "loading" | { err }
  // ★ 2026-11-10 เก็บแบบซับ/พาร์ทเข้าคลังของโปรเจคตรงจากกล่องรับเอกสาร (เหมือนวางที่ขั้น "เลือกซับ / พาร์ท")
  async function saveToLibrary(j, projectId) {
    const project = projects.find((p) => p.id === projectId); if (!project || !api?.saveLibrary || !api?.loadBomLibrary) return;
    const got = j.drawings.map((d) => d.data).filter((d) => d.kind === "sub" || d.kind === "part");
    if (!got.length) return;
    setLibMsg((m) => ({ ...m, [j.k]: { busy: "อ่านคลังของโปรเจค…" } }));
    try {
      const base = await api.loadBomLibrary(project.id);
      const older = got.filter((d) => d.kind === "part" && newerRevOf(base.parts, d.code));
      const use = got.filter((d) => !older.includes(d));
      if (!use.length) { setLibMsg((m) => ({ ...m, [j.k]: { ok: `คลังมีรุ่นใหม่กว่าอยู่แล้ว (${older.map((d) => d.code).join(", ")}) — ไม่ได้เพิ่ม` } })); return; }
      const ov = base.ov || {};
      const merged = buildBom({ lib: base, pdfs: use, ack: {}, useLib: true });
      const cfg = { partMode: ov.partMode || "auto", partGroups: ov.partGroups || [] };
      const catOfLib = makeCatOf(merged, ov.catOv || {}, cfg);
      setLibMsg((m) => ({ ...m, [j.k]: { busy: "บันทึกลงคลัง…" } }));
      const r = await api.saveLibrary({ projectId: project.id, projectCode: project.code, bom: { panels: {}, subs: merged.subs, parts: merged.parts },
        newCodes: new Set(use.map((d) => NC(d.code))), catOv: ov.catOv || {}, procOv: ov.procOv || {}, destOv: ov.destOv || {}, ...cfg, catOf: catOfLib,
        pdfs: use.map((d) => ({ file: d.file, kind: d.kind, code: d.code, famOf: d.famOf, page: d.page, _file: d._file, rev: dwgRev(d) })), by: userName || "" }, (msg) => setLibMsg((m) => ({ ...m, [j.k]: { busy: msg } })));
      const gs = use.filter((d) => d.kind === "sub").length, gp = use.length - gs; const errs = (r && r.errors) || [];
      setLibMsg((m) => ({ ...m, [j.k]: { ok: `เก็บเข้าคลัง ${project.code} แล้ว — ซับ ${gs} · พาร์ท ${gp} เบอร์${older.length ? ` · ข้ามรุ่นเก่า ${older.length}` : ""}${errs.length ? " · " + errs.join(" · ") : ""}` } }));
      onLibrarySaved && onLibrarySaved(project, use);
    } catch (e) { setLibMsg((m) => ({ ...m, [j.k]: { err: "เก็บเข้าคลังไม่สำเร็จ: " + (e?.message || e) } })); }
  }

  async function addFiles(list) {
    const files = [...list].filter((f) => /\.(pdf|xlsx?|xlsm)$/i.test(f.name)); if (!files.length) return;
    setOpen(true); setBusy(`กำลังอ่าน ${files.length} ไฟล์…`);
    const out = [];
    for (const f of files.filter(isSheetFile)) {
      try {
        const o = await readOrderFile(f);
        if (o.items.length) { out.push({ file: f, type: o.kind === "modify" ? "modify" : "order", data: o }); continue; }
      } catch { /* ไม่ใช่ใบปะหน้า → ลองฟอร์มบั้ง */ }
      // ★ ฟอร์มบั้ง (Pack_Unit_*.xlsx · หัว BUNK NO. + ตาราง Unit No) — อ่านทุกชีต Ship
      try {
        const mod = await import("../excelImport.js");
        const b = await mod.parseBunkExcel(f);
        const n = (b.bunks || []).length, nU = (b.bunks || []).reduce((a, x) => a + x.units.length, 0);
        if (n) { out.push({ file: f, type: "bunk", data: { n, nU, sheets: b.sheets || [], warn: b.warn || [], project: b.bunks[0]?.meta?.project || "", first: b.bunks[0]?.meta?.bunk_no || "", last: b.bunks[n - 1]?.meta?.bunk_no || "" } }); continue; }
      } catch { /* ไม่ใช่ฟอร์มบั้ง */ }
      out.push({ file: f, type: "bad", note: "ไม่ใช่ใบปะหน้า (ไม่มีตาราง Item / Part No. / Qty) และไม่ใช่ฟอร์มบั้ง (ไม่มีหัว BUNK NO.)" });
    }
    const pdfs = files.filter((f) => !isSheetFile(f));
    if (pdfs.length) {
      let all = []; try { all = await readPdfFiles(pdfs, (n, of) => setBusy(`กำลังอ่าน PDF ${n}/${of}…`)); } catch (e) { out.push({ file: pdfs[0], type: "bad", note: "โหลดตัวอ่าน PDF ไม่ได้: " + (e?.message || e) }); }
      for (const d of all) {
        if (d.kind === "unknown" && d._file) { try { const o = await readOrderPdf(d._file); if (o.items.length) { out.push({ file: d._file, type: o.kind === "modify" ? "modify" : "order", data: o }); continue; } } catch { /* ไม่ใช่ใบปะหน้า */ } }
        if (d.kind === "unknown") out.push({ file: d._file || { name: d.file }, type: "bad", note: d.noText ? "ไฟล์สแกน (ภาพ ไม่มีตัวอักษร) — อ่านแบบ / Rev ไม่ได้ ใช้ PDF ที่ export จาก CAD" : "อ่านไม่ออก — ไม่ใช่แบบแผง/ซับ/พาร์ท และไม่ใช่ใบปะหน้า (ไฟล์สแกนยังไม่รองรับ)" });
        else out.push({ file: d._file || { name: d.file }, key: d.file, type: "drawing", data: d });   // key = ชื่อไฟล์ (+ › เบอร์ เมื่อแผ่นเดียวมีหลายเบอร์)
      }
    }
    setDocs((old) => { const names = new Set(out.map((x) => keyOf(x))); return [...old.filter((x) => !names.has(keyOf(x))), ...out]; });
    setBusy("");
  }
  // ── จัดกลุ่มเป็น "งาน" ──
  const jobs = useMemo(() => {
    const drawings = docs.filter((x) => x.type === "drawing"); const used = new Set();
    const list = [];
    for (const s of docs.filter((x) => x.type === "modify")) {
      const o = s.data;
      // ★ 2026-12-03 ผู้ใช้: ใบ Modify อ้างถึงหลายใบ (M-005 → P-002, P-004, P-005) → แยกเบอร์ตามใบที่ปล่อยไว้ · กดยืนยันแล้วเปิด M
      // ★ 2026-12-11 ผู้ใช้: "ใบปะ reference ใส่ไม่ครบทุก P" → หาใบจากทุกใบของโปรเจค (ใบที่อ้างถึง + ใบอื่นที่ปล่อยเบอร์นั้นจริง)
      //   ใบปะหน้าอ้างใบเดียว แต่บางเบอร์ปล่อยอยู่ใบอื่น (M-008 อ้าง P-005 · MAL531 อยู่ P-002) → แยกเหมือนใบอ้างหลายใบ
      const k = "modify:" + s.file.name;
      const refs = o.refRos && o.refRos.length ? o.refRos : o.refRo ? [o.refRo] : [];
      const refPlans = []; const missRefs = [];
      for (const r of refs) { const mm = byRo(r, o.projectCode, o.projectFull); const p = mm.plan || mm.choices.find((x) => x.id === roPick[k + "|" + r]) || (refs.length === 1 ? mm.choices.find((x) => x.id === roPick[k]) : null); if (p) refPlans.push(p); else missRefs.push({ ro: r, choices: mm.choices }); }
      const pid = refPlans[0] && refPlans[0].projectId;
      const live = (p) => p && p.status !== "cancelled" && p.kind !== "lib" && p.kind !== "draft";
      const cands = pid ? [...new Map([...refPlans, ...(plans || []).filter((p) => p.projectId === pid && live(p))].map((p) => [p.id, p])).values()] : refPlans;
      const refSet = new Set(refs.map(refRoKey));
      const rm = relMap[k]; const split = splitModify(o.items, cands, rm instanceof Map ? rm : null, refSet);
      const outside = split.groups.some((g) => !refSet.has(roKey(String(g.plan.ro).split(".")[0])));
      const mine = drawings.filter((d) => o.items.some((i) => sameCode(i.code, d.data.code))); mine.forEach((d) => used.add(keyOf(d)));
      const missing = o.items.filter((i) => !mine.some((d) => sameCode(d.data.code, i.code)));
      if (refs.length > 1 || outside) { list.push({ k, sheet: s, multi: true, refs, refSet, cands, missRefs, split, rel: rm, drawings: mine, missing }); continue; }
      const m = { plan: refPlans[0] || null, choices: missRefs[0] ? missRefs[0].choices : [] };
      const plan = m.plan;
      list.push({ k, sheet: s, plan, choices: m.choices, drawings: mine, missing, refRo: o.refRo, linkCands: plan ? cands : null, rel: rm });
    }
    for (const s of docs.filter((x) => x.type === "order")) {
      const o = s.data; const m = o.ro ? byRo(o.ro, o.projectCode, o.projectFull) : { plan: null, choices: [] };
      const k = "order:" + s.file.name; const plan = m.plan || m.choices.find((p) => p.id === roPick[k]) || null;
      const codes = { has: (c) => o.items.some((i) => sameCode(i.code, c)) };
      const mine = drawings.filter((d) => !used.has(keyOf(d)) && (codes.has(d.data.code) || (d.data.kind === "loose" && (d.data.site || []).some((r) => codes.has(r.code))))); mine.forEach((d) => used.add(keyOf(d)));
      // ★ R6: รหัสเต็มตรงเป๊ะก่อน · แล้วรหัสฐาน · ขึ้นต้นเหมือนกันใช้ได้เฉพาะเมื่อมีโปรเจคเดียว (หลายโปรเจค = ไม่เดา ให้เลือกตอนสร้าง)
      const pc = NC(o.projectCode || ""), pf = NC(o.projectFull || "");
      const pick1 = (xs) => (xs.length === 1 ? xs[0] : null);
      const exF = pf ? projects.filter((p) => NC(p.code) === pf) : [];
      const prj = exF.length ? pick1(exF) : pc ? (pick1(projects.filter((p) => NC(p.code) === pc)) || (pf ? null : pick1(projects.filter((p) => NC(p.code).startsWith(pc + "-"))))) : null;
      list.push({ k, sheet: s, plan, choices: m.choices, project: prj, drawings: mine, missing: o.items.filter((i) => !mine.some((d) => sameCode(d.data.code, i.code))) });
    }
    let loose = drawings.filter((d) => !used.has(keyOf(d)));
    // ★ 2026-12-03 ผู้ใช้: "ตรงนี้ปล่อยแก้แบบธรรมดาได้ไหม" — แบบเฉย ๆ (ไม่มีใบ Modify): โปรเจคจากหัวแบบ → แบบละ 1 ใบ = ใบที่ปล่อย QR ไว้
    //   (เดิม: 1 แบบ = งานในทุกใบที่ใช้ ทุกโปรเจคที่รหัสเดียวกัน — แบบ 3 แผ่นกลายเป็น 9 งาน · MAL132 ขึ้นทั้ง P-002 และ P-005)
    { const byPrj = new Map(); const rest0 = [];
      for (const d of loose) {
        const pj = ["part", "sub", "panel"].includes(d.data.kind) ? projectOfDrawing(d.data, projects) : null;
        const cands = pj ? (plans || []).filter((p) => NC(p.projectCode || "") === NC(pj.code) && plansUsing(d.data, [p]).length) : [];
        if (!cands.length) { rest0.push(d); continue; }
        const e = byPrj.get(pj.id) || byPrj.set(pj.id, { project: pj, drawings: [], cands: new Map() }).get(pj.id);
        e.drawings.push(d); cands.forEach((p) => e.cands.set(p.id, p));
      }
      for (const e of byPrj.values()) {
        const k = "dwg:" + e.project.id; const seen = new Set();
        const items = e.drawings.filter((d) => { const c = NC(d.data.code); if (seen.has(c)) return false; seen.add(c); return true; }).map((d) => ({ code: d.data.code, rev: dwgRev(d.data) || "", kind: d.data.kind }));
        const rm = relMap[k]; const cands = [...e.cands.values()];
        list.push({ k, multi: true, loose: true, project: e.project, cands, missRefs: [], split: splitModify(items, cands, rm instanceof Map ? rm : null), rel: rm, drawings: e.drawings, codes: items.map((i) => i.code), anchor: e.drawings[0] });
      }
      loose = rest0; }
    if (loose.length) {
      // แบบที่ไม่มีใบกำกับ → จัดตาม Release ที่ใช้
      const by = new Map(); const none = [];
      for (const d of loose) { const hits = plansUsing(d.data, plans); if (!hits.length) { none.push(d); continue; } for (const h of hits) { const e = by.get(h.plan.id) || { plan: h.plan, drawings: [] }; e.drawings.push({ ...d, how: h.how }); by.set(h.plan.id, e); } }
      const detect = (ds) => { const c = new Map(); for (const d of ds) { const pj = projectOfDrawing(d.data, projects); if (pj) c.set(pj.id, (c.get(pj.id) || 0) + 1); } const top = [...c.entries()].sort((a, b) => b[1] - a[1])[0]; return top ? projects.find((p) => p.id === top[0]) : null; };
      for (const e of by.values()) list.push({ k: "loose:" + e.plan.id, plan: e.plan, drawings: e.drawings, loose: true, project: detect(e.drawings) });
      if (none.length) list.push({ k: "loose:none", drawings: none, loose: true, none: true, project: detect(none) });
    }
    return list;
  }, [docs, plans, projects, roPick, filterCode, relMap]);   // eslint-disable-line react-hooks/exhaustive-deps
  // ใบ Modify หลายใบ: ถามฐานข้อมูลว่าแต่ละเบอร์ปล่อย QR ไว้ใบไหน (ไม่ได้ = แยกตาม BOM ของใบ)
  useEffect(() => {
    for (const j of jobs) {
      const jc = j.multi ? j.cands : j.linkCands;   // ★ 2026-12-11 ใบอ้างใบเดียวก็ตรวจ (หาเบอร์ที่ปล่อยอยู่ใบอื่น)
      if (!jc || !jc.length || relMap[j.k] !== undefined || !api?.releasedRosOf) continue;
      setRelMap((x) => ({ ...x, [j.k]: "loading" }));
      const codes = j.codes || j.sheet.data.items.map((i) => i.code);
      Promise.all([...new Set(jc.map((p) => p.projectId))].map((pid) => api.releasedRosOf(pid, codes)))
        .then((ms) => { const m = new Map(); for (const x of ms) for (const [c, set] of x) m.set(c, new Set([...(m.get(c) || []), ...set])); setRelMap((r) => ({ ...r, [j.k]: m })); })
        .catch((e) => setRelMap((r) => ({ ...r, [j.k]: { err: String(e?.message || e) } })));
    }
  }, [jobs]);   // eslint-disable-line react-hooks/exhaustive-deps
  const markDoc = (s, patch) => setDocs((old) => old.map((x) => (keyOf(x) === keyOf(s) ? { ...x, ...patch } : x)));
  const bad = docs.filter((x) => x.type === "bad");
  const bunkDocs = docs.filter((x) => x.type === "bunk");
  const filesOf = (j) => [...new Set([...(j.sheet ? [j.sheet.file] : []), ...j.drawings.map((d) => d.file)].filter((f) => f instanceof File))];   // ไฟล์เดียวที่แตกหลายเบอร์ → ส่งไฟล์ครั้งเดียว
  const clear = () => { setDocs([]); setOpen(false); };
  const removeJob = (j) => { const names = new Set([...(j.sheet ? [keyOf(j.sheet)] : []), ...j.drawings.map((d) => keyOf(d))]); setDocs((old) => old.filter((x) => !names.has(keyOf(x)))); };

  // เก็บแบบซับ/พาร์ทเข้าคลังโปรเจค (ใช้ทั้งงานแบบเดี่ยว ๆ และงานแบบที่แยกตามใบ)
  const libCtl = (j) => (j.drawings.some((d) => d.data.kind === "sub" || d.data.kind === "part") && api?.saveLibrary ? (() => {
                    const pid = libPick[j.k] ?? (j.project ? j.project.id : (j.plan ? j.plan.projectId : "")); const st = libMsg[j.k]; const nSP = j.drawings.filter((d) => d.data.kind === "sub" || d.data.kind === "part").length;
                    return <>
                      <select className="select" style={{ width: "auto", maxWidth: 260 }} value={pid || ""} onChange={(e) => setLibPick((o) => ({ ...o, [j.k]: e.target.value }))} aria-label="โปรเจคที่จะเก็บเข้าคลัง" disabled={!!st?.busy}>
                        <option value="">— โปรเจค —</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                      </select>
                      <button type="button" className={`btn btn-sm ${j.plan ? "btn-ghost" : "btn-accent"}`} disabled={!pid || !!st?.busy || !!st?.ok} onClick={() => saveToLibrary(j, pid)} title="บันทึกแบบซับ/พาร์ทลงคลัง “ซับ / พาร์ท ของโปรเจค” (เหมือนวางที่ขั้นเลือกซับ/พาร์ท) — Release ใหม่ดึงจากคลังนี้">
                        {st?.busy ? st.busy : st?.ok ? "✓ เก็บแล้ว" : `เก็บเข้าคลังซับ/พาร์ท ${nSP} เบอร์${j.project && !libPick[j.k] ? ` · ${j.project.code} (จากในแบบ)` : ""}`}
                      </button>
                    </>; })() : null);
  return (
    <div className="card rw-card rw-inbox">
      <div className={`rw-drop ${drag ? "drag" : ""} ${open ? "rw-drop-sm" : ""}`} role="button" tabIndex={0}
        onClick={() => ref.current?.click()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ref.current?.click(); } }}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}>
        <div className="rw-drop-ic"><Icon name="plus" size={20} /></div>
        <div><b>📥 วางเอกสารที่นี่ — ใบ Modify · ใบปะหน้า Release · แบบ PDF · ฟอร์มบั้ง (กี่ไฟล์ก็ได้ · Excel หรือ PDF)</b><span>ระบบอ่านเองว่าเป็นอะไร แล้วบอกว่าต้องไปทำที่ไหน: ใบ Modify → เปิด Modify ของใบที่อ้างถึงพร้อมแบบ · ใบปะหน้า → เพิ่มรายการ / สร้าง Release ใหม่ · แบบอย่างเดียว → ใบที่ใช้แบบนั้น · ฟอร์มบั้ง (Pack_Unit) → นำเข้าฟอร์มบั้ง ทุกชีต Ship ในไฟล์</span></div>
        <input ref={ref} type="file" multiple hidden accept=".pdf,.xls,.xlsx,.xlsm" data-testid="inbox-input" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
      </div>
      {busy ? <div className="rw-msg info">{busy}</div> : null}
      {open && docs.length ? (
        <div className="rw-inbox-jobs">
          <div className="rw-order-h"><b>พบ {new Set(docs.map((x) => x.file.name)).size} ไฟล์ → {jobs.length} งาน</b><button type="button" className="rw-link" onClick={clear}>ล้างทั้งหมด</button></div>
          {jobs.map((j) => {
            const o = j.sheet?.data;
            if (j.multi) {
              const host = j.sheet || j.anchor; const ok = !!host.splitOk; const G = j.split.groups; const sum = G.map((g) => `${g.plan.ro}: ${g.items.length} ${j.loose ? "แบบ" : "เบอร์"}`).join(" · ");
              const filesFor = (g) => [...new Set([...(j.sheet ? [j.sheet.file] : []), ...j.drawings.filter((d) => g.items.some((i) => sameCode(i.code, d.data.code))).map((d) => d.file)].filter((f) => f instanceof File))];
              const saved = (g) => !!o && (g.plan.mods || []).some((m) => m && m.sheet && (m.sheet.roRaw || m.sheet.mVer) === (o.roRaw || o.mVer));
              const hasDwg = (i) => j.drawings.some((d) => sameCode(d.data.code, i.code));
              const dvOf = (i) => { const dw = j.drawings.find((d) => sameCode(d.data.code, i.code)); const dv = dw?.data?.title?.SHEET_VER; return dw && i.ver && dv && String(dv) !== String(i.ver) ? String(dv) : ""; };   // ★ 2026-12-11 Ver. แบบไม่ตรงใบ
              const nVb = o ? o.items.filter((i) => dvOf(i)).length : 0;
              return (
                <div key={j.k} className={`rw-inbox-job ${G.length ? "" : "bad"}`} data-testid="mod-split">
                  <div className="rw-inbox-job-h">{o ? <><Pill tone="mod">ใบ Modify</Pill> <b>{o.roRaw || o.mVer}</b> <span className="rw-muted">อ้างถึง {(j.refs || o.refRos || []).join(", ")}{o.refMods?.length ? ` · ${o.refMods.join(", ")} (ใบ Modify เดิม — ดูอย่างเดียว)` : ""}{o.issuedBy ? ` · โดย ${o.issuedBy}` : ""}{o.date ? ` · ${o.date}` : ""}</span></>
                    : <><Pill tone="muted">แบบ (ไม่มีใบ Modify)</Pill> <b>{j.codes.length} แบบ</b> <span className="rw-muted">โปรเจค {j.project.code} (จากหัวแบบ) · แบบละ 1 ใบ = ใบที่ปล่อย QR ไว้</span></>}
                    {G.length ? <span className="rw-ok">→ แยกเป็น {G.length} ใบ{[...new Set(G.map((g) => g.plan.projectCode).filter(Boolean))].length ? ` ของ ${[...new Set(G.map((g) => g.plan.projectCode).filter(Boolean))].join(", ")}` : ""}: {sum}</span> : <span className="rl-errtxt">→ ไม่พบ Release ที่อ้างถึงในระบบ</span>}</div>
                  {j.rel === "loading" ? <div className="rw-muted small">กำลังตรวจว่าแต่ละเบอร์ปล่อยไว้ใบไหน…</div> : j.rel && j.rel.err ? <div className="rw-muted small">ตรวจจากของที่ปล่อยไม่ได้ ({j.rel.err}) — แยกตาม BOM ของใบ (ใบเลขน้อยสุดที่มีเบอร์นั้น)</div> : null}
                  {j.missRefs.map((m) => <div key={m.ro} className="rw-inbox-job-b">{m.choices.length ? <><span className="rl-errtxt small">{m.ro} มีหลายโปรเจค — เลือก: </span>{m.choices.map((p) => <button key={p.id} type="button" className="btn btn-ghost btn-sm" onClick={() => setRoPick((x) => ({ ...x, [j.k + "|" + m.ro]: p.id }))}>{p.ro} · {p.projectCode || "?"}</button>)}</> : <span className="rl-errtxt small">ไม่พบ Release {m.ro}{o.projectFull || o.projectCode ? ` ของ ${o.projectFull || o.projectCode}` : ""} ในระบบ</span>}</div>)}
                  {G.map((g) => (
                    <div key={g.plan.id} className="rw-inbox-job-b rw-split-row">
                      <b className="rw-mono">{g.plan.ro}</b> {j.refSet && !j.refSet.has(roKey(String(g.plan.ro).split(".")[0])) ? <><Pill tone="warn" title="ใบปะหน้าไม่ได้อ้างถึงใบนี้ แต่เบอร์เหล่านี้ปล่อย / ทำที่ใบนี้จริง → ลิงก์มาให้ (เปลี่ยนได้โดยเปิดใบอื่นเอง)">ใบปะหน้าไม่ได้อ้าง · ทำที่ใบนี้จริง</Pill> </> : null}<span className="rw-muted small">{g.items.length} {j.loose ? "แบบ" : "เบอร์"}:</span> {g.items.map((i) => { const vb = dvOf(i); return <Pill key={i.code} tone={vb ? "warn" : hasDwg(i) ? "ok" : "muted"} title={vb ? "Ver. ในกรอบชื่อแบบ ไม่ตรงกับ Ver. ที่ใบ Modify ระบุ — อาจเป็นแบบของ Modify ครั้งถัดไป" : hasDwg(i) ? "วางแบบแล้ว" : "ยังไม่มีแบบ — เปิด Modify แล้ววางทีหลังได้"}>{i.code}{i.rev ? ` REV.${i.rev}` : ""}{i.ver ? ` Ver.${i.ver}` : ""}{vb ? ` ⚠ แบบที่วางเป็น Ver.${vb}` : hasDwg(i) ? " ✓" : ""}</Pill>; })}
                      {ok ? <span className="rw-split-act">
                        {saved(g) ? <Pill tone="ok">✓ บันทึก Modify แล้ว</Pill> : (host.opened || []).includes(g.plan.id) ? <Pill tone="info">เปิดแล้ว</Pill> : null}
                        <button type="button" className={`btn btn-sm ${saved(g) ? "btn-ghost" : "btn-accent"}`} onClick={() => { markDoc(host, { opened: [...new Set([...(host.opened || []), g.plan.id])] }); onOpenModify(g.plan, filesFor(g), { only: g.items.map((i) => i.code), split: sum, others: G.filter((x) => x !== g).map((x) => ({ ro: x.plan.ro, codes: x.items.map((i) => i.code) })), none: j.split.none.map((i) => i.code) }); }}>✎ เปิด Modify {g.plan.ro} ({g.items.length} {j.loose ? "แบบ" : "เบอร์"})</button>
                      </span> : null}
                    </div>))}
                  {nVb ? <div className="rw-inbox-job-b"><span className="rl-errtxt small" data-testid="inbox-ver-bad">⚠ Ver. ของแบบไม่ตรงกับใบ {nVb} รายการ — ตรวจว่าวางไฟล์แบบถูกครั้งหรือไม่ (แบบที่ใหม่กว่าจะพาของ Modify ครั้งถัดไปมาด้วย)</span></div> : null}
                  {j.split.none.length ? <div className="rw-inbox-job-b"><span className="rl-errtxt small">ไม่พบใน {o ? (j.refs || o.refRos || []).join(", ") : "ใบของโปรเจคนี้"} {j.split.none.length} เบอร์: </span>{j.split.none.map((i) => <Pill key={i.code} tone="bad">{i.code}</Pill>)} <span className="rw-muted small">— เปิด Modify ใบที่ถูกแล้ววางแบบเองได้</span></div> : null}
                  <div className="rw-inbox-job-a">
                    {G.length && !ok ? <button type="button" className="btn btn-accent btn-sm" data-testid="mod-split-ok" onClick={() => markDoc(host, { splitOk: true })}>✓ ยืนยันแยกเป็น {G.length} ใบ</button> : null}
                    {ok ? <span className="rw-muted small">{o ? `เลข ${o.mVer || o.roRaw} เดียวกันทุกใบ · ` : ""}เปิดทีละใบ บันทึกแล้วกลับมาเปิดใบถัดไป</span> : null}
                    {j.loose ? libCtl(j) : null}
                    <button type="button" className="rw-link" onClick={() => removeJob(j)}>เอาออก</button>
                  </div>
                  {libMsg[j.k]?.ok || libMsg[j.k]?.err ? <div className={`rw-msg ${libMsg[j.k].err ? "bad" : "ok"}`} style={{ marginTop: 6 }}>{libMsg[j.k].err || "✓ " + libMsg[j.k].ok}</div> : null}
                </div>);
            }
            if (j.sheet?.type === "modify") return (
              <div key={j.k} className={`rw-inbox-job ${j.plan ? "" : "bad"}`}>
                <div className="rw-inbox-job-h"><Pill tone="mod">ใบ Modify</Pill> <b>{o.roRaw || o.mVer}</b> <span className="rw-muted">อ้างถึง {o.refRo || "?"}{o.issuedBy ? ` · โดย ${o.issuedBy}` : ""}{o.date ? ` · ${o.date}` : ""}</span>
                  {j.plan ? <span className="rw-ok">→ Release {planLabel(j.plan)}</span> : j.choices?.length ? <span className="rl-errtxt">→ {o.refRo} มี {j.choices.length} โปรเจค — เลือกใบที่ถูก</span> : <span className="rl-errtxt">→ ไม่พบ Release {o.refRo || ""}{o.projectFull || o.projectCode ? ` ของ ${o.projectFull || o.projectCode}` : ""} ในระบบ</span>}</div>
                {!j.plan && j.choices?.length ? <ChoosePlan j={j} onPick={(id) => setRoPick((x) => ({ ...x, [j.k]: id }))} projects={projects} /> : null}
                <div className="rw-inbox-job-b">
                  แบบที่แก้ {o.items.length} รายการ: {o.items.map((i) => { const dw = j.drawings.find((d) => sameCode(d.data.code, i.code)); const has = !!dw; const dv = dw?.data?.title?.SHEET_VER; const vb = has && i.ver && dv && String(dv) !== String(i.ver); return <Pill key={i.code} tone={vb ? "warn" : has ? "ok" : "bad"} title={vb ? "Ver. ในกรอบชื่อแบบ ไม่ตรงกับ Ver. ที่ใบ Modify ระบุ — อาจเป็นแบบของ Modify ครั้งถัดไป" : undefined}>{i.code}{i.rev ? ` REV.${i.rev}` : ""}{i.ver ? ` Ver.${i.ver}` : ""} {vb ? `⚠ แบบที่วางเป็น Ver.${dv}` : has ? "✓ มีแบบ" : "✗ ยังไม่มีแบบ"}</Pill>; })}
                  {(() => { const n = o.items.filter((i) => { const dw = j.drawings.find((d) => sameCode(d.data.code, i.code)); const dv = dw?.data?.title?.SHEET_VER; return dw && i.ver && dv && String(dv) !== String(i.ver); }).length; return n ? <div className="rl-errtxt small" data-testid="inbox-ver-bad">⚠ Ver. ของแบบไม่ตรงกับใบ {n} รายการ — ตรวจว่าวางไฟล์แบบถูกครั้งหรือไม่ (แบบที่ใหม่กว่าจะพาของ Modify ครั้งถัดไปมาด้วย)</div> : null; })()}
                  {j.missing.length ? <div className="rw-muted small">ยังไม่มีแบบ {j.missing.length} รายการ — วางเพิ่มได้ หรือเปิด Modify ไปก่อนแล้ววางทีหลัง</div> : null}
                </div>
                <div className="rw-inbox-job-a">
                  {j.plan ? <button type="button" className="btn btn-accent btn-sm" onClick={() => onOpenModify(j.plan, filesOf(j))}>✎ เปิด Modify {j.plan.ro} พร้อมไฟล์ {filesOf(j).length} ไฟล์</button> : null}
                  {j.plan ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenPlan(j.plan)}>เปิดใบ {j.plan.ro}</button> : null}
                  <button type="button" className="rw-link" onClick={() => removeJob(j)}>เอาออก</button>
                </div>
              </div>);
            if (j.sheet?.type === "order") return (
              <div key={j.k} className="rw-inbox-job">
                <div className="rw-inbox-job-h"><Pill tone="part">ใบปะหน้า</Pill> <b>{o.roRaw || o.ro || j.sheet.file.name}</b> <span className="rw-muted">{[o.projectName || o.projectCode, o.zone && `Zone ${o.zone}`, `${o.items.length} รายการ`].filter(Boolean).join(" · ")}</span>
                  {j.plan ? <span className="rw-ok">→ มีใบ {planLabel(j.plan)} แล้ว</span> : j.choices?.length ? <span className="rl-errtxt">→ {o.ro} มีใน {j.choices.length} โปรเจค — เลือกใบที่ถูก (หรือสร้างใหม่)</span> : <span className="rw-muted">→ ยังไม่มีใบนี้ — สร้างใหม่{j.project ? ` ในโปรเจค ${j.project.code}` : ""}</span>}</div>
                {!j.plan && j.choices?.length ? <ChoosePlan j={j} onPick={(id) => setRoPick((x) => ({ ...x, [j.k]: id }))} projects={projects} /> : null}
                <div className="rw-inbox-job-b">{o.items.slice(0, 12).map((i) => { const has = j.drawings.some((d) => sameCode(d.data.code, i.code) || (d.data.kind === "loose" && (d.data.site || []).some((r) => sameCode(r.code, i.code)))); return <Pill key={i.code} tone={has ? "ok" : "muted"}>{i.code} ×{nlen(i.qty)}{has ? " ✓ มีแบบ" : ""}</Pill>; })}{o.items.length > 12 ? <span className="rw-muted small"> … อีก {o.items.length - 12}</span> : null}</div>
                <div className="rw-inbox-job-a">
                  {j.plan ? <button type="button" className="btn btn-accent btn-sm" onClick={() => onAddItems(j.plan, filesOf(j))}>+ เพิ่มรายการใน {j.plan.ro} พร้อมไฟล์</button>
                    : <button type="button" className="btn btn-accent btn-sm" onClick={() => onNewRelease(filesOf(j), j.project ? j.project.id : "")}>+ สร้าง Release {o.ro || ""} จากใบนี้</button>}
                  {j.plan ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpenPlan(j.plan)}>เปิดใบ {j.plan.ro}</button> : null}
                  <button type="button" className="rw-link" onClick={() => removeJob(j)}>เอาออก</button>
                </div>
              </div>);
            return (
              <div key={j.k} className={`rw-inbox-job ${j.none ? "bad" : ""}`}>
                <div className="rw-inbox-job-h"><Pill tone="muted">แบบ (ไม่มีใบกำกับ)</Pill> {j.plan ? <><b>ใช้ใน Release {planLabel(j.plan)}</b></> : <b>{j.project ? `โปรเจค ${j.project.code} — ${j.project.name}` : "ยังไม่รู้โปรเจค"}</b>}{!j.plan ? <span className="rw-muted">· ยังไม่มี Release ที่ใช้แบบนี้</span> : null}</div>
                <div className="rw-inbox-job-b">{j.drawings.map((d) => <Pill key={keyOf(d)} tone="ok">{d.data.code} <small>{d.data.kind === "panel" ? "แผง" : d.data.kind === "sub" ? "ซับ" : d.data.kind === "loose" ? "Site Item+อุปกรณ์" : "พาร์ท"}{d.how ? ` · ${d.how}` : ""}</small></Pill>)}</div>
                <div className="rw-inbox-job-a">
                  {j.plan ? <>
                    <button type="button" className="btn btn-accent btn-sm" onClick={() => onOpenModify(j.plan, filesOf(j))}>✎ Modify {j.plan.ro} ด้วยแบบนี้ (แบบ Rev ใหม่)</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAddItems(j.plan, filesOf(j))}>+ เพิ่มรายการใน {j.plan.ro}</button>
                  </> : null}
                  {libCtl(j)}
                  {j.drawings.some((d) => d.data.kind === "panel") && !j.plan ? <span className="rw-muted small">แบบแผง → ใช้ตอน "ปล่อยงานใหม่" (วางใบปะหน้ามาด้วยจะสร้างให้เลย)</span> : null}
                  <button type="button" className="rw-link" onClick={() => removeJob(j)}>เอาออก</button>
                </div>
                {libMsg[j.k]?.ok || libMsg[j.k]?.err ? <div className={`rw-msg ${libMsg[j.k].err ? "bad" : "ok"}`} style={{ marginTop: 6 }}>{libMsg[j.k].err || "✓ " + libMsg[j.k].ok}</div> : null}
              </div>);
          })}
          {bunkDocs.length ? (
            <div className="rw-inbox-job">
              <div className="rw-inbox-job-h"><Pill tone="panel">ฟอร์มบั้ง (แพ็ก)</Pill> <b>{bunkDocs.length} ไฟล์ · {nf(bunkDocs.reduce((a, x) => a + x.data.n, 0))} บั้ง · {nf(bunkDocs.reduce((a, x) => a + x.data.nU, 0))} ยูนิต</b> <span className="rw-muted">{bunkDocs[0].data.project ? `โปรเจค ${bunkDocs[0].data.project}` : ""}</span></div>
              <div className="rw-inbox-job-b">{bunkDocs.map((x) => <Pill key={x.file.name} tone="muted" title={x.data.sheets.filter((s) => s.used).map((s) => `${s.name}: ${s.used} บั้ง`).join("\n")}>{x.file.name.replace(/\.xlsx?$/i, "")} <small>{x.data.n} บั้ง · {x.data.sheets.filter((s) => s.used).length} ชีต{x.data.first ? ` · ${x.data.first}${x.data.last && x.data.last !== x.data.first ? " → " + x.data.last : ""}` : ""}</small></Pill>)}</div>
              {bunkDocs.some((x) => x.data.warn.length) ? <div className="rw-muted small">⚠ {bunkDocs.flatMap((x) => x.data.warn.map((w) => `${x.file.name}: ${w}`)).join(" · ")}</div> : null}
              <div className="rw-inbox-job-a">
                {onBunk ? <button type="button" className="btn btn-accent btn-sm" onClick={() => onBunk(bunkDocs.map((x) => x.file))}>📦 นำเข้าฟอร์มบั้ง {bunkDocs.length} ไฟล์ (เลือกโปรเจค / เลข Release แล้วบันทึก)</button> : null}
                <button type="button" className="rw-link" onClick={() => setDocs((old) => old.filter((x) => x.type !== "bunk"))}>เอาออก</button>
              </div>
            </div>) : null}
          {bad.length ? <div className="rw-msg bad">✗ อ่านไม่ได้ {bad.length} ไฟล์: {bad.map((x) => `${x.file.name} (${x.note})`).join(" · ")}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
