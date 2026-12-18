// ══════════════════════════════════════════════════════════════════════════
// ปล่อยงานแบบใหม่ — ต่อฐานข้อมูล (ใช้ RPC ที่มีอยู่แล้ว · ยังไม่ต้องรัน migration รอบนี้)
//   create_release_batch  → part_master + releases + QR (ทั้งใบในครั้งเดียว · atomic)
//   authz_update          → part_master.kind (panel / subassembly)
//   authz_set_bom         → BOM ของแผง/ซับ (ลูก = ซับ + พาร์ทที่มี QR)
//   part_master_update    → ชื่อเบอร์ (Description จาก PDF) เฉพาะเบอร์ที่ชื่อยังว่าง/เป็นเลขเบอร์
//   set_release_mdf       → Modify ของทั้งใบ · materials_add_from_release → INV ใหม่เข้า "บันทึก Material"
// ที่อยู่ของแผง: ยังไม่มีคอลัมน์ part_units.address → เก็บในหมายเหตุของ Release แผง ("ที่อยู่: …" เรียงตาม QR ชิ้นที่ 1..n)
// ══════════════════════════════════════════════════════════════════════════
import {
  supabase, listRows, insertRows, createReleaseBatch, releaseOrderExists, updateRow, setBom, getBom, updatePartMaster,
  setReleaseModDate,
  listReleaseIdsOfOrder, setReleaseMdf, addMaterialsFromRelease, getMaterials, getReleaseModifyInfo, applyReleaseModify, revertReleaseModify,
  deleteReleaseCascade, countReleaseStationRecords, applyMaterialWeights,
} from "../supabase.js";
import { getSession } from "../auth.js";
import { getCachedPlans, putCachedPlans } from "./planCache.js";
import { dwgRev, libPdfName, mergeLibPdfs, remapLibPaths, libHistPath, NC, findKey, mergeGluedTwins, QR_CATS, ruleCat, addrNote, projectContext, applyModToPlan, baseOf, findLatest, needOf, roKey, glassQrRows, readPdfFiles, docOfFile, buildBom, healDimB, fillStarFromBase, learnCatPatch, attachProjMat, setPartKind, kindsOf, learnKindPatch, normalizeRO, nextLotNo, normalizeLotNo } from "./releaseCore.js";

// ทำทีละ n งานพร้อมกัน (กันยิง RPC ถล่มทีเดียวหลายร้อยตัว)
async function pool(items, n, fn, onTick) {
  let i = 0, done = 0; const errs = [];
  const run = async () => {
    while (i < items.length) {
      const k = i++;
      try { await fn(items[k], k); } catch (e) { errs.push({ item: items[k], e }); }
      done++; if (onTick) onTick(done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
  return errs;
}
const matKey = (v) => String(v || "").trim().toUpperCase().replace(/\s+/g, "");

// BOM เดิมในระบบของโปรเจค (part_master + bom_components) → รูปแบบเดียวกับที่ได้จาก PDF
//   onlyCodes = จำกัดเฉพาะแผงที่ใช้ในใบนี้ (ซับใต้แผงไล่ต่อให้เอง) · ไม่ส่ง = ทุกแผง/ซับ
// ★ 2026-11-12 ผู้ใช้: หลายตึกใช้รหัสโปรเจคเดียวกัน · ปล่อยงานคนละเลข P แต่ "พาร์ทข้างในบางที่ใช้เหมือนกัน" → ใช้ข้อมูล/แบบของตึกอื่นได้เมื่อตึกนี้ยังไม่มี
//   siblingProjects = โปรเจคอื่นที่รหัสเดียวกัน (ไม่รวมตัวเอง)
export async function siblingProjects(projectId) {
  if (!projectId) return [];
  let all = []; try { all = (await listRows("projects")) || []; } catch (_) { return []; }
  const me = all.find((x) => x.id === projectId); if (!me || !String(me.code || "").trim()) return [];
  return all.filter((x) => x.id !== projectId && safeSeg(x.code) === safeSeg(me.code));
}
//   opts.fallback = ซับ / พาร์ท ที่ตึกนี้ยังไม่มีในคลัง → เอาของตึกอื่นที่รหัสเดียวกันมาใช้ (ติดป้าย from) · แบบ PDF ก็เช่นกัน
//     ใช้ตอนปล่อยงาน / Modify เท่านั้น — หน้า "ซับ / พาร์ท ของโปรเจค" โหลดแบบไม่ fallback (กันเอาของตึกอื่นไปบันทึกเป็นของตึกนี้)
//     แบบแผง (panels) ไม่ fallback — แผงคนละตึกอาจรหัสเดียวกันแต่ BOM ต่างกัน
export async function loadBomLibrary(projectId, onlyCodes = null, onTick, opts = {}) {
  const own = await loadBomLibraryOne(projectId, onlyCodes, onTick);
  if (!opts.fallback) return own;
  let sibs = []; try { sibs = await siblingProjects(projectId); } catch (_) { sibs = []; }
  if (!sibs.length) return own;
  const fb = { subs: [], parts: [], pdfs: [] };
  for (const sp of sibs) {
    let o; try { o = await loadBomLibraryOne(sp.id, null, undefined, true); } catch (_) { continue; }   // ตึกอื่น: เอาแค่ซับ / พาร์ท (ไม่อ่าน BOM แผง)
    const tag = `${sp.code}${sp.name ? " " + sp.name : ""}`;
    for (const key of ["subs", "parts"]) for (const [c, v] of Object.entries(o[key] || {})) if (!findKey(own[key], c)) { own[key][c] = { ...v, from: tag }; fb[key].push(c); }
    const have = new Set((own.pdfs || []).map((d) => `${d.kind}|${NC(d.code)}`));
    for (const d of o.pdfs || []) if (d && d.path && (d.kind === "sub" || d.kind === "part") && !have.has(`${d.kind}|${NC(d.code)}`)) { own.pdfs = [...(own.pdfs || []), { ...d, from: tag }]; have.add(`${d.kind}|${NC(d.code)}`); fb.pdfs.push(d.code); }
  }
  if (fb.subs.length || fb.parts.length || fb.pdfs.length) own.fallback = fb;
  return own;
}
// แบบ PDF ในคลังของโปรเจค + ของตึกอื่นที่รหัสเดียวกัน (ของตึกนี้มาก่อน · ของตึกอื่นติด from) — ใช้กับปุ่ม "ดูแบบ"
//   opts.hist = รวมไฟล์ Rev เก่า (pdfHist) ด้วย — ใช้ตอนเปิดแบบตามเวลา (dwgAsOf)
export async function libPdfsWithFallback(projectId, opts = {}) {
  const r = await listPlans(projectId); const own = [...((r && r.lib && r.lib.pdfs) || []), ...(opts.hist ? ((r && r.lib && r.lib.pdfHist) || []).map((d) => ({ ...d, hist: true })) : [])].filter((x) => x && x.path);
  let sibs = []; try { sibs = await siblingProjects(projectId); } catch (_) { sibs = []; }
  const out = [...own];
  for (const sp of sibs) {
    try { const q = await listPlans(sp.id); for (const d of [...((q && q.lib && q.lib.pdfs) || []), ...(opts.hist ? ((q && q.lib && q.lib.pdfHist) || []).map((x) => ({ ...x, hist: true })) : [])].filter((x) => x && x.path)) out.push({ ...d, from: `${sp.code}${sp.name ? " " + sp.name : ""}` }); } catch (_) { /* ignore */ }
  }
  return out;
}
async function loadBomLibraryOne(projectId, onlyCodes = null, onTick, skipPanels = false) {
  const pms = await listRows("part_master", { filters: { project_id: projectId }, strict: true });
  const byId = new Map(pms.map((p) => [p.id, p]));
  const lib = { panels: {}, subs: {}, parts: {} };
  for (const p of pms) {
    const code = String(p.part_no || "").trim(); if (!code) continue;
    if (p.kind === "panel" || p.kind === "subassembly" || p.kind === "package") continue;
    lib.parts[code] = { d: p.part_name && p.part_name !== code ? p.part_name : "", l: p.default_length_mm ?? null, m: p.inventory_code || p.material || "", k: "part", rev: p.rev || "" };
  }
  const want = onlyCodes ? new Set(onlyCodes.map(NC)) : null;
  const queue = pms.filter((p) => ((p.kind === "panel" && !skipPanels) || p.kind === "subassembly") && (!want || want.has(NC(p.part_no))));
  const seen = new Set();
  while (queue.length) {
    const batch = queue.splice(0, queue.length).filter((p) => !seen.has(p.id));
    batch.forEach((p) => seen.add(p.id));
    const errs = await pool(batch, 6, async (p) => {
      // ★ 2026-12-02 เล่นซ้ำ Release จริง: อ่าน BOM พลาดชั่วคราว (เครือข่าย / ฐานข้อมูลยุ่ง) 11 ใบจาก 639 → สร้าง Release ไม่ได้ทั้งใบ · อ่านซ้ำทีหลังได้ปกติ
      //   → ลองอ่านใหม่สูงสุด 3 ครั้ง (รอ 0.4 / 1.2 วินาที) ก่อนถือว่าอ่านไม่ได้
      let bom; for (let t = 0; ; t++) { try { bom = await getBom(p.id, { strict: true }); break; } catch (e) { if (t >= 2) throw e; await new Promise((r) => setTimeout(r, 400 * (t * 2 + 1))); } }
      const items = (bom || []).map((c) => [c.kind === "subassembly" ? "sub" : "part", String(c.part_no || "").trim(), Number(c.qty) || 0]);
      const code = String(p.part_no || "").trim();
      if (p.kind === "panel") lib.panels[code] = { d: p.part_name && p.part_name !== code ? p.part_name : "", items };
      else lib.subs[code] = { d: p.part_name && p.part_name !== code ? p.part_name : "", l: p.default_length_mm ?? null, f: "", lvl: 1, items };
      // ไล่ซับใต้แผง/ซับ
      for (const c of bom || []) if (c.kind === "subassembly") { const sp = byId.get(c.child_pm_id); if (sp && !seen.has(sp.id)) queue.push(sp); }
    }, onTick);
    if (errs.length) throw new Error(`อ่าน BOM ไม่ได้ ${errs.length} เบอร์ (${errs.slice(0, 3).map((x) => x.item.part_no).join(", ")}${errs[0].e?.message ? ` — ${errs[0].e.message}` : ""})`);
  }
  // หมวด / งานซับ / ใบงาน ที่ office ตั้งไว้ที่ "ซับ / พาร์ท ของโปรเจค" (แถว LIB ใน release_plans)
  try { const r = await listPlans(projectId); if (r.lib) { lib.ov = { catOv: r.lib.catOv || {}, procOv: r.lib.procOv || {}, destOv: r.lib.destOv || {}, partMode: r.lib.partMode || "auto", partGroups: r.lib.partGroups || [] }; lib.libId = r.lib.id; lib.pdfs = r.lib.pdfs || []; lib.lenOk = r.lib.lenOk || {}; lib._pid = projectId; await healPartsFromLibPdfs(lib, pms); delete lib._pid; await healSubsFromLibPdfs(lib, pms, projectId, r.lib); for (const [c, its] of Object.entries(r.lib.subItems || {})) { const sk = Object.keys(lib.subs).find((x) => NC(x) === NC(c)); if (sk) lib.subs[sk].full = its; } for (const [c, k] of Object.entries(r.lib.kinds || {})) { const pk = Object.keys(lib.parts).find((x) => NC(x) === NC(c)); if (pk && k === "hw") lib.parts[pk].k = "hw"; } { const toPart = Object.entries(r.lib.kinds || {}).filter(([, k]) => k === "part").map(([c]) => c); if (toPart.length) { const nb = setPartKind(lib, toPart, "part"); lib.parts = nb.parts; lib.subs = nb.subs; if (lib.panels) lib.panels = nb.panels; } }   /* ★ 2026-12-10 อุปกรณ์ที่ office ย้ายเป็นพาร์ทแล้ว (จำในคลัง) */ for (const [c, un] of Object.entries(r.lib.units || {})) { const pk = Object.keys(lib.parts).find((x) => NC(x) === NC(c)); if (pk && un) { if (un.u) lib.parts[pk].u = un.u; if (un.mm) lib.parts[pk].mm = 1; } }
      // ★ 2026-11-30 DEVELOP SIZE (แผ่นคลี่) จากแบบพาร์ท — part_master ไม่มีช่องนี้ → เก็บในแถว LIB (dev) · เดิมไม่ไหลเข้า Release ที่ดึงจากคลัง (คำนวณแผ่นไม่ได้)
      // ★ 2026-12-01 FINISH จากหัวกระดาษแบบพาร์ท (สีสุดท้าย) — part_master ไม่มีช่องนี้ → เก็บในแถว LIB (fin) · ชนะช่อง FINISH ในตารางของแผง / ซับ
      for (const [c, f] of Object.entries(r.lib.fin || {})) { const pk = Object.keys(lib.parts).find((x) => NC(x) === NC(c)); if (pk && f) { lib.parts[pk].f = String(f); lib.parts[pk].ff = 1; } }
      for (const [c, dv] of Object.entries(r.lib.dev || {})) { const pk = Object.keys(lib.parts).find((x) => NC(x) === NC(c)); if (!pk || !Array.isArray(dv)) continue; const [w, h, inv] = dv; if (Number(w) > 0 && Number(h) > 0) { lib.parts[pk].bw = Number(w); lib.parts[pk].bh = Number(h); } if (inv && !lib.parts[pk].binv) lib.parts[pk].binv = inv; } } } catch (_) { /* ยังไม่รัน migration-release-plans.sql */ }
  fillStarFromBase(lib);   // ★ 2026-12-02 เบอร์มีดาว (Site Item) ได้ INV / BOM ซับจากเบอร์ไม่มีดาว
  mergeGluedTwins(lib.parts);   // ★ 2026-11-30 เบอร์คู่เขียนติด / เว้นวรรค (AP2-416A · AP2-416 A) ได้ข้อมูลเดียวกัน
  return lib;
}

// ★ 2026-11-24 "ทำอะไรก่อนหลังก็ได้ ลิ้งถูกต้องเสมอ": พาร์ทที่มีแบบ PDF อยู่ในคลังของโปรเจค → ติดธง lp (นับว่ามีแบบแล้ว)
//   ถ้าเบอร์นั้นยังไม่มีวัตถุดิบ / ความยาว (เก็บแบบไว้ก่อนแก้บั๊ก หรือเบอร์ถูกสร้างจากแบบซับก่อน) → เปิดไฟล์ในคลังอ่าน INV.CODE / LENGTH มาเติม แล้วบันทึกกลับ (ทำครั้งเดียว · พลาดก็ข้าม)
// ★ 2026-11-24 ผู้ใช้: "ทำแบบซับด้วย" — แบบซับที่วางเก็บเข้าคลังไว้เฉยๆ (มีแต่ไฟล์ · ระบบยังไม่รู้ลูกของซับ) ไม่ว่าจะเก็บก่อนหรือหลังแบบแผง
//   → เปิดไฟล์ในคลังอ่านรายการลูก แล้วบันทึกเป็น BOM ของซับ (ทางเดียวกับ "ซับ / พาร์ท ของโปรเจค") · ทำครั้งเดียวต่อไฟล์ · พลาด = ข้าม ใช้ค่าที่อ่านได้ในรอบนี้
//   ซับที่ระบบรู้ลูกอยู่แล้ว (มี BOM หรือมีรายการลูกในแถว LIB) ไม่แตะ
async function healSubsFromLibPdfs(lib, pms, projectId, libRow) {
  if (typeof File === "undefined" || typeof fetch === "undefined") return;
  const known = new Set(Object.keys((libRow && libRow.subItems) || {}).filter((c) => ((libRow.subItems[c]) || []).length).map(NC));
  const pmBy = new Map((pms || []).map((x) => [NC(x.part_no), x]));
  const todo = [];
  for (const d of lib.pdfs || []) {
    if (!d || d.kind !== "sub" || !d.code || !d.path) continue;
    const k = NC(d.code); if (known.has(k) || _healSeen.has("S|" + d.path + "|" + k)) continue;
    const sk = findKey(lib.subs, d.code); if (sk && (lib.subs[sk].items || []).length) continue;
    todo.push(d);
  }
  const healed = []; const byPath = new Map();
  for (const d of todo.slice(0, 20)) {
    _healSeen.add("S|" + d.path + "|" + NC(d.code));
    try {
      const pm = pmBy.get(NC(d.code));
      if (pm && pm.kind !== "subassembly" && pm.kind !== "part") continue;                       // เป็นแผง / บั้ง = ไม่ใช่ซับ
      if (pm && pm.kind === "subassembly" && ((await getBom(pm.id, { strict: true })) || []).length) continue;   // มี BOM แล้ว (แค่ไม่ได้ถูกโหลดรอบนี้)
      if (!byPath.has(d.path)) { const blob = await (await fetch(await getLibPdfUrl(d.path))).blob(); byPath.set(d.path, await readPdfFiles([new File([blob], String(d.file || "drawing.pdf").split(" › ")[0], { type: "application/pdf" })])); }
      const doc = (byPath.get(d.path) || []).find((y) => y.kind === "sub" && NC(y.code) === NC(d.code)); if (!doc || !(doc.bom || []).length) continue;
      const m = buildBom({ lib, pdfs: [doc], ack: {}, useLib: true });
      const sk = findKey(m.subs, d.code); if (!sk || !(m.subs[sk].items || []).length) continue;
      const old = findKey(lib.subs, d.code); if (old && old !== sk) delete lib.subs[old];
      lib.subs[sk] = { ...m.subs[sk], full: (m.subs[sk].items || []).map((it) => [it[0], it[1], it[2]]) };
      for (const it of m.subs[sk].items) { if (it[0] === "sub") continue; const pk = findKey(m.parts, it[1]); if (pk && !findKey(lib.parts, pk)) lib.parts[pk] = m.parts[pk]; }
      healed.push(sk);
    } catch (_) { /* อ่านไฟล์ไม่ได้ = ข้าม */ }
  }
  if (!healed.length) return;
  try {
    const subs = {}, parts = {};
    for (const sk of healed) { subs[sk] = lib.subs[sk]; for (const it of lib.subs[sk].items) { if (it[0] === "sub") { const k2 = findKey(lib.subs, it[1]); if (k2 && !subs[k2]) subs[k2] = lib.subs[k2]; } else { const pk = findKey(lib.parts, it[1]); if (pk) parts[pk] = lib.parts[pk]; } } }
    const ov = libRow || {};
    await saveLibrary({ projectId, projectCode: ov.projectCode, bom: { panels: {}, subs, parts }, newCodes: new Set(healed.map(NC)), catOv: ov.catOv || {}, procOv: ov.procOv || {}, destOv: ov.destOv || {}, partMode: ov.partMode || "auto", partGroups: ov.partGroups || [], pdfs: [], by: ov.by });
  } catch (_) { /* ไม่มีสิทธิ์บันทึก = ใช้ค่าที่อ่านได้ในรอบนี้ */ }
}
const _healSeen = new Set();   // ไฟล์ที่อ่านแล้วในรอบเปิดแอปนี้ (แบบที่ไม่มี INV.CODE จริงๆ จะไม่ถูกเปิดอ่านซ้ำทุกครั้ง)
async function healPartsFromLibPdfs(lib, pms) {
  const todo = [];
  for (const d of lib.pdfs || []) {
    if (!d || d.kind !== "part" || !d.code) continue;
    // แบบพาร์ทถูกวางเก็บเข้าคลังไว้เฉยๆ (ยังไม่เคยมีเบอร์นี้ในระบบ) → ให้มีเบอร์ในคลังรอบนี้ด้วย ข้อมูลอ่านจากไฟล์
    const pk = findKey(lib.parts, d.code) || (d.path ? (lib.parts[String(d.code).trim()] = { d: "", l: null, m: "", k: "part", rev: d.rev || "" }, String(d.code).trim()) : null); if (!pk) continue;
    const p = lib.parts[pk]; p.lp = 1;
    // ★ 2026-12-08 ผู้ใช้ (A10042 MAL531-5001 A): "สีหายไปไหน" — เดิมอ่านแบบเฉพาะเบอร์ที่ยังไม่มีวัสดุ · มีวัสดุแล้วแต่ไม่มีสี (Finish) / คำอธิบาย = ไม่เคยอ่าน → อ่านด้วย
    if (d.path && (!p.m || !p.f || !p.d) && !_healSeen.has(d.path + "|" + NC(d.code))) { _healSeen.add(d.path + "|" + NC(d.code)); todo.push([d, pk]); }
  }
  if (!todo.length || typeof File === "undefined" || typeof fetch === "undefined") return;
  const pmBy = new Map((pms || []).map((x) => [NC(x.part_no), x])); const byPath = new Map();
  for (const [d, pk] of todo.slice(0, 40)) {
    try {
      if (!byPath.has(d.path)) { const blob = await (await fetch(await getLibPdfUrl(d.path))).blob(); byPath.set(d.path, await readPdfFiles([new File([blob], String(d.file || "drawing.pdf").split(" › ")[0], { type: "application/pdf" })])); }
      const docs = byPath.get(d.path) || []; const doc = docs.find((y) => y.kind === "part" && NC(y.code) === NC(d.code)); if (!doc || !doc.title) continue;
      const inv = String(doc.title["INV.CODE"] || "").trim(); const Ln = parseFloat(String(doc.title.LENGTH || "").replace(/,/g, ""));
      const p = lib.parts[pk]; if (doc.title.FINISH) { p.f = String(doc.title.FINISH).trim(); p.ff = 1; } if (inv && inv !== "-" && !p.m) p.m = inv; if (p.l == null && Number.isFinite(Ln)) p.l = Ln; if (!p.d && doc.title.DESC) p.d = doc.title.DESC;
      const pm = pmBy.get(NC(pk));
      if (!pm && lib._pid) { try { await insertRows("part_master", [{ project_id: lib._pid, part_no: pk, part_name: p.d || pk, material: p.m || null, unit_weight: 0, default_length_mm: p.l ?? null, routing: [], kind: "part" }]); } catch (_) { /* no rights / duplicate */ } }
      if (pm && p.m && !pm.material && !pm.inventory_code) { try { await updatePartMaster(pm.id, { part_name: pm.part_name || pm.part_no, material: p.m, unit_weight: pm.unit_weight ?? 0, default_length_mm: pm.default_length_mm ?? p.l ?? null }); } catch (_) { /* ไม่มีสิทธิ์แก้ = ใช้ค่าที่อ่านได้ในรอบนี้ */ } }
    } catch (_) { /* อ่านไฟล์ไม่ได้ = ข้าม */ }
  }
}

// ═ เก็บ / เปิด ตัวไฟล์ PDF ของซับ-พาร์ท (Storage bucket "release-pdfs" · ต้องรัน migration-release-pdfs.sql) ═
//   path = <projectId>/<sub|part>/<เบอร์>.pdf · อัพซ้ำเบอร์เดิม = ทับไฟล์เดิม
const PDF_BUCKET = "release-pdfs";
const safeSeg = (x) => String(x || "").trim().replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120) || "x";
// ★ 2026-11-30 ชื่อไฟล์มี Rev (<เบอร์>_rev<Rev>.pdf) — Rev ใหม่ไม่ทับไฟล์ Rev เก่า (ใบ / ล็อตเก่ายังเปิดแบบที่ใช้ผลิตได้) · ไม่มี Rev = <เบอร์>.pdf เหมือนเดิม
const pdfRevOf = (d) => (d && d.rev != null ? d.rev : d && d.title ? dwgRev(d) : "");
const libPdfPath = (projectKey, d) => `${safeSeg(projectKey)}/${d.kind === "part" ? "part" : "sub"}/${libPdfName(d.famOf || d.code, pdfRevOf(d))}`;
   // แผ่นหลายเบอร์ (famOf) เก็บไฟล์เดียวในชื่อเบอร์ของแผ่น
// ★ 2026-11-12 R5: โปรเจครหัสเดียวกันหลายตึก → เดิมใช้โฟลเดอร์ <รหัส> ร่วมกัน แบบตึกหนึ่งทับอีกตึก
//   ตอนนี้: รหัสนี้มีโปรเจคเดียว = <รหัส> (เหมือนเดิม) · มีหลายโปรเจค = <รหัส>_<id 8 ตัวแรก> แยกตึก
//   ไฟล์เก่าเปิดจาก path ที่เก็บไว้ในคลัง (pdfs[].path) จึงยังเปิดได้ตามเดิม
const folderCache = new Map();
export async function pdfFolderOf(projectId, projectCode) {
  const code = String(projectCode || "").trim();
  if (!code || !projectId) return String(projectId || code);
  const ck = `${projectId}|${code}`; if (folderCache.has(ck)) return folderCache.get(ck);
  let shared = false;
  try { const all = await listRows("projects"); shared = (all || []).some((x) => x.id !== projectId && safeSeg(x.code) === safeSeg(code)); }
  catch (_) { shared = true; }   // อ่านรายการโปรเจคไม่ได้ = แยกโฟลเดอร์ไว้ก่อน (ปลอดภัยกว่าทับ)
  const f = shared ? `${code}_${String(projectId).slice(0, 8)}` : code;
  folderCache.set(ck, f); return f;
}
async function uploadLibPdf(projectKey, d) {
  const path = libPdfPath(projectKey, d);
  // ★ 2026-12-01 replay: ไฟล์ที่เบราว์เซอร์ไม่รู้ชนิด (type "" — เช่นนามสกุล .PDF บางเครื่อง / ไฟล์จากโฟลเดอร์แชร์) ถูกส่งเป็น octet-stream แล้วที่เก็บไม่รับ
  //   (supabase-js ใช้ชนิดของไฟล์เอง ไม่ใช้ contentType ที่ส่งไป) → ห่อเป็น application/pdf เสมอ
  const body = d._file && d._file.type === "application/pdf" ? d._file : new Blob([d._file], { type: "application/pdf" });
  // ★ 2026-12-08 ผู้ใช้: "กดดูแบบเดิมได้ไหม" (A10042 MTG01-5001: แบบพิมพ์ใหม่ REV. เดิม ชื่อไฟล์เดียวกัน → ทับไฟล์ OLD หายไป)
  //   มีไฟล์เดิมที่ path นี้และขนาดต่าง (คนละไฟล์) → สำเนาเก็บเป็น <เบอร์>@<เวลา>.pdf ก่อนทับ · คืน moved ให้คลังย้ายรายการเดิมไปประวัติ
  let moved = null;
  try {
    const i = path.lastIndexOf("/"); const dir = path.slice(0, i), name = path.slice(i + 1);
    const { data: ls } = await supabase.storage.from(PDF_BUCKET).list(dir, { search: name, limit: 20 });
    const cur = (ls || []).find((x) => x.name === name);
    const size = cur && cur.metadata ? Number(cur.metadata.size) : null;
    if (cur && size != null && size !== Number(body.size)) {
      const hp = libHistPath(path, cur.updated_at || cur.created_at);
      const { error: ce } = await supabase.storage.from(PDF_BUCKET).copy(path, hp);
      if (!ce) moved = hp; else console.warn("keep old drawing", ce);
    }
  } catch (e) { console.warn("keep old drawing", e); }
  const { error } = await supabase.storage.from(PDF_BUCKET).upload(path, body, { contentType: "application/pdf", upsert: true });
  if (error) throw error;
  if (moved) _libMoves.set(path, moved);
  return path;
}
const _libMoves = new Map();   // path ที่ถูกทับรอบนี้ → path สำเนาไฟล์เดิม (รายการคลังเดิมชี้ไปสำเนา = ยังเปิดแบบเดิมได้)
const takeLibMoves = () => { const m = new Map(_libMoves); _libMoves.clear(); return m; };
// ดูโฟลเดอร์ใน Storage (เฉพาะ bucket ที่ระบุ) · คืน [{ name, file:boolean, size, updated }] โฟลเดอร์มาก่อน
const BROWSE_OK = new Set([PDF_BUCKET, "packing-photos"]);
// ★ 2026-11-24 ผู้ใช้: "ตอนลบ release หรือตอนลบ project pdf ไม่ลบด้วย" — ลบตัวไฟล์ในที่เก็บ (ต้องรัน migration-pdf-delete-2026-11-24.sql ให้มีสิทธิ์ลบ)
export async function removePdfFiles(paths) {
  const u = [...new Set((paths || []).filter(Boolean))]; let n = 0;
  for (let i = 0; i < u.length; i += 100) { const { data, error } = await supabase.storage.from(PDF_BUCKET).remove(u.slice(i, i + 100)); if (error) throw error; n += (data || []).length; }
  return { asked: u.length, removed: n };
}
// ไฟล์ PDF ทั้งหมดของโปรเจค (เรียก "ก่อน" ลบโปรเจค — ลบแล้วอ่านคลังไม่ได้) : ที่อยู่ในคลัง + ที่ค้างในโฟลเดอร์ของโปรเจค
//   โฟลเดอร์ = ของโปรเจคนี้โปรเจคเดียว (pdfFolderOf) · ไฟล์เก่าในโฟลเดอร์ที่ใช้ร่วมกับโปรเจครหัสเดียวกันไม่แตะ
export async function projectPdfPaths(projectId, projectCode) {
  const folder = safeSeg(await pdfFolderOf(projectId, projectCode)); const out = new Set();
  try { const r = await listPlans(projectId); for (const d of [...((r && r.lib && r.lib.pdfs) || []), ...((r && r.lib && r.lib.pdfHist) || [])]) if (d && d.path && String(d.path).startsWith(folder + "/")) out.add(d.path); } catch (_) { /* ไม่มีคลัง */ }
  for (const sub of ["part", "sub"]) { for (let off = 0; off < 50000; off += 1000) { let n = 0; try { const { data } = await supabase.storage.from(PDF_BUCKET).list(`${folder}/${sub}`, { limit: 1000, offset: off }); n = (data || []).length; for (const x of data || []) if (x && x.id && x.name) out.add(`${folder}/${sub}/${x.name}`); } catch (_) { /* ignore */ } if (n < 1000) break; } }
  return [...out];
}
// ลบใบ Release (ไม่มีล็อตเหลือ) → ไฟล์แบบในคลังของเบอร์ที่ "ใบนี้ใช้ใบเดียว" ลบด้วย · เบอร์ที่ใบอื่นของโปรเจคยังใช้ = เก็บไว้
//   คืน { paths, keepPdfs, lib } สำหรับลบหลังลบใบสำเร็จ
async function planOnlyPdfs(plan) {
  const r = await listPlans(plan.projectId); const lib = r && r.lib; if (!lib || !(lib.pdfs || []).length) return null;
  const codesOf = (p) => { const s = new Set(); for (const d of p.pdfs || []) if (d && d.code) s.add(NC(d.code)); const b = p.bom || {}; for (const k of ["panels", "subs", "parts"]) for (const c of Object.keys(b[k] || {})) s.add(NC(c)); for (const u of p.units || []) if (u && u.unit) s.add(NC(u.unit)); for (const x of p.picks || []) if (x && x.code) s.add(NC(x.code)); for (const x of p.extra || []) if (x && x.code) s.add(NC(x.code)); return s; };
  const mine = codesOf(plan); const used = new Set();
  for (const p of r.plans || []) { if (p.id === plan.id) continue; for (const c of codesOf(p)) used.add(c); }
  const only = (d) => d && d.code && mine.has(NC(d.code)) && !used.has(NC(d.code));
  const drop = (lib.pdfs || []).filter(only), dropHist = (lib.pdfHist || []).filter(only);   // ★ 2026-11-30 ไฟล์ Rev เก่าของเบอร์เหล่านั้นด้วย
  if (!drop.length && !dropHist.length) return null;
  const keepPdfs = (lib.pdfs || []).filter((d) => !drop.includes(d)); const keepHist = (lib.pdfHist || []).filter((d) => !dropHist.includes(d));
  const stillUsed = new Set([...keepPdfs, ...keepHist].map((d) => d.path).filter(Boolean));
  return { lib, keepPdfs, keepHist, paths: [...new Set([...drop, ...dropHist].map((d) => d.path).filter((x) => x && !stillUsed.has(x)))], n: drop.length };
}
export async function listStorage(bucket, prefix = "") {
  if (!BROWSE_OK.has(bucket)) throw new Error("bucket not allowed");
  const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 500, sortBy: { column: "name", order: "asc" } });
  if (error) throw error;
  return (data || []).filter((x) => x.name !== ".emptyFolderPlaceholder").map((x) => ({ name: x.name, file: !!x.id, size: x.metadata?.size ?? null, updated: x.updated_at || x.created_at || null }))
    .sort((a, b) => (a.file === b.file ? 0 : a.file ? 1 : -1));
}
export async function signedUrls(bucket, paths) {
  if (!BROWSE_OK.has(bucket)) throw new Error("bucket not allowed");
  const { data, error } = await supabase.storage.from(bucket).createSignedUrls(paths, 600);
  if (error) throw error;
  const m = {}; for (const x of data || []) if (x.signedUrl) m[x.path] = x.signedUrl;
  return m;
}
// ★ 2026-11-17 ผู้ใช้: "fab ให้เป็นเบอร์พาร์ท จะได้หางานเวลาเปิดหลายอัน" — ชื่อแท็บของ PDF เดิมมาจากชื่อในไฟล์ ("Fab" ทุกแท็บ)
//   → เปิดเป็นหน้าเปล่าที่ตั้งชื่อแท็บ = เบอร์ แล้วฝัง PDF เต็มหน้า · w = หน้าต่างที่เปิดไว้ก่อน (window.open("", "_blank")) หรือ null
export function showPdfTab(w, url, title) {
  const win = w || window.open("", "_blank"); if (!win) { window.open(url, "_blank", "noopener"); return; }
  try {
    const d = win.document; d.open();
    d.write("<!doctype html><html><head><meta charset=\"utf-8\"><title></title><style>html,body{margin:0;height:100%;background:#525659}iframe,embed{border:0;width:100%;height:100%;display:block}</style></head><body><iframe id=\"f\" title=\"PDF\"></iframe></body></html>");
    d.close(); d.title = String(title || "PDF"); d.getElementById("f").src = url;
  } catch (_) { win.location.href = url; }
}
// ★ 2026-12-04 แบบจากไฟล์หลายหน้า (รายการคลังมี page) → เปิดตรงหน้านั้น (#page= ใช้ได้กับตัวเปิด PDF ของ Chrome / Edge)
export const pdfPageUrl = (url, page) => (Number(page) > 1 ? `${url}#page=${Number(page)}` : url);
export async function getLibPdfUrl(path) {
  const { data, error } = await supabase.storage.from(PDF_BUCKET).createSignedUrl(path, 600);
  if (error) throw error;
  return data.signedUrl;
}
export async function downloadLibPdf(path, name = "file.pdf") {
  const { data, error } = await supabase.storage.from(PDF_BUCKET).download(path);
  if (error) throw error;
  return new File([data], name, { type: "application/pdf" });
}

export async function orderExists(projectId, ro) { return releaseOrderExists(projectId, ro); }

// ══ บันทึกทั้งใบ ══
//   payload = { projectId, releaseOrder, releaseDate(ISO), userId, modNo, note, plan, bomSave, make:{panels,subs,parts} }
//   resume  = ผลจากรอบก่อนที่ค้าง (batch ผ่านแล้ว) → ทำเฉพาะขั้นที่เหลือ ไม่สร้าง QR ซ้ำ
export async function saveRelease(payload, onProgress = () => {}, resume = null) {
  const { projectId, releaseOrder: ro, releaseDate, userId, modNo, note, plan, bomSave, make } = payload;
  const st = resume ? { ...resume } : { batch: false, kinds: false, boms: false, names: false, mdf: false, mats: false, errors: [] };
  st.errors = [];
  const rows = [];
  let wOf = () => 0;
  if (make.parts && !st.batch) { try { wOf = await weightIndex(projectId); } catch (_) { /* ไม่มีบันทึก Material = น้ำหนัก 0 */ } }
  if (make.parts) for (const p of plan.parts) rows.push({ code: p.code, qty: Math.round(p.qty), unit_weight: wOf(p.inv, p.l) || 0, length_mm: p.l ?? null, material: p.inv || null, remark: null, routing: [] });
  if (make.subs) for (const s of plan.subs) rows.push({ code: s.code, qty: Math.round(s.qty), unit_weight: 0, length_mm: s.l ?? null, material: null, remark: s.proc ? `งาน: ${s.proc}` : null, routing: [] });
  if (make.panels) for (const p of plan.panels) rows.push({ code: p.code, qty: p.qty, unit_weight: 0, length_mm: null, material: null, remark: [note, addrNote(p.addrs)].filter(Boolean).join(" · "), routing: [] });
  if (!rows.length) throw new Error("ไม่มีรายการที่จะปล่อยงาน");

  // 1) ปล่อยงานทั้งใบ (atomic) — กันซ้ำ: ถ้าเลขนี้มีแล้วและไม่ใช่การทำต่อ = หยุด
  if (!st.batch) {
    onProgress("ตรวจเลข Release ซ้ำ…");
    if (await releaseOrderExists(projectId, ro)) { const e = new Error(`Release Order "${ro}" มีอยู่แล้วในโปรเจคนี้ — ถ้าเพิ่งกดแล้วเน็ตหลุด อาจบันทึกไปแล้ว · ตรวจในรายการ Release ก่อน`); e.code = "exists"; throw e; }
    onProgress(`สร้าง Release + QR (${rows.length} เบอร์)…`);
    st.res = await createReleaseBatch({ projectId, releaseOrder: ro, releaseDate, releasedBy: userId, makeQr: true, rows });
    st.batch = true;
  }
  // 2) ชนิดเบอร์ + BOM
  onProgress("อ่านเบอร์ในโปรเจค…");
  const pms = await listRows("part_master", { filters: { project_id: projectId }, strict: true });
  const pmBy = new Map(pms.map((p) => [NC(p.part_no), p]));
  if (!st.kinds) {
    const want = [];
    if (make.panels) for (const p of plan.panels) want.push([p.code, "panel"]);
    for (const s of plan.subs) want.push([s.code, "subassembly"]);
    const todo = want.filter(([c, k]) => { const pm = pmBy.get(NC(c)); return pm && pm.kind !== k; });
    const errs = await pool(todo, 6, async ([c, k]) => { await updateRow("part_master", pmBy.get(NC(c)).id, { kind: k }); }, (d, n) => onProgress(`ตั้งชนิดเบอร์ ${d}/${n}`));
    if (errs.length) st.errors.push(`ตั้งชนิดไม่สำเร็จ ${errs.length} เบอร์ (${errs.slice(0, 4).map((x) => x.item[0]).join(", ")})`); else st.kinds = true;
  }
  if (!st.boms) {
    const missing = [];
    const jobs = bomSave.list.map((b) => {
      const parent = pmBy.get(NC(b.code));
      // ลูกที่ไม่ได้ปล่อยในใบนี้ (ติ๊กไม่ปล่อยชนิดนั้น) และยังไม่มีในระบบ = ข้ามเงียบๆ · ชนิดที่ปล่อยแล้วแต่หาไม่เจอ = แจ้ง
      const comps = b.children.map((c) => { const pm = pmBy.get(NC(c.code)); if (!pm && (c.kind === "sub" ? make.subs : make.parts)) missing.push(`${b.code} › ${c.code}`); return pm ? { child_pm_id: pm.id, qty: c.qty } : null; }).filter(Boolean);
      return { code: b.code, parent, comps };
    }).filter((j) => j.parent && j.comps.length);
    const errs = await pool(jobs, 4, async (j) => { const r = await setBom(j.parent.id, j.comps, "release"); if (r && r.ok === false) throw new Error(r.reason || "set_bom"); }, (d, n) => onProgress(`ตั้ง BOM ${d}/${n}`));
    if (missing.length) st.errors.push(`ลูกที่ยังไม่มีในระบบ ${missing.length} รายการ (ข้ามใน BOM): ${missing.slice(0, 4).join(", ")}${missing.length > 4 ? " …" : ""}`);
    if (errs.length) st.errors.push(`ตั้ง BOM ไม่สำเร็จ ${errs.length} เบอร์ (${errs.slice(0, 4).map((x) => x.item.code).join(", ")})`); else st.boms = true;
  }
  // 3) ชื่อเบอร์ (Description จาก PDF) — เฉพาะเบอร์ที่ชื่อยังว่าง/เท่ากับเลขเบอร์ · ส่งค่าเดิมกลับไปทุกช่อง (ไม่ทับ Material/น้ำหนัก)
  if (!st.names) {
    const want = [...plan.parts, ...plan.subs, ...(make.panels ? plan.panels : [])].filter((x) => x.d);
    const todo = want.map((x) => [x, pmBy.get(NC(x.code))]).filter(([x, pm]) => pm && (!pm.part_name || NC(pm.part_name) === NC(pm.part_no)) && NC(x.d) !== NC(pm.part_no));
    const errs = await pool(todo, 6, async ([x, pm]) => {
      await updatePartMaster(pm.id, { part_name: x.d, material: pm.material ?? null, unit_weight: pm.unit_weight ?? 0, default_length_mm: pm.default_length_mm ?? null });
    }, (d, n) => onProgress(`เติมชื่อเบอร์ ${d}/${n}`));
    if (errs.length) st.errors.push(`เติมชื่อเบอร์ไม่สำเร็จ ${errs.length} เบอร์ (ไม่กระทบ QR)`); st.names = true;
  }
  // 4) Modify ทั้งใบ + INV เข้า "บันทึก Material" (พลาดไม่กระทบ Release)
  if (!st.mdf) {
    try { const ids = await listReleaseIdsOfOrder(projectId, ro); await setReleaseMdf(ids, String(modNo || "").trim() || "0"); } catch (_) { /* DB เก่ายังไม่มี releases.mdf_no */ }
    st.mdf = true;
  }
  if (!st.mats && make.parts) {
    try {
      const invs = [...new Set(plan.parts.map((p) => p.inv).filter(Boolean))].map((inv) => ({ inv, wpm: null }));
      if (invs.length) await addMaterialsFromRelease(projectId, ro, invs);
    } catch (_) { /* ignore */ }
    st.mats = true;
  }
  // ★ 2026-12-01 ชิ้นงานพับจากแผ่น (แผ่นคลี่ × กก./ตร.ม.) + Weight/M ที่เพิ่งมี — เติมน้ำหนักที่ยังเป็น 0
  if (make.parts && projectId) { try { await applyMaterialWeights(projectId, false); } catch (_) { /* ยังไม่รัน migration */ } }
  return st;
}

// น้ำหนักต่อชิ้น = Weight/M (บันทึก Material: โปรเจคก่อน → Center Stock) × ยาว — ไม่มีค่า = 0 (เติมทีหลังได้)
export async function weightIndex(projectId) {
  const res = await getMaterials(projectId);
  const idx = new Map();
  if (res && res.ok) {
    for (const m of res.center || []) { const w = Number(m.weight_per_m); if (w > 0) idx.set(matKey(m.inv_code), w); }
    for (const m of res.project || []) { const w = Number(m.weight_per_m); if (w > 0) idx.set(matKey(m.inv_code), w); }
  }
  return (inv, len) => { const w = idx.get(matKey(inv)); return w && len ? Number(((len / 1000) * w).toFixed(4)) : 0; };
}


// ══════════════════════════════════════════════════════════════════════════
// แผน Release + ปล่อยเป็นล็อต (ต้องรัน migration-release-plans.sql ก่อน)
// ══════════════════════════════════════════════════════════════════════════
const tok = () => getSession()?.token || null;
const missingFn = (e) => !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(String(e.message || "")));
function notInstalled() { const e = new Error("ยังไม่ได้รัน migration-release-plans.sql"); e.code = "not_installed"; return e; }

// ★ 2026-12-04 ผู้ใช้: "ปรับความเร็วขึ้นอีก 10 เท่า" — ใบ Release ทั้งโปรเจค (MB ต่อครั้ง) ถูกโหลดซ้ำหลายรอบในหน้าเดียว
//   (เปิดใบ · ดูแบบทุกครั้ง · คลังแบบ · ตรวจก่อนปล่อย …) → เก็บไว้ 15 วินาที + ขอพร้อมกันได้ก้อนเดียว · บันทึก / ลบใบ = ล้างทันที
//   แต่ละครั้งได้สำเนาใหม่ (แก้ในหน้าไม่ปนกัน) · คนอื่นแก้ในช่วงนั้น = บันทึกยังกันทับด้วย _at เหมือนเดิม
const PLAN_TTL = 15000;
const _planCache = new Map();   // projectId|"*" → { t, p: Promise<rows> }
export function invalidatePlans() { _planCache.clear(); }
async function planRows(projectId) {
  const key = projectId || "*"; const hit = _planCache.get(key);
  if (hit && Date.now() - hit.t < PLAN_TTL) return hit.p;
  const p = planRowsDelta(projectId);
  _planCache.set(key, { t: Date.now(), p });
  p.catch(() => { if (_planCache.get(key)?.p === p) _planCache.delete(key); });
  return p;
}
// ★ 2026-12-04 รอบ 3: ถามแค่ "ใบไหนเปลี่ยน" (release_plan_meta) → ดาวน์โหลดเฉพาะใบที่เปลี่ยน / ยังไม่มีในเครื่อง (release_plan_list_ids)
//   ยังไม่ได้รัน migration-plan-delta-2026-12-04.sql / ที่เก็บในเครื่องใช้ไม่ได้ = ดึงทั้งหมดแบบเดิม
let _deltaOff = false;
async function planRowsFull(projectId) {
  const { data, error } = await supabase.rpc("release_plan_list", { p_token: tok(), p_project_id: projectId || null }); if (error) throw error; return data || [];
}
async function planRowsDelta(projectId) {
  if (_deltaOff) return planRowsFull(projectId);
  const { data: meta, error } = await supabase.rpc("release_plan_meta", { p_token: tok(), p_project_id: projectId || null });
  if (error) { if (missingFn(error)) { _deltaOff = true; return planRowsFull(projectId); } throw error; }
  const list = meta || []; const ids = list.map((m) => m.id);
  let have; try { have = await getCachedPlans(ids); } catch (_) { have = new Map(); }
  const need = list.filter((m) => { const c = have.get(m.id); return !c || String(c.updated_at || "") !== String(m.updated_at || ""); }).map((m) => m.id);
  if (need.length) {
    const got = [];
    for (let i = 0; i < need.length; i += 60) {   // ทีละ 60 ใบ (ไม่ให้คำตอบก้อนเดียวใหญ่เกิน)
      const { data, error: e2 } = await supabase.rpc("release_plan_list_ids", { p_token: tok(), p_ids: need.slice(i, i + 60) });
      if (e2) { if (missingFn(e2)) { _deltaOff = true; return planRowsFull(projectId); } throw e2; }
      got.push(...(data || []));
    }
    for (const r of got) have.set(r.id, r);
    try { await putCachedPlans(got); } catch (_) { /* ที่เก็บเต็ม / ใช้ไม่ได้ = ไม่เก็บ */ }
  }
  // ลำดับ + รหัสโปรเจค / ชื่อคนสร้าง ปัจจุบันตาม meta (เปลี่ยนรหัสโปรเจคไม่ทำให้ใบเปลี่ยนเวลา)
  const out = []; for (const m of list) { const r = have.get(m.id); if (r) out.push({ ...r, project_code: m.project_code, created_by_name: m.created_by_name }); }
  return out;
}
const cloneRows = (rows) => (typeof structuredClone === "function" ? structuredClone(rows) : JSON.parse(JSON.stringify(rows)));
export async function listPlans(projectId = null) {
  let data;
  try { data = cloneRows(await planRows(projectId)); }
  catch (error) { if (missingFn(error)) return { ok: false, reason: "not_installed", plans: [] }; throw error; }
  // ★ 2026-11-09 projectCode = รหัสโปรเจคปัจจุบันจาก DB (ในแผนเป็นรหัสตอนสร้าง — เปลี่ยนรหัสโปรเจคแล้วล็อตไม่เข้าใบหลัก เห็นเลขเดียวกันสองแถว)
  // ★ 2026-11-12 R1: _at = updated_at ของแถวตอนโหลด — ติดไปกับใบ (และทุกสำเนาที่แก้ต่อจากใบนี้) · updatePlan ส่งกลับไปเทียบ ไม่ตรง = มีคนแก้ไปก่อน → ไม่บันทึกทับ
  const all = (data || []).map((r) => ({ ...(r.plan || {}), _at: r.updated_at || null, id: r.id, projectId: r.project_id, ro: r.release_order, status: r.status, by: (r.plan && r.plan.by) || r.created_by_name || "", ...(r.project_code ? { projectCode: r.project_code } : {}) }));
  for (const p of all) { healDimB(p.bom); if (p.draft) healDimB(p.draft.bom); }
  for (const p of all) if (p.id && p.kind !== "lib" && p.kind !== "draft") _catSeen.set(p.id, { ...(p.catOv || {}) });
  for (const p of all) if (p.id && p.kind !== "lib" && p.kind !== "draft") _kindSeen.set(p.id, kindsOf(p.bom));   // ★ 2026-12-10 ชนิดเบอร์ของใบตอนโหลด → updatePlan เทียบ (ย้ายอุปกรณ์ ↔ พาร์ท → จำในคลัง)   // ★ 2026-12-02 หมวดของใบตอนโหลด → updatePlan เทียบว่าย้ายเบอร์ไหน   // ★ 2026-12-02 ใบก่อนแก้บั๊ก DIM.B: ค่าสูงปนในช่อง Finish → แยกกลับ
  // แถว LIB = คลังซับ/พาร์ทของโปรเจค (ไม่ใช่ Release) → แยกออก · แถว DRAFT = ร่าง "ปล่อยงานใหม่" ของผู้ใช้ (★ 2026-11-10) → แยกออก
  const isDraft = (p) => p.kind === "draft" || /^DRAFT:/i.test(String(p.ro));
  const plans = attachProjMat(all.filter((p) => p.kind !== "lib" && String(p.ro).toUpperCase() !== "LIB" && !isDraft(p)));
  return { ok: true, plans, lib: all.find((p) => p.kind === "lib" || String(p.ro).toUpperCase() === "LIB") || null, drafts: all.filter(isDraft) };
}
// ★ 2026-11-10 ร่าง "ปล่อยงานใหม่" เก็บบนเซิร์ฟเวอร์ด้วย (แถว release_plans · ro = "DRAFT:<employee id>" ต่อโปรเจค · plan.kind = "draft")
//   → เปิดจากเครื่องอื่นแล้วกด "ทำต่อ" ได้ (เดิมอยู่แค่ localStorage ของเครื่องที่พิมพ์) · เก็บได้เมื่อเลือกโปรเจคแล้ว (แถวต้องมี project_id)
const draftRo = (userId) => `DRAFT:${userId}`;
export async function listDrafts(userId) {
  if (!userId) return [];
  // ★ 2026-12-04 ความเร็ว: ดึงเฉพาะร่างของผู้ใช้ (migration-plan-by-ro-2026-12-04.sql) · ยังไม่ได้รัน = ดึงทุกใบแบบเดิม
  const { data, error } = await supabase.rpc("release_plan_list_ro", { p_token: tok(), p_release_order: draftRo(userId) });
  if (!error) return (data || []).map((x) => ({ ...(x.plan || {}), id: x.id, projectId: x.project_id, ro: x.release_order, status: x.status }))
    .filter((d) => d.status !== "cancelled").map((d) => ({ ...d.draft, serverId: d.id, projectId: d.projectId }));
  if (!missingFn(error)) throw error;
  const r = await listPlans(null); if (!r.ok) return [];
  return (r.drafts || []).filter((d) => String(d.ro).toUpperCase() === draftRo(userId).toUpperCase() && d.status !== "cancelled").map((d) => ({ ...d.draft, serverId: d.id, projectId: d.projectId }));
}
export async function saveDraft({ projectId, userId, draft, id = null }) {
  if (!projectId || !userId) return null;
  const body = { kind: "draft", by: draft.by || "", at: draft.at, draft };
  try { const r = await planRpc(projectId, draftRo(userId), body, id); return r.id || id; }
  catch (e) {
    if (e.code !== "exists") throw e;
    const cur = (await listDrafts(userId)).find((d) => d.projectId === projectId); if (!cur) throw e;
    const r = await planRpc(projectId, draftRo(userId), body, cur.serverId); return r.id || cur.serverId;
  }
}
export async function dropDraft(id) {
  if (!id) return;
  invalidatePlans();
  const { data, error } = await supabase.rpc("release_plan_set_status", { p_token: tok(), p_id: id, p_status: "cancelled", p_keep_lots: true });
  if (error) { if (missingFn(error)) return; throw error; }
  return data;
}
async function planRpc(projectId, ro, plan0, id = null, baseAt = null) {
  invalidatePlans();
  const { _projMat: _pm, ...plan } = plan0 || {};   // ★ 2026-12-03 วัสดุจาก Modify ใบอื่น (คิดตอนโหลด) — ไม่บันทึกลงใบ
  const args = { p_token: tok(), p_project_id: projectId, p_release_order: ro, p_plan: plan, p_id: id };
  let { data, error } = await supabase.rpc("release_plan_save", baseAt ? { ...args, p_base_at: baseAt } : args);
  // ฐานข้อมูลยังไม่ได้รัน migration-critical-fixes-2026-11-12.sql (ไม่มี p_base_at) → บันทึกแบบเดิม
  if (error && baseAt && missingFn(error)) ({ data, error } = await supabase.rpc("release_plan_save", args));
  if (error) { if (missingFn(error)) throw notInstalled(); throw error; }
  if (data && data.ok === false && data.reason === "conflict") {
    const t = data.updated_at ? new Date(data.updated_at).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }) : "";
    const e = new Error(`ใบ ${ro} ถูกแก้${data.updated_by_name ? `โดย ${data.updated_by_name}` : "จากที่อื่น"}${t ? ` เมื่อ ${t}` : ""} หลังจากคุณเปิดใบนี้ — ไม่ได้บันทึกทับ · โหลดใบล่าสุดให้แล้ว แก้ใหม่อีกครั้ง`);
    e.code = "conflict"; throw e;
  }
  if (data && data.ok === false) { const e = new Error(data.reason === "duplicate" ? `Release ${ro} มีอยู่แล้ว` : `บันทึกแผนไม่สำเร็จ (${data.reason})`); e.code = data.reason === "duplicate" ? "exists" : data.reason; throw e; }
  invalidatePlans();
  return data || {};
}
// ★ 2026-11-09 ลบใบหลัก (status = cancelled) — ได้เฉพาะใบที่ไม่มีล็อตเหลือ · ลบแล้วใช้เลขเดิมลงใหม่ได้
//   (ต้องรัน migration-release-plans.sql รอบใหม่ — ฝั่ง DB เช็คล็อต + ปลดเลขซ้ำ)
//   keepLots = ลบเฉพาะใบหลัก ล็อตที่ปล่อยแล้ว (QR) อยู่ครบ — เช่น สร้างใบหลักซ้ำโดยไม่ตั้งใจ
export async function deletePlan(plan, { keepLots = false } = {}) {
  // ★ 2026-12-08 ผู้ใช้ "ให้หายไปได้ แต่ก็สามารถกู้คืนได้" → ลบ = ย้ายไปถังขยะ (status cancelled) · ไฟล์แบบยังเก็บไว้ (กู้คืนแล้วดูแบบได้)
  //   ไฟล์ PDF ที่ใบนี้ใช้ใบเดียว ลบตอน "ลบถาวร" จากถังขยะ (purgePlan) — เดิมลบทันทีตอนลบใบ (2026-11-24)
  invalidatePlans();
  const { data, error } = await supabase.rpc("release_plan_set_status", { p_token: tok(), p_id: plan.id, p_status: "cancelled", ...(keepLots ? { p_keep_lots: true } : {}) });
  if (error) { if (missingFn(error)) throw notInstalled(); throw error; }
  if (data && data.ok === false) {
    const e = new Error(data.reason === "has_lots" ? `${plan.ro} ยังมีล็อตที่ปล่อยแล้ว — ลบล็อตทั้งหมดก่อน แล้วจึงลบใบหลัก` : data.reason === "admin_only" ? `ลบใบหลัก ${plan.ro} ได้เฉพาะแอดมิน` : `ลบใบ ${plan.ro} ไม่สำเร็จ (${data.reason})`);
    e.code = data.reason; throw e;
  }
  return true;
}
// ★ 2026-12-08 ถังขยะใบหลัก: รายการใบที่ลบ · กู้คืน · ลบถาวร (ต้องรัน migration-plan-trash-2026-12-08.sql)
export async function listDeletedPlans(projectId) {
  if (!projectId) return [];
  const { data, error } = await supabase.rpc("release_plan_list_deleted", { p_token: tok(), p_project_id: projectId });
  if (error) { if (missingFn(error)) throw notInstalled(); throw error; }
  return (data || []).map((r) => ({ id: r.id, projectId: r.project_id, ro: r.release_order, deletedAt: r.deleted_at, deletedBy: r.deleted_by_name || "", createdAt: r.created_at, date: r.date || "", units: r.units || 0, mods: r.mods || 0, taken: !!r.taken, plan: { ...(r.plan || {}), id: r.id, projectId: r.project_id, ro: r.release_order } }));
}
// ★ 2026-12-10 ถังขยะล็อต (migration-lot-trash-2026-12-10.sql): ล็อตที่ยังไม่มีสแกน ยกเลิกการปล่อยแล้วลงถัง · กู้คืน = แถว + QR เดิม
const LOT_TRASH_WHY = { lot_taken: "เลขล็อตนี้มีล็อตใหม่ใช้อยู่แล้ว — ลบล็อตนั้นก่อน แล้วค่อยกู้คืน", mods_taken: "เลขล็อตนี้มีประวัติ Modify ใหม่แล้ว — กู้คืนไม่ได้", qr_taken: "QR ของล็อตนี้ถูกใช้ไปแล้ว — กู้คืนไม่ได้", part_gone: "เบอร์ของล็อตนี้ถูกลบออกจากโปรเจคแล้ว — กู้คืนไม่ได้", not_found: "ไม่พบล็อตนี้ในถังขยะ (อาจถูกกู้ / ลบไปแล้ว)", part_taken: "เบอร์นี้ถูกปล่อยเข้าล็อตเดิมใหม่แล้ว — กู้คืนแล้วจะได้เบอร์ซ้ำ 2 แถว · ยกเลิกแถวใหม่ก่อน แล้วค่อยกู้คืน" };
export async function listDeletedLots(projectId) {
  if (!projectId) return [];
  const { data, error } = await supabase.rpc("release_trash_list", { p_token: tok(), p_project_id: projectId });
  if (error) { if (missingFn(error)) return []; throw error; }
  return (data || []).map((r) => ({ batch: r.batch, ro: r.release_order, closed: !!r.closed, rows: r.rows || 0, qty: Number(r.qty) || 0, qr: r.qr || 0, parts: r.parts || [], deletedAt: r.deleted_at, deletedBy: r.deleted_by_name || "", mods: !!r.mods, taken: !!r.taken }));
}
async function lotTrashRpc(fn, projectId, batch) {
  const { data, error } = await supabase.rpc(fn, { p_token: tok(), p_project_id: projectId, p_batch: batch });
  if (error) { if (missingFn(error)) throw notInstalled(); throw error; }
  if (data && data.ok === false) throw new Error((LOT_TRASH_WHY[data.reason] || `ไม่สำเร็จ (${data.reason})`) + (data.part_no ? ` (${data.part_no})` : ""));
  return data;
}
export const restoreLot = (projectId, batch) => lotTrashRpc("release_trash_restore", projectId, batch);
export const purgeLot = (projectId, batch) => lotTrashRpc("release_trash_purge", projectId, batch);
export async function restorePlan(id) {
  invalidatePlans();
  const { data, error } = await supabase.rpc("release_plan_restore", { p_token: tok(), p_id: id });
  if (error) { if (missingFn(error)) throw notInstalled(); throw error; }
  if (data && data.ok === false) { const e = new Error(data.reason === "ro_taken" ? "เลขใบนี้มีใบใช้งานอยู่แล้ว — ลบหรือเปลี่ยนเลขใบนั้นก่อน แล้วค่อยกู้คืน" : data.reason === "lots_changed" ? `ระหว่างที่ใบนี้อยู่ในถังขยะ มีการปล่อยล็อตเลขเดียวกันเพิ่ม (${(data.lots || []).join(", ")}) — กู้คืนแล้วล็อตของใบอื่นจะปนเข้าใบนี้ ให้ลบหรือย้ายล็อตเหล่านั้นก่อน` : data.reason === "not_found" ? "ไม่พบใบนี้ในถังขยะ (อาจถูกกู้คืน / ลบถาวรไปแล้ว)" : `กู้คืนไม่สำเร็จ (${data.reason})`); e.code = data.reason; throw e; }
  invalidatePlans();
  return true;
}
export async function purgePlan(plan) {
  let pdfDrop = null; try { pdfDrop = await planOnlyPdfs(plan); } catch (_) { pdfDrop = null; }
  invalidatePlans();
  const { data, error } = await supabase.rpc("release_plan_purge", { p_token: tok(), p_id: plan.id });
  if (error) { if (missingFn(error)) throw notInstalled(); throw error; }
  if (data && data.ok === false) throw new Error(data.reason === "not_found" ? "ไม่พบใบนี้ในถังขยะ" : `ลบถาวรไม่สำเร็จ (${data.reason})`);
  if (pdfDrop) {
    try {
      const rm = await removePdfFiles(pdfDrop.paths);
      if (rm.removed >= rm.asked) { const { id: _i, projectId: _p, ro: _r, status: _s, _at: _a, by: _b, ...keep } = pdfDrop.lib; await planRpc(plan.projectId, "LIB", { ...keep, pdfs: pdfDrop.keepPdfs, pdfHist: pdfDrop.keepHist, updatedAt: new Date().toISOString() }, pdfDrop.lib.id); return { pdfs: pdfDrop.n }; }
      return { pdfs: 0, pdfErr: "no_rights" };
    } catch (e) { return { pdfs: 0, pdfErr: String(e?.message || e) }; }
  }
  return { pdfs: 0 };
}
// แก้แผน (เช่น office เปลี่ยนงานของซับ / ใบงานพาร์ทตอนปล่อยล็อต)
// ★ 2026-11-12 R1: ส่ง plan._at (เวอร์ชันที่ใบนี้แก้ต่อมา) ไปเทียบ · สำเร็จ = อัปเดต plan._at ให้ (แก้ต่อจากใบเดิมได้โดยไม่ชนตัวเอง)
export async function updatePlan(plan) {
  const { id, _at, ...body } = plan;
  const r = await planRpc(plan.projectId, plan.ro, body, id, _at || null);
  if (r && r.updated_at) { try { plan._at = r.updated_at; } catch (_) { /* frozen */ } }
  if (id && _catSeen.has(id)) { const old = _catSeen.get(id); const now = { ...(plan.catOv || {}) }; _catSeen.set(id, now); if (JSON.stringify(old) !== JSON.stringify(now)) learnCats(plan, old); }
  if (id && _kindSeen.has(id)) { const old = _kindSeen.get(id); const now = kindsOf(plan.bom); _kindSeen.set(id, now); if (learnKindPatch(old, now, {})) learnKinds(plan, old, now); }
  return r;
}
// ★ 2026-12-02 ย้ายหมวดพาร์ทในใบ (ตัด ↔ พับ ↔ เหล็ก …) → จำไว้ในคลังของโปรเจค (แถว LIB catOv) ให้ Release ใบต่อไปแยกเอง
//   ไม่รอ (ไม่ทำให้บันทึกใบช้า) · ทีละครั้งตามลำดับ (แก้ติดกันไม่ทับกันเอง) · พลาด / ไม่มีสิทธิ์ = ข้าม (ใบบันทึกแล้ว)
const _catSeen = new Map();   // plan id → catOv ล่าสุดที่รู้
const _kindSeen = new Map();   // ★ 2026-12-10 plan id → { เบอร์: hw | part } ล่าสุดที่รู้
export function learnKinds(plan, oldKinds, newKinds) {
  if (!plan || !plan.projectId) return _learnQ;
  _learnQ = _learnQ.then(async () => {
    const { data, error } = await supabase.rpc("release_plan_list", { p_token: tok(), p_project_id: plan.projectId });
    if (error) return;
    const row = (data || []).find((x) => (x.plan && x.plan.kind === "lib") || String(x.release_order).toUpperCase() === "LIB");
    const lib = (row && row.plan) || null;
    const next = learnKindPatch(oldKinds, newKinds, lib || {}); if (!next) return;
    const body = lib ? { ...lib, kinds: next.kinds, subItems: next.subItems, updatedAt: new Date().toISOString() }
      : { v: 1, kind: "lib", subItems: {}, projectCode: plan.projectCode || "", catOv: {}, procOv: {}, destOv: {}, partMode: "auto", partGroups: [], kinds: next.kinds, by: plan.by || "", updatedAt: new Date().toISOString() };
    await planRpc(plan.projectId, "LIB", body, (row && row.id) || null);
  }).catch(() => { /* ข้าม */ });
  return _learnQ;
}
let _learnQ = Promise.resolve();
export function learnCats(plan, oldOv, opts = {}) {
  if (!plan || !plan.projectId) return _learnQ;
  _learnQ = _learnQ.then(async () => {
    const { data, error } = await supabase.rpc("release_plan_list", { p_token: tok(), p_project_id: plan.projectId });
    if (error) return;
    const row = (data || []).find((x) => (x.plan && x.plan.kind === "lib") || String(x.release_order).toUpperCase() === "LIB");
    const lib = (row && row.plan) || null;
    const next = learnCatPatch(oldOv, plan.catOv, (lib && lib.catOv) || {}, opts); if (!next) return;
    const body = lib ? { ...lib, catOv: next, updatedAt: new Date().toISOString() }
      : { v: 1, kind: "lib", subItems: {}, projectCode: plan.projectCode || "", catOv: next, procOv: {}, destOv: {}, partMode: "auto", partGroups: [], by: plan.by || "", updatedAt: new Date().toISOString() };
    await planRpc(plan.projectId, "LIB", body, (row && row.id) || null);
  }).catch(() => { /* ข้าม */ });
  return _learnQ;
}
// เช็คก่อนแก้ล็อต (Modify / ย้อน M): ใบในฐานข้อมูลยังเป็นรุ่นที่เปิดอยู่ไหม — ไม่ใช่ = หยุดก่อนแตะล็อต
async function assertPlanFresh(plan) {
  if (!plan || !plan.id || !plan._at) return;
  const r = await listPlans(plan.projectId || null);
  const cur = (r.plans || []).find((x) => x.id === plan.id);
  if (cur && cur._at && cur._at !== plan._at) {
    const e = new Error(`ใบ ${plan.ro} ถูกแก้จากที่อื่นหลังจากคุณเปิดใบนี้ — ยังไม่มีอะไรถูกแก้ · โหลดใบล่าสุดให้แล้ว ทำใหม่อีกครั้ง`); e.code = "conflict"; throw e;
  }
}

// บันทึกแผน: (1) เก็บแผน (2) สร้างเบอร์ที่ยังไม่มีใน part_master (3) ชนิดเบอร์ (4) BOM (5) ชื่อเบอร์ — ยังไม่สร้าง QR
export async function savePlan({ plan, need, bomSave }, onProgress = () => {}, resume = null) {
  const st = resume ? { ...resume } : { saved: false, id: null, created: false, kinds: false, boms: false, names: false };
  st.errors = [];
  const projectId = plan.projectId;
  if (!st.saved) {
    onProgress("ตรวจเลข Release ซ้ำ…");
    if (await releaseOrderExists(projectId, plan.ro)) { const e = new Error(`Release Order "${plan.ro}" มีอยู่แล้วในโปรเจคนี้`); e.code = "exists"; throw e; }
    onProgress("บันทึก Release…");
    const { id, ...body } = plan; void id;
    const r = await planRpc(projectId, plan.ro, body, null);
    st.saved = true; st.id = r.id;
    if (r.id) _catSeen.set(r.id, { ...(plan.catOv || {}) }); if (r.id) _kindSeen.set(r.id, kindsOf(plan.bom));
    learnCats(plan, {}, { noDrop: true });   // ★ 2026-12-02 หมวดที่ย้ายตอนปล่อยงานใหม่ → จำไว้ในคลังของโปรเจคด้วย
  }
  onProgress("อ่านเบอร์ในโปรเจค…");
  let pms = await listRows("part_master", { filters: { project_id: projectId }, strict: true });
  let pmBy = new Map(pms.map((p) => [NC(p.part_no), p]));
  const want = [
    ...need.panels.map((p) => ({ code: p.code, kind: "panel", d: p.d, l: null, inv: null })),
    ...need.subs.map((s) => ({ code: s.code, kind: "subassembly", d: s.d, l: s.l, inv: null })),
    ...need.parts.map((p) => ({ code: p.code, kind: "part", d: p.d, l: p.l, inv: p.inv })),
  ];
  if (!st.created) {
    const miss = want.filter((w) => !pmBy.has(NC(w.code)));
    for (let i = 0; i < miss.length; i += 200) {
      onProgress(`สร้างเบอร์ใหม่ ${Math.min(i + 200, miss.length)}/${miss.length}`);
      await insertRows("part_master", miss.slice(i, i + 200).map((w) => ({ project_id: projectId, part_no: w.code, part_name: w.d || w.code, material: w.inv || null, unit_weight: 0, default_length_mm: w.l ?? null, routing: [], kind: w.kind })));
    }
    st.created = true;
    if (miss.length) { pms = await listRows("part_master", { filters: { project_id: projectId }, strict: true }); pmBy = new Map(pms.map((p) => [NC(p.part_no), p])); }
  }
  if (!st.kinds) {
    const todo = want.filter((w) => w.kind !== "part").filter((w) => { const pm = pmBy.get(NC(w.code)); return pm && pm.kind !== w.kind; });
    const errs = await pool(todo, 6, async (w) => { await updateRow("part_master", pmBy.get(NC(w.code)).id, { kind: w.kind }); }, (d, n) => onProgress(`ตั้งชนิดเบอร์ ${d}/${n}`));
    if (errs.length) st.errors.push(`ตั้งชนิดไม่สำเร็จ ${errs.length} เบอร์`); else st.kinds = true;
  }
  if (!st.boms) {
    const missing = [];
    const jobs = bomSave.list.map((b) => ({ code: b.code, parent: pmBy.get(NC(b.code)), comps: b.children.map((c) => { const pm = pmBy.get(NC(c.code)); if (!pm) missing.push(`${b.code} › ${c.code}`); return pm ? { child_pm_id: pm.id, qty: c.qty } : null; }).filter(Boolean) })).filter((j) => j.parent && j.comps.length);
    const errs = await pool(jobs, 4, async (j) => { const r = await setBom(j.parent.id, j.comps, "plan"); if (r && r.ok === false) throw new Error(r.reason || "set_bom"); }, (d, n) => onProgress(`ตั้ง BOM ${d}/${n}`));
    if (missing.length) st.errors.push(`ลูกที่ยังไม่มีในระบบ ${missing.length} รายการ: ${missing.slice(0, 4).join(", ")}`);
    if (errs.length) st.errors.push(`ตั้ง BOM ไม่สำเร็จ ${errs.length} เบอร์ (${errs.slice(0, 4).map((x) => x.item.code).join(", ")})`); else if (!missing.length) st.boms = true;
  }
  if (!st.names) {
    const todo = want.filter((w) => w.d).map((w) => [w, pmBy.get(NC(w.code))]).filter(([w, pm]) => pm && (!pm.part_name || NC(pm.part_name) === NC(pm.part_no)) && NC(w.d) !== NC(pm.part_no));
    await pool(todo, 6, async ([w, pm]) => { await updatePartMaster(pm.id, { part_name: w.d, material: pm.material ?? null, unit_weight: pm.unit_weight ?? 0, default_length_mm: pm.default_length_mm ?? null }); }, (d, n) => onProgress(`เติมชื่อเบอร์ ${d}/${n}`));
    st.names = true;
  }
  return st;
}

// ══ ซับ / พาร์ท ของโปรเจค (คลัง) ══
//   (1) สร้างเบอร์ที่ยังไม่มีใน part_master (ซับ + พาร์ท) (2) ชนิดซับ (3) BOM ของซับ (ลูก = ซับ + พาร์ทที่มี QR) (4) ชื่อเบอร์
//   (5) แถว LIB ใน release_plans: หมวด / งานซับ / ใบงาน / ชนิด hw / PDF ที่เคยอัพ — Release ใหม่ใช้เป็นค่าเริ่ม
export async function saveLibrary({ projectId, projectCode, bom, newCodes, catOv, procOv, destOv, partMode, partGroups, catOf, pdfs, by, invSet = null }, onProgress = () => {}) {
  const st = { errors: [] };
  const subCodes = Object.keys(bom.subs); const partCodes = Object.keys(bom.parts);
  const qr = (c) => { const p = bom.parts[c]; return p && p.k !== "hw" && QR_CATS.has(catOf ? catOf(c, p.k || "part") : (catOv[c] || ruleCat(c, p.k || "part"))); };
  onProgress("อ่านเบอร์ในโปรเจค…");
  let pms = await listRows("part_master", { filters: { project_id: projectId }, strict: true });
  let pmBy = new Map(pms.map((p) => [NC(p.part_no), p]));
  const want = [
    ...subCodes.map((c) => ({ code: c, kind: "subassembly", d: bom.subs[c].d || "", l: bom.subs[c].l ?? null, inv: null })),
    ...partCodes.map((c) => ({ code: c, kind: "part", d: bom.parts[c].d || "", l: bom.parts[c].l ?? null, inv: bom.parts[c].binv || bom.parts[c].m || null })),
  ];
  const miss = want.filter((w) => !pmBy.has(NC(w.code)));
  for (let i = 0; i < miss.length; i += 200) {
    onProgress(`สร้างเบอร์ใหม่ ${Math.min(i + 200, miss.length)}/${miss.length}`);
    await insertRows("part_master", miss.slice(i, i + 200).map((w) => ({ project_id: projectId, part_no: w.code, part_name: w.d || w.code, material: w.inv || null, unit_weight: 0, default_length_mm: w.l ?? null, routing: [], kind: w.kind })));
  }
  if (miss.length) { pms = await listRows("part_master", { filters: { project_id: projectId }, strict: true }); pmBy = new Map(pms.map((p) => [NC(p.part_no), p])); }
  // ★ 2026-11-24 ผู้ใช้: "เพิ่มไปแล้วนะทำไมยังไม่มี" / "ให้ทำอะไรก่อนหลังก็ได้ ลิ้งถูกต้องเสมอ"
  //   อัพแบบซับก่อน → พาร์ทลูกถูกสร้างเป็นเบอร์เปล่า (ยังไม่รู้วัตถุดิบ) · อัพแบบพาร์ททีหลัง → เดิมข้ามเพราะ "มีเบอร์แล้ว" วัตถุดิบจึงว่างตลอด
  //   → เบอร์เดิมที่วัตถุดิบ / ความยาวยังว่าง เติมจากแบบที่อัพรอบนี้ (ไม่ทับค่าที่มีอยู่แล้ว)
  const fills = want.filter((w) => w.kind === "part").map((w) => [w, pmBy.get(NC(w.code))]).filter(([w, pm]) => pm && !miss.includes(w) && ((w.inv && !pm.material && !pm.inventory_code) || (w.l != null && pm.default_length_mm == null)));
  const e0 = await pool(fills, 6, async ([w, pm]) => {
    const material = pm.material || (pm.inventory_code ? null : w.inv) || null; const len = pm.default_length_mm ?? w.l ?? null;
    await updatePartMaster(pm.id, { part_name: pm.part_name || w.d || pm.part_no, material, unit_weight: pm.unit_weight ?? 0, default_length_mm: len });
    pm.material = material; pm.default_length_mm = len;
  }, (d, n) => onProgress(`เติมวัตถุดิบ / ความยาว ${d}/${n}`));
  if (e0.length) st.errors.push(`เติมวัตถุดิบไม่สำเร็จ ${e0.length} เบอร์`);
  // ★ 2026-12-01 ผู้ใช้: planning ทำในแอป — INV ที่แก้ / วางที่หน้า ซับ / พาร์ท ของโปรเจค = ตั้งค่าใหม่ (ทับของเดิมได้)
  const sets = Object.entries(invSet || {}).map(([c, v]) => [String(v || "").trim().toUpperCase(), pmBy.get(NC(c))]).filter(([v, pm]) => v && pm && String(pm.material || "").toUpperCase() !== v);
  const e3 = await pool(sets, 6, async ([v, pm]) => { await updatePartMaster(pm.id, { part_name: pm.part_name || pm.part_no, material: v, unit_weight: pm.unit_weight ?? 0, default_length_mm: pm.default_length_mm ?? null }); pm.material = v; }, (d, n) => onProgress(`ตั้ง INV ${d}/${n}`));
  if (e3.length) st.errors.push(`ตั้ง INV ไม่สำเร็จ ${e3.length} เบอร์`);
  const kinds = want.filter((w) => w.kind !== "part").filter((w) => { const pm = pmBy.get(NC(w.code)); return pm && pm.kind !== w.kind; });
  const e1 = await pool(kinds, 6, async (w) => { await updateRow("part_master", pmBy.get(NC(w.code)).id, { kind: w.kind }); }, (d, n) => onProgress(`ตั้งชนิดเบอร์ ${d}/${n}`));
  if (e1.length) st.errors.push(`ตั้งชนิดไม่สำเร็จ ${e1.length} เบอร์`);
  // BOM ซับ — เฉพาะซับที่อัพ PDF ใหม่รอบนี้ (ซับเดิมในระบบไม่แตะ)
  // ★ 2026-11-03 ลูกที่เป็นพาร์ท → ใช้รุ่นล่าสุดในคลัง (BOM เขียน "X A" แต่มี "X B" แล้ว = ตั้งเป็น B) · ซับเดิมที่อ้างรุ่นเก่าของพาร์ทที่อัพรอบนี้ → ตั้ง BOM ใหม่ด้วย
  const newBases = new Set([...(newCodes || [])].filter((c) => bom.parts[findKey(bom.parts, c)] ).map((c) => baseOf(c)));
  const refsNew = (c) => (bom.subs[c].items || []).some((it) => it[0] !== "sub" && newBases.has(baseOf(it[1])) && findLatest(bom.parts, it[1]) !== findKey(bom.parts, it[1]));
  const jobs = subCodes.filter((c) => !newCodes || newCodes.has(NC(c)) || refsNew(c)).map((c) => {
    const comp = new Map();
    for (const it of bom.subs[c].items || []) { if ((it[4] || "") === "ยกเลิก") continue; const [t, cc0, q] = it; if (!(q > 0)) continue; const cc = t === "sub" ? cc0 : (findLatest(bom.parts, cc0) || cc0); const ok = t === "sub" ? !!findKey(bom.subs, cc) : qr(findKey(bom.parts, cc) || cc); if (!ok) continue; const pm = pmBy.get(NC(cc)); if (!pm) continue; const e = comp.get(pm.id) || { child_pm_id: pm.id, qty: 0 }; e.qty += q; comp.set(pm.id, e); }
    return { code: c, parent: pmBy.get(NC(c)), comps: [...comp.values()].map((e) => ({ ...e, qty: Math.max(1, Math.round(e.qty)) })) };
  }).filter((j) => j.parent && j.comps.length);
  const e2 = await pool(jobs, 4, async (j) => { const r = await setBom(j.parent.id, j.comps, "library"); if (r && r.ok === false) throw new Error(r.reason || "set_bom"); }, (d, n) => onProgress(`ตั้ง BOM ซับ ${d}/${n}`));
  if (e2.length) st.errors.push(`ตั้ง BOM ไม่สำเร็จ ${e2.length} เบอร์ (${e2.slice(0, 4).map((x) => x.item.code).join(", ")})`);
  const names = want.filter((w) => w.d).map((w) => [w, pmBy.get(NC(w.code))]).filter(([w, pm]) => pm && (!pm.part_name || NC(pm.part_name) === NC(pm.part_no)) && NC(w.d) !== NC(pm.part_no));
  await pool(names, 6, async ([w, pm]) => { await updatePartMaster(pm.id, { part_name: w.d, material: pm.material ?? null, unit_weight: pm.unit_weight ?? 0, default_length_mm: pm.default_length_mm ?? null }); }, (d, n) => onProgress(`เติมชื่อเบอร์ ${d}/${n}`));
  // แถว LIB
  onProgress("บันทึกหมวด / งานซับ / ใบงาน…");
  const hwKinds = {}; for (const c of partCodes) if (bom.parts[c].k === "hw") hwKinds[c] = "hw";
  // ★ 2026-10-26 หน่วยของสกรู/ยาง (pcs. / m. + วัดเป็นมม.) — part_master ไม่มีช่องนี้ → เก็บใน LIB row
  const hwUnits = {}; for (const c of partCodes) { const p = bom.parts[c]; if (p.k === "hw" && (p.u || p.mm)) hwUnits[c] = { u: p.u || "", mm: p.mm ? 1 : 0 }; }
  // ★ 2026-11-30 DEVELOP SIZE ของพาร์ทจากแบบ (bw × bh + INV แผ่น) → แถว LIB (dev) ให้ Release ที่ดึงจากคลังได้ค่าแผ่นคลี่ด้วย
  const fins = {}; for (const c of partCodes) { const p = bom.parts[c]; if (p.ff && p.f) fins[c] = String(p.f); }   // ★ 2026-12-01 FINISH ของแบบพาร์ท → แถว LIB (fin)
  const devs = {}; for (const c of partCodes) { const p = bom.parts[c]; if (Number(p.bw) > 0 && Number(p.bh) > 0) devs[c] = [Number(p.bw), Number(p.bh), p.binv || ""]; }
  let old = null; try { old = (await listPlans(projectId)).lib; } catch (e) { if (e && e.code === "not_installed") { st.errors.push("ยังไม่ได้รัน migration-release-plans.sql — หมวด/งานซับไม่ถูกเก็บ"); return st; } throw e; }
  // ★ 2026-10-16: เก็บรายการลูก "ครบทุกบรรทัด" ของซับที่อัพรอบนี้ (รวมสกรู/ยาง/กระจก ที่ไม่มี QR จึงไม่อยู่ใน BOM ของระบบ) ไว้โชว์ตอนกางดูเบอร์ลูก
  // เก็บตัวไฟล์ PDF ที่อัพรอบนี้ (ไม่สำเร็จ = เตือน แต่ข้อมูลที่อ่านได้ยังบันทึกตามปกติ)
  const pdfsOut = [];
  const upErrs = [];
  // ไฟล์เดียวกันที่แตกเป็นหลายเบอร์ (famOf) อัพครั้งเดียว
  const folder = await pdfFolderOf(projectId, projectCode);
  // ★ 2026-12-01 BOM จาก CSV ไม่มีแบบให้เปิดดู → ไม่เก็บลงที่เก็บไฟล์ / ไม่ลงรายการไฟล์แบบ
  pdfs = (pdfs || []).filter((x) => !/\.csv$/i.test(String((x && x.file) || "")));
  const upOnce = new Map(); for (const d of (pdfs || []).filter((x) => x._file)) { const k = libPdfPath(folder, d); if (!upOnce.has(k)) upOnce.set(k, []); upOnce.get(k).push(d); }
  await pool([...upOnce.values()], 8, async (ds) => { const path = await uploadLibPdf(folder, ds[0]); for (const d of ds) d.path = path; }, (n, m) => onProgress(`เก็บไฟล์ PDF ${n}/${m}`)).then((errs) => errs.forEach((x) => upErrs.push(x)));
  const at = new Date().toISOString();   // ★ 2026-11-30 เวลาเก็บ (เปิดแบบตามเวลาของใบ / ล็อต)
  for (const d of pdfs || []) pdfsOut.push({ file: d.file, kind: d.kind, code: d.code, ...(d.path ? { path: d.path } : {}), ...(d.rev != null ? { rev: d.rev } : {}), ...(d.page > 1 ? { page: d.page } : {}), at });   // ★ 2026-11-17 rev = Rev ของแบบที่เก็บ ("" = ยังไม่มี Rev)
  if (upErrs.length) { const m = String(upErrs[0].e?.message || upErrs[0].e || ""); st.errors.push(/bucket|not found|404/i.test(m) ? "ยังไม่ได้รัน migration-release-pdfs.sql — ไม่ได้เก็บตัวไฟล์ PDF (ข้อมูลที่อ่านได้บันทึกแล้ว)" : `เก็บไฟล์ PDF ไม่สำเร็จ ${upErrs.length} ไฟล์ (${m.slice(0, 80)})`); }
  const subItems = { ...(old?.subItems || {}) };
  for (const c of subCodes) { if (newCodes && !newCodes.has(NC(c))) continue; subItems[c] = (bom.subs[c].items || []).filter((it) => (it[4] || "") !== "ยกเลิก").map((it) => [it[0], it[1], it[2]]); }
  const body = { v: 1, kind: "lib", subItems, projectCode, catOv, procOv, destOv, partMode: partMode || "auto", partGroups: partGroups || [], kinds: { ...(old?.kinds || {}), ...hwKinds }, units: { ...(old?.units || {}), ...hwUnits }, dev: { ...(old?.dev || {}), ...devs }, fin: { ...(old?.fin || {}), ...fins }, ...(old?.lenOk ? { lenOk: old.lenOk } : {}), ...(old?.bsheet ? { bsheet: old.bsheet } : {}), ...mergeLibPdfs(remapLibPaths(old, takeLibMoves()), pdfsOut), by, updatedAt: new Date().toISOString() };
  await planRpc(projectId, "LIB", body, old ? old.id : null);
  return st;
}

// ★ 2026-11-12 ผู้ใช้: "ดูแบบ ถ้ามีการอัพใหม่หรือ Modify จะเปิดตัวใหม่ไหม" → ตอนบันทึก Modify / เพิ่มรายการ เก็บไฟล์ PDF ที่วางไว้ลงคลังโปรเจคด้วย
//   (ไม่แตะ BOM / part_master — แค่อัพไฟล์ทับของเดิมเบอร์เดียวกัน + อัปเดตรายการไฟล์ในแถว LIB)
export async function storeLibPdfs({ projectId, projectCode, pdfs, ro = "" }, onProgress = () => {}) {
  const ds = (pdfs || []).filter((d) => d && d._file && d.code && ["part", "sub", "panel"].includes(d.kind) && !/\.csv$/i.test(String(d.file || "")));   // CSV ไม่ใช่แบบ
  if (!ds.length || !projectId) return { n: 0 };
  const folder = await pdfFolderOf(projectId, projectCode);
  const upOnce = new Map(); for (const d of ds) { const k = libPdfPath(folder, d); if (!upOnce.has(k)) upOnce.set(k, []); upOnce.get(k).push(d); }
  const out = [];
  const errs = await pool([...upOnce.values()], 8, async (g) => { const path = await uploadLibPdf(folder, g[0]); const at = new Date().toISOString(); for (const d of g) out.push({ file: d.file, kind: d.kind, code: d.code, path, rev: d.rev != null ? d.rev : dwgRev(d), ...(d.page > 1 ? { page: d.page } : {}), at, ...(ro ? { ro } : {}) }); }, (n, m) => onProgress(`เก็บไฟล์แบบลงคลัง ${n}/${m}`));
  if (!out.length) { const m = errs.length ? String(errs[0].e?.message || errs[0].e || "") : ""; throw new Error(m || "เก็บไฟล์แบบไม่สำเร็จ"); }
  const old = (await listPlans(projectId)).lib;
  const { id: _i, projectId: _p, ro: _r, status: _s, ...keep } = old || {};
  const body = { ...(old ? keep : { v: 1, kind: "lib", projectCode }), ...mergeLibPdfs(remapLibPaths(old, takeLibMoves()), out), updatedAt: new Date().toISOString() };
  await planRpc(projectId, "LIB", body, old ? old.id : null);
  return { n: out.length, failed: errs.length };
}

// ปล่อย 1 ล็อต: rows จาก lotRows() → create_release_batch (release_order = เลขล็อต · QR ทุกชิ้น) + Modify + INV ใหม่
//   append = เพิ่มเข้าล็อตที่ปล่อยแล้ว (เลขล็อตเดิม · แถวใหม่ + QR ใหม่ต่อท้ายในใบปล่อยเดียวกัน) — ผู้ใช้ยืนยันแล้ว
// ยอดที่ปล่อยแล้ว "ตอนนี้" ของใบนี้ (ทุกล็อตของเลขใบ · ไม่นับแถวที่ Modify ยกเลิก) จากฐานข้อมูล → Map("p|CODE" / "s|CODE" / "x|แผง" → qty)
async function releasedNowOf(plan) {
  const base = roKey(plan.ro).split(".")[0];
  const { data, error } = await supabase.from("releases").select("qty, release_order, mod_cancelled_at, part_master!inner(part_no, kind, project_id)").eq("part_master.project_id", plan.projectId).ilike("release_order", `${plan.ro}%`).limit(5000);
  if (error) throw new Error("ตรวจยอดที่ปล่อยแล้วไม่ได้: " + (error.message || error));
  const done = new Map();
  for (const r of data || []) { if (r.mod_cancelled_at || roKey(r.release_order).split(".")[0] !== base) continue; const k = (r.part_master.kind === "subassembly" ? "s|" : r.part_master.kind === "panel" ? "x|" : "p|") + NC(r.part_master.part_no); done.set(k, (done.get(k) || 0) + (Number(r.qty) || 0)); }
  return done;
}
// ★ 2026-12-03 ใบ Modify อ้างถึงหลายใบ: เบอร์เหล่านี้ปล่อย QR ไว้ใบไหน → Map(baseOf(เบอร์) → Set("P-2", …)) (ไม่นับแถวที่ Modify ยกเลิก)
async function releasedRosOf(projectId, codes) {
  const bases = [...new Set((codes || []).map(baseOf).filter((c) => c && !/[,()*%]/.test(c)))]; const out = new Map();
  if (!projectId || !bases.length) return out;
  const pm = [];
  for (let i = 0; i < bases.length; i += 40) {
    const { data, error } = await supabase.from("part_master").select("id, part_no").eq("project_id", projectId).or(bases.slice(i, i + 40).map((c) => `part_no.ilike.${c}*`).join(",")).limit(2000);
    if (error) throw new Error("ตรวจใบที่ปล่อยไม่ได้: " + (error.message || error));
    pm.push(...(data || []).filter((r) => bases.includes(baseOf(r.part_no))));
  }
  const byId = new Map(pm.map((r) => [r.id, baseOf(r.part_no)]));
  const ids = [...byId.keys()];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabase.from("releases").select("part_master_id, release_order, mod_cancelled_at, qty").in("part_master_id", ids.slice(i, i + 150)).limit(5000);
    if (error) throw new Error("ตรวจใบที่ปล่อยไม่ได้: " + (error.message || error));
    for (const r of data || []) { if (r.mod_cancelled_at || !(Number(r.qty) > 0)) continue; const b = byId.get(r.part_master_id); const ro = roKey(r.release_order).split(".")[0]; (out.get(b) || out.set(b, new Set()).get(b)).add(ro); }
  }
  return out;
}
// ★ 2026-12-10 ผู้ใช้: ลบ P-005 แล้วลงใหม่ แต่ M เก่ายังอยู่ — ประวัติ Modify (release_modifications) ผูกกับ "เลขล็อต" และแก้ / ลบไม่ได้ (หลักฐาน)
//   ใบที่ลบไปต้องลบล็อตก่อน → ประวัติของล็อตนั้นค้าง · ใบใหม่ปล่อยล็อตเลขเดิม = ได้ M ต่อจากของเก่า (M-008 แทน M-001) + ประวัติ / ย้อน M ปนกัน
//   → เลขล็อตที่มีประวัติ Modify แต่ไม่มีแถวในล็อตแล้ว = "ใช้ไปแล้ว" ห้ามปล่อยซ้ำ (ระบบเลือกเลขถัดไปให้)
export async function lotHasOldMods(projectId, lotNo) {
  if (!projectId || !lotNo) return false;
  let info = null; try { info = await getReleaseModifyInfo(projectId, String(lotNo).trim()); } catch (_) { return false; }
  if (!info || info.ok === false) return false;
  const hasMods = !!info.origin || (info.mods || []).length > 0;
  const hasRows = info.limits && Object.keys(info.limits).length > 0;
  return hasMods && !hasRows;
}
// เลขล็อตของใบนี้ที่ติดประวัติเก่า (เลขเต็ม + เลขย่อย .1 … ถัดจากที่มี 3 เลข)
export async function oldModLots(plan, lots = []) {
  const plain = normalizeRO(plan.ro).replace(/\s*\(.*\)$/, ""); const used = new Set(lots.map((l) => normalizeRO(l.no)));
  const cands = [plain]; for (let i = 1; cands.length < lots.length + 4 && i < 60; i++) { const c = `${plain}.${i}`; if (!used.has(c)) cands.push(c); }
  const out = new Set(); for (const c of cands) if (!used.has(c) && await lotHasOldMods(plan.projectId, c)) out.add(c);
  return out;
}
export async function releaseLot({ plan, lotNo, date, userId, rows, append = false }, onProgress = () => {}) {
  if (!append) lotNo = normalizeLotNo(lotNo);   // ★ 2026-12-10 P-7 = P-007 (กันหลุดตัวกันเลขล็อตเก่า / ล็อตแตกชื่อ)
  if (!rows || !rows.length) throw new Error("ยังไม่ได้เลือกอะไร");
  onProgress(`ตรวจเลขล็อต ${lotNo}…`);
  const used = await releaseOrderExists(plan.projectId, lotNo);
  if (!used && !append && await lotHasOldMods(plan.projectId, lotNo)) { const e = new Error(`เลขล็อต ${lotNo} เคยใช้กับใบที่ลบไปแล้ว และยังมีประวัติ Modify ผูกอยู่ (แก้ / ลบไม่ได้) — ใช้เลขล็อตอื่น เช่น ${nextLotNo(plan.ro, [], [lotNo])}`); e.code = "old_mods"; throw e; }
  if (used && !append) { const e = new Error(`เลขล็อต ${lotNo} ถูกใช้แล้ว (อาจมีคนปล่อยไปก่อน) — รีเฟรชแล้วเลือกใหม่`); e.code = "exists"; throw e; }
  if (!used && append) { const e = new Error(`ไม่พบล็อต ${lotNo} ที่จะเพิ่มเข้า — รีเฟรชแล้วลองใหม่`); e.code = "not_found"; throw e; }
  // ★ 2026-11-18 sim-test S2: สองหน้าต่างปล่อยเบอร์เดียวกันพร้อมกัน → ปล่อยเกินยอดได้เงียบ ๆ (ต้องใช้ 4 ปล่อยไป 8)
  //   อ่านยอดที่ปล่อยแล้ว "ตอนนี้" ของใบนี้จากฐานข้อมูลอีกครั้งก่อนสร้างล็อต (หน้าจออาจเก่า) — เกินยอดต้องใช้ทั้งใบ = ไม่ปล่อย
  onProgress("ตรวจยอดที่ปล่อยแล้วล่าสุด…");
  {
    const done = await releasedNowOf(plan);
    const need = needOf(plan); const over = [];
    for (const r of rows) {
      if (r.kind === "panel") continue; const sub = r.kind === "subassembly" || r.kind === "sub";
      const n = (sub ? need.subs : need.parts).find((x) => NC(x.code) === NC(r.code)); if (!n) continue;
      const had = done.get((sub ? "s|" : "p|") + NC(r.code)) || 0; const q = Number(r.qty) || 0;
      if (had + q > (Number(n.qty) || 0) + 1e-9) over.push(`${r.code}: ต้องใช้ ${n.qty} · ปล่อยไปแล้ว ${had} · กำลังจะปล่อยอีก ${q}`);
    }
    if (over.length) { const e = new Error(`ปล่อยไม่ได้ — จะเกินยอดที่ต้องใช้ (อาจมีคนปล่อยไปก่อนในอีกหน้าต่าง):\n${over.slice(0, 8).join("\n")}${over.length > 8 ? `\n… อีก ${over.length - 8} เบอร์` : ""}\nรีเฟรชหน้าแล้วเลือกใหม่`); e.code = "over"; throw e; }
  }
  let wOf = () => 0;
  try { wOf = await weightIndex(plan.projectId); } catch (_) { /* ไม่มีบันทึก Material = น้ำหนัก 0 */ }
  onProgress(`สร้างล็อต ${lotNo} + QR (${rows.length} เบอร์)…`);
  // ยอดต้องใช้ทั้งใบของเบอร์ที่กำลังจะปล่อย → ให้ฐานข้อมูลตรวจซ้ำแบบล็อก (กันกดพร้อมกันเป๊ะ)
  const need2 = needOf(plan);
  const limits = rows.filter((r) => r.kind !== "panel").map((r) => { const sub = r.kind === "subassembly" || r.kind === "sub"; const n = (sub ? need2.subs : need2.parts).find((x) => NC(x.code) === NC(r.code)); return n ? { code: r.code, max: Number(n.qty) || 0 } : null; }).filter(Boolean);
  // ★ 2026-11-19 QR กระจก: ปล่อยแผงในล็อตนี้ → ออก QR ให้กระจกทุกแผ่นของแผงนั้นด้วย (1 QR ต่อแผ่น · ป้ายบอกแบบแผง + ที่อยู่)
  const glassRows = glassQrRows(plan, need2, rows);
  if (glassRows.length) { onProgress(`สร้างล็อต ${lotNo} + QR (${rows.length} เบอร์ + กระจก ${glassRows.reduce((a, r) => a + r.qty, 0)} แผ่น)…`); rows = [...rows, ...glassRows]; }
  const res = await createReleaseBatch({
    planRo: plan.ro, limits,
    projectId: plan.projectId, releaseOrder: lotNo, releaseDate: date, releasedBy: userId, makeQr: true,
    rows: rows.map((r) => ({ code: r.code, qty: r.qty, unit_weight: r.kind === "part" ? wOf(r.material, r.length_mm) || 0 : 0, length_mm: r.length_mm ?? null, material: r.material || null, remark: r.remark || null, routing: [] })),
  });
  try { const ids = await listReleaseIdsOfOrder(plan.projectId, lotNo); await setReleaseMdf(ids, String(plan.mod || "").trim() || "0"); } catch (_) { /* DB เก่า */ }
  try { const invs = [...new Set(rows.filter((r) => r.kind === "part").map((r) => r.material).filter(Boolean))].map((inv) => ({ inv, wpm: null })); if (invs.length) await addMaterialsFromRelease(plan.projectId, lotNo, invs); } catch (_) { /* ignore */ }
  // ★ 2026-12-01 ชิ้นงานพับจากแผ่น: น้ำหนัก/ชิ้น = แผ่นคลี่ × กก./ตร.ม. (คิดในฐานข้อมูลจาก DEVELOP SIZE ของแถว LIB) — เติมเฉพาะที่ยังเป็น 0
  try { await applyMaterialWeights(plan.projectId, false); } catch (_) { /* ยังไม่รัน migration-material-paint-2026-12-01.sql */ }
  let nameNotes = []; try { nameNotes = await fillExtraNames(plan, rows); } catch (e) { console.warn("extra names", e); }   // ชื่อเบอร์ไม่สำเร็จ ไม่กระทบ QR
  return nameNotes.length ? { ...res, nameNotes } : res;
}
// Description ของแถวที่เพิ่มด้วยมือ (plan.extra) → ชื่อเบอร์ · ใส่ให้เฉพาะเบอร์ที่ชื่อยังว่าง / เท่าเลขเบอร์ · มีชื่ออื่นอยู่แล้ว = คงชื่อเดิม แล้วคืนเป็นข้อความเตือน · เทส: test_72_add_item
export async function fillExtraNames(plan, rows, io = {}) {
  const want = (plan.extra || []).filter((x) => x.kind !== "hw" && String(x.d || "").trim() && rows.some((r) => NC(r.code) === NC(x.code)));
  if (!want.length) return [];
  const load = io.load || (async (codes) => { const { data, error } = await supabase.from("part_master").select("id, part_no, part_name, material, unit_weight, default_length_mm").eq("project_id", plan.projectId).in("part_no", codes); if (error) throw error; return data || []; });
  const save = io.save || ((pm, name) => updatePartMaster(pm.id, { part_name: name, material: pm.material ?? null, unit_weight: pm.unit_weight ?? 0, default_length_mm: pm.default_length_mm ?? null }));
  const data = await load(want.map((x) => x.code));
  const notes = [];
  for (const x of want) {
    const pm = (data || []).find((p) => NC(p.part_no) === NC(x.code)); if (!pm) continue;
    const cur = String(pm.part_name || "").trim();
    if (!cur || NC(cur) === NC(pm.part_no)) await save(pm, x.d);
    else if (NC(cur) !== NC(x.d)) notes.push(`${pm.part_no}: คงชื่อเดิมของเบอร์ไว้ — ชื่อที่พิมพ์ในรายการเพิ่มต่างจากชื่อในระบบ`);
  }
  return notes;
}

// ★ 2026-11-18 sim-test: แก้วันที่ของ M ในใบหลักแล้ว ประวัติ Modify ของล็อตในฐานข้อมูล (doc_date) ไม่ตาม → เรียก set_release_mod_date ให้ทุกล็อตที่ M นั้นแตะ
//   lots = เลขล็อตของใบ · คืน { n: จำนวนที่อัปเดต, failed: [เหตุผล] } · ล็อตที่ M ไม่ได้แตะ = ไม่มีแถว (ข้าม)
export async function syncModDate({ plan, lots, mod, date }) {
  const out = { n: 0, failed: [] }; if (!date || !mod) return out;
  for (const lot of lots || []) {
    let info = null; try { info = await getReleaseModifyInfo(plan.projectId, lot); } catch (_) { info = null; }
    for (const m of ((info && info.mods) || [])) {
      if (Number(m.version_no) !== Number(mod.no) || m.reverted) continue;
      if (!String(m.reason || "").includes(`(Release ${plan.ro} ${mod.ver})`)) continue;
      if (String(m.doc_date || "").slice(0, 10) === String(date).slice(0, 10)) continue;
      const r = await setReleaseModDate({ modId: m.id, target: "modify", date, note: `แก้วันที่ ${mod.ver} ในใบ ${plan.ro}` });
      if (r && r.ok) out.n++; else if (!r || r.reason !== "same_date") out.failed.push(`${lot}: ${(r && (r.detail || r.reason)) || "error"}`);
    }
  }
  return out;
}

// ══ Modify Release ══
// ยอดที่ทำแล้ว / QR ที่ยังไม่ใช้ ต่อแถว release ของทุกล็อต (get_release_modify_info) + เลข M ถัดไปที่สูงสุด
export async function lotLimits(plan, lotNos) {
  const limits = new Map(); let nextNo = 0;
  for (const lot of lotNos) {
    const info = await getReleaseModifyInfo(plan.projectId, lot);
    if (!info || info.ok === false) { if (info?.reason === "not_installed") continue; throw new Error(`อ่านข้อมูลล็อต ${lot} ไม่ได้ (${info?.message || info?.reason || "error"})`); }
    for (const [rid, v] of Object.entries(info.limits || {})) limits.set(rid, v);
    nextNo = Math.max(nextNo, Number(info.next_no) || 0);
  }
  return { limits, nextNo };
}
// บันทึก Modify: (1) ลด/ยกเลิกในแต่ละล็อตด้วย apply_release_modify (เลข M เดียวกันทุกล็อต · ทีละล็อต · พังล็อตไหนหยุดที่นั่น)
//                (2) เก็บประวัติ M + ยอดใหม่ลงแผน
export async function modifyRelease({ plan, mod, lotOps, docDate }, onProgress = () => {}) {
  const done = [];
  onProgress(`ตรวจว่าใบ ${plan.ro} ยังเป็นรุ่นล่าสุด…`);
  await assertPlanFresh(plan);   // ★ R1: สองคนบันทึก M พร้อมกัน = คนที่สองหยุดก่อนแตะล็อต (ไม่ได้เลข M ซ้ำ)
  for (const [lot, ops] of lotOps) {
    onProgress(`Modify ${lot} (${ops.length} รายการ)…`);
    const items = ops.map((o) => (o.type === "cancel" ? { release_id: o.release_id, type: "cancel", keep: o.keep || "spare" } : { release_id: o.release_id, type: "qty", dir: o.dir, n: o.n }));
    const res = await applyReleaseModify({ projectId: plan.projectId, releaseOrder: lot, versionNo: mod.no, reason: `${mod.reason} (Release ${plan.ro} ${mod.ver})`, items, docDate });
    if (!res || !res.ok) {
      if (done.length) {   // ล็อตก่อนหน้าแก้ไปแล้ว → บันทึกเฉพาะส่วนที่สำเร็จลงแผน (ไม่ให้ยอดในแผนกับล็อตไม่ตรงกัน)
        const part = { ...mod, partial: true, items: mod.items.filter((it) => !(it.lots || []).length || (it.lots || []).every((l) => done.includes(l.lot))) };
        try { await updatePlan(applyModToPlan(plan, part)); } catch (_) { /* ignore */ }
      }
      const e = new Error(`Modify ${lot} ไม่สำเร็จ: ${res?.message || res?.reason || "error"}${done.length ? ` · ล็อตที่แก้สำเร็จแล้ว: ${done.join(", ")}` : " · ยังไม่มีอะไรถูกแก้"}`);
      e.partial = done; throw e;
    }
    done.push(lot);
  }
  onProgress(`บันทึก ${mod.ver} ลง Release ${plan.ro}…`);
  const np = applyModToPlan(plan, mod);
  await updatePlan(np);
  return np;
}

// ★ 2026-11-12 ย้อน M ด้วย Ctrl+Z: (1) ล็อตที่ M นี้ลด/ยกเลิก → ยกเลิก M ในล็อตนั้นด้วย revert_release_modify (mode "cancel")
//   เช็คทุกล็อตก่อน (dry-run) — ล็อตไหนย้อนไม่ได้ (QR ที่มาจาก M ถูกสแกนแล้ว / มี M ใหม่กว่าแก้เบอร์เดียวกัน …) = ไม่แตะอะไรเลย
//   (2) คืนใบหลักเป็นก่อน M (prevPlan) + จดไว้ใน modUndone ว่าเคยมี M นี้แล้วถูกย้อน
//   lotsOfMod(mod) = ล็อตที่ M นี้แก้ · ไม่มีล็อต = ย้อนแค่ใบหลัก (ทำซ้ำได้)
export const lotsOfMod = (mod) => [...new Set((mod.items || []).flatMap((it) => (it.lots || []).map((l) => l.lot)).filter(Boolean))];
const REVERT_TXT = {
  revert_not_installed: "ฐานข้อมูลยังไม่มีส่วน “ยกเลิก M” (migration-release-modify-revert.sql)",
  revert_used: "ชิ้นงานที่มาจาก M นี้ถูกสแกน / ใช้ไปแล้ว", revert_conflict: "มี M ที่ใหม่กว่าแก้เบอร์เดียวกัน",
  revert_below_produced: "ย้อนแล้วจำนวนจะต่ำกว่าที่ทำไปแล้ว",
  revert_state_changed: "เบอร์ถูกแก้ต่อหลัง M นี้แล้ว", revert_inv_changed: "INV ถูกแก้ต่อจากที่อื่นแล้ว",
  revert_missing: "ไม่พบแถว Release นี้แล้ว", revert_qr_missing: "QR บางใบไม่อยู่ในระบบแล้ว", revert_qr_exists: "QR มีอยู่แล้ว",
  revert_target_locked: "Release ปลายทางมีงานผูกอยู่", already_reverted: "M นี้ถูกยกเลิกไปแล้ว",
};
export const revertText = (r) => REVERT_TXT[r?.reason] || r?.message || r?.reason || "error";
export async function undoModify({ plan, prevPlan, mod, by = "" }, onProgress = () => {}) {
  const lots = lotsOfMod(mod); const todo = [];
  await assertPlanFresh(plan);   // ★ R1
  // ★ 2026-12-02 ทดสอบเล่นซ้ำ (SIMR-A10042 P-005): M เพิ่มจำนวน / เพิ่มเบอร์ใหม่ แล้ว "ปล่อยส่วนที่เพิ่ม" เข้าล็อตไปแล้ว → Ctrl+Z ย้อน M ได้
  //   ใบหลักกลับเป็นยอดเดิม แต่ QR ที่ปล่อยเพิ่มยังอยู่ → ปล่อยเกินยอดต้องใช้ (MAL132-5001 A ปล่อย 14 / ต้องใช้ 12 · ZZTEST-001 ปล่อย 3 แต่ไม่อยู่ในใบแล้ว)
  //   → ตรวจก่อนแตะอะไร: เบอร์ที่ M นี้แก้ ปล่อยไปแล้วเกินยอดที่ใบจะต้องใช้หลังย้อน = ย้อนไม่ได้ (บอกให้ยกเลิกการปล่อยส่วนนั้นก่อน)
  {
    const touched = new Set([...(mod.items || []).map((it) => `${it.kind === "sub" ? "s" : "p"}|${NC(it.code)}`), ...(mod.bomEdits || []).map((e) => `${e.kind === "sub" ? "s" : "p"}|${NC(e.code)}`)]);
    const done = await releasedNowOf(plan); const pn = needOf(prevPlan); const over = [];
    for (const k of touched) {
      const q = done.get(k) || 0; if (!q) continue;
      const code = k.slice(2); const n = (k[0] === "s" ? pn.subs : pn.parts).find((x) => NC(x.code) === code); const max = n && !n.cancelled ? Number(n.qty) || 0 : 0;
      if (q > max + 1e-9) over.push(`${code}: ปล่อยไปแล้ว ${q} · ถ้าย้อนใบจะต้องใช้ ${max}`);
    }
    if (over.length) { const e = new Error(`ย้อน ${mod.ver} ไม่ได้ — ปล่อยไปแล้วเกินยอดที่ใบจะต้องใช้หลังย้อน:\n${over.slice(0, 8).join("\n")}${over.length > 8 ? `\n… อีก ${over.length - 8} เบอร์` : ""}\nยกเลิกการปล่อยส่วนที่เกินที่หน้าล็อตก่อน (หรือบันทึก Modify ใหม่เพื่อลด) · ยังไม่มีอะไรถูกแก้`); e.code = "over"; throw e; }
  }
  for (const lot of lots) {
    onProgress(`ตรวจล็อต ${lot}…`);
    const info = await getReleaseModifyInfo(plan.projectId, lot);
    if (!info || info.ok === false) throw new Error(`อ่านข้อมูลล็อต ${lot} ไม่ได้ (${info?.message || info?.reason || "error"})`);
    const m = (info.mods || []).find((x) => Number(x.version_no) === Number(mod.no));
    if (!m) continue;                                  // ล็อตนี้ไม่ได้ถูกแก้จริง (เช่นบันทึกไม่ครบ)
    if (m.reverted) continue;                          // ยกเลิกไปแล้วจากหน้าล็อต
    const dry = await revertReleaseModify({ projectId: plan.projectId, releaseOrder: lot, mode: "cancel", version: m.version, dryRun: true });
    if (!dry || !dry.ok) throw new Error(`${lot}: ${revertText(dry)} — ย้อน ${mod.ver} ไม่ได้ (ยังไม่มีอะไรถูกแก้)`);
    todo.push({ lot, version: m.version });
  }
  const done = [];
  for (const t of todo) {
    onProgress(`ยกเลิก ${mod.ver} ในล็อต ${t.lot}…`);
    const r = await revertReleaseModify({ projectId: plan.projectId, releaseOrder: t.lot, mode: "cancel", version: t.version, reason: `Ctrl+Z ย้อน ${mod.ver} (Release ${plan.ro})` });
    if (!r || !r.ok) {
      const e = new Error(`${t.lot}: ${revertText(r)}${done.length ? ` · ล็อตที่ยกเลิก ${mod.ver} ไปแล้ว: ${done.join(", ")} (ใบหลักยังเป็น ${mod.ver} — ไปยกเลิกต่อที่หน้าล็อต)` : " · ยังไม่มีอะไรถูกแก้"}`);
      e.partial = done; throw e;
    }
    done.push(t.lot);
  }
  onProgress(`คืนใบ ${plan.ro} เป็นก่อน ${mod.ver}…`);
  const np = { ...prevPlan, id: plan.id, _at: plan._at, modUndone: [...(plan.modUndone || prevPlan.modUndone || []).filter((x) => x.ver !== mod.ver), { ver: mod.ver, no: mod.no, at: new Date().toISOString(), by, lots: done }] };
  try { await updatePlan(np); }
  catch (e) {   // ★ 2026-11-12 ยกเลิกในล็อตสำเร็จแล้วแต่บันทึกใบหลักไม่ได้ → บอกให้โหลดใหม่ (ล็อตเปลี่ยนแล้ว) · กด Ctrl+Z อีกครั้งได้ (ล็อตที่ยกเลิกแล้วจะข้าม)
    const e2 = new Error(`${done.length ? `ยกเลิก ${mod.ver} ในล็อต ${done.join(", ")} แล้ว แต่` : ""}บันทึกใบ ${plan.ro} ไม่สำเร็จ (${e?.message || e}) — กด Ctrl+Z อีกครั้งเพื่อลองใหม่`);
    e2.partial = done; throw e2;
  }
  return { np, lots: done };
}

// ★ 2026-11-04 ใบปะหน้า: Instruction No. = ครั้งที่ปล่อยในเดือน (เดือน 9 ครั้งแรก = 001/09) แยกตามใบ CUTTING / BENDING / STEEL
//   โหลดแถว releases ทั้งเดือน (ทุกโปรเจค · เฉพาะคอลัมน์ที่ใช้นับ) — แบ่งหน้า 1000
export async function monthReleases(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || "")); if (!m) return [];
  const y = +m[1], mo = +m[2]; const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  let all = []; let from = 0;
  for (;;) {
    // ★ 2026-12-08 จำลอง Release ครบวงจร: ตาราง releases ไม่มีคอลัมน์ created_at (มีแค่ release_date = วันเวลาที่ปล่อย) → เดิมขอ created_at = 400 ทุกครั้ง
    //   ใบปะหน้าเลยไม่มี Instruction No. (ครั้งที่ปล่อยในเดือน) · coverSeqOf ใช้ release_date แทนอยู่แล้ว
    const { data, error } = await supabase.from("releases").select("id, release_order, release_date, note, part_master(kind)")
      .gte("release_date", `${ym}-01`).lt("release_date", `${next}-01`).order("id", { ascending: true }).range(from, from + 999);
    if (error) throw error;
    all = all.concat(data || []); if (!data || data.length < 1000) break; from += 1000;
  }
  return all;
}
// ★ 2026-11-10 ย้ายของที่ปล่อยแล้วไปใบงานอื่น (ปล่อยผิดใบ เช่น งานพับไปอยู่ MACHINING PART): แก้หมายเหตุ "ใบ: …" ของแถว releases
//   QR / ประวัติสแกนเดิมอยู่ครบ · หน้าล็อต / ใบสั่งผลิต / แท็บ Machine-Sub อ่านใบจากหมายเหตุนี้
export async function moveReleasedSheet(rows, toLabel) {
  let n = 0;
  for (const r of rows) {
    const old = String(r.note || ""); const cur = /ใบ:\s*(.+?)(?:\s*·|$)/.exec(old);
    const note = cur ? old.replace(/ใบ:\s*(.+?)(?=\s*·|$)/, `ใบ: ${toLabel}`) : [`ใบ: ${toLabel}`, old].filter(Boolean).join(" · ");
    if (note === old) continue;
    await updateRow("releases", r.id, { note }); n++;
  }
  return n;
}
// ★ 2026-11-11 อัปเดตแถวที่ปล่อยแล้วให้ตรงใบหลัก: ความยาว + น้ำหนัก/ชิ้น (คิดใหม่จากบันทึก Material: กก./ม. × ความยาว) + วัสดุ
//   items = ผลจาก staleReleasedRows · น้ำหนักหาไม่ได้ (INV ไม่มีในบันทึก Material) → ไม่แตะน้ำหนักเดิม แล้วรายงานกลับ
//   วัสดุเขียนแยกอีกคำสั่ง: ถ้าฐานข้อมูลไม่อนุญาตให้แก้คอลัมน์นี้ ความยาว/น้ำหนักที่เขียนไปแล้วยังอยู่ (รายงาน matFailed)
export async function syncReleasedRows(projectId, items, onProgress = () => {}) {
  let wOf = () => 0; try { wOf = await weightIndex(projectId); } catch (_) { /* ไม่มีบันทึก Material */ }
  const out = { n: 0, weight: 0, noWeight: [], matFailed: 0, errors: [] };
  let i = 0;
  for (const it of items || []) {
    onProgress(`อัปเดต ${++i}/${items.length}…`);
    const patch = {};
    if (it.len) patch.length_mm = it.toLen;
    if (it.kind === "part") { const w = wOf(it.toInv, it.toLen); if (w > 0) { patch.unit_weight = w; out.weight++; } else out.noWeight.push(it.code); }
    try {
      if (Object.keys(patch).length) await updateRow("releases", it.id, patch);
      if (it.mat) { try { await updateRow("releases", it.id, { material: it.toInv }); } catch (_) { out.matFailed++; } }
      out.n++;
    } catch (e) { out.errors.push(`${it.code} (${it.lot}): ${e?.message || e}`); }
  }
  out.noWeight = [...new Set(out.noWeight)];
  // ★ 2026-12-01 รายงาน / กำลังการผลิตอ่านน้ำหนักจาก QR แต่ละชิ้น + Part (ไม่ใช่แถว Release) → เติมให้ครบด้วย (เฉพาะที่ยังเป็น 0)
  if (out.weight && projectId) { try { const a = await applyMaterialWeights(projectId, false); if (a && a.ok) out.units = a.units; } catch (_) { /* ยังไม่รัน migration — แถว Release ได้น้ำหนักแล้ว */ } }
  return out;
}
// ★ 2026-11-10 ยกเลิกการปล่อย (ปล่อยผิด → ปล่อยใหม่): เช็คทุกแถวก่อน — มีสแกน / บันทึกงานหน้าเครื่อง = ไม่ลบ (คืนใน blocked)
//   check(rows) → { ok:[row], blocked:[{row, scanned, recs}] } · unrelease(rows) → จำนวนที่ลบ (ลบแถว + QR ผ่าน authz_delete_release)
export async function checkUnrelease(rows) {
  const ok = [], blocked = [];
  for (const r of rows) {
    const [units, recs] = await Promise.all([listRows("part_units", { filters: { release_id: r.id }, strict: true }), countReleaseStationRecords(r.id)]);
    const scanned = (units || []).filter((u) => u.status !== "released").length;
    if (scanned > 0 || recs > 0) blocked.push({ row: r, scanned, recs }); else ok.push(r);
  }
  return { ok, blocked };
}
export async function unreleaseRows(rows, onProgress = () => {}) {
  let n = 0;
  for (const r of rows) { onProgress(`ยกเลิก ${n + 1}/${rows.length}…`); await deleteReleaseCascade(r.id); n++; }
  return n;
}
// ★ 2026-12-01 ผู้ใช้: สีอ่านจาก "FINISH:" ในหัวกระดาษแบบพาร์ท (DO Post Paint)
//   fin ในแถว LIB = FINISH ของแบบพาร์ทที่เคยอ่าน · เบอร์ที่ยังไม่มี + read = เปิดไฟล์แบบที่เก็บในคลัง อ่าน FINISH: แล้วจำไว้ในแถว LIB
//   → { fin: { เบอร์: "F5" }, missing: [เบอร์ที่ยังไม่รู้], noPdf: [ไม่มีไฟล์แบบในคลัง / อ่านไม่ได้], read: จำนวนที่อ่านได้รอบนี้ }
// ★ 2026-12-04 ยืนยันความยาว (คนเทียบกับแบบแล้ว) → แถว LIB.lenOk · items = { เบอร์: ความยาว } · null = ยกเลิกการยืนยัน
export async function confirmLens(projectId, items) {
  const r = await listPlans(projectId); const lib = r && r.lib; if (!lib) throw new Error("โปรเจคนี้ยังไม่มีคลังซับ / พาร์ท");
  const { _at, id, projectId: _pid, ro: _ro, status: _st, ...body } = lib;
  const lenOk = { ...(lib.lenOk || {}) };
  for (const [c, l] of Object.entries(items || {})) { for (const k of Object.keys(lenOk)) if (NC(k) === NC(c)) delete lenOk[k]; if (l != null) lenOk[c] = Number(l); }
  await planRpc(projectId, "LIB", { ...body, lenOk }, lib.id, lib._at);
  return lenOk;
}
// ★ 2026-12-07 ไฟล์ Build Sheet ที่นำเข้า → แถว LIB.bsheet = { rows: { AK: { addr, unit, bunk, pos, seq, comment, sheet, file } }, files: [{ file, title, rev, count, at, by }] }
//   นำเข้าไฟล์ใหม่ = ที่อยู่ในไฟล์ทับของเดิม (ที่อยู่อื่นคงไว้) · parsed = parseBuildSheet(...) หรือ [{ parsed, file }] (ผู้ใช้ "เลือกนำเข้าได้ทีละหลายไฟล์")
//   ไฟล์ชื่อเดิมนำเข้าซ้ำ = แทนรายการเดิม (ไม่ขึ้นซ้ำ) · removeFile = เอาไฟล์นั้นออก (แถวที่มาจากไฟล์นั้น) · clear = ล้างทั้งหมด
export async function saveBuildSheet(projectId, parsed, { file = "", by = "", projectCode = "", clear = false, removeFile = "" } = {}) {
  const r = await listPlans(projectId); const lib = r && r.lib;
  const { _at, id, projectId: _pid, ro: _ro, status: _st, ...body } = lib || { v: 1, kind: "lib", projectCode };
  const old = (!clear && body.bsheet) || { rows: {}, files: [] };
  let rows = { ...(old.rows || {}) }; let files = [...(old.files || [])];
  // แถวของไฟล์ = แถวที่ติดชื่อไฟล์นั้น · แถวเก่าที่ยังไม่ติดชื่อไฟล์ (นำเข้าก่อนมีการติดชื่อ) นับเป็นของไฟล์นั้นเมื่อเคยมีไฟล์เดียว
  if (files.length === 1) { const f0 = files[0].file; rows = Object.fromEntries(Object.entries(rows).map(([k, x]) => [k, x && !x.file ? { ...x, file: f0 } : x])); }
  const dropFile = (name) => { rows = Object.fromEntries(Object.entries(rows).filter(([, x]) => x && x.file !== name)); files = files.filter((f) => f.file !== name); };
  if (removeFile) dropFile(removeFile);
  const items = Array.isArray(parsed) ? parsed : parsed ? [{ parsed, file }] : [];
  for (const it of items) {
    if (it.file && files.some((f) => f.file === it.file)) dropFile(it.file);   // ไฟล์ชื่อเดิมนำเข้าซ้ำ = แทนทั้งไฟล์ (ที่อยู่ที่ไม่มีในไฟล์ใหม่แล้วก็หายด้วย)
    const add = (it.parsed && it.parsed.rows) || {};
    for (const [k, x] of Object.entries(add)) rows[k] = { ...x, file: it.file || "" };
    files = files.filter((f) => f.file !== it.file);
    files.push({ file: it.file || "", title: it.parsed?.title || "", rev: it.parsed?.rev || "", count: Object.keys(add).length, at: new Date().toISOString(), by });
  }
  const bsheet = clear || (!Object.keys(rows).length && !files.length) ? null : { rows, files: files.slice(-20) };
  const next = { ...body, updatedAt: new Date().toISOString() }; if (bsheet) next.bsheet = bsheet; else delete next.bsheet;
  await planRpc(projectId, "LIB", next, lib ? lib.id : null, lib ? lib._at : null);
  return bsheet;
}
// ★ 2026-12-10 ตั้งสี (FINISH) ของเบอร์ในคลังโปรเจคตามแบบใหม่ (Modify เปลี่ยนวัสดุ + สี) — ทับค่าเดิม (libFinishes เติมเฉพาะที่ยังไม่มี)
export async function setLibFinishes(projectId, fins) {
  const r = await listPlans(projectId); const lib = r && r.lib; if (!lib) return 0;
  const fin = { ...(lib.fin || {}) }; const key = new Map(Object.keys(fin).map((k) => [NC(k), k]));
  let n = 0; for (const [c, f] of Object.entries(fins || {})) { const v = String(f || "").trim().toUpperCase(); if (!v) continue; const k = key.get(NC(c)) || c; if (fin[k] !== v) { fin[k] = v; n++; } }
  if (!n) return 0;
  const { _at, id, projectId: _pid, ro: _ro, status: _st, ...body } = lib;
  await planRpc(projectId, "LIB", { ...body, fin }, lib.id, lib._at);
  return n;
}
export async function libFinishes(projectId, codes, { read = false, onTick = () => {} } = {}) {
  const r = await listPlans(projectId); const lib = r && r.lib;
  const fin = { ...((lib && lib.fin) || {}) }; const finKey = new Map(Object.keys(fin).map((k) => [NC(k), k]));
  const missing = [...new Set((codes || []).filter((c) => c && !finKey.has(NC(c))))];
  if (!lib || !read || !missing.length) return { fin, missing, noPdf: [], read: 0 };
  const pdfs = (lib.pdfs || []).filter((d) => d && d.kind === "part" && d.path);
  const got = {}; const noPdf = []; const byPath = new Map(); let n = 0;
  for (const c of missing) {
    onTick(++n, missing.length);
    const d = [...pdfs].reverse().find((x) => NC(x.code) === NC(c)) || [...pdfs].reverse().find((x) => baseOf(x.code) === baseOf(c));
    if (!d) { noPdf.push(c); continue; }
    try {
      if (!byPath.has(d.path)) { const blob = await (await fetch(await getLibPdfUrl(d.path))).blob(); byPath.set(d.path, await readPdfFiles([new File([blob], String(d.file || "drawing.pdf").split(" › ")[0], { type: "application/pdf" })])); }
      const docs = byPath.get(d.path) || []; const doc = docOfFile(docs, c, d.page, "part");   // ★ 2026-12-04 ไฟล์หลายหน้า → ไม่เดาแบบแรกของไฟล์
      const f = doc && doc.title && String(doc.title.FINISH || "").trim();
      if (f) got[c] = f; else noPdf.push(c);
    } catch (_) { noPdf.push(c); }
  }
  if (Object.keys(got).length) {
    const { _at, id, projectId: _pid, ro: _ro, status: _st, ...body } = lib;
    try { await planRpc(projectId, "LIB", { ...body, fin: { ...(lib.fin || {}), ...got } }, lib.id, lib._at); } catch (_) { /* มีคนแก้คลังพร้อมกัน — ใช้ค่าที่อ่านได้รอบนี้ไปก่อน */ }
  }
  return { fin: { ...fin, ...got }, missing: noPdf, noPdf, read: Object.keys(got).length };
}

export const realReleaseApi = { listDeletedPlans, restorePlan, purgePlan, oldModLots, listDeletedLots, restoreLot, purgeLot, saveBuildSheet, setLibFinishes, confirmLens, pdfPageUrl, releasedRosOf, libFinishes, removePdfFiles, projectPdfPaths, syncModDate, weightIndex, showPdfTab, pdfFolderOf, siblingProjects, libPdfsWithFallback, checkUnrelease, unreleaseRows, moveReleasedSheet, syncReleasedRows, monthReleases, projectContext, loadBomLibrary, saveLibrary, getLibPdfUrl, downloadLibPdf, listStorage, signedUrls, orderExists, saveRelease, savePlan, updatePlan, deletePlan, listPlans, listDrafts, saveDraft, dropDraft, releaseLot, lotLimits, modifyRelease, undoModify, storeLibPdfs };
