// ★ 2026-12-09 ผู้ใช้: "เพิ่มการป้องกัน" (หลังหน้าต่าง Modify พังเพราะ sameRev ถูกใช้ก่อนบรรทัดที่ประกาศ)
// กฎ eslint ในโปรเจกต์: ใช้ตัวแปร const / let / class ก่อนบรรทัดที่ประกาศ ในจุดที่ "ทำงานทันที"
//   = ในตัวฟังก์ชันเดียวกัน · หรือใน callback ที่ถูกเรียกทันที (.filter / .map / .some … · useMemo · useState(() => …) · IIFE)
//   build ไม่ฟ้อง · หน้าเปิดได้ปกติ · พังตอนโค้ดส่วนนั้นทำงานครั้งแรก ("Cannot access 'x' before initialization")
// ไม่นับ callback ที่เรียกทีหลัง (onClick · useEffect · setTimeout · ฟังก์ชันที่ประกาศไว้เฉย ๆ) — ตอนนั้นตัวแปรประกาศแล้ว
const SYNC_METHODS = new Set(["filter", "map", "some", "every", "find", "findIndex", "findLast", "findLastIndex", "forEach", "reduce", "reduceRight", "flatMap", "sort", "toSorted"]);
const SYNC_CALLS = new Set(["useMemo", "useState", "useReducer"]);

function runsNow(fn) {
  const p = fn.parent;
  if (!p || p.type !== "CallExpression") return false;
  if (p.callee === fn) return true;   // IIFE
  if (!p.arguments.includes(fn)) return false;
  const c = p.callee;
  if (c.type === "Identifier") return SYNC_CALLS.has(c.name);
  if (c.type === "MemberExpression" && !c.computed && c.property.type === "Identifier") return SYNC_METHODS.has(c.property.name) || (c.object.type === "Identifier" && c.object.name === "React" && SYNC_CALLS.has(c.property.name));
  return false;
}

export default {
  rules: {
    "no-tdz": {
      meta: { type: "problem", docs: { description: "ตัวแปรถูกใช้ก่อนบรรทัดที่ประกาศ ในจุดที่ทำงานทันที" }, schema: [] },
      create(context) {
        const sc = context.sourceCode || context.getSourceCode();
        return {
          "Program:exit"(node) {
            for (const scope of sc.scopeManager.scopes) {
              for (const v of scope.variables) {
                const def = v.defs[0]; if (!def) continue;
                let end;
                if (def.type === "Variable" && def.parent && (def.parent.kind === "const" || def.parent.kind === "let")) end = def.node.range[1];
                else if (def.type === "ClassName") end = def.node.range[1];
                else continue;
                for (const ref of v.references) {
                  const id = ref.identifier;
                  if (id === def.name || id.range[0] >= end) continue;
                  if (id.range[0] >= def.node.range[0] && id.range[1] <= end && def.type === "Variable" && def.node.init && !(id.range[0] >= def.node.init.range[0])) continue;
                  // ไล่จากที่ใช้ขึ้นไปถึง scope ที่ประกาศ: ทุกฟังก์ชันระหว่างทางต้องถูกเรียกทันที
                  let s = ref.from, now = true;
                  while (s && s !== v.scope) {
                    if (s.type === "function" && !runsNow(s.block)) { now = false; break; }
                    s = s.upper;
                  }
                  if (now && s === v.scope) context.report({ node: id, message: `'${v.name}' ถูกใช้ก่อนบรรทัดที่ประกาศ (บรรทัด ${def.name.loc.start.line}) ในจุดที่ทำงานทันที — พังตอนทำงาน: ย้ายการประกาศขึ้นไปก่อน` });
                }
              }
            }
          },
        };
      },
    },
  },
};
