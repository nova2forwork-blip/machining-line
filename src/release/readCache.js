// ★ 2026-12-04 ผู้ใช้: "เพิ่มความเร็วการอ่าน ใบปะ pdf 10 เท่า" — จำผลอ่านแบบไว้ในเครื่อง (IndexedDB) ตามเนื้อไฟล์ (SHA-256) + ชื่อไฟล์
//   ไฟล์เดิม (อัพซ้ำ · ปล่อยล็อตใหม่ · ดึงแบบจากที่เก็บมาอ่านอีกรอบ · หาแบบในแชร์ไดร์ฟซ้ำ) = ไม่ต้องอ่านใหม่
//   ตัวอ่านเปลี่ยน (build ใหม่) = ชื่อไฟล์ worker เปลี่ยนตาม hash → ใช้ชุดใหม่ (ver) · ตอน dev ไม่ใช้ที่จำ (โค้ดเปลี่ยนตลอด)
//   ออกจากระบบ = ล้าง (auth.js clearSession)
const DB_NAME = "mls-pdfread"; const ST = "docs"; const MAX_ROWS = 30000;
let _db = null; let _puts = 0;
function db() {
  if (_db) return _db;
  _db = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { const d = req.result; if (!d.objectStoreNames.contains(ST)) d.createObjectStore(ST); };
      req.onsuccess = () => { const d = req.result; try { d.onclose = () => { _db = null; }; d.onversionchange = () => { try { d.close(); } catch { /* ignore */ } _db = null; }; } catch { /* ignore */ } resolve(d); };
      req.onerror = () => { _db = null; resolve(null); };
      req.onblocked = () => { _db = null; resolve(null); };
    } catch { _db = null; resolve(null); }
  });
  return _db;
}
const tx = (mode, fn) => db().then((d) => new Promise((resolve) => {
  if (!d) return resolve(null);
  let t; try { t = d.transaction(ST, mode); } catch { _db = null; return resolve(null); }
  let req = null; try { req = fn(t.objectStore(ST)); } catch { return resolve(null); }
  t.oncomplete = () => resolve(req && "result" in req ? req.result : true);
  t.onerror = () => resolve(null); t.onabort = () => resolve(null);
}));
export async function fileKey(buf, name, ver) {
  try {
    if (!ver || typeof crypto === "undefined" || !crypto.subtle) return null;
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
    let s = ""; for (const b of h) s += b.toString(16).padStart(2, "0");
    return `${ver}|${s}|${name}`;
  } catch { return null; }
}
export async function getRead(key) { if (!key) return null; const v = await tx("readonly", (s) => s.get(key)); return v && Array.isArray(v.docs) ? v.docs : null; }
export async function putRead(key, docs) {
  if (!key) return;
  await tx("readwrite", (s) => s.put({ docs, at: Date.now() }, key));
  if (++_puts % 200 === 0) { const n = await tx("readonly", (s) => s.count()); if (n > MAX_ROWS) await tx("readwrite", (s) => s.clear()); }
}
export async function clearReadCache() { await tx("readwrite", (s) => s.clear()); }
