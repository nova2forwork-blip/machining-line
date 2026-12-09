// ★ 2026-12-09 ธีมสลับได้ 2 แบบ — soft (ธีม 3 คราม/พาสเทล · ค่าเริ่มต้น) / night (ธีม 2 โหมดมืด)
//   จำต่อเครื่องใน localStorage "mls-theme" · ตั้ง <html data-theme="…"> ก่อน React วาด (กันจอกะพริบ)
//   สีจริงอยู่ใน styles.css (:root / :root[data-theme="night"]) และ station.css
import { useEffect, useState } from "react";

const KEY = "mls-theme";
const THEMES = ["soft", "night"];
let THEME = "soft";
try { const t = localStorage.getItem(KEY); if (THEMES.includes(t)) THEME = t; } catch { /* ignore */ }

const subs = new Set();

export function applyTheme() {
  try {
    document.documentElement.dataset.theme = THEME;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME === "night" ? "#0b0e13" : "#eceffa");
  } catch { /* ignore */ }
}

export function getTheme() { return THEME; }

export function setTheme(t) {
  if (!THEMES.includes(t) || t === THEME) return;
  THEME = t;
  try { localStorage.setItem(KEY, t); } catch { /* ignore */ }
  applyTheme();
  try { document.body.style.background = ""; } catch { /* ignore */ }   // สีพื้นตอนโหลด (index.html) → ให้ CSS ของธีมคุมแทน
  subs.forEach((fn) => fn(t));
}

export function useTheme() {
  const [t, setT] = useState(THEME);
  useEffect(() => { subs.add(setT); return () => subs.delete(setT); }, []);
  return [t, setTheme];
}
