// ★ 2026-12-04 ผู้ใช้: "ปรับความเร็วขึ้นอีก 10 เท่า" (รอบ 3) — ใบ Release (มี BOM ทั้งใบ · รวมหลาย MB) เก็บไว้ในเครื่อง
//   ทุกครั้งที่โหลด: ถามเซิร์ฟเวอร์แค่รายการ id + เวลาแก้ล่าสุด (release_plan_meta) → ดาวน์โหลดเฉพาะใบที่เปลี่ยน / ยังไม่มี
//   ที่เก็บพัง / เบราว์เซอร์ไม่ให้ใช้ = ทำงานแบบเดิม (ดาวน์โหลดทั้งหมด) · ออกจากระบบ = ล้าง (clearPlanCache)
const DB_NAME = "mls-plans";
const ST = "rows";   // key = id → แถวจาก release_plan_list (id · project_id · release_order · status · plan · updated_at …)

let _db = null;
function db() {
  if (_db) return _db;
  _db = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { const d = req.result; if (!d.objectStoreNames.contains(ST)) d.createObjectStore(ST, { keyPath: "id" }); };
      req.onsuccess = () => { const d = req.result; try { d.onclose = () => { _db = null; }; d.onversionchange = () => { try { d.close(); } catch { /* ignore */ } _db = null; }; } catch { /* ignore */ } resolve(d); };
      req.onerror = () => { _db = null; resolve(null); };
      req.onblocked = () => { _db = null; resolve(null); };
    } catch { _db = null; resolve(null); }
  });
  return _db;
}
function run(mode, fn) {
  return db().then((d) => new Promise((resolve) => {
    if (!d) return resolve(null);
    let t; try { t = d.transaction(ST, mode); } catch { _db = null; return resolve(null); }
    let out = null;
    try { out = fn(t.objectStore(ST)); } catch { return resolve(null); }
    t.oncomplete = () => resolve(out && typeof out === "object" && "result" in out ? out.result : true);
    t.onerror = () => resolve(null); t.onabort = () => resolve(null);
  }));
}
// แถวในเครื่องตาม id → Map(id → row) (ไม่มี = Map ว่าง)
export async function getCachedPlans(ids) {
  const m = new Map(); if (!ids.length) return m;
  const all = await run("readonly", (s) => s.getAll());
  if (Array.isArray(all)) { const want = new Set(ids); for (const r of all) if (r && want.has(r.id)) m.set(r.id, r); }
  return m;
}
export async function putCachedPlans(rows) { if (rows && rows.length) await run("readwrite", (s) => { for (const r of rows) s.put(r); }); }
export async function dropCachedPlans(ids) { if (ids && ids.length) await run("readwrite", (s) => { for (const id of ids) s.delete(id); }); }
export async function clearPlanCache() { await run("readwrite", (s) => s.clear()); }
