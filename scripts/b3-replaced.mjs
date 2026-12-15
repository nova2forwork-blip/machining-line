// ★ 2026-12-15 (#5): ฟังก์ชันของชุด 1–2 ที่ชุด 3 แทนแล้ว
//   ชุด 3 ลบฟังก์ชันตัวเดิมแล้วสร้างใหม่ (เพิ่มพารามิเตอร์ · ไม่ให้เหลือ overload) → go-live-2-check.sql (ล็อกที่ tag go-live-2 ห้ามแก้)
//   จะขึ้น ✗ ที่แถวของตัวเดิม · ตัวที่ยอมได้ต้องประกาศใน go-live-3-check.sql เป็น ('gone_fn', '<ชื่อ>') เท่านั้น
//   (go-live-3-check ตรวจทั้งว่าตัวเดิมหายจริง และตัวใหม่ตรง md5) · ใช้ใน verify.mjs + rehearse.mjs
import fs from "node:fs";
import path from "node:path";

export function batch3Replaced(root) {
  const f = path.join(root, "go-live-3-check.sql");
  if (!fs.existsSync(f)) return [];
  // ★ 2026-12-15 (ไฟล์ 42): ('fn', '<ชื่อ>') ก็นับ = ชุด 3 แทนเนื้อโค้ดของตัวชื่อ / พารามิเตอร์เดิม (go-live-3-check ตรวจ md5 ตัวใหม่แล้ว)
  return [...fs.readFileSync(f, "utf8").matchAll(/\('(?:gone_fn|fn)',\s*'([^']+)'/g)].map((m) => m[1]);
}

// rows = แถวผลของ go-live-2-check (แถวแรก = สรุป "✓ ครบ N/N" / "✗ ได้ x/N") → ตัดแถว ✗ ที่ชุด 3 แทนแล้วออก
export function b2AfterBatch3(rows, replaced) {
  const head = rows[0] || "";
  const bad = rows.slice(1).filter((r) => r.startsWith("✗"));
  const left = bad.filter((r) => !replaced.some((n) => r.trimEnd().endsWith(n)));
  const m = /(\d+)\/(\d+)/.exec(head);
  const okN = m ? Number(m[1]) : 0, all = m ? Number(m[2]) : 0;
  const repN = bad.length - left.length;
  if (head.startsWith("✓")) return { ok: true, summary: head.replace(/^✓\s*/, ""), left: [] };
  if (!left.length && m && okN + repN === all) return { ok: true, summary: `ครบ ${okN}/${all} + ${repN} ตัวที่ชุด 3 แทนแล้ว`, left: [] };
  return { ok: false, summary: head, left };
}
