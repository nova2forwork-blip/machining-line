// รองรับเซลล์ที่ Excel ครอบด้วย "..." (มีขึ้นบรรทัด/แท็บ/" ข้างใน) เช่นหัว "Sum⏎Quantity"
// split ด้วย \n ตรงๆ จะหาคอลัมน์ Sum ไม่เจอ แล้วอ่านเป็นรายชื่อแผงเปล่าไม่มี BOM
export function tsvToRows(text) {
  const src = String(text || "").replace(/\r\n?/g, "\n");
  const rows = []; let row = []; let cell = ""; let i = 0; let atStart = true;
  while (i < src.length) {
    const ch = src[i];
    if (atStart && ch === '"') {
      // เซลล์แบบมีเครื่องหมายคำพูด: อ่านจนเจอ " ปิด ("" = " หนึ่งตัว)
      let j = i + 1; let val = ""; let closed = false;
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') { val += '"'; j += 2; continue; }
          closed = true; j++; break;
        }
        val += src[j]; j++;
      }
      // ปิด " แล้วต้องตามด้วยแท็บ/ขึ้นบรรทัด/จบ ไม่งั้นเป็น " กลางข้อความ · Excel ใส่แท็บในเซลล์ไม่ได้
      // ช่วงในคำพูดมีแท็บ = " ไม่มีคู่ (เช่น 6") อ่านธรรมดา กันกลืนหลายแถว/คอลัมน์
      if (closed && !val.includes("\t") && (j >= src.length || src[j] === "\t" || src[j] === "\n")) { cell = val; i = j; atStart = false; continue; }
    }
    if (ch === "\t") { row.push(cell); cell = ""; atStart = true; i++; continue; }
    if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; atStart = true; i++; continue; }
    cell += ch; atStart = false; i++;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

