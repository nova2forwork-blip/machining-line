// แคชข้อมูลหน้าในหน่วยความจำแท็บ: กลับมาโชว์ชุดล่าสุดทันทีแล้วโหลดใหม่เบื้องหลัง · รีเฟรช/ออกจากระบบ = หาย
const C = new Map();
export const pagePeek = (k) => C.get(k);
export const pagePut = (k, v) => { C.set(k, v); return v; };
export const pageMerge = (k, patch) => { C.set(k, { ...(C.get(k) || {}), ...patch }); };
