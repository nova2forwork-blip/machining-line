// ความครบของเบอร์แม่ / บั้ง (หน้าเครื่องซับ · แผง · แพ็ก) — หัว ตาราง ปุ่มบันทึก คำเตือนก่อนบันทึก ใช้ตัวเลขชุดเดียวกัน · เทส: test_68_asm_progress
// ต้องใช้ = BOM ต่อชุด × จำนวนชุดสะสม (ทำไว้แล้ว + รอบนี้) · สแกนแล้ว = บันทึกแล้วทุกรอบ + รอบนี้ (ของที่ใส่ไว้ก่อนนับรวม เพราะอยู่ในชิ้นงานจริงแล้ว)

const pos = (v) => Math.max(1, Math.floor(Number(v) || 1));
const nonNeg = (v) => Math.max(0, Math.floor(Number(v) || 0));

// แพ็ก = บั้ง 1 ใบเสมอ · ซับ/แผง: ทำไว้แล้ว + รอบนี้ (รอบนี้ 0 = ใส่ของเพิ่มในชิ้นเดิม) · อย่างน้อย 1 ชุด
export function asmSets({ pack = false, parentQty = 1, madeSum = 0 } = {}) {
  if (pack) return 1;
  return Math.max(1, nonNeg(madeSum) + nonNeg(parentQty));
}

const STATUS_ORDER = { short: 0, opt: 1, over: 2, done: 3 };

// bom: [{ child_pm_id, part_no, part_name, qty, optional? }] · installed / session: [{ child_pm_id, part_no, qty }]
// optional = ขาดได้โดยไม่นับว่าไม่ครบ (กระจกที่ไปติดสเตชันกระจกทีหลัง) · ถ้า BOM เป็นของ optional ทั้งหมด = นับทุกแถว
export function asmProgress({ bom = [], installed = [], session = [], pack = false, parentQty = 1, madeSum = 0 } = {}) {
  const sets = asmSets({ pack, parentQty, madeSum });
  const got = new Map(), now = new Map(), names = new Map();
  const add = (m, id, q) => m.set(id, (m.get(id) || 0) + q);
  for (const x of installed || []) { if (x && x.child_pm_id != null) { add(got, x.child_pm_id, pos(x.qty)); if (x.part_no) names.set(x.child_pm_id, x.part_no); } }
  for (const c of session || []) { if (c && c.child_pm_id != null) { add(got, c.child_pm_id, pos(c.qty)); add(now, c.child_pm_id, pos(c.qty)); if (c.part_no) names.set(c.child_pm_id, c.part_no); } }

  const merged = new Map();   // BOM ซ้ำเบอร์เดียวกัน = รวมจำนวน
  for (const b of bom || []) {
    if (!b || b.child_pm_id == null) continue;
    const m = merged.get(b.child_pm_id);
    if (m) m.per += pos(b.qty);
    else merged.set(b.child_pm_id, { b, per: pos(b.qty), order: merged.size });
  }
  const allOptional = merged.size > 0 && [...merged.values()].every((m) => !!m.b.optional);
  const rows = [...merged.values()].map(({ b, per, order }) => {
    const need = per * sets;
    const have = got.get(b.child_pm_id) || 0;
    const optional = !allOptional && !!b.optional;
    const status = have > need ? "over" : have >= need ? "done" : optional ? "opt" : "short";
    return { key: String(b.child_pm_id), child_pm_id: b.child_pm_id, part_no: b.part_no || "", part_name: b.part_name || "", length_mm: b.length_mm ?? null,
      per, need, have, now: now.get(b.child_pm_id) || 0, left: Math.max(0, need - have), over: Math.max(0, have - need), optional, status, order };
  });
  rows.sort((a, b) => (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) || (a.order - b.order));

  const extra = [];
  for (const [id, have] of got) {
    if (!merged.has(id)) extra.push({ key: "x" + id, child_pm_id: id, part_no: names.get(id) || "", have, now: now.get(id) || 0 });
  }
  const counted = rows.filter((r) => !r.optional);
  const need = counted.reduce((s, r) => s + r.need, 0);
  const have = counted.reduce((s, r) => s + Math.min(r.have, r.need), 0);
  const left = counted.reduce((s, r) => s + r.left, 0);
  const shortParts = counted.filter((r) => r.left > 0).length;
  const over = rows.reduce((s, r) => s + r.over, 0);
  // ของนอกรายการโชว์แยกแถว แต่ไม่ทำให้ "ไม่ครบ" — คำเตือนก่อนบันทึกเดิมก็ไม่นับ (บั้งที่รายการยังไม่ตรงของจริงใส่ได้ตามปกติ)
  const extraQty = extra.reduce((s, x) => s + x.have, 0);
  const state = !rows.length ? "nobom" : left > 0 ? "short" : over > 0 ? "over" : "complete";
  return { sets, rows, extra, extraQty, need, have, left, shortParts, over, state, complete: state === "complete", hasBom: rows.length > 0 };
}

// จำนวนเริ่มต้นในกล่องใส่จำนวน = ที่ยังขาดของเบอร์นั้น · ครบแล้ว / ไม่อยู่ใน BOM = fallback
export function defaultChildQty(prog, childPmId, fallback = 1) {
  const r = prog && prog.rows ? prog.rows.find((x) => x.child_pm_id === childPmId) : null;
  return r && r.left > 0 ? r.left : pos(fallback);
}
