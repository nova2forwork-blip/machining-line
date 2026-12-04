// ★ 2026-11-30 ผู้ใช้: "ตัวช่วยหาแบบที่ขาด — pdf ที่ใช้จริงอยู่ในแชร์ไดร์ฟ แยกเป็นโปรเจค" · "ให้เลือกไดร์ฟโปรเจคเองตอนสร้าง release ใหม่"
//   1) กดปุ่ม → เลือกโฟลเดอร์ของโปรเจค (เช่น Z:\Design\Project\A10035-US Barrington Plaza) — เบราว์เซอร์จำโฟลเดอร์ล่าสุดต่อโปรเจค
//   2) ไล่ชื่อไฟล์ PDF ทั้งโฟลเดอร์ (ข้ามโฟลเดอร์ OLD · มีโฟลเดอร์ "…Fabication Drawing" = ไล่เฉพาะในนั้น) → ไฟล์ที่ชื่อตรงกับเบอร์ที่ขาด
//   3) เปิดอ่านทุกไฟล์ที่น่าจะใช่ → เบอร์ในแบบต้องตรง · เลือก Rev สูงสุด → Rev เท่ากัน = แก้ล่าสุด · ค่าในแบบไม่ตรงกัน = ให้เลือกเอง
//   4) ซับที่เจอ → เบอร์ลูกที่ยังไม่มีในคลัง หาต่ออีกรอบ (สูงสุด 4 ชั้น)
//   5) โชว์รายการให้ตรวจ → ยืนยัน = เก็บเข้า "ซับ / พาร์ท ของโปรเจค" (เหมือนอัพที่หน้านั้น) แล้วโหลดคลังใหม่
//   ใช้ File System Access API (Chrome / Edge) · ไม่มีการเขียนอะไรลงไดร์ฟ
import { useRef, useState } from "react";
import { NC, ncmp, nf, findKey, findLatest, buildBom, makeCatOf, readPdfFiles, readPdfFilesBy, dwgRev, isOldDwgPath, dwgFileBase, dwgNameMatches, dwgSig, pickDwg, dwgChildCodes, pdfDocWarnings } from "./releaseCore.js";
import { Pill } from "./releaseUi.jsx";

const FAB_DIR = /fab[a-z]*cation\s*drawing/i;   // "11.Fabication Drawing" (สะกดตามไดร์ฟจริง) / "Fabrication Drawing"
const fmtD = (ms) => { if (!ms) return ""; const d = new Date(ms); return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`; };
// ทางไฟล์ยาวมาก (For K.Tanin … / Fabication Drawing_Building B / Part Drawing-… / <โฟลเดอร์เบอร์> / ไฟล์) → ชื่อไฟล์ตัวหนา + โฟลเดอร์บนสุด … โฟลเดอร์แม่ (เต็มอยู่ใน title)
const PathCell = ({ path }) => { const seg = String(path || "").split("/"); const f = seg.pop(); return <span title={path}><b className="rw-mono">{f}</b>{seg.length ? <div className="rw-muted small">{seg[0]}{seg.length > 2 ? " / … / " : seg.length > 1 ? " / " : ""}{seg.length > 1 ? seg[seg.length - 1] : ""}</div> : null}</span>; };
const pickerId = (code) => ("dwg-" + String(code || "x").replace(/[^A-Za-z0-9_-]+/g, "")).slice(0, 32);

export default function DwgFinder({ missing, lib, api, projectId, projectCode, userName, onSaved }) {
  const [st, setSt] = useState({ s: "idle" });   // idle | scan | read | review | save | done | err
  const [rows, setRows] = useState([]);
  const [rootName, setRootName] = useState("");
  const abort = useRef(false);
  const supported = typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

  const libRef = useRef(null);   // คลังที่ใช้เช็กว่าเบอร์ลูกมีแล้วหรือยัง: ได้มาจาก prop (หน้าปล่อยงานใหม่) หรือโหลดเองตอนกดหา (หน้า Release เดิม)
  const inLib = (code) => { const L = libRef.current; return !!(L && (findKey(L.subs || {}, code) || findLatest(L.parts || {}, code))); };

  async function run() {
    abort.current = false; setRows([]);
    libRef.current = lib || null;
    let dir;
    try { dir = await window.showDirectoryPicker({ id: pickerId(projectCode), mode: "read" }); }
    catch (e) { if (e && e.name === "AbortError") return; setSt({ s: "err", msg: "เปิดโฟลเดอร์ไม่ได้: " + (e?.message || e) }); return; }
    // เลือกโฟลเดอร์โปรเจคทั้งก้อน (มีรูปถ่าย / เอกสารอื่นเยอะ) → ไล่เฉพาะโฟลเดอร์แบบผลิต ถ้ามี
    let root = dir, rootLabel = dir.name;
    try { for await (const [name, h] of dir.entries()) if (h.kind === "directory" && FAB_DIR.test(name)) { root = h; rootLabel = `${dir.name} / ${name}`; break; } } catch { /* อ่านรายการไม่ได้ = ใช้ที่เลือก */ }
    setRootName(rootLabel);
    if (!libRef.current && api?.loadBomLibrary) { try { libRef.current = await api.loadBomLibrary(projectId); } catch { libRef.current = null; } }
    // 2) ไล่ชื่อไฟล์
    const files = []; let dirs = 0, old = 0;
    setSt({ s: "scan", dirs: 0, files: 0 });
    const walk = async (d, prefix) => {
      if (abort.current) return; dirs++;
      for await (const [name, h] of d.entries()) {
        if (isOldDwgPath(name)) { old++; continue; }
        if (h.kind === "directory") await walk(h, prefix + name + "/");
        else if (/\.(pdf|csv)$/i.test(name)) files.push({ name, path: prefix + name, h });   // ★ 2026-12-01 CSV = BOM ซับ (ใช้เมื่อไม่มีแบบ PDF ที่อ่านได้)
      }
      if (dirs % 20 === 0) setSt({ s: "scan", dirs, files: files.length });
    };
    try { await walk(root, ""); } catch (e) { setSt({ s: "err", msg: "อ่านโฟลเดอร์ไม่ได้: " + (e?.message || e) }); return; }
    if (abort.current) { setSt({ s: "idle" }); return; }
    // 3) อ่านไฟล์ที่ชื่อตรง → เลือก · 4) เบอร์ลูกของซับที่เจอ หาต่อ
    const out = []; const seen = new Set(); let queue = missing.map((m) => ({ ...m, level: 0 })); let nRead = 0;
    const readCache = new Map();   // path → [{ doc, cand }]
    // ★ 2026-12-04 ผู้ใช้: "เร็วขึ้น 10 เท่า" — อ่านไฟล์ที่ชื่อตรงของทั้งรอบพร้อมกันทีเดียว (เดิมอ่านทีละไฟล์) · ผลเหมือนเดิม
    const readBatch = async (fs0) => {
      const todo = [...new Map(fs0.filter((f) => !readCache.has(f.path)).map((f) => [f.path, f])).values()];
      if (!todo.length || abort.current) return;
      const got = await Promise.all(todo.map(async (f) => { try { return await f.h.getFile(); } catch { return null; } }));
      const ok = todo.map((f, i) => [f, got[i]]).filter(([, file]) => file);
      for (const [f, file] of todo.map((f, i) => [f, got[i]])) if (!file) readCache.set(f.path, []);
      const base = nRead;
      const per = await readPdfFilesBy(ok.map(([, file]) => file), (n) => setSt({ s: "read", n: base + n, code: "", files: files.length, dirs, old }));
      nRead = base + ok.length;
      ok.forEach(([f, file], i) => readCache.set(f.path, (per[i] || []).filter((d) => d.kind === "sub" || d.kind === "part").map((d) => ({ doc: d, cand: { path: f.path, mtime: file.lastModified, code: d.code, rev: dwgRev(d), tag: dwgFileBase(f.name).tag, sig: dwgSig(d) } }))));
    };
    for (let round = 0; round < 4 && queue.length; round++) {
      const next = [];
      { const seen2 = new Set(seen); await readBatch(queue.flatMap((m) => { const k = NC(m.code); if (seen2.has(k)) return []; seen2.add(k); return files.filter((f) => dwgNameMatches(f.name, m.code)); })); }
      for (const m of queue) {
        if (abort.current) break;
        const key = NC(m.code); if (seen.has(key)) continue; seen.add(key);
        const hits = files.filter((f) => dwgNameMatches(f.name, m.code));
        const cands = [];
        for (const f of hits) {
          if (!readCache.has(f.path)) {
            setSt({ s: "read", n: ++nRead, code: m.code, files: files.length, dirs, old });
            try {
              const file = await f.h.getFile();
              const docs = (await readPdfFiles([file])).filter((d) => d.kind === "sub" || d.kind === "part");
              readCache.set(f.path, docs.map((d) => ({ doc: d, cand: { path: f.path, mtime: file.lastModified, code: d.code, rev: dwgRev(d), tag: dwgFileBase(f.name).tag, sig: dwgSig(d) } })));
            } catch { readCache.set(f.path, []); }
          }
          for (const x of readCache.get(f.path)) cands.push(x);
        }
        const p = pickDwg(m.code, cands.map((x) => x.cand));
        const docOf = (c) => (cands.find((x) => x.cand === c) || {}).doc || null;
        out.push({ code: m.code, kind: m.kind, from: m.from || "", level: m.level, nameHits: hits.length, best: p.best, ok: p.ok, top: p.top, conflict: p.conflict, wrong: [...new Set(p.wrong.map((c) => c.code))], docOf, choice: p.best ? p.best.path : "", use: !!p.best && !p.conflict });
        // ซับที่เจอ → เบอร์ลูกที่ยังไม่มีในคลัง / ไม่ได้อยู่ในรายการ
        const d = p.best ? docOf(p.best) : null;
        if (d && d.kind === "sub") for (const c of dwgChildCodes(d)) if (!inLib(c) && !seen.has(NC(c)) && !missing.some((x) => NC(x.code) === NC(c))) next.push({ code: c, kind: "ลูก", from: m.code, level: m.level + 1 });
      }
      queue = next;
    }
    out.sort((a, b) => a.level - b.level || (a.best ? 0 : 1) - (b.best ? 0 : 1) || ncmp(a.code, b.code));
    setRows(out); setSt({ s: abort.current ? "idle" : "review", dirs, files: files.length, old, nRead });
  }

  const setRow = (code, patch) => setRows((rs) => rs.map((r) => (r.code === code ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => r.use && r.choice);

  async function save() {
    if (!chosen.length) return;
    setSt((s) => ({ ...s, s: "save", msg: "เตรียมข้อมูล…" }));
    try {
      const docs = [];
      for (const r of chosen) { const c = r.ok.find((x) => x.path === r.choice); const d = c ? r.docOf(c) : null; if (d && !docs.includes(d)) docs.push(d); }
      const l = await api.loadBomLibrary(projectId);
      const bom = buildBom({ lib: l || { panels: {}, subs: {}, parts: {} }, pdfs: docs, ack: {}, useLib: true });
      const ov = (l && l.ov) || {}; const catOv = ov.catOv || {}, partMode = ov.partMode || "auto", partGroups = ov.partGroups || [];
      const catOf = makeCatOf(bom, catOv, { partMode, partGroups });
      const r = await api.saveLibrary({ projectId, projectCode, bom: { panels: {}, subs: bom.subs, parts: bom.parts }, newCodes: new Set(docs.map((d) => NC(d.code))), catOv, procOv: ov.procOv || {}, destOv: ov.destOv || {}, partMode, partGroups, catOf,
        pdfs: docs.map((d) => ({ file: d.file, kind: d.kind, code: d.code, famOf: d.famOf, page: d.page, _file: d._file, rev: dwgRev(d) })), by: userName || "" }, (m) => setSt((s) => ({ ...s, msg: m })));
      setSt({ s: "done", n: docs.length, errors: (r && r.errors) || [] });
      if (onSaved) onSaved();
    } catch (e) { setSt((s) => ({ ...s, s: "review", saveErr: String(e?.message || e) })); }
  }

  if (!missing.length && st.s === "idle") return null;
  const found = rows.filter((r) => r.best), notFound = rows.filter((r) => !r.best), conflicts = rows.filter((r) => r.conflict);
  return (
    <div className="rw-dwgfind">
      <div className="rw-dwgfind-h">
        <button type="button" className="btn btn-accent btn-sm" onClick={run} disabled={!supported || ["scan", "read", "save"].includes(st.s)} data-testid="dwg-find"
          title={supported ? "เลือกโฟลเดอร์ของโปรเจคในแชร์ไดร์ฟ (เช่น Z:\\Design\\Project\\A10035-US …) — ระบบหาแบบของเบอร์ที่ขาดให้ แล้วให้ตรวจก่อนใช้" : "เบราว์เซอร์นี้เลือกโฟลเดอร์ไม่ได้ — ใช้ Chrome หรือ Edge"}>
          📂 หาแบบที่ขาดจากโฟลเดอร์โปรเจค{missing.length ? ` (${nf(missing.length)} เบอร์)` : ""}
        </button>
        <span className="rw-muted small">{supported ? "เลือกโฟลเดอร์ของโปรเจค (เช่น Z:\\Design\\Project\\A10035-US …) · ไม่เขียนอะไรลงไดร์ฟ · ข้ามโฟลเดอร์ OLD · ไฟล์ซ้ำเลือก Rev ล่าสุด" : "เบราว์เซอร์นี้เลือกโฟลเดอร์ไม่ได้ — ใช้ Chrome หรือ Edge"}</span>
        {["scan", "read"].includes(st.s) ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => { abort.current = true; }}>หยุด</button> : null}
      </div>
      {st.s === "scan" ? <div className="rw-msg info">กำลังไล่ไฟล์ใน {rootName}… {nf(st.dirs)} โฟลเดอร์ · PDF {nf(st.files)} ไฟล์</div> : null}
      {st.s === "read" ? <div className="rw-msg info">กำลังเปิดอ่านแบบ {nf(st.n)} ไฟล์ (ล่าสุด {st.code}) · จาก PDF {nf(st.files)} ไฟล์ใน {rootName}</div> : null}
      {st.s === "err" ? <div className="rw-msg bad">{st.msg}</div> : null}
      {st.s === "save" ? <div className="rw-msg info">กำลังเก็บเข้า "ซับ / พาร์ท ของโปรเจค"… {st.msg}</div> : null}
      {st.s === "done" ? <div className={`rw-msg ${st.errors.length ? "warn" : "ok"}`}>✓ เก็บแบบ {nf(st.n)} ไฟล์เข้า "ซับ / พาร์ท ของโปรเจค" แล้ว — เช็กลิสต์ด้านล่างอัปเดตแล้ว{st.errors.length ? ` · ⚠ ${st.errors.join(" · ")}` : ""}</div> : null}
      {(st.s === "review" || st.s === "save") && rows.length ? (
        <div className="rw-dwgfind-b">
          <div className="small"><b>ใน {rootName}:</b> PDF {nf(st.files)} ไฟล์ ({nf(st.dirs)} โฟลเดอร์ · ข้าม OLD {nf(st.old)}) · เปิดอ่าน {nf(st.nRead)} ไฟล์ → <b>เจอ {nf(found.length)}</b> · ไม่เจอ {nf(notFound.length)}{conflicts.length ? <> · <span className="rl-cxq">ค่าในแบบไม่ตรงกัน {nf(conflicts.length)} — เลือกไฟล์เอง</span></> : null}</div>
          <div className="table-wrap rw-tw" style={{ maxHeight: "46vh" }}>
            <table className="data-table rw-table">
              <thead><tr><th style={{ width: 34 }}>ใช้</th><th>เบอร์</th><th>ไฟล์ที่ใช้ (ในโฟลเดอร์ที่เลือก)</th><th>Rev</th><th>แก้ไขล่าสุด</th><th>ไฟล์ซ้ำ</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.code} className={!r.best ? "rl-cancelrow" : r.conflict ? "rl-sel" : ""}>
                  <td>{r.best ? <input type="checkbox" checked={r.use} onChange={(e) => setRow(r.code, { use: e.target.checked })} aria-label={`ใช้แบบ ${r.code}`} /> : null}</td>
                  <td className="rw-mono"><b>{r.code}</b>{r.level ? <div className="rw-muted small">ลูกของ {r.from}</div> : r.from ? <div className="rw-muted small">ใช้ใน {r.from}</div> : null}</td>
                  <td className="small" style={{ minWidth: 260, maxWidth: 520 }}>
                    {!r.best ? <Pill tone="warn">{r.nameHits ? `ไม่เจอเบอร์นี้ในไฟล์ที่ชื่อคล้าย (${r.wrong.join(", ") || "อ่านไม่ได้"})` : "ไม่เจอไฟล์"}</Pill>
                      : r.conflict ? <><Pill tone="bad">ค่าในแบบไม่ตรงกัน — เลือกไฟล์</Pill>{r.top.map((c) => <label key={c.path} className="rw-check" style={{ display: "flex", gap: 6, alignItems: "flex-start" }}><input type="radio" name={`dwg-${r.code}`} checked={r.choice === c.path} onChange={() => setRow(r.code, { choice: c.path, use: true })} /> <PathCell path={c.path} /> <span className="rw-muted">({fmtD(c.mtime)})</span></label>)}</>
                      : <PathCell path={r.best.path} />}
                    {(() => { const c = r.ok.find((x) => x.path === r.choice); const d = c ? r.docOf(c) : null; const ws = d ? pdfDocWarnings(d, projectId) : []; return ws.length ? <div className="rw-dwgwarn">{ws.map((w, j) => <div key={j} className={w.lvl === "bad" ? "rl-cxq" : "rw-warntext"}>{w.lvl === "bad" ? "✗" : "⚠"} {w.msg}</div>)}</div> : null; })()}
                  </td>
                  <td className="rw-mono">{r.best ? (r.best.rev || "—") : ""}</td>
                  <td className="small">{r.best ? fmtD((r.ok.find((c) => c.path === r.choice) || r.best).mtime) : ""}</td>
                  <td className="small">{r.ok.length > 1 ? <span title={r.ok.map((c) => `${c.path} · Rev ${c.rev || "—"} · ${fmtD(c.mtime)}`).join("\n")}>{nf(r.ok.length - 1)} ไฟล์ ⓘ</span> : ""}</td>
                </tr>))}</tbody>
            </table>
          </div>
          {st.saveErr ? <div className="rw-msg bad">เก็บไม่สำเร็จ: {st.saveErr}</div> : null}
          <div className="rw-dwgfind-f">
            <button type="button" className="btn btn-accent" onClick={save} disabled={!chosen.length || st.s === "save"} data-testid="dwg-use">ใช้ {nf(chosen.length)} ไฟล์ → เก็บเข้า "ซับ / พาร์ท ของโปรเจค"</button>
            <button type="button" className="btn btn-ghost" onClick={() => { setRows([]); setSt({ s: "idle" }); }} disabled={st.s === "save"}>ยกเลิก</button>
            <span className="rw-muted small">เหมือนอัพที่หน้า "ซับ / พาร์ท ของโปรเจค": สร้าง / อัปเดตเบอร์ + BOM ซับ + เก็บไฟล์ PDF</span>
          </div>
        </div>) : null}
      {st.s === "review" && !rows.length ? <div className="rw-msg warn">ไม่มีเบอร์ที่ต้องหา</div> : null}
    </div>
  );
}
