// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-12-01 ผู้ใช้: "ทำข้อ 1 ก่อน" — หน้า "กำลังการผลิต" ในรายงาน
//   ต่อแผนก (ตัด · พับ · ขั้นเครื่องจักรอื่น · ซับ · ประกอบแผง · แพ็ก) ทำได้ต่อวัน / สัปดาห์ / เดือน / ปี
//   จากการสแกน QR จริง (report_summary_t รายวัน แยกขั้นตอน) · คำนวณที่ capacity.js
// ══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { reportSummary } from "./supabase.js";
import { useLang } from "./i18n-dom.js";
import { capacityStats } from "./capacity.js";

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
  const fkey = JSON.stringify(filters || {});
  const [rg, setRg] = useState(() => rangeOf(months));
  useEffect(() => {
    let alive = true; setRes(null);
    try { localStorage.setItem("mls.cap.months", String(months)); } catch { /* ignore */ }
    const r = rangeOf(months); setRg(r);
    reportSummary({ from: r.from, to: r.to, bucket: "day", group: "operation", filters: { ...(filters || {}), dept: null } }).then((x) => { if (alive) setRes(x); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [months, fkey]);
  const stats = useMemo(() => (res && res.ok ? capacityStats(res.rows, operations || [], { to: rg.toYmd }) : []), [res, operations, rg.toYmd]);

  const nf = (v, d = 0) => (v == null || v === "" ? "—" : Number(v).toLocaleString(lang === "en" ? "en-US" : "th-TH", { maximumFractionDigits: d }));
  const conv = (v) => (metric === "sec" ? v / 3600 : v);
  const unitOf = (s) => (metric === "kg" ? L("กก.", "kg") : metric === "sec" ? L("ชม.", "h") : L(s.unit, s.unit === "แผง" ? "panels" : s.unit === "ชุด" ? "sets" : "pcs"));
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
    await downloadSheets(`capacity-${metric}-${rg.toYmd}.xlsx`, [{ name: L("กำลังการผลิต", "Capacity"), rows }]);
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
          {[["qty", L("ชิ้น / แผง", "pcs / panels")], ["kg", L("กก.", "kg")], ["sec", L("ชั่วโมงทำงาน", "Work hours")]].map(([k, l]) => <span key={k} className={`chip ${metric === k ? "active" : ""}`} onClick={() => setMetric(k)}>{l}</span>)}
          <button type="button" className="btn btn-ghost btn-sm" onClick={doExport} disabled={!stats.length} data-testid="capacity-export">Excel</button>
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
            <tbody>{stats.map((s) => { const m = s[metric]; return (
              <tr key={s.key} data-testid={`cap-${s.key}`}>
                <td><b>{L(s.label, s.label === "ประกอบแผง" ? "Panel assembly" : s.label === "แพ็ก" ? "Packing" : s.label)}</b><div className="small muted">{unitOf(s)} · {fmtD(s.first)} – {fmtD(s.last)}</div></td>
                <td style={{ textAlign: "right" }}>{nf(s.days)}</td>
                <td style={{ textAlign: "right" }}>{cell(m.day, "day", dp)}</td>
                <td style={{ textAlign: "right" }}>{cell(m.week, "week", dp)}</td>
                <td style={{ textAlign: "right" }}>{cell(m.month, "month", dp)}</td>
                <td style={{ textAlign: "right" }}>{m.month.n ? <><b>{nf(conv(m.year.full ? m.year.sum : m.year.est), dp)}</b><div className="small muted">{m.year.full ? L("รวม 12 เดือนล่าสุด", "last 12 months") : L(`คาดการณ์ (มีข้อมูล ${m.year.months} เดือน · ทำได้จริง ${nf(conv(m.year.sum), dp)})`, `estimate (${m.year.months} month(s) of data · actual ${nf(conv(m.year.sum), dp)})`)}</div></> : <span className="muted">—</span>}</td>
              </tr>); })}</tbody>
          </table>
          <div className="small muted" style={{ marginTop: 8 }}>{L("ประกอบแผง: ตารางเมตรยังไม่มี (ต้องมีขนาดแผงแต่ละแบบก่อน) · งานที่ไม่ได้สแกนจะไม่ถูกนับ", "Panel assembly: m² not yet available (needs each panel's size) · unscanned work is not counted")}</div>
        </div>
      )}
    </div>
  );
}
