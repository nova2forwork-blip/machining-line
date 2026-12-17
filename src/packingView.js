// หน้า Packing List — การ์ดขั้นงานของแท็บ Build sheet (นับ + กรองตาราง) · เทส: test_66_packing_page
// กดการ์ดขั้นไหน = เหลือเฉพาะแผงที่ "ยังไม่ถึง" ขั้นนั้น (ของที่ต้องตามต่อ) · ตัวเลขบนการ์ดนับตามชั้นที่เลือก ไม่ถูกตัวกรองนี้ตัดเอง

export const BS_STAGES = [
  { k: "released", th: "ปล่อยงาน", en: "Released", notTh: "ยังไม่ปล่อยงาน", notEn: "Not released" },
  { k: "asm", th: "ประกอบ", en: "Assembled", notTh: "ยังไม่ประกอบ", notEn: "Not assembled" },
  { k: "glz", th: "ติดกระจก", en: "Glazed", notTh: "ยังไม่ติดกระจก", notEn: "Not glazed" },
  { k: "bunked", th: "ลงบั้ง", en: "Bunked", notTh: "ยังไม่ลงบั้ง", notEn: "Not bunked" },
  { k: "shipped", th: "ชิปแล้ว", en: "Shipped", notTh: "ยังไม่ชิป", notEn: "Not shipped" },
];

export function bsStageCounts(rows = []) {
  const total = rows.length;
  return BS_STAGES.map((s) => {
    const done = rows.filter((x) => x && x[s.k]).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    return { k: s.k, done, left: total - done, pct, tone: !total || !done ? "zero" : done >= total ? "done" : "part" };
  });
}

export function bsStageRows(rows = [], stage = null) {
  if (!stage || !BS_STAGES.some((s) => s.k === stage)) return rows;
  return rows.filter((x) => x && !x[stage]);
}

// บั้งพัก: แผงที่รู้แค่ชิป ยังไม่รู้บั้ง → พักไว้ใน "<ชิป>-TBD" (ไม่มีตู้) · ชิปละไม่เกิน 1 ใบ · เทส: test_66_packing_page
// เลขเป็นอังกฤษล้วน เพราะไปโผล่ในไฟล์ Packing List ที่ส่งลูกค้า
const bkey = (s) => String(s ?? "").toUpperCase().replace(/\s+/g, "");
export function tbdBoxNo(ship) { const s = String(ship || "").trim().replace(/^#/, ""); return s ? `${s}-TBD` : ""; }
export const isTbdBox = (b) => !!b && /-TBD$/.test(bkey(b.box_no));
export const tbdBoxes = (boxes = []) => boxes.filter((b) => isTbdBox(b));
function findTbd(boxes, ship) {
  const want = bkey(tbdBoxNo(ship));
  return boxes.find((b) => isTbdBox(b) && (b.ship || "") === ship) || boxes.find((b) => bkey(b.box_no) === want) || null;
}
// ตัวเลือก "ย้ายไปชิป" ของแผงในกล่อง src: ทุกชิปที่มีชื่อ ยกเว้นชิปที่กล่องนี้เป็นบั้งพักอยู่แล้ว
export function moveShipOptions(boxes = [], src = null) {
  const ships = [...new Set(boxes.map((b) => b.ship || "").filter(Boolean))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return ships.filter((s) => !(isTbdBox(src) && (src.ship || "") === s)).map((s) => ({ ship: s, box_no: tbdBoxNo(s), has: !!findTbd(boxes, s) }));
}
// ย้ายแผง ik จากกล่อง k → กล่อง { k } หรือชิป { ship, newK } (สร้าง / ใช้บั้งพักของชิปนั้น)
// บั้งพักต้นทางที่ว่างแล้วลบทิ้ง เฉพาะเมื่อไม่มีตู้ ไม่เป็นบั้งหน้าเครื่อง และไม่เคยสแกนแพ็ก
export function moveItemTo(boxes = [], k, ik, dest = {}) {
  const src = boxes.find((b) => b._k === k); const it = src && src.items.find((i) => i._k === ik);
  if (!it) return null;
  let next = boxes; let t = null; let created = false;
  if (dest.ship) {
    t = findTbd(boxes, dest.ship);
    if (t && t._k === k) return null;
    if (!t) {
      if (!dest.newK) return null;
      t = { _k: dest.newK, box_no: tbdBoxNo(dest.ship), kind: src.kind, title: "", location: "", level: "", ship: dest.ship, cntr: "", items: [], _dirty: true, _new: true };
      next = [t, ...boxes]; created = true;
    } else if ((t.ship || "") !== dest.ship || t.cntr) {
      next = boxes.map((b) => (b._k === t._k ? { ...b, ship: dest.ship, cntr: "", _dirty: true } : b));
    }
  } else {
    t = boxes.find((b) => b._k === dest.k);
    if (!t || t._k === k) return null;
  }
  const tk = t._k;
  const clash = it.pos && t.items.some((x) => String(x.pos || "").toUpperCase() === String(it.pos).toUpperCase());
  next = next.map((b) => (b._k === k ? { ...b, _dirty: true, items: b.items.filter((i) => i._k !== ik) } : b._k === tk ? { ...b, _dirty: true, items: [...b.items, { ...it, pos: clash ? "" : it.pos }] } : b));
  const left = next.find((b) => b._k === k);
  let deletedId = null; let removed = false;
  if (isTbdBox(left) && !left.items.length && !left.cntr && !left.has_bunk && !(Number(left.packed) > 0)) {
    next = next.filter((b) => b._k !== k); removed = true; deletedId = left.id || null;
  }
  return { boxes: next, targetK: tk, created, removed, deletedId };
}
// เตือนก่อนส่งออก (ไม่บล็อก): ไฟล์จะมีบั้งพักที่ยังไม่ใช่บั้งจริง
export function tbdWarnText(boxes = [], en = false) {
  const t = tbdBoxes(boxes); if (!t.length) return "";
  const names = t.slice(0, 3).map((b) => b.box_no).join(", ") + (t.length > 3 ? ` +${t.length - 3}` : "");
  return en ? `${t.length} holding bunk(s) not yet real bunks (${names}) — they will appear in the file under the -TBD number`
    : `มีบั้งพักที่ยังไม่ใช่บั้งจริง ${t.length} บั้ง (${names}) — ในไฟล์จะขึ้นเป็นเลข -TBD`;
}
