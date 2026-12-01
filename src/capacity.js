// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-12-01 ผู้ใช้: "อยากรู้จำนวนงานว่าทำได้แค่ไหน ต่อวัน ต่อสัปดาห์ ต่อเดือน ต่อปี ทั้งงานตัด งานพับ งานประกอบ งานแพ็ค
//   เพราะจะได้รู้ว่าจะรับงานได้แค่ไหน · ให้ report เป็น QR code จะได้ข้อมูลถูกต้องที่สุด"
//   กำลังการผลิต = ผลงานจากการสแกนจริง (report_summary_t แบบรายวัน แยกขั้นตอน) → ต่อแผนก:
//     ต่อวัน / ต่อสัปดาห์ / ต่อเดือน = เฉลี่ยเฉพาะช่วงที่มีงาน + สูงสุด (วันที่ / สัปดาห์ / เดือนที่ทำได้มากสุด)
//     ต่อปี = รวม 12 เดือนล่าสุด + คาดการณ์ (เฉลี่ยต่อเดือน × 12) เมื่อข้อมูลยังไม่ครบปี
//   แผนก: ขั้นงานเครื่องจักร (ตัด · พับ · บาก · เจาะ …) แยกตามชื่อขั้นตอน · ซับ · ประกอบแผง · แพ็ก
//   ไฟล์นี้คำนวณล้วน (ไม่เรียกฐานข้อมูล) → ทดสอบใน node ได้
// ══════════════════════════════════════════════════════════════════════════

const ORDER = ["ตัด", "พับ"];   // ขั้นงานที่ผู้ใช้ถามถึงก่อน — ขึ้นบนสุด
// operation (op_type + ชื่อ) → แผนกในตารางกำลังการผลิต
export function capDeptOf(op) {
  const ty = String((op && op.op_type) || "").toLowerCase(); const name = String((op && op.name) || "").trim();
  if (ty === "assembly") return { key: "sub", label: "ซับ (Sub-Assembly)", unit: "ชุด", rank: 50 };
  if (ty === "panel") return { key: "panel", label: "ประกอบแผง", unit: "แผง", rank: 60 };
  if (ty === "packing" || ty === "pack_panel" || ty === "pack_site") return { key: "pack", label: "แพ็ก", unit: "แผง", rank: 70 };   // งานค้างแพ็ก = แผงที่ปล่อย
  const i = ORDER.indexOf(name);
  return { key: "op:" + (name || "?"), label: name || "เครื่องจักร (ไม่ระบุขั้นตอน)", unit: "ชิ้น", rank: i >= 0 ? i : 10 };
}

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s) => { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const weekOf = (s) => { const d = parse(s); const dow = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - dow); return ymd(d); };   // จันทร์ของสัปดาห์
export const monthOf = (s) => String(s).slice(0, 7);
const r1 = (v) => Math.round(v * 10) / 10;

// ค่าในแต่ละช่วง (Map ช่วง → ค่า) → { avg (เฉพาะช่วงที่มีงาน), max, maxAt, n }
function stat(m) {
  const xs = [...m.entries()].filter(([, v]) => v > 0);
  if (!xs.length) return { avg: 0, max: 0, maxAt: "", n: 0 };
  let best = xs[0]; for (const x of xs) if (x[1] > best[1]) best = x;
  return { avg: r1(xs.reduce((a, [, v]) => a + v, 0) / xs.length), max: r1(best[1]), maxAt: best[0], n: xs.length };
}

// rows = [{ b: "YYYY-MM-DD", k: operation_id, qty, kg, sec }] (report_summary_t bucket "day" group "operation")
// ops = [{ id, name, op_type }] · to = วันสุดท้ายของช่วง (YYYY-MM-DD) ใช้นับ "12 เดือนล่าสุด"
export function capacityStats(rows, ops, { to } = {}) {
  const opBy = new Map((ops || []).map((o) => [o.id, o]));
  const depts = new Map();
  for (const r of rows || []) {
    if (!r || !r.b) continue;
    const dp = capDeptOf(opBy.get(r.k) || { name: r.label || "" });
    const e = depts.get(dp.key) || depts.set(dp.key, { ...dp, day: new Map() }).get(dp.key);
    const day = String(r.b).slice(0, 10); const cur = e.day.get(day) || { qty: 0, kg: 0, sec: 0, m2: 0 };
    cur.qty += Number(r.qty) || 0; cur.kg += Number(r.kg) || 0; cur.sec += Number(r.sec) || 0; cur.m2 += Number(r.m2) || 0; e.day.set(day, cur);   // m2 = ตร.ม. แผง (capacity_area)
  }
  const end = to ? parse(to) : null; const from365 = end ? ymd(new Date(end.getTime() - 364 * 864e5)) : null;
  const out = [];
  for (const e of depts.values()) {
    const res = { key: e.key, label: e.label, unit: e.unit, rank: e.rank };
    const days = [...e.day.keys()].filter((d) => e.day.get(d).qty > 0 || e.day.get(d).kg > 0).sort();
    res.days = days.length; res.first = days[0] || ""; res.last = days[days.length - 1] || "";
    for (const f of ["qty", "kg", "sec", "m2"]) {
      const dM = new Map(), wM = new Map(), mM = new Map(); let y = 0;
      for (const [d, v] of e.day) {
        const x = v[f]; if (!x) continue;
        dM.set(d, (dM.get(d) || 0) + x); wM.set(weekOf(d), (wM.get(weekOf(d)) || 0) + x); mM.set(monthOf(d), (mM.get(monthOf(d)) || 0) + x);
        if (!from365 || d >= from365) y += x;
      }
      const month = stat(mM);
      // คาดการณ์ต่อปี: ข้อมูลยังไม่ครบ 12 เดือน = เฉลี่ยต่อเดือน (เดือนที่มีงาน) × 12
      res[f] = { day: stat(dM), week: stat(wM), month, year: { sum: r1(y), est: r1(month.avg * 12), months: month.n, full: month.n >= 12 } };
    }
    if (res.days) out.push(res);   // ไม่มีผลงานเลยในช่วงนี้ = ไม่แสดง
  }
  return out.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label, "th"));
}

// ══ ★ 2026-12-01 ข้อ 2: งานค้าง เทียบกำลังการผลิต ══
//   backlog = [{ key, released, done }] (capacity_backlog) · stats = capacityStats(...)
//   คืนต่อแผนก: ค้าง = ปล่อยแล้ว − ทำแล้ว · เสร็จในอีก ≈ ค้าง ÷ เฉลี่ยต่อวัน (วันทำงาน) / ต่อสัปดาห์ / ต่อเดือน
//   ไม่มีข้อมูลสแกนของแผนกนั้น = ยังคิดวันไม่ได้ (null)
const KEY_DEPT = { sub: { op_type: "assembly" }, panel: { op_type: "panel" }, pack: { op_type: "packing" } };
export function backlogRows(stats, backlog) {
  const sBy = new Map((stats || []).map((s) => [s.key, s]));
  const out = [];
  for (const b of backlog || []) {
    if (!b || !b.key) continue;
    const s = sBy.get(b.key);
    const dp = s || capDeptOf(KEY_DEPT[b.key] || { op_type: "machining", name: String(b.key).replace(/^op:/, "") });
    const released = Number(b.released) || 0, done = Math.min(Number(b.done) || 0, released), remaining = released - done;
    const rate = (st) => (st && st.n && st.avg > 0 ? st.avg : 0);
    const per = s ? { day: rate(s.qty.day), week: rate(s.qty.week), month: rate(s.qty.month) } : { day: 0, week: 0, month: 0 };
    out.push({ key: b.key, label: dp.label, unit: dp.unit, rank: dp.rank, released, done, remaining, pct: released ? Math.round((done / released) * 1000) / 10 : 0,
      perDay: per.day, days: per.day ? Math.ceil(remaining / per.day) : null, weeks: per.week ? Math.round((remaining / per.week) * 10) / 10 : null, months: per.month ? Math.round((remaining / per.month) * 10) / 10 : null });
  }
  return out.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label, "th"));
}

// ══ ★ 2026-12-01 ข้อ 6: แผน vs ทำได้จริง รายสัปดาห์ (แบบกราฟ WEEKLY … REPORT CHART ของ planner: PLANNED / ASSEMBLED) ══
//   plan = app_settings 'weekly_plan' = { def: { <แผนก>: เป้าต่อสัปดาห์ }, weeks: { "<จันทร์>": { <แผนก>: เป้า } } }
//   สัปดาห์ที่ไม่ได้ตั้งเป้าเอง = ใช้ค่าเริ่มต้น (def) · ไม่มีทั้งคู่ = ไม่มีเป้า
export function weekList(toYmd, back = 12, ahead = 4) {
  const w0 = parse(weekOf(toYmd)); const out = [];
  for (let i = -back + 1; i <= ahead; i++) out.push(ymd(new Date(w0.getTime() + i * 7 * 864e5)));
  return out;
}
export const planOf = (plan, week, key) => { const w = plan && plan.weeks && plan.weeks[week]; if (w && w[key] != null && w[key] !== "") return Number(w[key]); const d = plan && plan.def && plan.def[key]; return d != null && d !== "" ? Number(d) : null; };
export function weeklyPlanRows(rows, ops, key, plan, weeks, { field = "qty", today = null } = {}) {
  const opBy = new Map((ops || []).map((o) => [o.id, o]));
  const act = new Map();
  for (const r of rows || []) { if (!r || !r.b) continue; if (capDeptOf(opBy.get(r.k) || { name: r.label || "" }).key !== key) continue; const w = weekOf(r.b); act.set(w, (act.get(w) || 0) + (Number(r[field]) || 0)); }
  const cur = today ? weekOf(today) : null;
  return (weeks || []).map((w) => {
    const p = planOf(plan, w, key); const a = act.get(w) || 0; const future = cur ? w > cur : false;
    return { week: w, plan: p, own: !!(plan && plan.weeks && plan.weeks[w] && plan.weeks[w][key] != null && plan.weeks[w][key] !== ""), actual: future ? null : r1(a), current: w === cur, future,
      pct: !future && p > 0 ? Math.round((a / p) * 1000) / 10 : null, diff: !future && p != null ? r1(a - p) : null };
  });
}
