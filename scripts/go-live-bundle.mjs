// รวม migration ที่ต้องรันตอนขึ้นจริง เป็นไฟล์เดียว go-live-all.sql (ทั้งหมดอยู่ใน transaction เดียว:
// ไฟล์ไหนพัง = ย้อนทั้งหมด ฐานข้อมูลไม่ค้างครึ่งๆ กลางๆ)
//   ใช้: node scripts/go-live-bundle.mjs   → ได้ go-live-all.sql ที่ root ของ repo
//   ลำดับในรายการ = ลำดับที่ต้องรัน (ไฟล์หลังเขียนทับฟังก์ชันของไฟล์ก่อน — ห้ามสลับ)
//   ⚠ ไม่มี migration-add-constraints.sql: เว็บจริงรันไปแล้ว (รันซ้ำจะสร้าง policy allow_all คืน)
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

export const GO_LIVE_FILES = [
  "migration-release-plans.sql",
  "migration-release-pdfs.sql",
  "migration-glazing-optype.sql",
  "migration-label-scope.sql",
  "migration-delete-project-fix.sql",
  "migration-critical-fixes-2026-11-12.sql",
  "migration-office-rights-2026-11-12.sql",
  "migration-floor-fixes-2026-11-17.sql",
  "migration-sim-fixes-2026-11-18.sql",
  "migration-ro-key-2026-11-18.sql",
  "migration-operator-rights-2026-11-18.sql",
  "migration-wrong-station-2026-11-18.sql",
  "migration-login-probe-2026-11-19.sql",
  "migration-container-plan-2026-11-23.sql",
  "migration-bunk-edit-2026-11-23.sql",
  "migration-packing-table-2026-11-23.sql",
  "migration-pdf-delete-2026-11-24.sql",
  "migration-sheet-width-2026-11-30.sql",
  "migration-capacity-backlog-2026-12-01.sql",
  "migration-material-paint-2026-12-01.sql",
  "migration-weight-rollup-2026-12-02.sql",
  "migration-station-fixes-2026-12-03.sql",
  "migration-marking-flag-2026-12-03.sql",
  "migration-plan-by-ro-2026-12-04.sql",
  "migration-plan-delta-2026-12-04.sql",
  "migration-container-size-2026-12-07.sql",
  "migration-packing-foot-2026-12-08.sql",
  "migration-plan-trash-2026-12-08.sql",
  "migration-release-stats-bulk-2026-12-08.sql",
  "migration-name-reuse-2026-12-10.sql",
  "migration-lot-trash-2026-12-10.sql",
  "migration-cleanup-2026-12-10.sql",
  "migration-release-material-2026-12-10.sql",
  "migration-modno-sheet-2026-12-10.sql",
  "migration-plan-touch-2026-12-11.sql",
  "migration-backup-coverage-2026-12-14.sql",
  // ── ชุด 3 (go-live-3.sql) ──
  "migration-packing-qty-2026-12-14.sql",
  "migration-scan-dup-2026-12-15.sql",
  "migration-bom-history-2026-12-15.sql",
  "migration-scan-lock-2026-12-15.sql",
  "migration-pack-lock-2026-12-15.sql",
  "migration-backup-closed-2026-12-15.sql",
  "migration-session-cut-2026-12-15.sql",
  "migration-edit-scan-guard-2026-12-15.sql",
  "migration-revert-produced-guard-2026-12-15.sql",
  "migration-old-qr-scan-guard-2026-12-16.sql",
  "migration-upload-ticket-session-2026-12-16.sql",
];

const root = new URL("..", import.meta.url);
// ★ 2026-12-14 หัวแต่ละไฟล์ "NN/รวม": ชุดที่ล็อกแล้วใช้ "รวม" เดิม (36) — เพิ่มไฟล์ชุด 3 แล้ว go-live-2.sql ต้องไม่เปลี่ยนแม้แต่บรรทัดหัว
const partsAt = (total) => GO_LIVE_FILES.map((f, i) => {
  const sql = readFileSync(new URL(f, root), "utf8").replace(/^﻿/, "");
  if (/^\s*(begin|commit|rollback)\s*;/im.test(sql)) throw new Error(`${f}: มี begin/commit ในไฟล์ — รวมใน transaction เดียวไม่ได้`);
  const h = createHash("md5").update(sql).digest("hex").slice(0, 8);
  return `\n-- ═══ ${String(i + 1).padStart(2, "0")}/${total}  ${f}  (md5 ${h}) ═══\n${sql.trimEnd()}\n;\n`;
});
const parts = partsAt(GO_LIVE_FILES.length);

const out =
  `-- go-live-all.sql — สร้างอัตโนมัติจาก scripts/go-live-bundle.mjs (ห้ามแก้ไฟล์นี้ตรงๆ)\n` +
  `-- รวม ${GO_LIVE_FILES.length} ไฟล์ · รันครั้งเดียวใน Supabase › SQL Editor · ไฟล์ไหนพัง = ย้อนทั้งหมด\n` +
  `-- รันเสร็จแล้ว → รัน go-live-check.sql ต้องได้ "ครบ" ทุกแถว\n` +
  `begin;\n` + parts.join("") + `\ncommit;\n`;
writeFileSync(new URL("go-live-all.sql", root), out);
console.log(`go-live-all.sql: ${GO_LIVE_FILES.length} files, ${out.length} chars`);

// ── ขึ้นจริงเป็นชุด (2026-12-14) ── ชุด 1 = 25 ไฟล์แรก (go-live-1.sql แช่แข็งไว้ ณ commit fc4ca9a ห้ามสร้างใหม่)
//   ชุด 2 = ไฟล์ที่ 26–36 → go-live-2.sql · ★ ล็อกแล้ว 2026-12-14 (tag go-live-2) — ห้ามเพิ่ม / แก้ไฟล์ของชุด 2 อีก
//   ไฟล์ที่ 37 เป็นต้นไป = ชุด 3 → go-live-3.sql (สร้างเมื่อมีไฟล์ใหม่เท่านั้น) · ต้องซ้อมใหม่ (npm run rehearse) ก่อนขึ้น
//   ไฟล์ของชุดที่ล็อกแล้วห้ามแก้ (pytest test_gl_005 / 006 ตรวจ) — ต้องแก้ฟังก์ชันเดิมให้เขียน migration ใหม่แทน
export const BATCH1_COUNT = 25;
export const BATCH2_COUNT = 36;   // ไฟล์ที่ 1–36 = ชุด 1 + ชุด 2 (ล็อกแล้ว)
const out2 =
  `-- go-live-2.sql — ขึ้นจริงชุดที่ 2 · สร้างอัตโนมัติจาก scripts/go-live-bundle.mjs (ห้ามแก้ไฟล์นี้ตรงๆ) · ล็อกแล้ว 2026-12-14 (tag go-live-2)\n` +
  `-- migration ${BATCH2_COUNT - BATCH1_COUNT} ไฟล์ (ที่ ${BATCH1_COUNT + 1}–${BATCH2_COUNT}) · รันหลัง go-live-1.sql เท่านั้น (go-live-1-check.sql ต้องได้ ✓ ครบ 126/126 ก่อน)\n` +
  `-- รันเสร็จแล้ว → รัน go-live-2-check.sql · ขั้นตอนดู GO-LIVE.md หัวข้อ "ชุดที่ 2"\n` +
  `begin;\n` + partsAt(BATCH2_COUNT).slice(BATCH1_COUNT, BATCH2_COUNT).join("") + `\ncommit;\n`;
writeFileSync(new URL("go-live-2.sql", root), out2);
console.log(`go-live-2.sql: ${BATCH2_COUNT - BATCH1_COUNT} files (locked), ${out2.length} chars`);
if (GO_LIVE_FILES.length > BATCH2_COUNT) {
  const out3 =
    `-- go-live-3.sql — ขึ้นจริงชุดที่ 3 · สร้างอัตโนมัติจาก scripts/go-live-bundle.mjs (ห้ามแก้ไฟล์นี้ตรงๆ) · ยังไม่ได้ซ้อม จนกว่าจะรัน npm run rehearse\n` +
    `-- migration ${GO_LIVE_FILES.length - BATCH2_COUNT} ไฟล์ (ที่ ${BATCH2_COUNT + 1}–${GO_LIVE_FILES.length}) · รันหลัง go-live-2.sql เท่านั้น (go-live-2-check.sql ต้องได้ ✓ ครบก่อน)\n` +
    `-- รันเสร็จแล้ว → รัน go-live-3-check.sql ต้องได้ ✓ ครบ · go-live-2-check.sql จะได้ ✗ 173/176 โดยแถว ✗ มีแค่ record_machine_work ตัวเดิม + backup_extra_import + session_takeover (ชุด 3 แทนแล้ว — ปกติ · แถวอื่น ✗ = หยุด)\n` +
    `begin;\n` + parts.slice(BATCH2_COUNT).join("") + `\ncommit;\n`;
  writeFileSync(new URL("go-live-3.sql", root), out3);
  console.log(`go-live-3.sql: ${GO_LIVE_FILES.length - BATCH2_COUNT} files, ${out3.length} chars`);
}
