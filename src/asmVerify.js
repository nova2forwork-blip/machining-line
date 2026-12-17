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

const TONE_RANK = { ok: 0, warn: 1, bad: 2 };
const worse = (a, b) => (TONE_RANK[b] > TONE_RANK[a] ? b : a);

export function verifySummary(R) {
  const rows = R.rows || [];
  // เบอร์ที่ยังไม่มีแผน (BOM) เลย = เทียบไม่ได้ · ของที่ใส่ไม่นับเป็น "นอกแผน" (ไม่ได้ใส่ผิด)
  const noPlan = rows.length === 0;
  const n = (f) => rows.filter((r) => rowMatches(r, f)).length;
  const counts = {
    all: rows.length, issue: n("issue"), complete: n("complete"), partial: n("partial"),
    missing: n("missing"), over: n("over"), unbuilt: n("unbuilt"), extra: noPlan ? 0 : (R.extra || []).length,
  };
  const shared = (R.shared || []).length;
  const nest = nestIssues(R.nestTree);
  const unbuiltNames = R.unbuilt || [];
  const topOk = !!R.ok && !unbuiltNames.length && !counts.unbuilt && !counts.extra && !counts.over && !noPlan;
  const topTone = topOk ? "ok" : (counts.extra || R.hasOver || counts.over) ? "bad" : "warn";
  const tone = worse(worse(topTone, shared ? "bad" : "ok"), nest.tone);
  const ok = tone === "ok";
  const title = ok ? "✓ ทำถูกและครบตามแผน"
    : unbuiltNames.length || counts.unbuilt ? "⚠ ใส่ของที่ยังไม่ประกอบ"
      : counts.extra ? "⚠ มีชิ้นที่ไม่อยู่ในแผน (อาจใส่ผิด/เกิน)"
        : (R.hasOver || counts.over) ? "⚠ มีชิ้นเกินจำนวนที่แผนกำหนด"
          : shared ? "⚠ มีชิ้นที่อยู่ในบั้งอื่นด้วย"
            : noPlan ? "◐ เบอร์นี้ยังไม่มีแผน (BOM) ให้เทียบ"
              : topOk && nest.bad ? "⚠ ชั้นในมีของเกิน/ไม่อยู่ในแผน"
                : topOk ? "◐ ชั้นในยังไม่ครบ"
                  : "◐ ยังไม่ครบตามแผน";
  const note = !ok && (unbuiltNames.length || counts.unbuilt) ? "ยังไม่มีบันทึกเสร็จที่สเตชัน" : "";
  return { tone, title, note, counts, unbuiltNames, noPlan, nest };
}

// สถานะเทียบแผนของเบอร์ในต้นไม้ · ไม่มีแผนเลย = "noplan" (ไม่ดึงเบอร์แม่ให้เหลือง/แดง)
export function bomStatus(bom, installed, made) {
  const m = Math.max(1, Math.floor(Number(made) || 1));
  const need = {}; (bom || []).forEach((b) => { need[b.child_pm_id] = (need[b.child_pm_id] || 0) + (Number(b.qty) || 0) * m; });
  if (!Object.keys(need).length) return "noplan";
  const got = {}; (installed || []).forEach((x) => { got[x.child_pm_id] = (got[x.child_pm_id] || 0) + Math.max(1, Math.floor(Number(x.qty) || 1)); });
  const extra = Object.keys(got).some((k) => !(k in need));
  const over = Object.keys(need).some((k) => (got[k] || 0) > need[k]);
  const full = Object.keys(need).every((k) => (got[k] || 0) >= need[k]);
  return extra || over ? "issue" : full ? "complete" : "partial";
}

// ปัญหาของชั้นใน (แผง / ซับ / บั้งข้างใน) ที่ตารางบนไม่เห็น · ชั้นแรกที่ยังไม่ประกอบ ตารางบนนับแล้ว → นับเฉพาะชั้นที่ลึกกว่า
// แผงชั้นแรกที่ยังไม่ประกอบและไม่มีของข้างใน = ตารางบนขึ้น "ยังไม่ประกอบ" อยู่แล้ว · นับซ้ำจะได้ตารางล่างที่ไม่มีอะไรเพิ่ม · เทส: test_avs_008
const sameAsTopRow = (x, depth) => depth === 1 && x.unbuilt && !(x.children || []).length;

export function nestIssues(tree) {
  let bad = 0, warn = 0;
  const walk = (ns, depth) => (ns || []).forEach((x) => {
    if (x.loop || x.status === "issue") bad += 1;
    else if ((x.status === "partial" && !sameAsTopRow(x, depth)) || (depth > 1 && x.unbuilt)) warn += 1;
    walk(x.children, depth + 1);
  });
  walk(tree, 1);
  return { bad, warn, tone: bad ? "bad" : warn ? "warn" : "ok" };
}

// ชิปรายชื่อที่ยังไม่ประกอบ: บั้งใหญ่มีหลายสิบเบอร์ → แสดงก่อน limit ชิป ที่เหลือกด "ดูทั้งหมด"
export function chipSlice(names, showAll, limit = 10) {
  const list = names || [];
  if (showAll || list.length <= limit) return { shown: list, more: 0 };
  return { shown: list.slice(0, limit), more: list.length - limit };
}

// ป้ายแถบความคืบหน้า: บอกว่าสแกนเข้าอะไร ตามชนิดตัวแม่ · ไม่รู้ชนิด = ซับ (ตรงกับป้ายชนิดหัวหน้า) · เทส: test_avs_016
const SCAN_INTO = { package: "สแกนเข้าบั้งแล้ว", panel: "สแกนเข้าแผงแล้ว", subassembly: "สแกนเข้าซับแล้ว" };
export const scanIntoLabel = (kind) => SCAN_INTO[kind] || SCAN_INTO.subassembly;

const TREE_OPENABLE = new Set(["subassembly", "panel", "package"]);

// ตารางล่าง (ของทุกชั้น) มีชั้นเดียวก็ซ้ำกับตารางบน → แสดงเมื่อมีของลึกกว่า 1 ชั้น หรือมีสิ่งที่ตารางบนไม่มี (ซ้อนวน · ทั้งล็อต · ชั้นในมีปัญหา)
export function treeNeedsCard(tree) {
  return (tree || []).some((n) => (n.children || []).length > 0 || n.loop || (n.kind !== "package" && Number(n.made) > 1))
    || nestIssues(tree).tone !== "ok";
}

// QR ในตารางบนที่กด "เปิด ›" ต่อได้ = บั้ง / แผง / ซับ ชั้นแรกของต้นไม้
export function openMap(tree) {
  const m = {};
  for (const n of tree || []) if (TREE_OPENABLE.has(n.kind) && n.qr && n.qr !== "—") m[n.qr] = { noBom: !!n.noBom };
  return m;
}

// ใครใส่ชิ้นนี้เข้าบั้ง · ประวัติจาก get_assembly_batches เรียงใหม่→เก่า → รอบแรกที่เจอ QR = รอบล่าสุด · ไม่มีประวัติ = null · เทส: test_67_pack_unbuilt_confirm
export function lastAddedBy(batches, qr) {
  if (!qr) return null;
  for (const b of batches || []) {
    if (b && b.kind && b.kind !== "add") continue;
    if ((b?.items || []).some((i) => i && i.qr === qr)) {
      return { who: b.employee_name || b.employee_code || b.machine_code || "", at: b.at || null };
    }
  }
  return null;
}
