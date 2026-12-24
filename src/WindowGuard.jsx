// ขัง error ของหน้าต่างใหญ่ไว้ในหน้าต่าง (มีปุ่มปิด) หน้าหลังใช้ต่อได้ ไม่ต้องโหลดใหม่จนงานค้างหาย
// <WindowGuard name onClose> · name = ชื่อหน้าต่างภาษาไทย (i18n-dom แปลเป็น EN ตามพจนานุกรม)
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
