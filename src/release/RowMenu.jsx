// ★ 2026-12-04 ผู้ใช้: "ให้คลิกขวา เพิ่มแถว ได้ไหม" — เมนูคลิกขวาของตาราง (แบบ Excel) ใช้หน้าตาเดียวกับเมนูเลือกคอลัมน์ (.dt-menu)
//   items = [{ label, onClick, hint?, danger?, disabled? } | "-" (เส้นคั่น) | { head: "หัวข้อ" }]
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function RowMenu({ at, items, onClose }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y, ready: false });
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(6, Math.min(at.x, window.innerWidth - r.width - 8)), top: Math.max(6, Math.min(at.y, window.innerHeight - r.height - 8)), ready: true });
  }, [at.x, at.y]);
  useEffect(() => {
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); onClose(); } };   // Esc ปิดแค่เมนู ไม่ปิดหน้าต่าง Modify
    const scr = (e) => { if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return; onClose(); };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", scr, true);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", scr, true);
    };
  }, [onClose]);
  return createPortal(
    <div ref={ref} className="dt-menu rl-rowmenu" role="menu" onContextMenu={(e) => e.preventDefault()}
         style={{ left: pos.left, top: pos.top, visibility: pos.ready ? "visible" : "hidden" }}>
      {items.filter(Boolean).map((it, i) => it === "-" ? <div key={i} className="sep" />
        : it.head ? <div key={i} className="hd">{it.head}</div>
        : <div key={i} role="menuitem" className={"mi" + (it.disabled ? " dis" : "") + (it.danger ? " rl-mi-danger" : "")} title={it.hint || ""}
               onClick={() => { if (it.disabled) return; onClose(); it.onClick(); }}>
            <span className="ck">{it.icon || ""}</span><span className="lb">{it.label}</span>
          </div>)}
    </div>, document.body);
}

// state + ตัวเปิดเมนู: const menu = useRowMenu(); <tr onContextMenu={menu.open(() => [...])}> · {menu.el}
export function useRowMenu() {
  const [m, setM] = useState(null);
  const close = useRef(() => setM(null)).current;
  const open = (build) => (e) => {
    if (e.target.closest && e.target.closest("input, textarea, select")) return;   // คลิกขวาในช่องพิมพ์ = เมนูปกติของเบราว์เซอร์ (วาง / คัดลอก)
    const items = build(e); if (!items || !items.length) return;
    e.preventDefault(); e.stopPropagation();
    setM({ at: { x: e.clientX, y: e.clientY }, items });
  };
  return { open, el: m ? <RowMenu at={m.at} items={m.items} onClose={close} /> : null };
}
