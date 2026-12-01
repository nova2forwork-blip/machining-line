// ══════════════════════════════════════════════════════════════════════════
// ★ 2026-12-01 ผู้ใช้: "ทำข้อ 1 ก่อน" — หน้า "กำลังการผลิต" ในรายงาน
//   ต่อแผนก (ตัด · พับ · ขั้นเครื่องจักรอื่น · ซับ · ประกอบแผง · แพ็ก) ทำได้ต่อวัน / สัปดาห์ / เดือน / ปี
//   จากการสแกน QR จริง (report_summary_t รายวัน แยกขั้นตอน) · คำนวณที่ capacity.js
// ══════════════════════════════════════════════════════════════════════════
import { useEffect, useMemo, useState } from "react";
import { reportSummary, capacityBacklog, capacityArea } from "./supabase.js";
import { useLang } from "./i18n-dom.js";
import { capacityStats, backlogRows, capKeyInDept, mergeCapRows } from "./capacity.js";

const RANGES = [{ v: 3, th: "3 เดือน", en: "3 months" }, { v: 6, th: "6 เดือน", en: "6 months" }, { v: 12, th: "12 เดือน", en: "12 months" }];
const pad = (n) => String(n).padStart(2, "0");
// วันที่ไทย (UTC+7) → ช่วงย้อนหลัง N เดือน ถึงตอนนี้
function rangeOf(months) {
  const b = new Date(Date.now() + 7 * 3600e3);
  const to = `${b.getUTCFullYear()}-${pad(b.getUTCMonth() + 1)}-${pad(b.getUTCDate())}`;
  const s = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() - months, b.getUTCDate() + 1));
  return { from: new Date(s.getTime() - 7 * 3600e3).toISOString(), to: new Date().toISOString(), toYmd: to };
}

export default function CapacityView({ filters, operations, dept = null }) {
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
  // แพ็ก = จำนวนแผงที่ใส่บั้ง (จาก capacity_area) ไม่ใช่จำนวนบั้ง
  const stats = useMemo(() => (res && res.ok && area ? capacityStats(mergeCapRows(res.rows, area.ok ? area.rows : null, operations), operations || [], { to: rg.toYmd }) : []), [res, area, operations, rg.toYmd]);
  // แผงที่สแกนแล้วรู้ขนาด (จากแบบ) กี่ % — ต่ำ = ตร.ม. ต่ำกว่าจริง
  const areaCover = useMemo(() => { if (!area || !area.ok) return null; let n = 0, ns = 0; for (const r of area.rows) { n += Number(r.n) || 0; ns += Number(r.n_sized) || 0; } return n ? { n, ns, pct: Math.round((ns / n) * 1000) / 10 } : null; }, [area]);
  // ★ 2026-12-01 ข้อ 2: งานค้าง (ปล่อยแล้ว − ทำแล้ว) ÷ กำลังการผลิตเฉลี่ย = เสร็จในอีกกี่วัน
  const [bl, setBl] = useState(null);
  useEffect(() => { let alive = true; setBl(null); capacityBacklog({ ...(filters || {}), dept: null }).then((x) => { if (alive) setBl(x); }); return () => { alive = false; }; }, [fkey]);   // eslint-disable-line react-hooks/exhaustive-deps
  // อัตราที่ใช้คิด "เสร็จในอีก" = กำลังการผลิตทั้งโรงงาน (ไม่กรองโปรเจค / Release / Part) — กรองแล้วจะเหลือแค่ผลงานของโปรเจคนั้น คิดวันไม่ได้
  const filtered = Object.values(filters || {}).some((v) => v != null && v !== "");
  const [resAll, setResAll] = useState(null); const [areaAll, setAreaAll] = useState(null);
  useEffect(() => {
    if (!filtered) { setResAll(null); setAreaAll(null); return undefined; }
    let alive = true; const r = rangeOf(months);
    reportSummary({ from: r.from, to: r.to, bucket: "day", group: "operation", filters: {} }).then((x) => { if (alive) setResAll(x); });
    capacityArea({ from: r.from, to: r.to, filters: {} }).then((x) => { if (alive) setAreaAll(x); });
    return () => { alive = false; };
  }, [months, filtered]);   // eslint-disable-line react-hooks/exhaustive-deps
  const statsAll = useMemo(() => (filtered ? (resAll && resAll.ok && areaAll ? capacityStats(mergeCapRows(resAll.rows, areaAll.ok ? areaAll.rows : null, operations), operations || [], { to: rg.toYmd }) : []) : stats), [filtered, resAll, areaAll, stats, operations, rg.toYmd]);
  const backlogAll = useMemo(() => (bl && bl.ok ? backlogRows(statsAll, bl.rows).filter((b) => b.released > 0) : []), [bl, statsAll]);
  // ★ 2026-12-01 แสดงเฉพาะแผนกตามแท็บด้านบน (คำนวณจากทุกแผนกเหมือนเดิม — อัตราทั้งโรงงานไม่เปลี่ยน)
  const shown = useMemo(() => stats.filter((s) => capKeyInDept(s.key, dept)), [stats, dept]);
  const backlog = useMemo(() => backlogAll.filter((b) => capKeyInDept(b.key, dept)), [backlogAll, dept]);
  const hasM2 = !dept || dept === "all" || dept === "panel" || dept === "packing";   // ตร.ม. มีเฉพาะประกอบแผง / แพ็ก
  useEffect(() => { if (!hasM2 && metric === "m2") setMetric("qty"); }, [hasM2, metric]);


  const nf = (v, d = 0) => (v == null || v === "" ? "—" : Number(v).toLocaleString(lang === "en" ? "en-US" : "th-TH", { maximumFractionDigits: d }));
  const conv = (v) => (metric === "sec" ? v / 3600 : v);
  const unitOf = (s) => (metric === "kg" ? L("กก.", "kg") : metric === "m2" ? L("ตร.ม.", "m²") : metric === "sec" ? L("ชม.", "h") : L(s.unit, s.unit === "แผง" ? "panels" : s.unit === "ชุด" ? "sets" : "pcs"));
  const MON = lang === "en" ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] : ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const yy = (y) => String(lang === "en" ? y : y + 543).slice(2);
  const fmtD = (d) => { if (!d) return ""; const [y, m, dd] = d.split("-").map(Number); return dd ? `${dd}/${m}/${yy(y)}` : `${MON[m - 1]} ${yy(y)}`; };
  // ช่วงที่ทำได้สูงสุด: วันที่ · "สัปดาห์ <จันทร์>" · ชื่อเดือน
  const when = (kind, at) => (kind === "week" ? `${L("สัปดาห์", "week of")} ${fmtD(at)}` : fmtD(at));
  // ★ 2026-12-01 ผู้ใช้: "ตัวหนังสือมันดูเยอะ" → ในตารางเหลือแค่ตัวเลข · รายละเอียด (วันที่ทำได้สูงสุด ฯลฯ) ชี้ค้างดู (title)
  const cell = (st, kind, d = 0) => (st && st.n ? <span title={`${L("สูงสุด", "best")} ${nf(conv(st.max), d)} · ${when(kind, st.maxAt)}`}><b>{nf(conv(st.avg), d)}</b><div className="small muted">{L("สูงสุด", "best")} {nf(conv(st.max), d)}</div></span> : <span className="muted">—</span>);
  const Info = ({ text }) => <span className="muted" title={text} aria-label={text} style={{ cursor: "help", fontSize: 13, marginLeft: 6, fontWeight: 400 }}>ⓘ</span>;
  // เสร็จในอีก: หน่วยเดียวที่อ่านง่าย (วัน → สัปดาห์ → เดือน → ปี)
  const eta = (b) => (b.days <= 20 ? L(`~${nf(b.days)} วัน`, `~${nf(b.days)} days`) : b.months < 3 ? L(`~${nf(b.weeks, 1)} สัปดาห์`, `~${nf(b.weeks, 1)} weeks`) : b.months < 24 ? L(`~${nf(b.months, 1)} เดือน`, `~${nf(b.months, 1)} months`) : L(`~${nf(b.months / 12, 1)} ปี`, `~${nf(b.months / 12, 1)} years`));
  const unitL = (u) => L(u, u === "แผง" ? "panels" : u === "ชุด" ? "sets" : "pcs");
  const dp = metric === "qty" ? 0 : 1;

  async function doExport() {
    const { downloadSheets } = await import("./excelExport.js");
    const rows = shown.map((s) => { const m = s[metric];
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
          <h3 style={{ margin: 0 }}>{L("กำลังการผลิต", "Production capacity")}<Info text={L("จากการสแกน QR จริง (งานที่ไม่ได้สแกนไม่นับ) · เฉลี่ยคิดเฉพาะวัน / สัปดาห์ / เดือนที่มีงาน · สูงสุด = ช่วงที่ทำได้มากที่สุด (ชี้ที่ตัวเลขเพื่อดูวันที่) · ใช้ช่วงข้อมูลด้านขวา ไม่ขึ้นกับช่วงเวลาด้านบน · กรองโปรเจค / Release / Part ได้", "From real QR scans (unscanned work not counted) · averages count only days / weeks / months with output · best = highest period (hover a number for the date) · uses the data range on the right, not the period above · project / release / part filters apply")} /></h3>
          <div className="small muted">{L("เฉลี่ยจากการสแกน QR", "Average from QR scans")}</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <span className="small muted">{L("ข้อมูลย้อนหลัง", "Data range")}</span>
          {RANGES.map((r) => <span key={r.v} className={`chip ${months === r.v ? "active" : ""}`} onClick={() => setMonths(r.v)}>{L(r.th, r.en)}</span>)}
          <span className="small muted" style={{ marginLeft: 8 }}>{L("หน่วย", "Unit")}</span>
          {[["qty", L("ชิ้น / แผง", "pcs / panels")], ["kg", L("กก.", "kg")], ...(hasM2 ? [["m2", L("ตร.ม. (แผง)", "m² (panels)")]] : []), ["sec", L("ชั่วโมงทำงาน", "Work hours")]].map(([k, l]) => <span key={k} className={`chip ${metric === k ? "active" : ""}`} onClick={() => setMetric(k)}>{l}</span>)}
          <button type="button" className="btn btn-ghost btn-sm" onClick={doExport} disabled={!shown.length && !backlog.length} data-testid="capacity-export">Excel</button>
        </div>
      </div>
      {!res ? <div className="muted" style={{ padding: 16 }}>{L("กำลังโหลด…", "Loading…")}</div>
        : !res.ok ? <div className="muted" style={{ padding: 16 }}>{L("โหลดข้อมูลไม่ได้", "Could not load data")} ({res.reason})</div>
        : !shown.length ? <div className="muted" style={{ padding: 16 }}>{L("ยังไม่มีผลงานจากการสแกนในช่วงนี้", "No scanned output in this range yet")}</div>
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
            <tbody>{shown.filter((s) => metric !== "m2" || s.m2.day.n).map((s) => { const m = s[metric]; return (   // ตร.ม. = เฉพาะแผนกที่มีตารางเมตร (ประกอบแผง / แพ็ก)
              <tr key={s.key} data-testid={`cap-${s.key}`}>
                <td title={`${fmtD(s.first)} – ${fmtD(s.last)}`}><b>{L(s.label, s.label === "ประกอบแผง" ? "Panel assembly" : s.label === "แพ็ก" ? "Packing" : s.label)}</b> <span className="small muted">{unitOf(s)}</span></td>
                <td style={{ textAlign: "right" }}>{nf(s.days)}</td>
                <td style={{ textAlign: "right" }}>{cell(m.day, "day", dp)}</td>
                <td style={{ textAlign: "right" }}>{cell(m.week, "week", dp)}</td>
                <td style={{ textAlign: "right" }}>{cell(m.month, "month", dp)}</td>
                <td style={{ textAlign: "right" }}>{m.month.n ? <span title={m.year.full ? L("รวม 12 เดือนล่าสุด", "last 12 months") : L(`คาดการณ์ = เฉลี่ยต่อเดือน × 12 (มีข้อมูล ${m.year.months} เดือน · ทำได้จริง ${nf(conv(m.year.sum), dp)})`, `estimate = monthly avg × 12 (${m.year.months} month(s) of data · actual ${nf(conv(m.year.sum), dp)})`)}><b>{nf(conv(m.year.full ? m.year.sum : m.year.est), dp)}</b>{m.year.full ? null : <div className="small muted">{L("คาดการณ์", "estimate")}</div>}</span> : <span className="muted">—</span>}</td>
              </tr>); })}</tbody>
          </table>
          {metric === "m2" ? <div className="small muted" style={{ marginTop: 8 }} title={L("ตร.ม. = กว้าง × สูง ของแผงจากแบบแผง (UNIT DIM) · แผงที่แบบไม่มีขนาดไม่นับ", "m² = panel width × height from the panel drawing (UNIT DIM) · panels without a size are not counted")}>
            {area && !area.ok ? (area.reason === "missing" ? L("ตร.ม.: ยังไม่ได้รัน migration-capacity-backlog-2026-12-01.sql", "m²: migration not run yet") : L("ตร.ม.: โหลดไม่ได้", "m²: could not load")) : areaCover ? L(`รู้ขนาดแผง ${nf(areaCover.pct, 1)}% ของแผงที่สแกน`, `panel size known for ${nf(areaCover.pct, 1)}% of scanned panels`) : L("ยังไม่มีแผงที่สแกนในช่วงนี้", "no scanned panels in this range")}</div> : null}
        </div>
      )}
      <div style={{ marginTop: 22 }} data-testid="backlog-view">
        <h3 style={{ margin: 0 }}>{L("งานค้าง", "Backlog")}<Info text={L("งานค้าง = ปล่อยแล้ว (ยังไม่ถูกยกเลิก) − สแกนทำแล้ว · เสร็จในอีก = งานค้าง ÷ ทำได้เฉลี่ยต่อวัน (กำลังการผลิตทั้งโรงงาน ทุกโปรเจค) · งานค้างตามตัวกรองโปรเจค / Release / Part · งานที่ทำแล้วแต่ไม่ได้สแกนยังนับเป็นงานค้าง · ไม่นับกระจก / อุปกรณ์", "Backlog = released (not cancelled) − scanned as done · finish in = backlog ÷ average per day (whole factory, all projects) · backlog follows the project / release / part filter · work done but not scanned still counts · glass / accessories not counted")} /></h3>
        {!bl ? <div className="muted" style={{ padding: 12 }}>{L("กำลังโหลด…", "Loading…")}</div>
          : !bl.ok ? <div className="muted" style={{ padding: 12 }}>{bl.reason === "missing" ? L("ยังไม่ได้รัน migration-capacity-backlog-2026-12-01.sql", "migration-capacity-backlog-2026-12-01.sql has not been run") : `${L("โหลดข้อมูลไม่ได้", "Could not load data")} (${bl.reason})`}</div>
          : !backlog.length ? <div className="muted" style={{ padding: 12 }}>{L("ไม่มีงานที่ปล่อยแล้ว", "Nothing released")}</div>
          : (
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="data-table" data-testid="backlog-table">
              <thead><tr>
                <th>{L("แผนก", "Department")}</th><th style={{ textAlign: "right" }}>{L("ปล่อยแล้ว", "Released")}</th><th style={{ textAlign: "right" }}>{L("ทำแล้ว", "Done")}</th>
                <th style={{ textAlign: "right" }}>{L("งานค้าง", "Backlog")}</th><th style={{ textAlign: "right" }}>{L("เฉลี่ย / วัน", "Avg / day")}</th><th style={{ textAlign: "right" }}>{L("เสร็จในอีก", "Finish in")}</th>
              </tr></thead>
              <tbody>{backlog.map((b) => (
                <tr key={b.key} data-testid={`bl-${b.key}`}>
                  <td><b>{L(b.label, b.label === "ประกอบแผง" ? "Panel assembly" : b.label === "แพ็ก" ? "Packing" : b.label)}</b> <span className="small muted">{unitL(b.unit)}</span></td>
                  <td style={{ textAlign: "right" }}>{nf(b.released)}</td>
                  <td style={{ textAlign: "right" }}>{nf(b.done)} <span className="small muted">({nf(b.pct, 1)}%)</span></td>
                  <td style={{ textAlign: "right" }}><b>{nf(b.remaining)}</b></td>
                  <td style={{ textAlign: "right" }}>{b.perDay ? nf(b.perDay, 1) : <span className="muted">—</span>}</td>
                  <td style={{ textAlign: "right" }}>{!b.remaining ? <span className="muted">{L("เสร็จแล้ว", "Done")}</span> : b.days == null ? <span className="muted">{L("ยังไม่มีข้อมูลสแกน", "No scan data yet")}</span>
                    : <b title={L(`${nf(b.days)} วันทำงาน · ${nf(b.weeks, 1)} สัปดาห์ · ${nf(b.months, 1)} เดือน`, `${nf(b.days)} working days · ${nf(b.weeks, 1)} weeks · ${nf(b.months, 1)} months`)}>{eta(b)}</b>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
