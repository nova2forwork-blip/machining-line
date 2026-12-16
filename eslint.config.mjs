// eslint แบบตั้งค่าน้อย — จับบั๊กจริง ไม่จับรูปแบบการเขียน
// รัน: npm run lint  (pytest test_00_lint.py รันให้ด้วย · error = เทสล้ม · warning = แค่เตือน)
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import react from "eslint-plugin-react";
import local from "./scripts/eslint-no-tdz.mjs";

export default [
  { ignores: ["dist/**", "node_modules/**", "supabase/**", "demo/**", ".sim/**", "public/**"] },
  {
    files: ["src/**/*.{js,jsx,mjs}", "scripts/**/*.{js,mjs}", "*.config.{js,mjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node, __BUILD_ID__: "readonly" },
    },
    plugins: { "react-hooks": reactHooks, react, local },
    settings: { react: { version: "18.3" } },
    linterOptions: { reportUnusedDisableDirectives: "error" },   // eslint-disable ที่ไม่ได้ปิดอะไรจริง = ตก (กันป้ายตกค้างหลังปิดกฎ)
    rules: {
      "no-undef": "error",                       // เรียกชื่อที่ไม่มีอยู่ (build ไม่ฟ้อง แต่พังตอนกด)
      "react/jsx-no-undef": "error",              // <Component> ที่ไม่มีอยู่
      "react/jsx-uses-vars": "error",             // นับคอมโพเนนต์ที่ใช้ใน JSX ว่า "ใช้แล้ว"
      "react-hooks/rules-of-hooks": "error",
      // local/no-tdz: const/let ถูกใช้ก่อนบรรทัดที่ประกาศ ในจุดที่ทำงานทันที — build ไม่ฟ้อง แต่พังตอนใช้ (เช่น sameRev / forceM ในหน้าต่าง Modify 2026-12-09)
      "local/no-tdz": "error",
      "no-unused-vars": ["warn", { args: "none", caughtErrors: "none", ignoreRestSiblings: true, varsIgnorePattern: "^_" }],
    },
  },
  {
    // งานค้างจดใน open-questions.md ไม่ทิ้งไว้ในโค้ดหน้าเว็บ
    files: ["src/**/*.{js,jsx,mjs}"],
    rules: { "no-warning-comments": ["error", { terms: ["todo", "fixme", "xxx", "hack"], location: "start" }] },
  },
];
