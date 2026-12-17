// สรุปผลหน้าตรวจงานประกอบ / แพ็ก — แยกจาก App.jsx ให้ pytest เรียกได้
// เทส: test_65_asm_verify_summary

// สแกนครบแต่ยังมีชิ้นที่ไม่มีบันทึกเสร็จที่สเตชัน (unbuilt) = ยังไม่จบงาน → เหลือง ห้ามเขียว
export function rowTone(r) {
  if (r.status === "over" || r.status === "missing") return "bad";
  if (r.unbuilt > 0 || r.status === "partial") return "warn";
  return r.status === "complete" ? "ok" : "warn";
}

// "complete" ไม่นับแถวที่ยังไม่ประกอบ · "unbuilt" นับทุกแถวที่มีชิ้นยังไม่ประกอบ (รวมแถวที่ขาด / เกินด้วย)
export function rowMatches(r, f) {
  if (f === "issue") return r.status !== "complete" || r.unbuilt > 0;
  if (f === "complete") return r.status === "complete" && !(r.unbuilt > 0);
  if (f === "unbuilt") return r.unbuilt > 0;
  if (f === "partial" || f === "missing" || f === "over") return r.status === f;
  return true;
}

export const ROW_FILTERS = ["all", "issue", "complete", "partial", "missing", "over", "unbuilt"];

export function verifySummary(R) {
  const rows = R.rows || [];
  const n = (f) => rows.filter((r) => rowMatches(r, f)).length;
  const counts = {
    all: rows.length, issue: n("issue"), complete: n("complete"), partial: n("partial"),
    missing: n("missing"), over: n("over"), unbuilt: n("unbuilt"), extra: (R.extra || []).length,
  };
  const unbuiltNames = R.unbuilt || [];
  const ok = !!R.ok && !unbuiltNames.length && !counts.unbuilt && !counts.extra && !counts.over;
  const tone = ok ? "ok" : (counts.extra || R.hasOver || counts.over) ? "bad" : "warn";
  const title = ok ? "✓ ทำถูกและครบตามแผน"
    : unbuiltNames.length || counts.unbuilt ? "⚠ ใส่ของที่ยังไม่ประกอบ"
      : counts.extra ? "⚠ มีชิ้นที่ไม่อยู่ในแผน (อาจใส่ผิด/เกิน)"
        : (R.hasOver || counts.over) ? "⚠ มีชิ้นเกินจำนวนที่แผนกำหนด"
          : "◐ ยังไม่ครบตามแผน";
  const note = !ok && (unbuiltNames.length || counts.unbuilt) ? "ยังไม่มีบันทึกเสร็จที่สเตชัน" : "";
  return { tone, title, note, counts, unbuiltNames };
}

// ชิปรายชื่อที่ยังไม่ประกอบ: บั้งใหญ่มีหลายสิบเบอร์ → แสดงก่อน limit ชิป ที่เหลือกด "ดูทั้งหมด"
export function chipSlice(names, showAll, limit = 10) {
  const list = names || [];
  if (showAll || list.length <= limit) return { shown: list, more: 0 };
  return { shown: list.slice(0, limit), more: list.length - limit };
}

const TREE_OPENABLE = new Set(["subassembly", "panel", "package"]);

// ตารางล่าง (ของทุกชั้น) มีชั้นเดียวก็ซ้ำกับตารางบน → แสดงเมื่อมีของลึกกว่า 1 ชั้น หรือมีสิ่งที่ตารางบนไม่มี (ซ้อนวน · ทั้งล็อต)
export function treeNeedsCard(tree) {
  return (tree || []).some((n) => (n.children || []).length > 0 || n.loop || (n.kind !== "package" && Number(n.made) > 1));
}

// QR ในตารางบนที่กด "เปิด ›" ต่อได้ = บั้ง / แผง / ซับ ชั้นแรกของต้นไม้
export function openMap(tree) {
  const m = {};
  for (const n of tree || []) if (TREE_OPENABLE.has(n.kind) && n.qr && n.qr !== "—") m[n.qr] = { noBom: !!n.noBom };
  return m;
}
