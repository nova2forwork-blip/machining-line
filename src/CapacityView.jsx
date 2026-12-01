// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-12-01 ผู้ใช้: "ทำข้อ 1 ก่อน" — หน้า "กำลังการผลิต" ในรายงาน
//   ต่อแผนก (ตัด · พับ · ขั้นเครื่องจักรอื่น · ซับ · ประกอบแผง · แพ็ก) ทำได้ต่อวัน / สัปดาห์ / เดือน / ปี
//   จากการสแกน QR จริง (report_summary_t รายวัน แยกขั้นตอน) · คำนวณที่ capacity.js
// ══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { reportSummary, capacityBacklog, capacityArea, getAppSetting, setAppSetting } from "./supabase.js";
import { getSession, canManage } from "./auth.js";
import { useLang } from "./i18n-dom.js";
import { capacityStats, backlogRows, weekList, weeklyPlanRows, capDeptOf } from "./capacity.js";

const RANGES = [{ v: 3, th: "3 เดือน", en: "3 months" }, { v: 6, th: "6 เดือน", en: "6 months" }, { v: 12, th: "12 เดือน", en: "12 months" }];
const pad = (n) => String(n).padStart(2, "0");
// วันที่ไทย (UTC+7) → ช่วงย้อนหลัง N เดือน ถึงตอนนี้
function rangeOf(months) {
  const b = new Date(Date.now() + 7 * 3600e3);
  const to = `${b.getUTCFullYear()}-${pad(b.getUTCMonth() + 1)}-${pad(b.getUTCDate())}`;
  const s = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() - months, b.getUTCDate() + 1));
  return { from: new Date(s.getTime() - 7 * 3600e3).toISOString(), to: new Date().toISOString(), toYmd: to };
}

export default function CapacityView({ filters, operations }) {
  const [lang] = useLang();
  const L = (th, en) => (lang === "en" ? en : th);
  const [months, setMonths] = useState(() => { try { return Number(localStorage.getItem("mls.cap.months")) || 12; } catch { return 12; } });
  const [metric, setMetric] = useState("qty");
  const [res, setRes] = useState(null);
  const [area, setArea] = useState(null);   // ★ 2026-12-01 ตร.ม. แผง (ขนาดจากแบบ)
  const fkey = JSON.stringify(filters || {});
  const [rg, setRg] = useState(() => rangeOf(months));
  useEffect(() => {
    let alive = true; setRes(null);
    try { localStorage.setItem("mls.cap.months", String(months)); } catch { /* ignore */ }
    const r = rangeOf(months); setRg(r);
    reportSummary({ from: r.from, to: r.to, bucket: "day", group: "operation", filters: { ...(filters || {}), dept: null } }).then((x) => { if (alive) setRes(x); });
    setArea(null); capacityArea({ from: r.from, to: r.to, filters: { ...(filters || {}), dept: null } }).then((x) => { if (alive) setArea(x); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [months, fkey]);
  const areaRows = useMemo(() => (area && area.ok ? area.rows.map((r) => ({ b: r.b, k: r.k, qty: 0, kg: 0, sec: 0, m2: Number(r.m2) || 0 })) : []), [area]);
  const stats = useMemo(() => (res && res.ok ? capacityStats([...res.rows, ...areaRows], operations || [], { to: rg.toYmd }) : []), [res, areaRows, operations, rg.toYmd]);
  // แผงที่สแกนแล้วรู้ขนาด (จากแบบ) กี่ % — ต่ำ = ตร.ม. ต่ำกว่าจริง
  const areaCover = useMemo(() => { if (!area || !area.ok) return null; let n = 0, ns = 0; for (const r of area.rows) { n += Number(r.n) || 0; ns += Number(r.n_sized) || 0; } return n ? { n, ns, pct: Math.round((ns / n) * 1000) / 10 } : null; }, [area]);
  // ★ 2026-12-01 ข้อ 2: งานค้าง (ปล่อยแล้ว − ทำแล้ว) ÷ กำลังการผลิตเฉลี่ย = เสร็จในอีกกี่วัน
  const [bl, setBl] = useState(null);
  useEffect(() => { let alive = true; setBl(null); capacityBacklog({ ...(filters || {}), dept: null }).then((x) => { if (alive) setBl(x); }); return () => { alive = false; }; }, [fkey]);   // eslint-disable-line react-hooks/exhaustive-deps
  // อัตราที่ใช้คิด "เสร็จในอีก" = กำลังการผลิตทั้งโรงงาน (ไม่กรองโปรเจค / Release / Part) — กรองแล้วจะเหลือแค่ผลงานของโปรเจคนั้น คิดวันไม่ได้
  const filtered = Object.values(filters || {}).some((v) => v != null && v !== "");
  const [resAll, setResAll] = useState(null);
  useEffect(() => {
    if (!filtered) { setResAll(null); return undefined; }
    let alive = true; const r = rangeOf(months);
    reportSummary({ from: r.from, to: r.to, bucket: "day", group: "operation", filters: {} }).then((x) => { if (alive) setResAll(x); });
    return () => { alive = false; };
  }, [months, filtered]);   // eslint-disable-line react-hooks/exhaustive-deps
  const statsAll = useMemo(() => (filtered ? (resAll && resAll.ok ? capacityStats(resAll.rows, operations || [], { to: rg.toYmd }) : []) : stats), [filtered, resAll, stats, operations, rg.toYmd]);
  const backlog = useMemo(() => (bl && bl.ok ? backlogRows(statsAll, bl.rows).filter((b) => b.released > 0) : []), [bl, statsAll]);

  // ★ 2026-12-01 ข้อ 6: แผน vs ทำได้จริง รายสัปดาห์ (เป้าเก็บใน app_settings 'weekly_plan' · office / supervisor / admin แก้ได้)
  const canEditPlan = canManage(getSession());
  const [plan, setPlan] = useState(null);          // { def: {แผนก: เป้า}, weeks: { จันทร์: {แผนก: เป้า} } }
  const [planErr, setPlanErr] = useState("");
  const [planDirty, setPlanDirty] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [pk, setPk] = useState("panel");
  useEffect(() => { let alive = true; getAppSetting("weekly_plan").then((v) => { if (alive) setPlan({ def: {}, weeks: {}, ...(v || {}) }); }).catch((e) => { if (alive) { setPlan({ def: {}, weeks: {} }); setPlanErr(String(e?.message || e)); } }); return () => { alive = false; }; }, []);
  const planKeys = useMemo(() => { const base = ["op:ตัด", "op:พับ", "sub", "panel", "pack"]; const more = stats.map((s) => s.key).filter((k) => !base.includes(k)); return [...base, ...more]; }, [stats]);
  const labelOfKey = (k) => (stats.find((s) => s.key === k) || capDeptOf(k === "sub" ? { op_type: "assembly" } : k === "panel" ? { op_type: "panel" } : k === "pack" ? { op_type: "packing" } : { op_type: "machining", name: k.replace(/^op:/, "") }));
  const weeks = useMemo(() => weekList(rg.toYmd, 12, 4), [rg.toYmd]);
  const allRows = useMemo(() => (filtered ? (resAll && resAll.ok ? resAll.rows : []) : (res && res.ok ? res.rows : [])), [filtered, resAll, res]);   // แผนเทียบกับผลงานทั้งโรงงาน
  const wRows = useMemo(() => (plan ? weeklyPlanRows(allRows, operations || [], pk, plan, weeks, { today: rg.toYmd }) : []), [allRows, operations, pk, plan, weeks, rg.toYmd]);
  const setPlanVal = (week, v) => { setPlanDirty(true); setPlan((p) => { const n = { def: { ...(p.def || {}) }, weeks: { ...(p.weeks || {}) } }; if (week === "def") { if (v === "") delete n.def[pk]; else n.def[pk] = Number(v); } else { const w = { ...(n.weeks[week] || {}) }; if (v === "") delete w[pk]; else w[pk] = Number(v); if (Object.keys(w).length) n.weeks[week] = w; else delete n.weeks[week]; } return n; }); };
  async function savePlan() { setPlanBusy(true); setPlanErr(""); try { await setAppSetting("weekly_plan", plan); setPlanDirty(false); } catch (e) { setPlanErr(e.code === "forbidden" ? L("ไม่มีสิทธิ์บันทึกแผน (ต้องเป็นออฟฟิศ / หัวหน้า / แอดมิน)", "No permission to save the plan") : /set_app_setting|weekly_plan/i.test(String(e?.message)) ? L("ยังไม่ได้รัน migration-capacity-backlog-2026-12-01.sql", "migration-capacity-backlog-2026-12-01.sql has not been run") : String(e?.message || e)); } setPlanBusy(false); }
  const isoWk = (d) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 3 - ((t.getUTCDay() + 6) % 7)); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 4)); return 1 + Math.round(((t - y0) / 864e5 - 3 + ((y0.getUTCDay() + 6) % 7)) / 7); };

  const nf = (v, d = 0) => (v == null || v === "" ? "—" : Number(v).toLocaleString(lang === "en" ? "en-US" : "th-TH", { maximumFractionDigits: d }));
  const conv = (v) => (metric === "sec" ? v / 3600 : v);
  const unitOf = (s) => (metric === "kg" ? L("กก.", "kg") : metric === "m2" ? L("ตร.ม.", "m²") : metric === "sec" ? L("ชม.", "h") : L(s.unit, s.unit === "แผง" ? "panels" : s.unit === "ชุด" ? "sets" : "pcs"));
  const MON = lang === "en" ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] : ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const yy = (y) => String(lang === "en" ? y : y + 543).slice(2);
  const fmtD = (d) => { if (!d) return ""; const [y, m, dd] = d.split("-").map(Number); return dd ? `${dd}/${m}/${yy(y)}` : `${MON[m - 1]} ${yy(y)}`; };
  // ช่วงที่ทำได้สูงสุด: วันที่ · "สัปดาห์ <จันทร์>" · ชื่อเดือน
  const when = (kind, at) => (kind === "week" ? `${L("สัปดาห์", "week of")} ${fmtD(at)}` : fmtD(at));
  const cell = (st, kind, d = 0) => (st && st.n ? <><b>{nf(conv(st.avg), d)}</b><div className="small muted">{L("สูงสุด", "best")} {nf(conv(st.max), d)} · {when(kind, st.maxAt)}</div></> : <span className="muted">—</span>);
  const dp = metric === "qty" ? 0 : 1;

  async function doExport() {
    const { downloadSheets } = await import("./excelExport.js");
    const rows = stats.map((s) => { const m = s[metric];
      return { [L("แผนก", "Department")]: s.label, [L("หน่วย", "Unit")]: unitOf(s), [L("วันทำงาน", "Working days")]: s.days, [L("ข้อมูลตั้งแต่", "From")]: s.first, [L("ถึง", "To")]: s.last,
        [L("ต่อวัน เฉลี่ย", "Per day avg")]: conv(m.day.avg), [L("ต่อวัน สูงสุด", "Per day best")]: conv(m.day.max), [L("วันที่สูงสุด", "Best day")]: m.day.maxAt,
        [L("ต่อสัปดาห์ เฉลี่ย", "Per week avg")]: conv(m.week.avg), [L("ต่อสัปดาห์ สูงสุด", "Per week best")]: conv(m.week.max), [L("สัปดาห์ที่สูงสุด (จันทร์)", "Best week (Mon)")]: m.week.maxAt,
        [L("ต่อเดือน เฉลี่ย", "Per month avg")]: conv(m.month.avg), [L("ต่อเดือน สูงสุด", "Per month best")]: conv(m.month.max), [L("เดือนที่สูงสุด", "Best month")]: m.month.maxAt,
        [L("12 เดือนล่าสุด", "Last 12 months")]: conv(m.year.sum), [L("คาดการณ์ต่อปี", "Per year (est.)")]: conv(m.year.est) }; });
    const bRows = backlog.map((b) => ({ [L("แผนก", "Department")]: b.label, [L("หน่วย", "Unit")]: b.unit, [L("ปล่อยแล้ว", "Released")]: b.released, [L("ทำแล้ว", "Done")]: b.done, "%": b.pct,
      [L("งานค้าง", "Backlog")]: b.remaining, [L("ทำได้เฉลี่ย / วัน", "Avg / day")]: b.perDay || "", [L("เสร็จในอีก (วันทำงาน)", "Finish in (working days)")]: b.days ?? "", [L("สัปดาห์", "Weeks")]: b.weeks ?? "", [L("เดือน", "Months")]: b.months ?? "" }));
    await downloadSheets(`capacity-${metric}-${rg.toYmd}.xlsx`, [{ name: L("กำลังการผลิต", "Capacity"), rows }, ...(bRows.length ? [{ name: L("งานค้าง", "Backlog"), rows: bRows }] : [])]);
  }

  return (
    <div className="card" style={{ padding: 16 }} data-testid="capacity-view">
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 16px", alignItems: "baseline", justifyContent: "space-between" }}>
        <div>
          <h3 style={{ margin: 0 }}>{L("กำลังการผลิต", "Production capacity")}</h3>
          <div className="small muted">{L("จากการสแกน QR จริง · เฉลี่ยคิดเฉพาะวัน / สัปดาห์ / เดือนที่มีงาน · สูงสุด = ช่วงที่ทำได้มากที่สุด · ทุกแผนกในตารางเดียว (ใช้ช่วงข้อมูลด้านขวา ไม่ขึ้นกับช่วงเวลา / แผนกด้านบน · กรองโปรเจค / Release / Part ได้)", "From real QR scans · averages count only days / weeks / months with output · best = highest period · all departments in one table (uses the data range on the right, not the period / department above · project / release / part filters apply)")}</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <span className="small muted">{L("ข้อมูลย้อนหลัง", "Data range")}</span>
          {RANGES.map((r) => <span key={r.v} className={`chip ${months === r.v ? "active" : ""}`} onClick={() => setMonths(r.v)}>{L(r.th, r.en)}</span>)}
          <span className="small muted" style={{ marginLeft: 8 }}>{L("หน่วย", "Unit")}</span>
          {[["qty", L("ชิ้น / แผง", "pcs / panels")], ["kg", L("กก.", "kg")], ["m2", L("ตร.ม. (แผง)", "m² (panels)")], ["sec", L("ชั่วโมงทำงาน", "Work hours")]].map(([k, l]) => <span key={k} className={`chip ${metric === k ? "active" : ""}`} onClick={() => setMetric(k)}>{l}</span>)}
          <button type="button" className="btn btn-ghost btn-sm" onClick={doExport} disabled={!stats.length && !backlog.length} data-testid="capacity-export">Excel</button>
        </div>
      </div>
      {!res ? <div className="muted" style={{ padding: 16 }}>{L("กำลังโหลด…", "Loading…")}</div>
        : !res.ok ? <div className="muted" style={{ padding: 16 }}>{L("โหลดข้อมูลไม่ได้", "Could not load data")} ({res.reason})</div>
        : !stats.length ? <div className="muted" style={{ padding: 16 }}>{L("ยังไม่มีผลงานจากการสแกนในช่วงนี้", "No scanned output in this range yet")}</div>
        : (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data-table" data-testid="capacity-table">
            <thead>
              <tr>
                <th>{L("แผนก", "Department")}</th><th style={{ textAlign: "right" }}>{L("วันทำงาน", "Days")}</th>
                <th style={{ textAlign: "right" }}>{L("ต่อวัน", "Per day")}</th><th style={{ textAlign: "right" }}>{L("ต่อสัปดาห์", "Per week")}</th>
                <th style={{ textAlign: "right" }}>{L("ต่อเดือน", "Per month")}</th><th style={{ textAlign: "right" }}>{L("ต่อปี", "Per year")}</th>
              </tr>
            </thead>
            <tbody>{stats.filter((s) => metric !== "m2" || s.m2.day.n).map((s) => { const m = s[metric]; return (   // ตร.ม. = เฉพาะแผนกที่มีตารางเมตร (ประกอบแผง / แพ็ก)
              <tr key={s.key} data-testid={`cap-${s.key}`}>
                <td><b>{L(s.label, s.label === "ประกอบแผง" ? "Panel assembly" : s.label === "แพ็ก" ? "Packing" : s.label)}</b><div className="small muted">{unitOf(s)} · {fmtD(s.first)} – {fmtD(s.last)}</div></td>
                <td style={{ textAlign: "right" }}>{nf(s.days)}</td>
                <td style={{ textAlign: "right" }}>{cell(m.day, "day", dp)}</td>
                <td style={{ textAlign: "right" }}>{cell(m.week, "week", dp)}</td>
                <td style={{ textAlign: "right" }}>{cell(m.month, "month", dp)}</td>
                <td style={{ textAlign: "right" }}>{m.month.n ? <><b>{nf(conv(m.year.full ? m.year.sum : m.year.est), dp)}</b><div className="small muted">{m.year.full ? L("รวม 12 เดือนล่าสุด", "last 12 months") : L(`คาดการณ์ (มีข้อมูล ${m.year.months} เดือน · ทำได้จริง ${nf(conv(m.year.sum), dp)})`, `estimate (${m.year.months} month(s) of data · actual ${nf(conv(m.year.sum), dp)})`)}</div></> : <span className="muted">—</span>}</td>
              </tr>); })}</tbody>
          </table>
          <div className="small muted" style={{ marginTop: 8 }}>{metric === "m2"
            ? (area && !area.ok ? (area.reason === "missing" ? L("ตร.ม.: ยังไม่ได้รัน migration-capacity-backlog-2026-12-01.sql", "m²: migration not run yet") : L("ตร.ม.: โหลดไม่ได้", "m²: could not load")) : areaCover ? L(`ตร.ม. = กว้าง × สูง ของแผงจากแบบแผง (UNIT DIM) · แผงที่สแกนแล้วรู้ขนาด ${nf(areaCover.ns)} / ${nf(areaCover.n)} ชิ้น (${nf(areaCover.pct, 1)}%) — แผงที่แบบไม่มีขนาดไม่นับ`, `m² = panel width × height from the panel drawing (UNIT DIM) · scanned panels with a size: ${nf(areaCover.ns)} / ${nf(areaCover.n)} (${nf(areaCover.pct, 1)}%)`) : L("ตร.ม. = กว้าง × สูง ของแผงจากแบบแผง · ยังไม่มีแผงที่สแกนในช่วงนี้", "m² = panel width × height from the panel drawing · no scanned panels in this range"))
            : L("งานที่ไม่ได้สแกนจะไม่ถูกนับ", "Unscanned work is not counted")}</div>
        </div>
      )}
      <div style={{ marginTop: 22 }} data-testid="weekly-plan">
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 16px", alignItems: "baseline", justifyContent: "space-between" }}>
          <div>
            <h3 style={{ margin: 0 }}>{L("แผน vs ทำได้จริง รายสัปดาห์", "Weekly plan vs actual")}</h3>
            <div className="small muted">{L("ทำได้จริง = ผลงานสแกนของทั้งโรงงานในสัปดาห์นั้น (จันทร์–อาทิตย์) · เป้าที่ไม่ได้ตั้งรายสัปดาห์ = ใช้ค่าเริ่มต้น · หน่วยตามแผนก (ชิ้น / ชุด / แผง)", "Actual = whole-factory scanned output in that week (Mon–Sun) · weeks without their own target use the default · unit per department")}</div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            {planKeys.map((k) => <span key={k} className={`chip ${pk === k ? "active" : ""}`} onClick={() => setPk(k)}>{L(labelOfKey(k).label, labelOfKey(k).label === "ประกอบแผง" ? "Panel assembly" : labelOfKey(k).label === "แพ็ก" ? "Packing" : labelOfKey(k).label)}</span>)}
          </div>
        </div>
        {!plan ? <div className="muted" style={{ padding: 12 }}>{L("กำลังโหลด…", "Loading…")}</div> : (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", margin: "10px 0" }}>
              <label className="small">{L("เป้าต่อสัปดาห์ (ค่าเริ่มต้น)", "Weekly target (default)")} <input className="input" type="number" min="0" style={{ width: 110, display: "inline-block", marginLeft: 6 }} disabled={!canEditPlan} value={(plan.def || {})[pk] ?? ""} onChange={(e) => setPlanVal("def", e.target.value)} data-testid="plan-def" /> <span className="muted">{L(labelOfKey(pk).unit, "")}</span></label>
              {canEditPlan ? <button type="button" className="btn btn-accent btn-sm" disabled={!planDirty || planBusy} onClick={savePlan} data-testid="plan-save">{planBusy ? L("กำลังบันทึก…", "Saving…") : L("บันทึกแผน", "Save plan")}</button> : <span className="small muted">{L("ดูอย่างเดียว (แก้แผนได้: ออฟฟิศ / หัวหน้า / แอดมิน)", "View only")}</span>}
              {planDirty ? <span className="small" style={{ color: "var(--warn, #b45309)" }}>{L("ยังไม่บันทึก", "Not saved")}</span> : null}
              {planErr ? <span className="small" style={{ color: "var(--danger-hi, #b91c1c)" }}>{planErr}</span> : null}
            </div>
            <div className="table-wrap">
              <table className="data-table" data-testid="plan-table">
                <thead><tr><th>{L("สัปดาห์", "Week")}</th><th style={{ textAlign: "right" }}>{L("แผน", "Plan")}</th><th style={{ textAlign: "right" }}>{L("ทำได้จริง", "Actual")}</th><th style={{ minWidth: 160 }}>%</th><th style={{ textAlign: "right" }}>{L("ส่วนต่าง", "Diff")}</th></tr></thead>
                <tbody>{wRows.map((r) => (
                  <tr key={r.week} style={r.current ? { background: "var(--accent-bg, rgba(59,130,246,.07))" } : undefined}>
                    <td style={{ whiteSpace: "nowrap" }}><b>WK.{String(isoWk(r.week)).padStart(2, "0")}</b> <span className="small muted">{fmtD(r.week)}{r.current ? ` · ${L("สัปดาห์นี้", "this week")}` : r.future ? ` · ${L("ล่วงหน้า", "ahead")}` : ""}</span></td>
                    <td style={{ textAlign: "right" }}><input className="input" type="number" min="0" style={{ width: 96, textAlign: "right", fontWeight: r.own ? 700 : 400 }} disabled={!canEditPlan} placeholder={(plan.def || {})[pk] != null ? String(plan.def[pk]) : "—"} value={r.own ? r.plan : ""} onChange={(e) => setPlanVal(r.week, e.target.value)} aria-label={`${L("แผน", "Plan")} ${r.week}`} /></td>
                    <td style={{ textAlign: "right" }}>{r.actual == null ? <span className="muted">—</span> : <b>{nf(r.actual)}</b>}</td>
                    <td>{r.pct == null ? <span className="muted">—</span> : <div style={{ display: "flex", alignItems: "center", gap: 6 }}><div style={{ flex: 1, height: 8, background: "var(--line, #e5e7eb)", borderRadius: 4, overflow: "hidden" }}><div style={{ width: `${Math.min(100, r.pct)}%`, height: "100%", background: r.pct >= 100 ? "var(--ok, #16a34a)" : r.pct >= 80 ? "var(--warn, #d97706)" : "var(--danger-hi, #dc2626)" }} /></div><span className="small">{nf(r.pct, 1)}%</span></div>}</td>
                    <td style={{ textAlign: "right", color: r.diff != null && r.diff < 0 ? "var(--danger-hi, #dc2626)" : undefined }}>{r.diff == null ? <span className="muted">—</span> : (r.diff > 0 ? "+" : "") + nf(r.diff)}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <div style={{ marginTop: 22 }} data-testid="backlog-view">
        <h3 style={{ margin: 0 }}>{L("งานค้าง เทียบกำลังการผลิต", "Backlog vs capacity")}</h3>
        <div className="small muted">{L("งานค้าง = ปล่อยแล้ว (ยังไม่ถูกยกเลิก) − สแกนทำแล้ว · เสร็จในอีก = งานค้าง ÷ ที่ทำได้เฉลี่ย (ตารางด้านบน) · ไม่นับกระจก / อุปกรณ์", "Backlog = released (not cancelled) − scanned as done · finish in = backlog ÷ average output (table above) · glass / accessories not counted")}</div>
        {!bl ? <div className="muted" style={{ padding: 12 }}>{L("กำลังโหลด…", "Loading…")}</div>
          : !bl.ok ? <div className="muted" style={{ padding: 12 }}>{bl.reason === "missing" ? L("ยังไม่ได้รัน migration-capacity-backlog-2026-12-01.sql", "migration-capacity-backlog-2026-12-01.sql has not been run") : `${L("โหลดข้อมูลไม่ได้", "Could not load data")} (${bl.reason})`}</div>
          : !backlog.length ? <div className="muted" style={{ padding: 12 }}>{L("ไม่มีงานที่ปล่อยแล้ว", "Nothing released")}</div>
          : (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="data-table" data-testid="backlog-table">
              <thead><tr>
                <th>{L("แผนก", "Department")}</th><th style={{ textAlign: "right" }}>{L("ปล่อยแล้ว", "Released")}</th><th style={{ textAlign: "right" }}>{L("ทำแล้ว", "Done")}</th>
                <th style={{ textAlign: "right" }}>{L("งานค้าง", "Backlog")}</th><th style={{ textAlign: "right" }}>{L("ทำได้เฉลี่ย / วัน", "Avg / day")}</th><th style={{ textAlign: "right" }}>{L("เสร็จในอีก", "Finish in")}</th>
              </tr></thead>
              <tbody>{backlog.map((b) => (
                <tr key={b.key} data-testid={`bl-${b.key}`}>
                  <td><b>{L(b.label, b.label === "ประกอบแผง" ? "Panel assembly" : b.label === "แพ็ก" ? "Packing" : b.label)}</b><div className="small muted">{L(b.unit, b.unit === "แผง" ? "panels" : b.unit === "ชุด" ? "sets" : "pcs")}</div></td>
                  <td style={{ textAlign: "right" }}>{nf(b.released)}</td>
                  <td style={{ textAlign: "right" }}>{nf(b.done)}<div className="small muted">{nf(b.pct, 1)}%</div></td>
                  <td style={{ textAlign: "right" }}><b>{nf(b.remaining)}</b></td>
                  <td style={{ textAlign: "right" }}>{b.perDay ? nf(b.perDay, 1) : <span className="muted">—</span>}</td>
                  <td style={{ textAlign: "right" }}>{!b.remaining ? <span className="muted">{L("เสร็จแล้ว", "Done")}</span> : b.days == null ? <span className="muted">{L("ยังไม่มีข้อมูลสแกน", "No scan data yet")}</span>
                    : <><b>{L(`~${nf(b.days)} วันทำงาน`, `~${nf(b.days)} working days`)}</b><div className="small muted">{[b.weeks > 0 && L(`${nf(b.weeks, 1)} สัปดาห์`, `${nf(b.weeks, 1)} weeks`), b.months > 0 && L(`${nf(b.months, 1)} เดือน`, `${nf(b.months, 1)} months`)].filter(Boolean).join(" · ")}</div></>}</td>
                </tr>))}</tbody>
            </table>
            <div className="small muted" style={{ marginTop: 8 }}>{L("ทำได้เฉลี่ย = กำลังการผลิตทั้งโรงงาน (ทุกโปรเจค) ในช่วงข้อมูลที่เลือก · งานค้างตามตัวกรองโปรเจค / Release / Part · งานที่ทำแล้วแต่ไม่ได้สแกนยังนับเป็นงานค้าง", "Avg = whole-factory capacity (all projects) in the selected data range · backlog follows the project / release / part filter · work done but not scanned still counts as backlog")}</div>
          </div>
        )}
      </div>
    </div>
  );
}
