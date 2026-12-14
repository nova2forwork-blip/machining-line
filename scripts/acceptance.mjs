// node scripts/acceptance.mjs — ตรวจรับเครื่อง local จริงก่อนเปิดให้หน้างานใช้ (ผ่านเส้นทางจริง: Caddy → Kong → PostgREST / storage-api / realtime)
//
// env:  BASE         URL ที่หน้างานเปิด เช่น https://app.<โดเมน>  (ทดสอบในเครื่อง dev: https://localhost:5173 หรือ http://127.0.0.1:54321)
//       ANON_KEY     anon key ของเครื่องนั้น (ตัวเดียวกับที่ build ใส่ dist)
//       SERVICE_KEY  service key ของเครื่องนั้น (ใช้สร้าง / ลบบัญชีและไฟล์ทดสอบ · ไม่พิมพ์ออกจอ)
// ตัวเลือก: --skip-web (ไม่ตรวจหน้าเว็บ / sw.js — ตอนยิงตรงเข้า Kong)
//
// ตรวจ:  1) หน้าเว็บ: index.html · sw.js · manifest · /rest/v1 ตอบ (+ บอกว่าบีบอัด gzip ไหม)
//        2) ไฟล์แบบ release-pdfs (go-live-sec): มีตั๋ว ทำได้ทุกคำสั่ง · ไม่มีตั๋ว / ตั๋วปลอม / หมดอายุ / พนักงานถูกปิด ทำไม่ได้ · PDF เท่านั้น ≤ 50 MB
//        3) รูปแพ็ก packing-photos (go-live-local-storage): อัปด้วยตั๋วจริงจาก packing_upload_ticket ได้ · ไม่มีตั๋วไม่ได้ · ลบ / ทับไม่ได้ · ตั๋วข้าม bucket ไม่ได้
//        4) Realtime ผ่าน WebSocket: subscribe ตาราง scan_logs แล้วเพิ่มแถว ต้องได้ event ภายใน 10 วิ
//           (จอ TV subscribe machine_records ซึ่งไม่อยู่ใน publication — จอใช้โพล 5 วิ อยู่แล้ว · ตรวจที่ scan_logs ซึ่งอยู่ใน publication)
// สร้างเฉพาะของทดสอบ (พนักงาน TMP-ACC-* · ไฟล์ใต้ ZZACCEPT/ · แถว scan_logs 1 แถว) แล้วลบทิ้งทุกครั้ง · ผ่านครบ = exit 0
// ไม่ได้ตรวจ (ต้องทำมือบน iPad จริง): กล้องสแกน QR · service worker ออฟไลน์ — ดู GO-LIVE-LOCAL.md
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const BASE = (process.env.BASE || "").replace(/\/+$/, ""), ANON = process.env.ANON_KEY, SRV = process.env.SERVICE_KEY;
if (!BASE || !ANON || !SRV) { console.error("✗ ต้องตั้ง env BASE ANON_KEY SERVICE_KEY"); process.exit(2); }
const SKIP_WEB = process.argv.includes("--skip-web");
const B = "release-pdfs", P = "packing-photos", DIR = "ZZACCEPT/part";
const opts = { auth: { persistSession: false }, realtime: { params: { eventsPerSecond: 10 } } };
const srv = createClient(BASE, SRV, opts), anon = createClient(BASE, ANON, opts);
const pdf = (s) => new Blob([`%PDF-1.4\n% ${s}\n`], { type: "application/pdf" });
const jpg = (s) => new Blob([`jpg ${s}`], { type: "image/jpeg" });
const results = []; const ok = (name, cond, extra = "") => { results.push([cond ? "✓" : "✗", name, cond ? "" : extra]); };
const info = (name, extra) => results.push(["ℹ", name, extra]);
// ไคลเอนต์แนบตั๋วแบบเดียวกับ src/supabase.js (withStorageTicket): ต่อท้าย X-Client-Info
const withTicket = (getId) => createClient(BASE, ANON, { ...opts, global: { fetch: async (input, init = {}) => {
  const id = getId(); if (!id) return fetch(input, init);
  const h = new Headers(init.headers);
  h.set("X-Client-Info", `${(h.get("X-Client-Info") || "supabase-js").replace(/\s*mls-ticket=\S+/g, "")} mls-ticket=${id}`);
  return fetch(input, { ...init, headers: h });
} } });

const code = "TMP-ACC-" + crypto.randomBytes(3).toString("hex"), pw = crypto.randomBytes(12).toString("base64url");
let empId = null, scanId = null;

async function web() {
  const get = async (p, h = {}) => { try { const r = await fetch(BASE + p, { headers: h }); return { s: r.status, t: r.headers.get("content-type") || "", enc: r.headers.get("content-encoding") || "", body: await r.text() }; } catch (e) { return { s: 0, t: "", enc: "", body: e.message }; } };
  const idx = await get("/");
  ok("หน้าเว็บ / เปิดได้ (index.html)", idx.s === 200 && /<div id="root"|<script/.test(idx.body), `HTTP ${idx.s} ${idx.body.slice(0, 80)}`);
  const sw = await get("/sw.js");
  ok("service worker /sw.js เปิดได้ (ชนิด JavaScript)", sw.s === 200 && /javascript/.test(sw.t), `HTTP ${sw.s} ${sw.t}`);
  const mf = await get("/manifest.webmanifest");
  ok("manifest.webmanifest เปิดได้", mf.s === 200, `HTTP ${mf.s}`);
  const rest = await get("/rest/v1/departments?select=id&limit=1", { apikey: ANON, Authorization: `Bearer ${ANON}`, "Accept-Encoding": "gzip" });
  ok("/rest/v1 ผ่านไป PostgREST ได้", rest.s === 200, `HTTP ${rest.s} ${rest.body.slice(0, 80)}`);
  info("บีบอัดคำตอบ /rest/v1", rest.enc ? rest.enc : "ไม่บีบอัด (Caddy ควรใส่ encode gzip — หน้าโหลดข้อมูลชุดใหญ่จะช้าลง)");
  if (!BASE.startsWith("https://")) info("HTTPS", "BASE ไม่ใช่ https — iPad จะใช้กล้อง / service worker ไม่ได้ (ต้องผ่าน Caddy)");
}

async function login() {
  const hash = crypto.createHash("sha256").update(pw).digest("hex");   // verify_login รับ sha256 เดิมแล้วเปลี่ยนเป็น bcrypt เอง
  const ins = await srv.from("employees").insert({ code, name: "ตรวจรับเครื่อง (ลบเอง)", role: "office", active: true, password_hash: hash, multi_session: true }).select("id").single();
  if (ins.error) throw new Error("สร้างพนักงานทดสอบไม่ได้: " + ins.error.message);
  empId = ins.data.id;
  const r = await anon.rpc("verify_login", { p_code: code, p_password: pw });
  const token = (Array.isArray(r.data) ? r.data[0]?.token : r.data?.token) || null;
  ok("ล็อกอินบัญชีทดสอบได้ token", !!token, r.error?.message || "");
  if (!token) throw new Error("ล็อกอินไม่ได้ — หยุด");
  return token;
}

async function pdfs(token) {
  const noTk = await anon.rpc("release_pdf_ticket", { p_token: "00000000-0000-0000-0000-000000000000" });
  ok("token ผิด → ไม่ได้ตั๋ว PDF", noTk.data?.ok === false, JSON.stringify(noTk.data || noTk.error?.message));
  const t = await anon.rpc("release_pdf_ticket", { p_token: token });
  const ticket = t.data?.ticket;
  ok("token ถูก → ได้ตั๋ว PDF อายุ ~20 นาที", !!ticket && Math.abs(new Date(t.data.expires_at) - Date.now() - 20 * 60000) < 120000, t.error?.message || JSON.stringify(t.data));
  const readT = await anon.from("upload_tickets").select("id").limit(1);
  ok("anon อ่านตาราง upload_tickets ไม่ได้", !!readT.error, `ได้ ${readT.data?.length} แถว`);
  const writeT = await anon.from("upload_tickets").insert({ bucket: B, expires_at: new Date(Date.now() + 3600e3).toISOString() });
  ok("anon เพิ่มตั๋วเองตรงๆ ไม่ได้", !!writeT.error);

  let cur = ticket; const A = withTicket(() => cur);
  let r = await A.storage.from(B).upload(`${DIR}/a.pdf`, pdf("a1"), { contentType: "application/pdf", upsert: true });
  ok("มีตั๋ว: upload ไฟล์ใหม่", !r.error, r.error?.message);
  r = await A.storage.from(B).upload(`${DIR}/a.pdf`, pdf("a2 ทับ"), { contentType: "application/pdf", upsert: true });
  ok("มีตั๋ว: upload upsert เขียนทับ", !r.error, r.error?.message);
  r = await A.storage.from(B).upload(`${DIR}/b.pdf`, pdf("b"), { contentType: "application/pdf", upsert: true });
  ok("มีตั๋ว: upload ไฟล์ที่ 2", !r.error, r.error?.message);
  r = await A.storage.from(B).list(DIR, { search: "a.pdf", limit: 20 });
  ok("มีตั๋ว: list เห็นไฟล์", !r.error && (r.data || []).some((x) => x.name === "a.pdf"), r.error?.message || `${r.data?.length} รายการ`);
  r = await A.storage.from(B).copy(`${DIR}/a.pdf`, `${DIR}/a@hist.pdf`);
  ok("มีตั๋ว: copy (เก็บแบบเก่า)", !r.error, r.error?.message);
  r = await A.storage.from(B).createSignedUrl(`${DIR}/a.pdf`, 600);
  const signed = r.data?.signedUrl;
  ok("มีตั๋ว: createSignedUrl", !!signed, r.error?.message);
  if (signed) {
    const f = await fetch(signed).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    const txt = await f.text();
    ok("เปิดลิงก์ Signed URL ได้ไฟล์ที่เขียนทับแล้ว (ลิงก์ชี้มาที่ BASE)", f.ok && txt.includes("a2") && signed.startsWith(BASE), `HTTP ${f.status} · ${signed.slice(0, 40)}`);
  }
  r = await A.storage.from(B).createSignedUrls([`${DIR}/a.pdf`, `${DIR}/b.pdf`], 600);
  ok("มีตั๋ว: createSignedUrls หลายไฟล์", !r.error && r.data?.every((x) => x.signedUrl), r.error?.message);
  r = await A.storage.from(B).download(`${DIR}/b.pdf`);
  ok("มีตั๋ว: download", !r.error && r.data && (await r.data.text()).includes("b"), r.error?.message);

  r = await anon.storage.from(B).list(DIR, { limit: 50 });
  ok("ไม่มีตั๋ว: list ไม่เห็นไฟล์", (r.data || []).length === 0, `เห็น ${r.data?.length}`);
  r = await anon.storage.from(B).download(`${DIR}/a.pdf`);
  ok("ไม่มีตั๋ว: download ไม่ได้", !!r.error);
  r = await anon.storage.from(B).createSignedUrl(`${DIR}/a.pdf`, 600);
  ok("ไม่มีตั๋ว: สร้าง Signed URL ไม่ได้", !!r.error);
  r = await anon.storage.from(B).upload(`${DIR}/x.pdf`, pdf("x"), { contentType: "application/pdf", upsert: true });
  ok("ไม่มีตั๋ว: upload ไม่ได้", !!r.error);
  r = await anon.storage.from(B).upload(`${DIR}/a.pdf`, pdf("ทับโดยคนนอก"), { contentType: "application/pdf", upsert: true });
  ok("ไม่มีตั๋ว: เขียนทับไม่ได้", !!r.error);
  r = await anon.storage.from(B).copy(`${DIR}/a.pdf`, `${DIR}/a-copy.pdf`);
  ok("ไม่มีตั๋ว: copy ไม่ได้", !!r.error);
  await anon.storage.from(B).remove([`${DIR}/a.pdf`, `${DIR}/b.pdf`]);
  const still = (await srv.storage.from(B).list(DIR, { limit: 50 })).data?.map((x) => x.name) || [];
  ok("ไม่มีตั๋ว: remove ไม่ได้ (ไฟล์ยังอยู่ครบ)", still.includes("a.pdf") && still.includes("b.pdf"), `เหลือ ${still.join(",")}`);
  const dl = await srv.storage.from(B).download(`${DIR}/a.pdf`); const now = dl.data ? await dl.data.text() : "";
  ok("ไฟล์ไม่ถูกคนนอกเขียนทับ", now.includes("a2") && !now.includes("คนนอก"));

  cur = crypto.randomUUID(); r = await A.storage.from(B).download(`${DIR}/a.pdf`); ok("ตั๋วปลอม (สุ่ม) → ไม่ได้", !!r.error);
  cur = "' or true --"; r = await A.storage.from(B).download(`${DIR}/a.pdf`); ok("ตั๋วรูปแบบแปลก → ไม่ได้", !!r.error);
  const pk = (await anon.rpc("packing_upload_ticket", { p_token: token })).data?.ticket;
  cur = pk; r = await A.storage.from(B).download(`${DIR}/a.pdf`); ok("ตั๋วของรูปแพ็กใช้กับ release-pdfs ไม่ได้", !!pk && !!r.error, pk ? "" : "ขอตั๋วรูปแพ็กไม่ได้");
  await srv.from("upload_tickets").update({ expires_at: new Date(Date.now() - 1000).toISOString() }).eq("id", ticket);
  cur = ticket; r = await A.storage.from(B).download(`${DIR}/a.pdf`); ok("ตั๋วหมดอายุ → ไม่ได้", !!r.error);
  const t2 = (await anon.rpc("release_pdf_ticket", { p_token: token })).data?.ticket;
  cur = t2; r = await A.storage.from(B).download(`${DIR}/a.pdf`); ok("ขอตั๋วใหม่ → ได้อีก", !r.error, r.error?.message);
  await srv.from("employees").update({ active: false }).eq("id", empId);
  r = await A.storage.from(B).download(`${DIR}/a.pdf`); ok("พนักงานถูกปิดใช้งาน → ตั๋วที่มีอยู่ใช้ไม่ได้", !!r.error);
  await srv.from("employees").update({ active: true }).eq("id", empId);

  r = await A.storage.from(B).upload(`${DIR}/n.txt`, new Blob(["hello"], { type: "text/plain" }), { contentType: "text/plain", upsert: true });
  ok("มีตั๋ว แต่ไม่ใช่ PDF → ไม่ได้", !!r.error);
  r = await A.storage.from(B).upload(`${DIR}/big.pdf`, new Blob([new Uint8Array(51 * 1024 * 1024)], { type: "application/pdf" }), { contentType: "application/pdf", upsert: true });
  ok("มีตั๋ว แต่ไฟล์ 51 MB → ไม่ได้", !!r.error);
  r = await A.storage.from(B).remove([`${DIR}/a.pdf`, `${DIR}/b.pdf`, `${DIR}/a@hist.pdf`]);
  const left = (await srv.storage.from(B).list(DIR, { limit: 50 })).data || [];
  ok("มีตั๋ว: remove 3 ไฟล์พร้อมกัน", !r.error && (r.data || []).length === 3 && left.length === 0, r.error?.message || `ลบ ${r.data?.length} · เหลือ ${left.length}`);
  return t2;
}

async function packing(token, pdfTicket) {
  let r = await anon.storage.from(P).upload(`ZZACCEPT/noticket/x.jpg`, jpg("x"), { contentType: "image/jpeg" });
  ok("packing-photos: ไม่มีตั๋ว → อัปไม่ได้", !!r.error);
  r = await anon.storage.from(P).upload(`${pdfTicket}/x.jpg`, jpg("x"), { contentType: "image/jpeg" });
  ok("packing-photos: ใช้ตั๋ว PDF เป็นโฟลเดอร์ → อัปไม่ได้", !!r.error);
  const t = await anon.rpc("packing_upload_ticket", { p_token: token });
  const pk = t.data?.ticket;
  ok("packing_upload_ticket: token ถูก → ได้ตั๋วรูปแพ็ก", !!pk, t.error?.message || JSON.stringify(t.data));
  if (!pk) return;
  r = await anon.storage.from(P).upload(`${pk}/p.jpg`, jpg("p"), { contentType: "image/jpeg" });
  ok("packing-photos: ตั๋วรูปแพ็ก → อัปได้", !r.error, r.error?.message);
  r = await anon.storage.from(P).upload(`${pk}/p.jpg`, jpg("ทับ"), { contentType: "image/jpeg", upsert: true });
  ok("packing-photos: เขียนทับไม่ได้", !!r.error);
  await anon.storage.from(P).remove([`${pk}/p.jpg`]);
  const stillP = (await srv.storage.from(P).list(pk, { limit: 5 })).data || [];
  ok("packing-photos: anon ลบไม่ได้", stillP.length === 1, `เหลือ ${stillP.length}`);
  await srv.storage.from(P).remove([`${pk}/p.jpg`]);
}

async function realtime() {
  let got = null, status = "";
  const ch = anon.channel("acc-" + crypto.randomBytes(3).toString("hex"))
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "scan_logs" }, (p) => { if (p.new?.id === scanId) got = Date.now(); });
  await new Promise((res) => { ch.subscribe((s) => { status = s; if (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT") res(); }); setTimeout(res, 10000); });
  ok("Realtime: ต่อ WebSocket + subscribe ได้", status === "SUBSCRIBED", `สถานะ ${status || "ไม่ตอบใน 10 วิ"}`);
  if (status !== "SUBSCRIBED") { anon.removeChannel(ch); return; }
  await new Promise((s) => setTimeout(s, 2500));   // SUBSCRIBED มาก่อนที่ realtime จะผูกตารางเสร็จ — แถวแรกที่เพิ่มเร็วเกินไปจะไม่มี event
  let t0 = 0;
  for (let attempt = 0; attempt < 2 && !got; attempt++) {   // ไม่ได้รอบแรก ลองแถวใหม่อีกรอบ (นับผ่านถ้าได้รอบไหนก็ได้)
    if (scanId) await srv.from("scan_logs").delete().eq("id", scanId);
    scanId = crypto.randomUUID(); t0 = Date.now();
    const ins = await srv.from("scan_logs").insert({ id: scanId });
    if (ins.error) { ok("Realtime: เพิ่มแถวทดสอบใน scan_logs", false, ins.error.message); anon.removeChannel(ch); return; }
    for (let i = 0; i < 100 && !got; i++) await new Promise((s) => setTimeout(s, 100));
  }
  ok("Realtime: ได้ event INSERT ภายใน 10 วิ", !!got, "ไม่ได้ event (เช็ก publication supabase_realtime / ทาง WebSocket ใน Caddy)");
  if (got) info("Realtime: เวลาถึงจอ", `${got - t0} ms`);
  anon.removeChannel(ch);
}

async function cleanup() {
  for (const [b, pre] of [[B, "ZZACCEPT"], [P, "ZZACCEPT"]]) {
    const all = []; const walk = async (p) => { const { data } = await srv.storage.from(b).list(p, { limit: 1000 }); for (const it of data || []) { const q = `${p}/${it.name}`; if (it.id === null) await walk(q); else all.push(q); } };
    await walk(pre); if (all.length) await srv.storage.from(b).remove(all);
  }
  if (scanId) await srv.from("scan_logs").delete().eq("id", scanId);
  if (empId) {
    const tk = (await srv.from("upload_tickets").select("id").eq("employee_id", empId)).data || [];
    for (const { id } of tk) {   // ไฟล์รูปแพ็กอยู่ใต้โฟลเดอร์ชื่อตั๋ว
      const { data } = await srv.storage.from(P).list(id, { limit: 100 });
      if (data?.length) await srv.storage.from(P).remove(data.map((x) => `${id}/${x.name}`));
    }
    await srv.from("upload_tickets").delete().eq("employee_id", empId);
    await srv.from("sessions").delete().eq("employee_id", empId);
    await srv.from("audit_log").delete().eq("actor_id", empId);
    await srv.from("employees").delete().eq("id", empId);
  }
  await srv.from("login_attempts").delete().eq("code", code);
  const e = (await srv.from("employees").select("id", { count: "exact", head: true }).like("code", "TMP-ACC-%")).count || 0;
  const f = ((await srv.storage.from(B).list("ZZACCEPT", { limit: 10 })).data || []).length;
  ok("เก็บกวาดของทดสอบหมด (พนักงาน / ไฟล์ / แถวสแกน)", e === 0 && f === 0, `พนักงานเหลือ ${e} · ไฟล์เหลือ ${f}`);
}

try {
  if (!SKIP_WEB) await web();
  const token = await login();
  const pdfTicket = await pdfs(token);
  await packing(token, pdfTicket);
  await realtime();
} catch (e) { results.push(["✗", "สคริปต์หยุดกลางทาง", e.message]); } finally { await cleanup().catch((e) => results.push(["✗", "เก็บกวาดไม่สำเร็จ", e.message])); }

for (const [m, n, x] of results) console.log(`${m} ${n}${x ? "  — " + x : ""}`);
const checks = results.filter((r) => r[0] !== "ℹ"), pass = checks.filter((r) => r[0] === "✓").length;
console.log(`${pass === checks.length ? "✓ ตรวจรับผ่าน" : "✗ ตรวจรับไม่ผ่าน"} ${pass}/${checks.length} — ${BASE}`);
process.exit(pass === checks.length ? 0 : 1);
