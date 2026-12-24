// รหัสเหตุผลจาก server (record_machine_work / record_scan_by_qr* / record_assembly* / คิวออฟไลน์) → ข้อความ TH/EN
// ★ 2026-12-15 แหล่งเดียวของหน้าเครื่อง (เดิมแยก 3 ที่ใน Station.jsx: ข้อความสแกน · ข้อความแพ็ก · รายการ "ซิงค์ไม่สำเร็จ"
//   → รายการ "ซิงค์ไม่สำเร็จ" ไม่รู้จักรหัสของแพ็ก 17 ตัว ขึ้นรหัสดิบ เช่น parent_not_found)
//   pytest tests/test_56b_reason_text.py ดึงรหัสจากฟังก์ชันในฐาน + คิวในเว็บ แล้วเช็กว่ามี TH/EN ครบทุกที่ที่แสดง
//   t(th, en) = ตัวเลือกภาษาของหน้าเครื่อง · ctx: undefined = ข้อความสแกน · "asm" = ประกอบ / แพ็ก · "rejected" = รายการ "ซิงค์ไม่สำเร็จ"

// ทุกที่ใช้ร่วม
const BASE = (t) => ({
  machine_cannot: t("เครื่องนี้ไม่ได้ตั้งให้ทำขั้นตอนนี้ — แจ้งแอดมิน", "this machine isn't set up for that step — tell admin"),
  not_found: t("ไม่พบ QR/ล็อตในระบบ", "QR/lot not found"), unit_not_found: t("ไม่พบ QR/ล็อตในระบบ", "QR/lot not found"),
  project_closed: t("โปรเจคปิดแล้ว", "project closed"),
  qr_cancelled: t("QR ถูกยกเลิกใน Modify", "QR cancelled in Modify"),
  wrong_station: t("แผง / แพ็ก บันทึกที่เครื่องนี้ไม่ได้ — ใช้สเตชันแผง / แพ็ก", "panels / packages can't be recorded at this machine"),
  release_cancelled: t("Part ถูกยกเลิกใน Modify", "part cancelled in Modify"),
  unauthorized: t("เซสชันหมดอายุ — ล็อกอินใหม่", "session expired — log in again"),
  forbidden: t("ไม่มีสิทธิ์", "not allowed"),
  no_machine: t("บัญชีนี้ไม่ได้ผูกกับเครื่อง", "this account has no machine"),
  no_station: t("บัญชีนี้ไม่ได้ผูกกับเครื่อง / ขั้นตอน", "this account has no machine / step"),
  bad_quantity: t("จำนวนไม่ถูกต้อง", "invalid quantity"), bad_status: t("สถานะไม่ถูกต้อง", "invalid status"),
  retry_exhausted: t("ลองหลายครั้งไม่สำเร็จ", "failed after several retries"),
  already_recorded: t("ป้ายนี้บันทึกขั้นตอนนี้ไปแล้ว", "this label was already recorded for this step"),
  unit_qty: t("ป้ายใบละชิ้น บันทึกได้ครั้งละ 1 ชิ้น", "one-piece label — 1 piece per record"),
  over_lot: t("เกินจำนวนของล็อต", "over the lot quantity"),
  cotick_failed: t("บันทึกขั้นตอนร่วมไม่สำเร็จ", "co-ticked step failed"),
  storage_full: t("ที่เก็บข้อมูลเต็ม", "storage full"),
  exception: t("ข้อผิดพลาด", "error"), error: t("ข้อผิดพลาด", "error"),
  // ประกอบ / แพ็ก (record_assembly / record_assembly_batch)
  incomplete: t("ยังไม่ครบตาม BOM", "not complete per BOM"),
  not_in_bom: t("มีชิ้นไม่อยู่ใน BOM", "a part is not in this BOM"),
  child_used: t("มีชิ้นถูกใช้ในเบอร์อื่นแล้ว", "a part is already used elsewhere"),
  already_installed: t("มีชิ้นติดตั้งในเบอร์นี้ไปแล้ว", "a part is already installed here"),
  child_incomplete: t("มีชิ้นที่ยังประกอบไม่เสร็จ — ทำให้เสร็จก่อน", "a sub-part isn't finished yet"),
  over_bom: t("ใส่เกินจำนวนที่ BOM กำหนด", "exceeds the BOM quantity"),
  duplicate_child: t("มีชิ้นซ้ำ", "duplicate part"),
  child_not_found: t("มีชิ้นไม่พบในระบบ", "a part QR not found"),
  no_bom: t("เบอร์นี้ยังไม่ได้กำหนด BOM", "no BOM set for this number"),
  parent_not_found: t("ไม่พบเบอร์แม่", "parent not found"),
  bad_child_kind: t("เบอร์ลูกชนิดนี้ใส่ในเบอร์แม่นี้ไม่ได้", "this child type can't go into this parent"),
  bad_parent_kind: t("เบอร์นี้ไม่ใช่ซับ/แผง — เปิดที่สเตชันนี้ไม่ได้", "not a subassembly/panel"),
  child_is_parent: t("สแกนเบอร์แม่เป็นลูกของตัวเองไม่ได้", "a parent can't be its own child"),
  cycle: t("ชิ้นนี้มีเบอร์แม่นี้อยู่ข้างในแล้ว — ใส่วนกันไม่ได้", "this part already contains the parent — can't nest in a loop"),
  nothing: t("ยังไม่มีอะไรให้บันทึก", "nothing to save"),
  too_many: t("สแกนลูกเกิน 500 รายการในรอบเดียว — แบ่งบันทึกเป็นหลายรอบ", "over 500 children in one save — split it"),
  child_in_other_box: t("มีชิ้นอยู่บั้งอื่นแล้ว — ไม่ได้บันทึกรอบนี้", "a part is already in another box — nothing saved"),
  child_over_qty: t("ใส่เกินจำนวนป้าย / ล็อต — ไม่ได้บันทึกรอบนี้", "over the label / lot quantity — nothing saved"),
});

// คำที่หน้าประกอบ / แพ็กพูดต่างจากข้อความสแกน (บริบทของสเตชันแผง / แพ็ก)
const ASM = (t) => ({
  no_machine: t("บัญชีไม่ได้ผูกเครื่อง", "account has no machine"),
  unauthorized: t("เซสชันหมดอายุ — ล็อกอินใหม่", "session expired"),
  machine_cannot: t("สถานีนี้ไม่ได้ตั้งให้ทำขั้นตอนนี้ — แจ้งออฟฟิศ", "this station isn't set up for this operation"),
  project_closed: t("โปรเจคนี้ปิดแล้ว — บันทึกเพิ่มไม่ได้", "project closed"),
  release_cancelled: t("Part นี้ถูกยกเลิกใน Modify — บันทึกไม่ได้", "part cancelled by a Modify"),
});

// รายการ "ซิงค์ไม่สำเร็จ" (งานที่ทำไปแล้วแต่ส่งไม่ผ่าน → บอกว่าต้องทำอะไรต่อ)
const REJECTED = (t) => ({
  not_found: t("ไม่พบ QR/ล็อตในระบบ (อาจถูกลบ)", "QR/lot not found (may be deleted)"),
  unit_not_found: t("ไม่พบ QR/ล็อตในระบบ (อาจถูกลบ)", "QR/lot not found (may be deleted)"),
  qr_cancelled: t("QR ถูกยกเลิกใน Modify (ออฟฟิศลดจำนวน/ยกเลิก Part)", "QR cancelled by an office Modify"),
  wrong_station: t("แผง / แพ็ก บันทึกที่เครื่องงานตัด-เจาะไม่ได้ — ทำที่สเตชันแผง / แพ็ก", "Panels / packages can't be recorded at a machining station"),
  release_cancelled: t("Part ถูกยกเลิกใน Modify — ออฟฟิศต้องตัดสิน (สแปร์/คืนงาน)", "Part cancelled by an office Modify"),
  retry_exhausted: t("ลองซิงค์หลายครั้งไม่สำเร็จ", "Failed after several retries"),
  forbidden: t("สิทธิ์/เซสชันมีปัญหา", "Permission/session issue"),
  unauthorized: t("สิทธิ์/เซสชันมีปัญหา", "Permission/session issue"),
  parent_not_found: t("ไม่พบเบอร์แม่ (บั้ง / แผงอาจถูกลบ)", "parent not found (box / panel may be deleted)"),
});

export function reasonText(code, t, ctx) {
  const base = BASE(t);
  if (ctx === "asm") return ASM(t)[code] || base[code] || t("บันทึกประกอบไม่สำเร็จ", "assembly failed");
  if (ctx === "rejected") return REJECTED(t)[code] || base[code] || code || t("ไม่ทราบสาเหตุ", "unknown");
  return base[code] || code || t("ไม่ทราบสาเหตุ", "unknown");
}

// ★ 2026-12-15 ไฟล์ 44: เหตุผลที่ edit_scan คืน (แก้ / ลบสแกน ในตารางสแกนของเครื่อง หน้าออฟฟิศ) → ข้อความ
//   หน้าออฟฟิศเรียกด้วย t ค่าตั้งต้น (= ไทย) แล้ว i18n-dom แปลเป็น EN (คำแปลอยู่ i18n-app.js) · เดิมขึ้นรหัสดิบ เช่น "ไม่สำเร็จ: bad_qty"
//   pytest tests/test_58b_edit_scan_guard.py เช็กว่าทุกรหัสที่ edit_scan คืนมี TH / EN
const lotHolders = (d) => [...new Set((d.parents || []).map((p) => (p.bunk_no ? `${p.part_no} (${p.bunk_no})` : p.part_no)))].join(", ") || "-";
const holders = (d) => (d.parents || []).map((p) => p.bunk_no || p.part_no).join(" › ") || "-";
const laterOps = (d) => (d.later || []).map((o) => o.op_name).join(" · ") || "-";

// [รหัส, TH, EN] · รหัสต้องเท่ากับที่ scan_clear รับ — เทส: test_sc_023
export const CLEAR_REASONS = [
  ["wrong_machine", "สแกนผิดเครื่อง", "Wrong machine"],
  ["wrong_step", "สแกนผิดขั้นตอน", "Wrong step"],
  ["wrong_qty", "ใส่จำนวนผิด", "Wrong quantity"],
  ["wrong_piece", "สแกนผิดชิ้น / ผิดป้าย", "Wrong piece / label"],
  ["duplicate", "สแกนซ้ำ", "Scanned twice"],
  ["other", "อื่นๆ (พิมพ์รายละเอียด)", "Other (add a note)"],
];
const AUTO_REASONS = [
  ["legacy_web", "ลบจากหน้าเว็บรุ่นเก่า", "Deleted from an older web page"],
  ["admin_tool", "ล้างทั้งชิ้น (แอดมิน)", "Whole piece cleared (admin)"],
  ["edit_scan", "แก้จำนวน / ขั้นตอน", "Quantity / step edited"],
];
export function clearReasonText(code, t = (th) => th) {
  const r = [...CLEAR_REASONS, ...AUTO_REASONS].find((x) => x[0] === code);
  return r ? t(r[1], r[2]) : String(code || "-");
}

const EDIT = (t, d) => ({
  bad_qty: t("จำนวนต้องเป็น 0 ขึ้นไป", "quantity must be 0 or more"),
  bad_seconds: t("เวลาทำงานติดลบไม่ได้", "run time can't be negative"),
  bad_weight: t("น้ำหนักติดลบไม่ได้", "weight can't be negative"),
  bad_length: t("ความยาววัสดุติดลบไม่ได้", "material length can't be negative"),
  bad_status: t("สถานะไม่ถูกต้อง", "invalid status"),
  not_found: t("ไม่พบสแกนนี้ (อาจถูกแก้ / ลบไปแล้ว) — โหลดใหม่", "scan not found (may have been edited / deleted) — reload"),
  unit_qty: t("ป้ายใบละชิ้น แก้จำนวนได้แค่ 0 หรือ 1", "one-piece label — quantity can only be 0 or 1"),
  over_qty: t(`เกินจำนวนสั่งของ Release — ขั้นตอนนี้ทำแล้ว ${d.done ?? "-"}/${d.total ?? "-"} ชิ้น`,
              `over the release quantity — this step already has ${d.done ?? "-"}/${d.total ?? "-"} pcs`),
  project_closed: t("โปรเจคปิดแล้ว — เปิดโปรเจคกลับก่อนจึงแก้สแกนได้", "project closed — reopen it before editing scans"),
  release_cancelled: t(`Part ถูกยกเลิกใน ${d.version || "Modify"} — แก้สแกนไม่ได้`, `part cancelled in ${d.version || "Modify"} — scans can't be edited`),
  forbidden: t("ไม่มีสิทธิ์แก้สแกน", "not allowed to edit scans"),
  reason_required: t("เลือกเหตุผลก่อน (เลือก “อื่นๆ” ต้องพิมพ์รายละเอียด)", "pick a reason first (“Other” needs a note)"),
  in_parent: d.lot ? t(`ล็อตนี้ใส่ใน ${lotHolders(d)} แล้ว ${d.used ?? "-"} ชิ้น แต่จะเหลือยอดสแกนแค่ ${d.left ?? "-"} ชิ้น — เอาชิ้นส่วนเกินออกก่อน แล้วค่อยล้าง / ลดจำนวน`,
                         `${d.used ?? "-"} pcs of this lot are already inside ${lotHolders(d)}, but only ${d.left ?? "-"} pcs would stay scanned — take the extra out first`)
    : t(`ใส่อยู่ใน ${holders(d)} — เอาออกจากชั้นนอกสุดก่อน แล้วค่อยล้าง / ลดจำนวน`, `already inside ${holders(d)} — remove it from the outermost one first, then clear or reduce the qty`),
  has_children: t(`ยังมีชิ้นส่วนอยู่ข้างใน ${d.children ?? "-"} รายการ — เอาออกก่อน`, `still has ${d.children ?? "-"} item(s) inside — remove them first`),
  has_later: d.lot ? t(`ป้ายอื่นของล็อตนี้ทำขั้นตอนถัดไปแล้ว: ${laterOps(d)} — ให้ล้างจากป้ายใบที่สแกนขั้นตอนนั้นก่อน`,
                         `other labels of this lot already have later steps: ${laterOps(d)} — clear those on the labels they were scanned on first`)
    : t(`มีขั้นตอนหลังจากนี้แล้ว: ${laterOps(d)}`, `later steps already recorded: ${laterOps(d)}`),
  unauthorized: t("เซสชันหมดอายุ — ล็อกอินใหม่", "session expired — log in again"),
});

export function editScanText(data, t = (th) => th) {
  const d = data || {};
  return EDIT(t, d)[d.reason] || BASE(t)[d.reason] || t(`ข้อผิดพลาด (${d.reason || "?"})`, `error (${d.reason || "?"})`);
}
