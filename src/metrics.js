// ─── Weight-counting metrics ─────────────────────────────────────────────
// จุดสำคัญ: "น้ำหนักรวม" ไม่ใช่ตัวเลขเดียว แต่เป็นคนละคำถามที่นับคนละแบบ
//
//   ถามเรื่อง "ของ" (วัสดุ/ผลผลิต)      → นับต่อชิ้น (distinct part_unit)
//   ถามเรื่อง "งาน" (ภาระเครื่อง/ขั้นตอน) → นับต่อการสแกน (ทุกแถวใน scan_logs)
//
// ชิ้นเดียวหนัก 10 กก. ที่ผ่าน 3 ขั้นตอน:
//   - per-scan  = 30 กก. (เครื่องแต่ละตัวประมวลผล 10 กก. จริง — ถูกต้องสำหรับวัดภาระงาน)
//   - per-unit  = 10 กก. (น้ำหนักวัสดุจริง — ถูกต้องสำหรับวัดผลผลิต)
// รายงานจะเชื่อถือได้ก็ต่อเมื่อเลือกวิธีนับให้ตรงกับคำถาม แล้วแปะป้ายให้ชัด

// จำนวนชิ้นของ log แต่ละแถว: หน้าเครื่อง = quantity (ล็อต), หน้าสำนักงาน = 1 (สแกน 1 ครั้ง = 1 ชิ้น)
const q = (l) => Number(l?.quantity ?? 1) || 0;
// เวลาเดินเครื่อง (วินาที) ของ log แต่ละแถว — มีเฉพาะงานหน้าเครื่อง (report_logs v3)
const sec = (l) => Number(l?.process_seconds) || 0;

// น้ำหนักรวม (กก.) ของ log แต่ละแถว:
//   • ถ้ามีค่า weight ที่บันทึกไว้ → ใช้เลย (report_logs คืน weight = น้ำหนักต่อชิ้น × quantity ของแถวนั้น)
//   • ถ้าไม่มี weight (record เก่า/ยังไม่ปล่อยค่า) → fallback เป็น (น้ำหนักต่อชิ้น) × (quantity)
//     ★ ต้องคูณ quantity ด้วย ไม่งั้นล็อตหลายชิ้นจะถูกนับต่ำกว่าจริง (เช่น 8 ชิ้นได้แค่ 1 ชิ้น)
//   ★ รอบ 11 (B2): บันทึกไว้ 0 ทั้งที่มีจำนวน (ตอนสแกนยังไม่ได้ตั้งน้ำหนัก/ชิ้น) → ใช้น้ำหนักต่อชิ้น "ปัจจุบัน" แทน
//     (ตั้งน้ำหนักทีหลังแล้วรายงานตรงทันที · เติมลงฐานข้อมูลถาวรด้วยปุ่ม "เติมน้ำหนักย้อนหลัง")
export function logWeight(l) {
  const recorded = l?.weight;
  const qty = Number(l?.quantity ?? 1) || 0;
  if (recorded != null && recorded !== "") {
    const n = Number(recorded) || 0;
    if (n !== 0 || qty <= 0) return n;
  }
  const pu = l?.part_unit;
  const pm = logPart(l);
  // ★ 2026-12-02 งานหน้าเครื่องแบบล็อต (ไม่มี QR รายชิ้น) → ใช้น้ำหนัก/ชิ้นของแถว Release / Part ที่แนบไว้ (withRelPart)
  const per = Number((Number(pu?.weight) > 0 ? pu.weight : null) ?? (Number(pm?.unit_weight) > 0 ? pm.unit_weight : null) ?? l?.rel_unit_weight ?? 0) || 0;
  return per * qty;
}
// Part ของแถวสแกน: จาก QR (part_unit.part_master) · ไม่มี QR (งานล็อตหน้าเครื่อง) = Part ของแถว Release ที่แนบไว้
export function logPart(l) { return l?.part_unit?.part_master || l?.part_master || null; }
// ★ 2026-12-02 ผู้ใช้: "ทำมัยไม่มีน้ำหนัก" — แถวที่ไม่มี QR รายชิ้น report_logs ไม่ส่ง Part มา → ขึ้น "ไม่ระบุ" + 0 กก.
//   แนบ Part + น้ำหนัก/ชิ้นของแถว Release (release_id) ให้ · rels = getReleasesFull() (มี part_master) · แถวที่มี QR ไม่แตะ
export function withRelPart(logs, rels) {
  if (!Array.isArray(logs) || !rels || !rels.length) return logs || [];
  const by = new Map(); for (const r of rels) if (r && r.id != null) by.set(String(r.id), r);
  let hit = false;
  const out = logs.map((l) => {
    if (!l || l.part_unit || l.part_master || l.release_id == null) return l;
    const r = by.get(String(l.release_id)); if (!r || !r.part_master) return l;
    hit = true;
    const pw = Number(r.part_master.unit_weight) || 0, rw = Number(r.unit_weight) || 0;
    return { ...l, part_master: { ...r.part_master, unit_weight: pw > 0 ? pw : rw }, rel_unit_weight: rw };
  });
  return hit ? out : logs;
}
// ชิ้นนี้ "ตั้งน้ำหนักแล้วแต่ฐานข้อมูลยังเก็บ 0" (แสดงผลถูกแล้ว แต่ยังควรกดเติมย้อนหลัง)
export function logWeightNeedsBackfill(l) {
  const qty = Number(l?.quantity ?? 1) || 0;
  if (qty <= 0 || l?.weight == null || l.weight === "" || Number(l.weight) !== 0) return false;
  return logWeight(l) > 0;
}

// จำนวนชิ้นรวมทั้งหมดในชุด logs (นับ quantity ของงานหน้าเครื่องด้วย)
export function totalPieces(logs) {
  return (logs || []).reduce((sum, l) => sum + q(l), 0);
}

// ── 1) per-scan: ปริมาณงานที่ประมวลผล (ภาระเครื่อง / ขั้นตอน) ─────────────
// นับทุกแถวใน scan_logs — ชิ้นที่ผ่านหลายขั้นตอนถูกนับหลายครั้งโดยตั้งใจ
// เพราะแต่ละครั้งคือ "งาน" จริงที่เครื่องหนึ่งทำกับชิ้นนั้น
export function processedWeight(logs) {
  return (logs || []).reduce(
    (sum, l) => sum + logWeight(l),
    0
  );
}


// จำนวนชิ้น (distinct) ที่มีความเคลื่อนไหวในชุด logs นี้
export function distinctUnitCount(logs) {
  return new Set((logs || []).map((l) => l.part_unit_id).filter(Boolean)).size;
}

// ── 3) per-unit จาก part_units โดยตรง (Projects/Parts/Finished ใช้) ───────

// ── เรียงชื่อขั้นตอนตาม "ลำดับกระบวนการจริง" (seq) ไม่ใช่ตามตัวอักษร ─────────
// ปัญหาเดิม: Array.from(set).sort() เรียงตาม Unicode ของชื่อไทย → กัด·ตัด·บาก·เจาะ
//   (Milling·Cut·Notch·Drill) ผิดลำดับการผลิต ที่ถูกคือ ตัด→บาก→กัด→เจาะ
// opOrder (ถ้าส่งมา) = แม็ป { ชื่อขั้นตอน → seq } จากตาราง operations (แหล่งจริง ผู้ดูแลแก้ได้)
// ไม่ได้ส่ง opOrder (เช่น caller เก่า/ออฟไลน์) → ใช้ลำดับมาตรฐานในตัวด้านล่าง
const OP_RANK = { "ตัด": 1, "บาก": 2, "กัด": 3, "MILLING": 3, "เจาะ": 4, "พับ": 10, "เชื่อม": 11, "ประกอบ": 12 };
function opRank(name, opOrder) {
  if (opOrder) {                                   // ยึด seq จากฐานข้อมูลก่อน (ตรงกับที่ผู้ดูแลตั้ง)
    const s = opOrder[name];
    if (s != null && s !== "" && isFinite(Number(s))) return Number(s);
  }
  const r = OP_RANK[name] ?? OP_RANK[String(name).toUpperCase()];   // สำรอง: ลำดับมาตรฐาน (รองรับทั้ง "กัด" และ "MILLING")
  return r != null ? r : 999;                      // ขั้นตอนไม่รู้จัก → ไว้ท้าย แล้วเรียงตามชื่อ
}
function sortOpNames(nameSet, opOrder) {
  return Array.from(nameSet).sort(
    (a, b) => (opRank(a, opOrder) - opRank(b, opOrder)) || String(a).localeCompare(String(b))
  );
}

// ── 4) machine × operation matrix (สำหรับเครื่องที่ทำได้หลายอย่าง) ─────────
// คืนโครงสร้าง:
//   {
//     machines: [{ name, total:{count,weight}, ops:{ opName:{count,weight} } }],
//     opNames: [ชื่อขั้นตอนทั้งหมดที่พบ เรียงแล้ว],
//   }
// ใช้แสดงตารางแยกน้ำหนักของเครื่องตัวเดียวออกเป็นราย-ขั้นตอนได้
// (เช่น "เครื่อง X: ตัด 500 กก. + เจาะ 300 กก.")
// ★ นับ "จำนวนชิ้นต่อขั้นตอน" แบบรู้จัก co-tick:
//   หน้าเครื่องติ๊กหลายขั้นตอนใน 1 สแกน → ขั้นตอนหลักถือ quantity จริง · ที่ติ๊กร่วม = อีก record quantity 0
//   ถ้านับ sum(quantity) ดิบ ขั้นตอนที่ติ๊กร่วมจะได้ 0 (โชว์ "0 pcs" ทั้งที่เครื่องทำจริง)
//   จึงจับ "1 สแกน" (record หลัก quantity>0 + ตัวติ๊กร่วม quantity 0 ที่ตามมา ชิ้น+สถานะเดียวกัน)
//   แล้วเครดิตจำนวนของสแกนนั้นให้ "ทุกขั้นตอนที่ทำในสแกน" → ทุกขั้นตอนได้จำนวนชิ้นที่ผ่านจริง
//   • total.count / weight / seconds = ผลรวมจริง (co-tick เป็น 0 อยู่แล้ว ไม่นับซ้ำ)
export function machineOpMatrix(logs, opOrder) {
  const byMachine = new Map();
  const opNames = new Set();

  // จัดกลุ่ม log ตามเครื่องก่อน (key = code เพื่อกันชื่อซ้ำ) — แล้วค่อยคิดทีละเครื่อง
  const byMachineLogs = new Map();
  for (const l of logs || []) {
    const mName = l.machine?.name || "ไม่ระบุ";
    const mKey = l.machine?.code || mName;
    opNames.add(l.operation?.name || "ไม่ระบุ");
    if (!byMachineLogs.has(mKey)) byMachineLogs.set(mKey, { name: mName, code: l.machine?.code || "", rows: [] });
    byMachineLogs.get(mKey).rows.push(l);
  }

  for (const [, mv] of byMachineLogs) {
    // ★ 2026-10-10 ตรวจรอบ 2: timedCount = ชิ้นของสแกนที่ "มีเวลา" (> 0 วิ) — ตัวหารของวินาที/ชิ้น
    //   (เครื่องโหมดสแกนครั้งเดียวบันทึก 0 วิ → ถ้าหารด้วยชิ้นทั้งหมด รอบเวลาจะต่ำกว่าจริง · หน้า Report อ่านฟิลด์นี้)
    const entry = { name: mv.name, code: mv.code, total: { count: 0, weight: 0, seconds: 0, timedCount: 0 }, ops: {}, combos: {} };
    const ensureOp = (op) => (entry.ops[op] = entry.ops[op] || { count: 0, weight: 0, seconds: 0, soloCount: 0, soloSeconds: 0, soloTimedCount: 0, coCount: 0 });

    // 1) น้ำหนัก/เวลา/ยอดรวม — รวมจาก record จริงทุกแถว (co-tick มีค่า 0 อยู่แล้ว)
    for (const l of mv.rows) {
      const op = l.operation?.name || "ไม่ระบุ";
      const wt = logWeight(l), s = sec(l);
      ensureOp(op).weight += wt;
      entry.ops[op].seconds += s;
      entry.total.weight += wt;
      entry.total.seconds += s;
    }

    // 2) จำนวนต่อขั้นตอน — จับ 1 สแกน แล้วเครดิตจำนวนหลักให้ทุกขั้นตอนในสแกนนั้น
    //    ★ รอบ 11 (B9): แยก cycle time — สแกนที่ทำขั้นตอนเดียว (solo) vs ทำหลายขั้นตอนพร้อมกัน (combos)
    //      เดิม "วินาที/ชิ้น" ของขั้นตอนที่ติ๊กร่วม = 0 (เวลาทั้งหมดไปอยู่ที่ขั้นตอนหลัก)
    const asc = [...mv.rows].sort((a, b) => String(a.scanned_at || "").localeCompare(String(b.scanned_at || "")));
    // ★ 2026-10-10 ตรวจรอบ 3: เดิมใช้ตัวชี้ cur ตัวเดียว → สแกนของชิ้นอื่นแทรกระหว่างตัวหลักกับติ๊กร่วม (ห่าง ~0.3-2 วิ)
    //   ติ๊กร่วมกลายเป็นกำพร้า · ใช้ Map สแกนที่เปิดอยู่ คีย์ = ชิ้น|สถานะ (กลุ่มนี้เป็นเครื่องเดียวอยู่แล้ว)
    //   flush ทั้งหมดตอนท้ายตามลำดับตัวหลัก (ผลรวมเท่าเดิม · ลำดับ combos เท่าเดิม)
    const open = new Map();
    const scans = [];
    const flush = (cur) => {
      const timed = cur.sec > 0;
      if (timed) entry.total.timedCount += cur.qty;
      const list = sortOpNames(cur.ops, opOrder);
      if (list.length === 1) { const o = ensureOp(list[0]); o.soloCount += cur.qty; o.soloSeconds += cur.sec; if (timed) o.soloTimedCount += cur.qty; }
      else {
        const key = list.join(" + ");
        const c = entry.combos[key] = entry.combos[key] || { ops: list, count: 0, seconds: 0, timedCount: 0 };
        c.count += cur.qty; c.seconds += cur.sec; if (timed) c.timedCount += cur.qty;
        list.forEach((op) => { ensureOp(op).coCount += cur.qty; });
      }
    };
    for (const l of asc) {
      const op = l.operation?.name || "ไม่ระบุ";
      const qv = q(l);
      const puid = l.part_unit_id;
      const st = String(l.status || "").toLowerCase();
      const k = `${puid ?? ""}|${st}`;
      const cur = open.get(k);
      if (qv > 0) {                                   // record หลัก → เริ่มสแกนใหม่ + เครดิตขั้นตอนหลัก
        const sc = { qty: qv, puid, st, ops: new Set([op]), sec: sec(l) };
        open.set(k, sc); scans.push(sc);
        entry.total.count += qv;
        ensureOp(op).count += qv;
      } else if (cur) {                               // ติ๊กร่วม → เครดิตจำนวนของสแกนนั้น
        if (!cur.ops.has(op)) { cur.ops.add(op); ensureOp(op).count += cur.qty; }
        cur.sec += sec(l);
      } else {
        ensureOp(op);                                 // ติ๊กร่วมกำพร้า (ไม่มีตัวหลักคู่) → มีคอลัมน์ไว้ แต่ไม่เครดิต
      }
    }
    scans.forEach(flush);
    byMachine.set(mv.code || mv.name, entry);
  }

  const machines = Array.from(byMachine.values()).sort(
    (a, b) => b.total.count - a.total.count
  );
  return { machines, opNames: sortOpNames(opNames, opOrder) };
}

// ── 5b) part × operation matrix (แสดงว่าแต่ละ Part No. ทำขั้นตอนอะไรบ้าง กี่ครั้ง) ─
// คืนโครงสร้าง:
//   {
//     parts: [{ partNo, partName, total:{count,weight}, ops:{ opName:{count,weight} } }],
//     opNames: [ชื่อขั้นตอนทั้งหมดที่พบ เรียงแล้ว],
//   }
export function partOpMatrix(logs, opOrder, qtyByRelease = null, scopeByRelease = null) {
  // แยกราย (Release + Part) → รู้ว่า Part ไหนมาจาก Release ไหน · เก็บ finished แยกด้วย
  // ★ จำนวนต่อขั้นตอน = "ชิ้นที่ผ่านขั้นตอนนั้น" แบบรู้จัก co-tick (1 สแกนติ๊กหลายขั้น = ตัวหลักมีจำนวน · ที่ติ๊กร่วม = 0)
  //   จับ 1 สแกน (ตัวหลัก quantity>0 + ตัวติ๊กร่วม quantity 0 ที่ตามมา ชิ้น+สถานะเดียวกัน) แล้วเครดิตจำนวนให้ทุกขั้นตอนในสแกนนั้น
  const opNames = new Set();
  const byKeyLogs = new Map();
  for (const l of logs || []) {
    const releaseId = l.release_id || l.part_unit?.release_id || null;   // จัดกลุ่มด้วย release_id (unique)
    const releaseOrder = l.release_order || "—";
    const partNo   = logPart(l)?.part_no   || "ไม่ระบุ";
    const partName = logPart(l)?.part_name || "";
    opNames.add(l.operation?.name || "ไม่ระบุ");
    const key = `${releaseId || releaseOrder}|${partNo}`;
    if (!byKeyLogs.has(key)) byKeyLogs.set(key, { releaseId, releaseOrder, partNo, partName, rows: [] });
    byKeyLogs.get(key).rows.push(l);
  }

  const parts = [];
  for (const [, kv] of byKeyLogs) {
    const entry = { releaseId: kv.releaseId, releaseOrder: kv.releaseOrder, partNo: kv.partNo, partName: kv.partName,
                    total: { count: 0, weight: 0, finished: 0 }, ops: {} };
    const ensureOp = (op) => (entry.ops[op] = entry.ops[op] || { count: 0, weight: 0 });

    // 1) น้ำหนัก / น้ำหนักรวม — รวมจาก record จริง (co-tick มีค่า 0 อยู่แล้ว)
    for (const l of kv.rows) {
      const op = l.operation?.name || "ไม่ระบุ";
      const wt = logWeight(l);
      ensureOp(op).weight += wt;
      entry.total.weight += wt;
    }
    // ★ รอบ 11 (B1): "เสร็จ (ชิ้น)" = กติกาเดียวกับหน้า Release (release_finished_pieces v4)
    //   ต่อป้าย: เครื่องที่กด Finished กับป้ายนั้นแล้ว → รวมจำนวนต่อขั้นตอน (ข้ามเครื่อง) → ขั้นตอนที่มากสุด
    //   เดิมบวกจำนวนทุกแถว Finished ทุกเครื่อง/ทุกรอบ → ตัด+เจาะแยกเครื่องกด Finished = นับ 2 เท่า · รอบ In Process ไม่นับ
    entry.total.finished = finishedPiecesV4(kv.rows, qtyByRelease && kv.releaseId != null ? qtyByRelease.get(String(kv.releaseId)) || 0 : 0,
      scopeByRelease && kv.releaseId != null ? scopeByRelease.get(String(kv.releaseId)) || null : null);

    // 2) จำนวนต่อขั้นตอน — จับ 1 สแกน แล้วเครดิตจำนวนหลักให้ทุกขั้นตอนในสแกนนั้น
    const asc = [...kv.rows].sort((a, b) => String(a.scanned_at || "").localeCompare(String(b.scanned_at || "")));
    // ★ 2026-10-10 ตรวจรอบ 3: เดิมตัวชี้ cur ตัวเดียวต่อ Release+Part → ตัวหลักของเครื่อง/ชิ้นอื่นแทรกก่อนติ๊กร่วม
    //   ทำให้ติ๊กร่วมกำพร้า/ไปเครดิตผิดสแกน · ใช้ Map สแกนที่เปิดอยู่ คีย์ = ชิ้น|เครื่อง|สถานะ
    const open = new Map();
    const ost = new Map();   // ขั้นตอน|สถานะ → ชิ้น (ใช้หา "จำนวนชิ้น" ไม่นับซ้ำข้ามเครื่อง / ข้ามสถานะ)
    for (const l of asc) {
      const op = l.operation?.name || "ไม่ระบุ";
      const qv = q(l);
      const puid = l.part_unit_id;
      const st = String(l.status || "").toLowerCase();
      const k = `${puid ?? ""}|${l.machine?.code || l.machine?.name || ""}|${st}`;
      const cur = open.get(k);
      if (qv > 0) {                                   // record หลัก → เริ่มสแกนใหม่ + เครดิตขั้นตอนหลัก
        open.set(k, { qty: qv, puid, st, ops: new Set([op]) });
        entry.total.count += qv;
        ensureOp(op).count += qv;
        ost.set(`${op}|${st}`, (ost.get(`${op}|${st}`) || 0) + qv);
      } else if (cur) {                               // ติ๊กร่วม → เครดิตจำนวนของสแกนนั้น
        if (!cur.ops.has(op)) { cur.ops.add(op); ensureOp(op).count += cur.qty; ost.set(`${op}|${cur.st}`, (ost.get(`${op}|${cur.st}`) || 0) + cur.qty); }
      } else {
        ensureOp(op);                                 // ติ๊กร่วมกำพร้า → มีคอลัมน์ไว้ แต่ไม่เครดิต
      }
    }
    // ★ 2026-11-17 (SIM5): "รวม (ชิ้น)" ของตาราง Release × Part = จำนวน "ชิ้น" ไม่ใช่จำนวนสแกน
    //   เดิมบวกทุกสแกนทุกเครื่อง → ชิ้นที่ตัดที่เครื่องหนึ่งแล้วเจาะอีกเครื่องนับ 2 (สั่ง 2 ขึ้น 4 · น้ำหนัก 2 เท่า)
    //   ตอนนี้ = ขั้นตอนที่ผ่านมากสุด (ชิ้นหนึ่งผ่านหลายขั้นนับครั้งเดียว) · ไม่เกินจำนวนสั่ง · น้ำหนักคิดตามจำนวนชิ้นนั้น
    //   total.scans = จำนวนตามสแกน (เดิม) เก็บไว้ · ตารางแยกขั้นตอน (ops) ยังเป็นงานต่อขั้นตอนเหมือนเดิม
    {
      const scans = entry.total.count, wSum = entry.total.weight;
      const maxOp = [...ost.values()].reduce((m, n) => Math.max(m, n || 0), 0);   // ขั้นตอน + สถานะ ที่มากสุด (In Process แล้ว Finished ชิ้นเดิม ≠ 2 ชิ้น)
      const ord = qtyByRelease && kv.releaseId != null ? Number(qtyByRelease.get(String(kv.releaseId)) || 0) : 0;
      const pcs = ord > 0 ? Math.min(maxOp, ord) : maxOp;
      entry.total.scans = scans;
      entry.total.count = pcs;
      entry.total.weight = scans > 0 ? (wSum * pcs) / scans : wSum;
    }
    parts.push(entry);
  }

  parts.sort((a, b) => (a.releaseOrder || "").localeCompare(b.releaseOrder || "", undefined, { numeric: true })
                      || (b.total.count - a.total.count));
  return { parts, opNames: sortOpNames(opNames, opOrder) };
}

// ชิ้นที่เสร็จ (กติกา v4) จากชุด log ของ Release เดียว — ดู migration-audit-round11.sql (release_finished_pieces)
export function finishedPiecesV4(rows, orderQty = 0, labelScope = null) {
  const finMachine = new Set();                   // `${ป้าย}|${เครื่อง}` ที่กด Finished แล้ว
  for (const l of rows || []) {
    if (String(l.status || "").toLowerCase() === "finished" && l.part_unit_id) {
      finMachine.add(`${l.part_unit_id}|${l.machine?.code || l.machine?.name || "?"}`);
    }
  }
  // ★ 2026-11-11 ผู้ใช้: "ชิ้นงานมีหลายเครื่องทำ ขั้นตอนและเวลาไม่ตรงกัน = ชิ้นเดียวกัน" + "ดูป้าย QR ด้วย ไม่ใช่แค่เครื่องคนละเวลา" + "ป้ายละไม่เกินจำนวนของป้าย"
  //   เดิม (v4): ป้ายละ max ของขั้นตอน แล้วบวกทุกป้าย → เครื่อง A ตัด 2 ชิ้นบนป้ายใบที่ 1 · เครื่อง B บาก/กัด/เจาะ 2 ชิ้นบนป้ายใบที่ 2 = 4 (ขึ้น "สแปร์") ทั้งที่เป็น 2 ชิ้นเดิม
  //   ใหม่ = ค่าที่น้อยกว่าของสองมุม:
  //   (ก) มุมขั้นตอน: รวมทั้ง Release ต่อขั้นตอน (เครื่องที่ทำขั้นตอนเดียวกัน = คนละชิ้น บวกกัน) แล้วเอาขั้นตอนที่มากสุด — ขั้นตอนต่างกัน = ชิ้นเดียวกัน
  //   (ข) มุมป้าย QR: ป้ายเดียวกัน = ชิ้นชุดเดียวกัน (ข้ามเครื่อง/ข้ามเวลา ไม่บวกซ้ำ) · ป้ายละไม่เกินจำนวนที่ป้ายนั้นแทนได้
  //       ระบบไม่ได้เก็บว่าป้ายเป็น "รายชิ้น" หรือ "รวมล็อต" → อนุมานจากจำนวนป้ายที่ถูกสแกน: สั่ง N ชิ้น สแกน k ป้าย → ป้ายอื่นแทนอย่างน้อยใบละ 1 ชิ้น
  //       ป้ายหนึ่งจึงแทนได้ไม่เกิน N − (k − 1) (สแกนใบเดียว = ป้ายรวมล็อต ได้ถึง N · สแกนครบ N ใบ = ป้ายรายชิ้น ใบละ 1) · ไม่รู้จำนวนสั่ง = ไม่ตัด
  const byOp = new Map();                         // ขั้นตอน → จำนวน (รวมทุกป้ายของ Release)
  const byUnitOp = new Map();                     // ป้าย → (ขั้นตอน → จำนวน)
  for (const l of rows || []) {
    const qv = q(l);
    if (qv <= 0 || !l.part_unit_id) continue;
    if (!finMachine.has(`${l.part_unit_id}|${l.machine?.code || l.machine?.name || "?"}`)) continue;
    const op = l.operation?.name || "?";
    byOp.set(op, (byOp.get(op) || 0) + qv);
    const m = byUnitOp.get(l.part_unit_id) || new Map();
    m.set(op, (m.get(op) || 0) + qv);
    byUnitOp.set(l.part_unit_id, m);
  }
  if (!byOp.size) return 0;
  const opView = Math.max(0, ...byOp.values());
  const N = Number(orderQty) || 0, k = byUnitOp.size;
  // ชนิดป้ายที่บันทึกตอนพิมพ์ (releases.label_scope) มาก่อนการเดา: unit = ใบละ 1 ชิ้น · lot = ใบเดียวแทนได้ทั้งล็อต
  const cap = labelScope === "unit" ? 1 : N > 0 ? (labelScope === "lot" ? N : Math.max(1, N - (k - 1))) : Infinity;
  let labelView = 0;
  for (const m of byUnitOp.values()) labelView += Math.min(cap, Math.max(0, ...m.values()));
  return Math.min(opView, labelView);
}

// ── 5) (ทางเลือกขั้นสูง) น้ำหนักงานที่คืบหน้าไปแล้ว (ถ่วงตามขั้นตอน) ────────

// ── 6) machine × day matrix (กก./จำนวน/เวลา ต่อวัน ต่อเครื่อง) ─────────────
// ตอบคำถาม "เครื่องนี้ทำได้กี่กิโล/กี่ชิ้น/ใช้เวลาเท่าไร ต่อวัน"
// ใช้เขตเวลาไทย (Asia/Bangkok) ในการตัดวัน เพื่อให้ตรงกับ Daily Report หน้าเครื่อง
// คืน:
//   {
//     machines: [{ name, days:{ 'YYYY-MM-DD':{count,weight,seconds} },
//                  total:{count,weight,seconds}, dayCount, avg:{count,weight,seconds} }],
//     days: [รายการวันที่ทั้งหมดที่พบ เรียงจากเก่า→ใหม่],
//   }
function bangkokDay(iso) {
  if (!iso) return "-";
  // แปลงเป็นเวลาไทยแล้วตัดเป็น YYYY-MM-DD (ไม่พึ่ง locale ของเครื่องผู้ใช้)
  const d = new Date(iso);
  if (!isFinite(d.getTime())) return "-";   // ★ กันวันที่พัง (NaN → toISOString throw → ทั้งรายงานล่ม)
  const t = new Date(d.getTime() + 7 * 3600 * 1000);
  return t.toISOString().slice(0, 10);
}
export function machineDailyMatrix(logs) {
  const byMachine = new Map();
  const days = new Set();
  for (const l of logs || []) {
    const mName = l.machine?.name || "ไม่ระบุ";
    const m = l.machine?.code || mName;   // ★ key ด้วย code (unique) กันเครื่องชื่อซ้ำถูกยุบรวม · โชว์ชื่อตามเดิม
    const day = bangkokDay(l.scanned_at);
    days.add(day);
    if (!byMachine.has(m)) {
      byMachine.set(m, { name: mName, code: l.machine?.code || "", days: {}, total: { count: 0, weight: 0, seconds: 0 } });
    }
    const e = byMachine.get(m);
    e.days[day] = e.days[day] || { count: 0, weight: 0, seconds: 0 };
    const pcs = q(l), wt = logWeight(l), s = sec(l);
    e.days[day].count += pcs; e.days[day].weight += wt; e.days[day].seconds += s;
    e.total.count += pcs; e.total.weight += wt; e.total.seconds += s;
  }
  const machines = Array.from(byMachine.values()).map((e) => {
    const dayCount = Object.keys(e.days).length || 1;   // จำนวน "วันที่มีงาน" (เฉลี่ยจากวันที่ทำจริง)
    return {
      ...e,
      dayCount,
      avg: {
        count: e.total.count / dayCount,
        weight: e.total.weight / dayCount,
        seconds: e.total.seconds / dayCount,
      },
    };
  }).sort((a, b) => b.total.weight - a.total.weight);
  return { machines, days: Array.from(days).sort() };
}

// ── 7) ตรวจ Part ที่ยังไม่ได้ตั้งน้ำหนัก/ชิ้น (กก. จะกลายเป็น 0 เงียบๆ) ──────
// คืนรายชื่อ Part No. ที่มีงาน (quantity > 0) แต่คำนวณน้ำหนักได้ 0
export function missingWeightParts(logs) {
  const bad = new Map();
  for (const l of logs || []) {
    if (q(l) <= 0) continue;
    const wt = logWeight(l);
    if (wt > 0) continue;
    const partNo = logPart(l)?.part_no || "ไม่ระบุ";
    bad.set(partNo, (bad.get(partNo) || 0) + q(l));
  }
  return Array.from(bad.entries()).map(([partNo, pieces]) => ({ partNo, pieces }));
}
