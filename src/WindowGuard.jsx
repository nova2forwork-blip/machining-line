// ★ 2026-12-09 ผู้ใช้: "เพิ่มการป้องกัน" → 2026-12-10 "ทำข้อ 1 เลย" (ใส่ให้หน้าต่างใหญ่อื่นด้วย)
// ตัวกันพังของหน้าต่างใหญ่ (Modify · ตัวปล่อยล็อต · Wizard · นำเข้า …):
//   โค้ดในหน้าต่างขัดข้อง → ขังไว้ในหน้าต่างนั้น: บอกข้อความ error + ปุ่มปิด · หน้าด้านหลังยังใช้ต่อได้
//   เดิมทั้งหน้าขึ้นการ์ด "เกิดข้อผิดพลาดในการแสดงผล" ต้องโหลดใหม่ (งานที่กรอกค้างในหน้าอื่นหายด้วย)
// ใช้: <WindowGuard name="หน้าต่าง Modify" onClose={ปิด}> <หน้าต่าง …/> </WindowGuard>
//   name = ชื่อหน้าต่างภาษาไทย (i18n-dom แปลเป็น EN ให้ตามคำในพจนานุกรม)
import { Component } from "react";

export default class WindowGuard extends Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error(`${this.props.name || "window"} crashed:`, err, info?.componentStack); }
  render() {
    if (!this.state.err) return this.props.children;
    const name = this.props.name || "หน้าต่างนี้";
    return (
      <div className="modal-backdrop" role="alertdialog" data-testid="window-crash" style={{ zIndex: 1000 }}>
        <div className="modal" style={{ maxWidth: 520, borderColor: "var(--bad-line)" }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: "var(--bad-fg)", marginBottom: 6 }}><span>{name}</span> <span>ขัดข้อง</span></div>
          <div style={{ fontSize: 13.5, color: "var(--muted)", lineHeight: 1.7, marginBottom: 12 }}>ที่บันทึกไปแล้วยังอยู่ · ที่ยังไม่ได้กดบันทึกในหน้าต่างนี้จะหายไป — ปิดแล้วเปิดใหม่ได้ · ถ้าเกิดซ้ำ ให้แคปข้อความด้านล่างส่งผู้ดูแลระบบ</div>
          <pre style={{ fontSize: 12, color: "var(--bad-fg)", background: "var(--bad-bg)", border: "1px solid var(--bad-line)", borderRadius: 8, padding: "8px 10px", whiteSpace: "pre-wrap", wordBreak: "break-word", margin: "0 0 14px" }}>{String(this.state.err?.message || this.state.err)}</pre>
          <button className="btn" style={{ minHeight: 40 }} onClick={() => { this.setState({ err: null }); this.props.onClose && this.props.onClose(); }}>ปิดหน้าต่างนี้</button>
        </div>
      </div>
    );
  }
}
