// confirm.jsx — การ์ดยืนยันในแอป (แทน window.confirm) แบบ promise-based
// ใช้ร่วมกันทั้งหน้าสำนักงาน (App.jsx) และหน้าเครื่อง/ประกอบ/แพ็ก (Station.jsx)
//
// วิธีใช้:
//   const ok = await askConfirm({ message: "...", tone: "danger", confirmText: "ลบ", cancelText: "ยกเลิก" });
//   if (!ok) return;
//
// เหตุผลที่เลิกใช้ native window.confirm:
//   • หน้าจอ terminal/kiosk แบบเต็มจอ/PWA บางเบราว์เซอร์บล็อก window.confirm (เด้งไม่ขึ้น = งานค้าง)
//   • หน้าตา native ไม่เข้ากับธีมแอป และปุ่มเล็กเกินสำหรับจอสัมผัส
//
// mount <ConfirmHost /> ครั้งเดียวที่รากของแต่ละหน้า (App.jsx, Station.jsx) ก็พอ
import { forwardRef, useEffect, useLayoutEffect, useRef, useState } from "react";
import { guardKeyAction } from "./keyGuard.js";

// resolve ของการ์ดที่กำลังแสดงอยู่ (ทีละใบ) — แยกกันคนละ bundle ระหว่าง App/Station
let _pending = null;
// guard: { holdMs, onStray } = การ์ดที่ห้ามยืนยันด้วยคีย์บอร์ด/สแกนเนอร์ (Enter ไม่ยืนยัน · ปุ่ม hold กดได้หลัง holdMs) · เทส: test_67_pack_unbuilt_confirm
let _guard = null;
export const confirmGuardOpen = () => !!_guard;

// เรียกจากที่ไหนก็ได้ (ไม่ต้องส่ง props) — คืน Promise<boolean>
//   ★ รอบ 14: ส่ง choices: [{ value, label, tone?, primary? }] = ปุ่มหลายทางเลือก → คืน value ที่กด (ยกเลิก/Esc/คลิกนอกกรอบ = null)
//     Enter = ปุ่มที่ primary (ไม่มี = ปุ่มสุดท้าย) · cancelText = ปุ่มยกเลิก (ใส่ false = ไม่มีปุ่มยกเลิก)
export function askChoice(opts = {}) { return askConfirm({ ...opts, choices: opts.choices || [] }); }
export function askConfirm(opts = {}) {
  return new Promise((resolve) => {
    try {
      window.dispatchEvent(new CustomEvent("mls-confirm", { detail: { opts, resolve } }));
    } catch {
      resolve(false); // ไม่มี window (SSR) → ถือว่าไม่ยืนยัน
    }
  });
}

export function ConfirmHost() {
  const [cur, setCur] = useState(null); // { opts, resolve } | null
  const [armed, setArmed] = useState(true);
  const openedAt = useRef(0);
  const strayAt = useRef(-1e9);

  useEffect(() => {
    const on = (e) => {
      // ถ้ามีการ์ดค้างอยู่ ให้ตอบ false ให้ตัวเก่าก่อน (กันสัญญาค้าง)
      if (_pending) { try { _pending(false); } catch { /* ignore */ } }
      _pending = e.detail.resolve;
      _guard = (e.detail.opts && e.detail.opts.guard) || null;
      openedAt.current = typeof performance !== "undefined" ? performance.now() : 0;
      strayAt.current = -1e9;
      setArmed(!(_guard && _guard.holdMs > 0));
      setCur(e.detail);
    };
    window.addEventListener("mls-confirm", on);
    return () => window.removeEventListener("mls-confirm", on);
  }, []);

  const isChoice = !!(cur && Array.isArray(cur.opts && cur.opts.choices));
  const no = () => (isChoice ? null : false);
  const primary = () => { const cs = (cur && cur.opts && cur.opts.choices) || []; const p = cs.find((c) => c.primary) || cs[cs.length - 1]; return p ? p.value : null; };
  const done = (result) => {
    if (_pending) { try { _pending(result); } catch { /* ignore */ } _pending = null; }
    _guard = null;
    setCur(null);
  };

  useEffect(() => {
    const ms = cur && cur.opts && cur.opts.guard && cur.opts.guard.holdMs;
    if (!(ms > 0)) return;
    const id = setTimeout(() => setArmed(true), ms);
    return () => clearTimeout(id);
  }, [cur]);

  const guardKey = (e, g) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const r = guardKeyAction(e.key, now, strayAt.current, { repeat: e.repeat, early: !!(e.timeStamp && e.timeStamp <= openedAt.current + 1) });
    if (r.act === "pass") return;
    e.preventDefault();
    if (r.act === "cancel") { done(no()); return; }
    if (e.key.length === 1) {
      if (r.beep && g.onStray) { try { g.onStray(); } catch { /* ignore */ } }
      strayAt.current = now;
    }
  };

  // Esc = ยกเลิก · Enter = ยืนยัน
  useEffect(() => {
    if (!cur) return;
    const g = cur.opts && cur.opts.guard;
    // ปุ่มที่โฟกัสอยู่ถูกกดด้วย Space ตอนปล่อยปุ่ม — การ์ด guard ไม่รับคำตอบจากคีย์บอร์ด
    const onKeyUp = (e) => { if (g && e.key === " ") e.preventDefault(); };
    const onKey = (e) => {
      if (g) { guardKey(e, g); return; }
      if (e.key === "Escape") { e.preventDefault(); done(no()); }
      else if (e.key === "Enter") {
        // ★ 2026-10-10 ตรวจรอบ 3: Enter ค้าง (repeat จากปุ่มที่เปิดการ์ดนี้) = ไม่ยืนยัน · โฟกัสอยู่ที่ปุ่มในการ์ด (เช่น ยกเลิก)
        //   → ปล่อยให้ปุ่มนั้นคลิกเอง (เดิม Enter บนปุ่มยกเลิก = ยืนยัน)
        if (e.repeat) { e.preventDefault(); return; }
        // ★ 2026-11-12 การ์ดที่เปิดจากการกด Enter (เช่น ช่องวัสดุ) — Enter ตัวเดียวกันยังเดินมาถึงตัวฟังนี้ (React flush effect ทันที) = เคยยืนยันเองทันที
        if (e.timeStamp && e.timeStamp <= openedAt.current + 1) { e.preventDefault(); return; }
        const t = e.target;
        if (t && t.closest && t.closest(".mls-confirm-card button")) return;
        e.preventDefault(); done(isChoice ? primary() : true);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKeyUp); };
  }, [cur]);

  if (!cur) return null;
  const o = cur.opts || {};
  const tone = o.tone || "default";
  return (
    <div className="mls-confirm-backdrop" onClick={() => done(no())}>
      <div className={`mls-confirm-card tone-${tone}${isChoice ? " is-choice" : ""}${o.wide ? " is-wide" : ""}`} role="dialog" aria-modal="true"
           onClick={(e) => e.stopPropagation()}>
        {o.title ? <div className="mls-confirm-title">{o.title}</div> : null}
        <div className="mls-confirm-msg">{o.message || ""}</div>
        {o.list && o.list.length ? (
          <ul className="mls-confirm-list">
            {o.list.map((it, i) => <li key={i}>{typeof it === "string" ? it : <><b>{it.head}</b>{it.text ? <span> — {it.text}</span> : null}</>}</li>)}
          </ul>
        ) : null}
        {o.foot ? <div className="mls-confirm-foot">{o.foot}</div> : null}
        {isChoice ? (
          <div className="mls-confirm-actions">
            {o.cancelText !== false && (
              <button type="button" className="mls-confirm-btn cancel" onClick={() => done(null)} autoFocus={!!o.guard}>{o.cancelText || "ยกเลิก"}</button>
            )}
            {o.choices.map((c) => {
              const locked = !!(o.guard && c.hold && !armed);
              return (
                <button key={String(c.value)} type="button" data-choice={String(c.value)} disabled={locked} aria-disabled={locked}
                  className={`mls-confirm-btn ${c.primary || c.strong ? "ok" : "alt"} tone-${c.tone || tone}${c.hold && o.guard ? " is-hold" : ""}${locked ? " is-locked" : ""}`}
                  onClick={() => { if (!locked) done(c.value); }} autoFocus={!o.guard && !!c.primary}>
                  {c.label}
                  {locked ? <span className="mls-confirm-hold" style={{ animationDuration: `${o.guard.holdMs}ms` }} aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        ) : (
        <div className="mls-confirm-actions">
          {/* ★ 2026-11-12 focusCancel = เรื่องที่ย้อนกลับยาก (เช่น ย้อน M) → โฟกัสปุ่มยกเลิก · Enter ทันที = ไม่ทำ */}
          <button type="button" className="mls-confirm-btn cancel" onClick={() => done(false)} autoFocus={!!o.focusCancel}>
            {o.cancelText || "ยกเลิก"}
          </button>
          <button type="button" className={`mls-confirm-btn ok tone-${tone}`} onClick={() => done(true)} autoFocus={!o.focusCancel}>
            {o.confirmText || "ตกลง"}
          </button>
        </div>
        )}
      </div>
    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════════
// ★ รอบ 14: ช่องกรอกตัวเลขที่ใส่ "," หลักพันให้เอง (ใช้ร่วมกัน App + Station)
//   พิมพ์ 5400 → เห็น 5,400 ทันที (เคอร์เซอร์ไม่กระโดด) · ค่าที่ส่งให้ onChange = ไม่มีคอมมา ("5400")
//   ข้อความที่ไม่ใช่ตัวเลข (non-strict) แสดงตามที่พิมพ์ เพื่อให้ตัวตรวจในฟอร์มไฮไลต์แดงเอง
//   strict = รับเฉพาะตัวเลข (แทน type="number" ที่ใส่คอมมาไม่ได้) · allowNeg = ให้พิมพ์ติดลบได้
//   onChange ได้ event-like { target: { value } } — โค้ดเดิมที่ใช้ e.target.value ใช้ต่อได้เลย
// ═══════════════════════════════════════════════════════════════════════════
// ตัวเลขสำหรับแสดงผล: ใส่ , หลักพัน (1500 → "1,500") · ข้อความที่ไม่ใช่ตัวเลข / มีเลข 0 นำหน้า ("007") คืนตามเดิม · null → ""
export function nc(v, maxFrac = 2) {
  if (typeof v === "number") return Number.isFinite(v) ? v.toLocaleString("en-US", { maximumFractionDigits: maxFrac }) : String(v);
  if (typeof v === "string" && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v.trim())) return Number(v).toLocaleString("en-US", { maximumFractionDigits: maxFrac });
  return v == null ? "" : v;
}
const NUM_TXT_RE = /^-?[\d,]*\.?\d*$/;
export function groupNum(v) {
  const s = v == null ? "" : String(v);
  const t = s.trim();
  if (!t || !NUM_TXT_RE.test(t)) return s;
  const raw = t.replace(/,/g, "");
  const neg = raw.startsWith("-") ? "-" : "";
  const body = neg ? raw.slice(1) : raw;
  const dot = body.indexOf(".");
  const ip = dot >= 0 ? body.slice(0, dot) : body;
  const fp = dot >= 0 ? body.slice(dot) : "";
  return neg + ip.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + fp;
}
export const NumInput = forwardRef(function NumInput({ value, onChange, strict = false, allowNeg = false, inputMode, type: _type, min: _min, step: _step, ...rest }, ref) {
  const inner = useRef(null);
  const caret = useRef(null);            // จำนวนตัวอักษร (ไม่นับคอมมา) ก่อนเคอร์เซอร์ → วางกลับหลัง render
  const [, bump] = useState(0);
  const setRefs = (el) => { inner.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el; };
  useLayoutEffect(() => {
    const el = inner.current; const c = caret.current;
    caret.current = null;
    if (!el || c == null || document.activeElement !== el) return;
    const v = el.value; let pos = 0, seen = 0;
    while (pos < v.length && seen < c) { if (v[pos] !== ",") seen++; pos++; }
    try { el.setSelectionRange(pos, pos); } catch { /* ignore */ }
  });
  function handle(e) {
    const el = e.target; const v = el.value;
    const p = el.selectionStart == null ? v.length : el.selectionStart;
    const before = v.slice(0, p).replace(/,/g, "").length;
    const raw = v.replace(/,/g, "");
    if (strict && !(allowNeg ? /^\s*-?\d*\.?\d*\s*$/ : /^\s*\d*\.?\d*\s*$/).test(raw)) {
      caret.current = Math.max(0, before - 1); bump((n) => n + 1);   // ไม่รับตัวอักษรนั้น · เคอร์เซอร์อยู่ที่เดิม
      return;
    }
    caret.current = before;
    if (onChange) onChange({ target: { value: raw, name: el.name, dataset: el.dataset }, currentTarget: { value: raw }, nativeEvent: e.nativeEvent, preventDefault() {}, stopPropagation() {} });
  }
  return <input {...rest} ref={setRefs} value={groupNum(value)} onChange={handle} inputMode={inputMode || "decimal"} autoComplete="off" />;
});
