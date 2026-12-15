// ข้อความแจ้งมุมจอ (แทน alert) — รับ event "mls-toast" { text, tone, id?, ttl?, action? } · ปิดด้วย "mls-toast-close" { id }
//   action = { run } → ปุ่ม "ย้อน" (src/undoToast.js) · แยกจาก App.jsx 2026-12-15 (#3) ให้เทสในเบราว์เซอร์ mount ได้
import { useState, useEffect } from "react";
import { useLang } from "./i18n-dom.js";

export function Toaster() {
  const [items, setItems] = useState([]);
  const [lang] = useLang();
  useEffect(() => {
    let idc = 0;
    // ★ 2026-12-15 #3 ข้อความที่มีปุ่ม "ย้อน" (src/undoToast.js) ปิดได้จากที่อื่น: บันทึก / ปิดหน้าต่าง / เปลี่ยนใบ
    const close = (e) => { const id = e.detail && e.detail.id; if (id) setItems((s) => s.filter((x) => x.uid !== id)); };
    window.addEventListener("mls-toast-close", close);
    const on = (e) => {
      const id = ++idc;
      // ★ รอบ 12 (D): บางจุดส่ง "ok"/"err"/"warning" → เดิมไม่มีสี + error หายเร็ว · แปลงเป็นชื่อมาตรฐาน
      const raw = e.detail.tone || "info";
      const tone = { ok: "success", err: "error", danger: "error", warning: "warn" }[raw] || raw;
      // ★ 2026-11-12 ข้อความเดียวกันซ้ำ (โหลดซ้ำ / StrictMode / หลายจุดแจ้งเรื่องเดียว) = ใบเดียว ต่อเวลาให้ · ค้างได้ไม่เกิน 4 ใบ (เก่าสุดออกก่อน)
      // ข้อความเทคนิคจากเบราว์เซอร์ → ภาษาคน
      const text = String(e.detail.text ?? "").replace(/(TypeError: )?(Failed to fetch|NetworkError[^·]*|Load failed)/gi, "ต่อเซิร์ฟเวอร์ไม่ได้ (เน็ตหลุด?)");
      const action = e.detail.action && typeof e.detail.action.run === "function" ? e.detail.action : null;
      const uid = e.detail.id || null;
      // ★ #3 เกิน 4 ใบ: ทิ้งใบธรรมดาที่เก่าสุดก่อน — ใบที่ยังมีปุ่ม "ย้อน" อยู่ต่อจนหมดเวลา
      setItems((s) => { let a = [...s.filter((x) => action || x.action || !(x.text === text && x.tone === tone)), { id, uid, text, tone, action }];
        while (a.length > 4) { const k = a.findIndex((x) => !x.action); a = k >= 0 && k < a.length - 1 ? a.filter((_, j) => j !== k) : a.slice(1); }
        return a; });
      const ttl = Number(e.detail.ttl) > 0 ? Number(e.detail.ttl) : tone === "error" ? 6500 : tone === "warn" ? 4500 : 3400;
      setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), ttl);
    };
    window.addEventListener("mls-toast", on);
    return () => { window.removeEventListener("mls-toast", on); window.removeEventListener("mls-toast-close", close); };
  }, []);
  if (!items.length) return null;
  return (
    <div className="mls-toaster">
      {items.map((it) => (
        <div key={it.id} className={`mls-toast ${it.tone}${it.action ? " has-act" : ""}`} role="status"
          onClick={() => { if (!it.action) setItems((s) => s.filter((x) => x.id !== it.id)); }} title={it.action ? undefined : "แตะเพื่อปิด"}>
          <span>{it.text}</span>
          {it.action ? (
            <button type="button" className="mls-toast-act" data-undo
              onClick={(e) => { e.stopPropagation(); setItems((s) => s.filter((x) => x.id !== it.id)); it.action.run(); }}>
              {lang === "en" ? "Undo" : "ย้อน"}
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
