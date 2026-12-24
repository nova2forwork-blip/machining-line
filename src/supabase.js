import { createClient } from "@supabase/supabase-js";
import {
  newClientId, cacheUnit, cacheUnitsBulk, getCachedUnitAny, cacheReleaseTemplates, uncacheUnit, uncacheUnitsBulk,
  setCachedProgress, getCachedProgress, setDaySnapshot, getDaySnapshot,
  setCachedAsmState, getCachedAsmState,
} from "./offline.js";
import { editScanText } from "./reasonText.js";

// "same-origin" = เรียก API ผ่านที่อยู่เดียวกับหน้าเว็บ (vite dev proxy → Supabase ในเครื่อง · แท็บเล็ตใน LAN เปิดพอร์ตเดียว)
// บน Vercel ใช้ URL เต็ม
const RAW_SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "";
const SUPABASE_URL  = RAW_SUPABASE_URL === "same-origin" && typeof window !== "undefined" ? window.location.origin : RAW_SUPABASE_URL;
const SUPABASE_ANON = import.meta.env.VITE_SUPABASE_ANON_KEY || "";

if (!SUPABASE_URL || !SUPABASE_ANON) {
  console.error(
    "❌  ยังไม่ได้ตั้งค่า Supabase!\n" +
    "    สร้างไฟล์ .env.local แล้วใส่:\n" +
    "    VITE_SUPABASE_URL=...\n" +
    "    VITE_SUPABASE_ANON_KEY=..."
  );
}

// ทุกคำขอมี timeout — Wi-Fi half-open จะรอเป็นนาที คิวซิงค์ค้างทั้งเครื่อง
// ครบเวลา = "AbortError" → isNetworkErr = เน็ตสะดุด (เข้าคิว · client_id กันบันทึกซ้ำถ้า server รับแล้ว)
const FETCH_TIMEOUT_MS = 20000;          // REST / RPC
const FETCH_TIMEOUT_UPLOAD_MS = 90000;   // อัปโหลดรูป (Storage)
function fetchWithTimeout(input, init = {}) {
  if (typeof AbortController === "undefined" || typeof fetch === "undefined") return fetch(input, init);
  const url = typeof input === "string" ? input : (input && input.url) || "";
  const ms = /\/storage\/v1\//.test(url) ? FETCH_TIMEOUT_UPLOAD_MS : FETCH_TIMEOUT_MS;
  const ctl = new AbortController();
  const outer = init && init.signal;
  if (outer) {
    if (outer.aborted) ctl.abort();
    else { try { outer.addEventListener("abort", () => ctl.abort(), { once: true }); } catch { /* ignore */ } }
  }
  const go = (i2) => {
    const timer = setTimeout(() => { try { ctl.abort(); } catch { /* ignore */ } }, ms);
    return fetch(input, { ...i2, signal: ctl.signal }).finally(() => clearTimeout(timer));
  };
  // แนบตั๋วเฉพาะคำขอที่เกี่ยวกับ release-pdfs (copy ระบุ bucket ใน body) — รูปแพ็กหน้าเครื่องไม่ต้องรอขอตั๋ว
  const pdf = ms === FETCH_TIMEOUT_UPLOAD_MS && (/\/release-pdfs(\/|$|\?)/.test(url) || (typeof init.body === "string" && init.body.includes('"release-pdfs"')));
  return pdf ? withStorageTicket(init).then(go) : go(init);
}

// go-live-sec: ไฟล์แบบ (bucket release-pdfs) ใช้ได้เฉพาะคนล็อกอิน: ขอตั๋วด้วย token (RPC release_pdf_ticket อายุ 20 นาที)
// ต่อท้าย X-Client-Info ("… mls-ticket=<ตั๋ว>") ที่ policy ใน go-live-sec.sql อ่าน (supabase-js ส่งอยู่แล้ว ผ่าน CORS)
// ไม่มี token / ฐานยังไม่มี RPC = ส่งไม่มีตั๋ว
const PDF_TICKET_MARGIN_MS = 3 * 60 * 1000;
let _pdfTk = null, _pdfTkFor = null, _pdfTkMissing = false, _pdfTkWait = null;
async function storageTicket() {
  const tk = authToken();
  if (!tk || _pdfTkMissing) return null;
  if (_pdfTk && _pdfTkFor === tk && _pdfTk.exp - Date.now() > PDF_TICKET_MARGIN_MS) return _pdfTk.id;
  if (!_pdfTkWait) {
    _pdfTkWait = (async () => {
      const { data, error } = await supabase.rpc("release_pdf_ticket", { p_token: tk });
      if (error) { if (isMissingFnErr(error, "release_pdf_ticket")) _pdfTkMissing = true; else console.warn("release_pdf_ticket error", error); return null; }
      if (!data || !data.ok || !data.ticket) return null;
      const exp = new Date(data.expires_at).getTime();
      _pdfTk = { id: data.ticket, exp: isFinite(exp) ? exp : Date.now() + 15 * 60 * 1000 }; _pdfTkFor = tk;
      return _pdfTk.id;
    })().finally(() => { _pdfTkWait = null; });
  }
  return _pdfTkWait;
}
async function withStorageTicket(init) {
  let id = null;
  try { id = await storageTicket(); } catch (e) { console.warn("storage ticket", e); }
  if (!id) return init;
  const h = new Headers(init && init.headers);
  h.set("X-Client-Info", `${(h.get("X-Client-Info") || "supabase-js").replace(/\s*mls-ticket=\S+/g, "")} mls-ticket=${id}`);
  return { ...init, headers: h };
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON, { global: { fetch: fetchWithTimeout } });

// อ่าน session token (ออกโดย verify_login, เก็บโดย auth.setSession) — แนบไปกับทุก
// การเขียน เพื่อให้ DB ตรวจ token + role ก่อนอนุญาต (ดู migration-2-rls-lockdown.sql)
function authToken() {
  try {
    const raw = localStorage.getItem("mls-session") || sessionStorage.getItem("mls-session");
    // คืนเฉพาะเมื่อเจอ token จริง · ไม่มีให้ตกไป cookie/in-memory (ไม่งั้น getSession เห็น user แต่ authToken null = เด้งออก)
    if (raw) { const tk = JSON.parse(raw)?.token; if (tk) return tk; }
  } catch { /* storage ถูกบล็อก (iPad private/kiosk/Block-All-Cookies) → ไป fallback */ }
  // cookie "mls_session" (ตรงกับ auth.js): iPad/Safari ที่บล็อก localStorage/sessionStorage ต้องอ่านชั้นนี้ ไม่งั้นเด้งออก
  try {
    const m = (typeof document !== "undefined" ? (document.cookie || "") : "").match(/(?:^|; )mls_session=([^;]*)/);
    if (m) { const raw = decodeURIComponent(m[1]); if (raw) return JSON.parse(raw)?.token || null; }
  } catch { /* ignore */ }
  try { return globalThis.__mlsSession?.token || null; } catch { return null; }
}

// ผู้ใช้ที่ล็อกอินอยู่ (object เดียวกับ auth.getSession) — ใช้ติดป้าย "เจ้าของ" งานในคิวออฟไลน์
function sessionUser() {
  try {
    const raw = localStorage.getItem("mls-session") || sessionStorage.getItem("mls-session");
    if (raw) { const u = JSON.parse(raw); if (u && u.token) return u; }
  } catch { /* ignore */ }
  try {
    const m = (typeof document !== "undefined" ? (document.cookie || "") : "").match(/(?:^|; )mls_session=([^;]*)/);
    if (m) { const u = JSON.parse(decodeURIComponent(m[1])); if (u && u.token) return u; }
  } catch { /* ignore */ }
  try { return globalThis.__mlsSession || null; } catch { return null; }
}
// วันที่ไทย (YYYY-MM-DD) — ยอด "วันนี้" ของหน้าเครื่องตัดวันตามเวลาไทยเหมือน server
function bkkDay(d = new Date()) {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(d); }
  catch { return new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 10); }
}
function queueOwner() {
  const u = sessionUser();
  if (!u || !u.id) return null;
  return { emp: u.id, code: u.code || null, name: u.name || null, machine: u.machine?.id || null, machineCode: u.machine?.code || null };
}

// ── ตรวจ error ว่าเป็น "session หมดอายุ/ไม่ถูกต้อง" → ยิง event ให้แอปเด้งออกจากระบบ ──
// (RPC authz_* จะ raise 'unauthorized: invalid session' / 'forbidden: ...' เมื่อ token ใช้ไม่ได้)
export function isAuthError(error) {
  // แยก authentication (token เสีย/หมดอายุ → เด้งออก) ออกจาก authorization (forbidden: admin only → แค่ไม่มีสิทธิ์ ไม่ต้องเด้งออก)
  return /unauthorized|invalid session|not.*authenticated|jwt|account disabled/i.test(error?.message || error?.hint || "");
}
function flagAuth(error) {
  if (isAuthError(error)) { try { window.dispatchEvent(new Event("mls-session-invalid")); } catch (_) { /* ignore */ } }
}

// ── Generic table helpers ───────────────────────────────────────────────────
// อ่าน (listRows) = query ตรงได้ (RLS ยังให้ SELECT) · เขียน = ผ่าน authz_* RPC เท่านั้น
// (anon ถูกเพิกถอนสิทธิ์ INSERT/UPDATE/DELETE ตรงในตารางแล้ว)

const ID_TABLES = new Set(["projects", "part_master", "releases", "part_units", "machines", "operations", "employees", "materials", "machine_records", "scan_logs", "departments"]);
// ตารางที่ไม่มีคอลัมน์ id — เรียงด้วยคีย์หลัก
const KEY_ORDER = { machine_operations: ["machine_id", "operation_id"] };
// หน้าแรกขอ count แล้วโหลดหน้าที่เหลือพร้อมกันทีละ 4 ต่อกันตามลำดับ · mk(withCount) = query ที่ยังไม่ใส่ range
// หน้าสุดท้ายเต็ม (มีแถวเพิ่มระหว่างโหลด) = โหลดต่อทีละหน้า
export async function fetchAllPages(mk, { pageSize = 1000, par = 4 } = {}) {
  const r0 = await mk(true).range(0, pageSize - 1);
  if (r0.error) throw r0.error;
  let all = r0.data || [];
  if (all.length < pageSize) return all;
  const total = Number(r0.count);
  let next = pageSize;
  if (Number.isFinite(total) && total > pageSize) {
    const starts = []; for (let f = pageSize; f < total; f += pageSize) starts.push(f);
    const pages = new Array(starts.length);
    let i = 0;
    const worker = async () => { while (i < starts.length) { const k = i++; const f = starts[k]; const r = await mk(false).range(f, f + pageSize - 1); if (r.error) throw r.error; pages[k] = r.data || []; } };
    await Promise.all(Array.from({ length: Math.min(par, starts.length) }, worker));
    for (const pg of pages) all = all.concat(pg);
    const last = pages[pages.length - 1] || [];
    if (last.length < pageSize) return all;
    next = starts[starts.length - 1] + pageSize;
  }
  for (;;) {
    const r = await mk(false).range(next, next + pageSize - 1);
    if (r.error) throw r.error;
    all = all.concat(r.data || []);
    if (!r.data || r.data.length < pageSize) return all;
    next += pageSize;
  }
}

export async function listRows(table, { order, ascending = true, filters, strict = false } = {}) {
  // แบ่งหน้าเอง (page 1000) — กันเพดาน 1,000 แถวของ PostgREST ที่ตัดข้อมูลเงียบๆ (H5)
  const mk = (withCount) => {
    let q = supabase.from(table).select("*", withCount ? { count: "exact" } : undefined);
    if (filters) { for (const [col, val] of Object.entries(filters)) q = q.eq(col, val); }
    if (order) q = q.order(order, { ascending });
    // เรียงด้วยค่าที่ซ้ำได้ + แบ่งหน้า OFFSET = แถวซ้ำ/หายเงียบ → ต่อท้ายด้วย id
    if (order && order !== "id" && ID_TABLES.has(table)) q = q.order("id", { ascending: true });
    // แบ่งหน้า OFFSET โดยไม่เรียง = แถวซ้ำ/หายเงียบ (เช่นไฟล์สำรอง JSON) → เรียงด้วยคีย์เสมอ
    if (!order) {
      if (ID_TABLES.has(table)) q = q.order("id", { ascending: true });
      else if (KEY_ORDER[table]) for (const c of KEY_ORDER[table]) q = q.order(c, { ascending: true });
    }
    return q;
  };
  try { return await fetchAllPages(mk); }
  catch (error) { console.warn("listRows error", table, error); if (strict) throw error; return []; }
}

// หา Part ด้วยเบอร์ ไม่สนตัวพิมพ์/ช่องว่างหัวท้าย — กติกาเดียวกับ create_release_batch (lower(trim(part_no))) และ index part_master_project_partno_uniq
// ilike แค่ดึงตัวเลือก (_ % เป็น wildcard "A_1" ได้ "AB1") แล้วเทียบตรงอีกชั้น · เจอหลายตัว = ตัวพิมพ์ตรงก่อน
function samePartNo(a, b) { return String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase(); }
export async function findPartByNo(projectId, partNo) {
  const key = String(partNo ?? "").trim();
  if (!projectId || !key) return null;
  const { data, error } = await supabase.from("part_master").select("*")
    .eq("project_id", projectId).ilike("part_no", key + "*").order("id", { ascending: true });
  if (error) { console.warn("findPartByNo error", error); return null; }
  const k = key.toLowerCase();
  const hits = (data || []).filter((p) => String(p.part_no ?? "").trim().toLowerCase() === k);
  return hits.find((p) => String(p.part_no ?? "").trim() === key) || hits[0] || null;
}

export async function insertRow(table, row) {
  const { data, error } = await supabase.rpc("authz_insert", { p_token: authToken(), p_tbl: table, p_payload: row });
  if (error) { console.warn("insertRow error", table, error); flagAuth(error); throw error; }
  return data;
}

export async function insertRows(table, rows) {
  const { data, error } = await supabase.rpc("authz_insert_many", { p_token: authToken(), p_tbl: table, p_payload: rows });
  if (error) { console.warn("insertRows error", table, error); flagAuth(error); throw error; }
  return data || [];
}

export async function updateRow(table, id, patch) {
  const { data, error } = await supabase.rpc("authz_update", { p_token: authToken(), p_tbl: table, p_id: id, p_payload: patch });
  if (error) { console.warn("updateRow error", table, error); flagAuth(error); throw error; }
  return data;
}

// Bulk update: apply the same patch to every row matching the given filters.
// Used e.g. to propagate a release's edited weight/length down to all its part_units.
export async function updateRows(table, filters, patch) {
  const { data, error } = await supabase.rpc("authz_update_where", { p_token: authToken(), p_tbl: table, p_filters: filters, p_payload: patch });
  if (error) { console.warn("updateRows error", table, error); flagAuth(error); throw error; }
  return data || 0; // จำนวนแถวที่อัปเดต
}

export async function deleteRow(table, id) {
  const { error } = await supabase.rpc("authz_delete", { p_token: authToken(), p_tbl: table, p_id: id });
  if (error) { console.warn("deleteRow error", table, error); flagAuth(error); throw error; }
}

// Delete many rows by id in one call (e.g. removing part_units when shrinking a release's qty).
export async function deleteRows(table, ids) {
  if (!ids || ids.length === 0) return;
  const { error } = await supabase.rpc("authz_delete_many", { p_token: authToken(), p_tbl: table, p_ids: ids });
  if (error) { console.warn("deleteRows error", table, error); flagAuth(error); throw error; }
}

// ออกจากระบบ — ยกเลิก token ฝั่ง DB (เรียกก่อน clearSession)
export async function logoutSession() {
  const t = authToken();
  if (t) { try { await supabase.rpc("logout", { p_token: t }); } catch (_) { /* ignore */ } }
}

// เปิด/ปิดการใช้งานพนักงาน (admin เท่านั้น) — ผ่าน RPC
export async function setEmployeeActive(id, active) {
  const { error } = await supabase.rpc("set_employee_active", { p_token: authToken(), p_id: id, p_active: active });
  if (error) { console.warn("set_employee_active error", error); flagAuth(error); throw error; }
}

// รายชื่อ session ที่กำลังล็อกอินอยู่ (admin เท่านั้น) — ใครออนไลน์/ผูกเครื่องไหน
//   คืน array ของ { sid, is_self, code, name, role, is_machine, machine_code,
//                   machine_name, last_seen, created_at, expires_at, online }
//   sid = รหัสอ้างอิง session (md5 ของ token — ไม่ใช่ token จริง) ใช้ส่งให้ forceLogoutSession
export async function listActiveSessions() {
  const { data, error } = await supabase.rpc("authz_list_sessions", { p_token: authToken() });
  if (error) { console.warn("authz_list_sessions error", error); flagAuth(error); throw error; }
  return data || [];
}

// บังคับ 1 session ออกจากระบบ (admin เท่านั้น) — set superseded → เครื่องนั้นซิงค์งานค้างแล้วเด้งออก
//   คืน { ok:true, kicked:1 } เมื่อสำเร็จ · { ok:false, reason:'self' } เมื่อพยายามเตะเครื่องตัวเอง
export async function forceLogoutSession(sid) {
  const { data, error } = await supabase.rpc("authz_force_logout", { p_token: authToken(), p_sid: sid });
  if (error) { console.warn("authz_force_logout error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "unknown" };
}

// แก้หัวเอกสาร Release ทั้งใบ (admin เท่านั้น) — เลขที่ Release Order / วันที่ / Modify(mdf_no)
//   releaseIds = id ของทุก Part ในใบ · releaseDate = ISO string (หรือ null = ไม่เปลี่ยน)
//   mdfNo = ค่า Modify (ส่ง null = ไม่แตะ) · คืน { ok, releases, parts }
export async function updateReleaseHeader({ releaseIds, releaseOrder, releaseDate, mdfNo }) {
  const { data, error } = await supabase.rpc("authz_update_release_header", {
    p_token: authToken(),
    p_release_ids: releaseIds,
    p_release_order: releaseOrder ?? null,
    p_release_date: releaseDate ?? null,
    p_mdf_no: mdfNo ?? null,
  });
  if (error) { console.warn("authz_update_release_header error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "unknown" };
}

// MDF NO. เก็บต่อ Release (releases.mdf_no) ไม่ลามไปใบอื่นที่ใช้เบอร์เดียวกัน
// คืน { ok, releases } · ยังไม่รัน migration-audit-round11.sql → { ok:false, missing:true } (ผู้เรียกใช้วิธีเดิม)
export async function setReleaseMdf(releaseIds, mdfNo) {
  const ids = (releaseIds || []).filter(Boolean);
  if (!ids.length) return { ok: true, releases: 0 };
  const { data, error } = await supabase.rpc("set_release_mdf", { p_token: authToken(), p_release_ids: ids, p_mdf_no: mdfNo ?? null });
  if (error) {
    if (isMissingFnErr(error)) return { ok: false, missing: true };
    console.warn("set_release_mdf error", error); flagAuth(error); throw error;
  }
  return data || { ok: false, reason: "unknown" };
}
// MDF ที่ใช้โชว์ของ Release หนึ่ง: ของใบนั้นก่อน (releases.mdf_no) → ของเบอร์ (part_master.mdf_no · ข้อมูลเก่า)
export function releaseMdf(release, partMaster) {
  const r = release?.mdf_no;
  if (r != null && String(r).trim() !== "") return r;
  const pm = partMaster ?? release?.part_master;
  return pm?.mdf_no ?? null;
}

// แก้ข้อมูลเบอร์ (ชื่อ · INV · น้ำหนัก · ความยาว/ชิ้น) ผ่าน RPC · ยังไม่ติดตั้ง = updateRow
export async function updatePartMaster(id, { part_name, material, unit_weight, default_length_mm }) {
  const { data, error } = await supabase.rpc("part_master_update", {
    p_token: authToken(), p_id: id, p_part_name: part_name ?? null, p_material: material ?? null,
    p_unit_weight: unit_weight ?? null, p_default_length_mm: default_length_mm ?? null,
  });
  if (error) {
    if (isMissingFnErr(error)) { await updateRow("part_master", id, { part_name, material, unit_weight, default_length_mm }); return { ok: true, legacy: true }; }
    console.warn("part_master_update error", error); flagAuth(error); throw error;
  }
  if (data && data.ok === false) { const e = new Error(data.reason || "failed"); e.code = data.reason; throw e; }
  return data || { ok: true };
}

// เติมน้ำหนักย้อนหลังให้สแกนที่บันทึกตอนยังไม่มีน้ำหนักต่อชิ้น (เป็น 0) · releaseIds = null → ทั้งหมด
// onlyMissing=false (ต้องส่ง releaseIds) → คิดใหม่ทุกแถวของ Release · dryRun = นับอย่างเดียว
export async function recalcRecordWeights({ releaseIds = null, onlyMissing = true, dryRun = false } = {}) {
  const { data, error } = await supabase.rpc("recalc_record_weights", {
    p_token: authToken(), p_release_ids: releaseIds && releaseIds.length ? releaseIds : null,
    p_only_missing: !!onlyMissing, p_dry_run: !!dryRun,
  });
  if (error) {
    if (isMissingFnErr(error)) return { ok: false, missing: true };
    console.warn("recalc_record_weights error", error); flagAuth(error); throw error;
  }
  return data || { ok: false, reason: "unknown" };
}

// ── Audit log: บันทึก "ใครทำอะไร (สำคัญ/ลบได้) เมื่อไหร่" ─────────────────────
// เรียก "หลังการกระทำสำเร็จ" แบบ best-effort — ถ้า log พลาดจะไม่ทำให้การกระทำหลักล้ม
export async function auditRecord(action, entity = null, entityId = null, detail = null) {
  try {
    await supabase.rpc("authz_audit_record", {
      p_token: authToken(), p_action: action, p_entity: entity,
      p_entity_id: entityId == null ? null : String(entityId), p_detail: detail,
    });
  } catch (e) { console.warn("auditRecord failed:", action, e?.message || e); }
}

// อ่านประวัติการแก้ไข (admin เท่านั้น) — ล่าสุดก่อน · before = timestamptz สำหรับโหลดหน้าถัดไป
export async function listAuditLog({ limit = 200, before = null } = {}) {
  const { data, error } = await supabase.rpc("authz_list_audit", { p_token: authToken(), p_limit: limit, p_before: before });
  if (error) { console.warn("authz_list_audit error", error); flagAuth(error); throw error; }
  return data || [];
}

// ต้องกรอกรหัสเดิมถูก · คืน { ok:true } · { ok:false, reason:'wrong_old'|'too_short' }
export async function changeMyPassword(oldPw, newPw) {
  const { data, error } = await supabase.rpc("change_my_password", { p_token: authToken(), p_old: oldPw, p_new: newPw });
  if (error) { console.warn("change_my_password error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "unknown" };
}

// ลบเครื่องจักร (admin เท่านั้น) — ผ่าน RPC
//   คืน { ok:true, unbound, deleted_records } เมื่อสำเร็จ
//   คืน { ok:false, reason:'has_records', count } เมื่อมีประวัติงาน (ยังไม่ยืนยัน)
//   force=true = ยืนยันลบทั้งประวัติงานของเครื่องนี้ (ตัวเลขในรายงานจะหาย)
export async function deleteMachine(id, force = false) {
  const { data, error } = await supabase.rpc("authz_delete_machine", { p_token: authToken(), p_id: id, p_force: !!force });
  if (error) { console.warn("authz_delete_machine error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "unknown" };
}

// ลบพนักงาน (admin เท่านั้น) — ผ่าน RPC
//   คืน { ok:true, detached } เมื่อลบสำเร็จ
//   คืน { ok:false, reason:'has_records', count } เมื่อมีประวัติงาน (ยังไม่ยืนยัน)
//   คืน { ok:false, reason:'self' } เมื่อพยายามลบบัญชีตัวเอง
//   force=true = ยืนยันลบทั้งที่มีประวัติ (ประวัติงานยังอยู่ แต่ตัดชื่อผู้ทำออก)
export async function deleteEmployee(id, force = false) {
  const { data, error } = await supabase.rpc("authz_delete_employee", { p_token: authToken(), p_id: id, p_force: !!force });
  if (error) { console.warn("authz_delete_employee error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "unknown" };
}

// Delete a release entirely, along with every part_unit it created and any
// scan_logs recorded against those units (FK constraints require deleting
// children before parents). Caller is responsible for warning the user first
// if any of those units have already been scanned — this does not check.
export async function deleteReleaseCascade(releaseId) {
  // cascade (scan_logs → part_units → releases) ทำใน RPC เดียว = atomic + ตรวจสิทธิ์
  const { error } = await supabase.rpc("authz_delete_release", { p_token: authToken(), p_release_id: releaseId });
  if (error) { console.warn("deleteReleaseCascade error", error); flagAuth(error); throw error; }
}

// ตั้ง "ขั้นตอนที่ทำได้" (ความสามารถ) ของเครื่อง/สถานี = แทนที่ทั้งชุด (admin) — ผ่าน RPC เฉพาะ
// เลี่ยง authz_insert_many (generic) ที่ไม่รองรับตาราง machine_operations → เพิ่ม cap แรกไม่ได้ (forbidden)
export async function setMachineOps(machineId, operationIds) {
  const ids = Array.from(new Set((operationIds || []).filter(Boolean)));
  const { data, error } = await supabase.rpc("authz_set_machine_ops", { p_token: authToken(), p_machine_id: machineId, p_operation_ids: ids });
  if (error) { console.warn("authz_set_machine_ops error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}

// รูปแบบการสแกน (machines.scan_mode · migration-scan-mode.sql): 'timed' (ค่าเริ่ม) = สแกน 2 ครั้ง + จับเวลา · 'count' = สแกนครั้งเดียว
// หน้าเครื่องจำค่าไว้ใช้ออฟไลน์ · ยังไม่รัน SQL (ไม่มีคอลัมน์) → 'timed'
const SCAN_MODE_KEY = (id) => "mls-scan-mode:" + (id || "x");
const SCAN_MODES_ALL_KEY = "mls-scan-modes";   // โหมดของทุกเครื่อง { machineId: mode } ดึงครั้งเดียว
function _readAllModes() { try { return JSON.parse(localStorage.getItem(SCAN_MODES_ALL_KEY) || "{}") || {}; } catch { return {}; } }
export function cachedMachineScanMode(machineId) {
  try {
    const v = localStorage.getItem(SCAN_MODE_KEY(machineId));
    if (v === "count" || v === "timed") return v;
  } catch { /* ignore */ }
  const m = _readAllModes()[machineId];
  return m === "count" || m === "timed" ? m : null;
}
// ดึงโหมดของทุกเครื่องมาจำไว้ (ตารางเล็ก) — เรียกตอนเปิดหน้าล็อกอิน/หน้าเครื่องขณะมีเน็ต
//   → แท็บเล็ตที่เคยเปิดแอปตอนมีเน็ต (บัญชีไหนก็ได้ หรือแค่หน้าล็อกอิน) รู้โหมดของทุกเครื่อง
//   → ล็อกอินออฟไลน์ครั้งแรกด้วยบัญชีเครื่องอื่นก็ยังได้หน้าถูกแบบ
let _allModesInflight = null;
export function prefetchAllScanModes() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return Promise.resolve(false);
  if (_allModesInflight) return _allModesInflight;
  _allModesInflight = (async () => {
    try {
      const { data, error } = await supabase.from("machines").select("id, scan_mode");
      if (error || !Array.isArray(data)) return false;   // ยังไม่รัน migration-scan-mode.sql → ไม่มีคอลัมน์
      const map = {};
      for (const r of data) if (r && r.id) map[r.id] = r.scan_mode === "count" ? "count" : "timed";
      try { localStorage.setItem(SCAN_MODES_ALL_KEY, JSON.stringify(map)); } catch { /* ignore */ }
      for (const [id, mode] of Object.entries(map)) { try { localStorage.setItem(SCAN_MODE_KEY(id), mode); } catch { /* ignore */ } }
      return true;
    } catch { return false; } finally { _allModesInflight = null; }
  })();
  return _allModesInflight;
}
export async function getMachineScanMode(machineId) {
  if (!machineId) return "timed";
  const cached = cachedMachineScanMode(machineId);
  if (typeof navigator !== "undefined" && navigator.onLine === false) return cached || "timed";
  try {
    const { data, error } = await supabase.from("machines").select("scan_mode").eq("id", machineId).maybeSingle();
    if (error || !data) return cached || "timed";
    const mode = data.scan_mode === "count" ? "count" : "timed";
    try { localStorage.setItem(SCAN_MODE_KEY(machineId), mode); } catch { /* ignore */ }
    try { const all = _readAllModes(); all[machineId] = mode; localStorage.setItem(SCAN_MODES_ALL_KEY, JSON.stringify(all)); } catch { /* ignore */ }
    return mode;
  } catch { return cached || "timed"; }
}
// แอดมินตั้งค่า (ผ่าน RPC เฉพาะ — authz_update มี allow-list คอลัมน์ จึงเขียนคอลัมน์ใหม่ตรงๆ ไม่ได้)
export async function setMachineScanMode(machineId, mode) {
  const { data, error } = await supabase.rpc("authz_set_machine_scan_mode", { p_token: authToken(), p_machine_id: machineId, p_mode: mode === "count" ? "count" : "timed" });
  if (error) { console.warn("authz_set_machine_scan_mode error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}

// บัญชีที่ล็อกอินหลายเครื่องพร้อมกันได้ (employees.multi_session · migration-multi-session.sql)
// คืน { ok, ids:Set } · ยังไม่รัน SQL = { ok:false, missing:true }
export async function getMultiSessionIds() {
  try {
    const { data, error } = await supabase.rpc("authz_list_multi_session", { p_token: authToken() });
    if (error) return { ok: false, missing: isMissingFnErr(error), ids: new Set() };
    return { ok: true, ids: new Set(Array.isArray(data) ? data : []) };
  } catch { return { ok: false, ids: new Set() }; }
}
export async function setEmployeeMultiSession(employeeId, on) {
  const { data, error } = await supabase.rpc("authz_set_employee_multi_session", { p_token: authToken(), p_employee_id: employeeId, p_on: !!on });
  if (error) { console.warn("authz_set_employee_multi_session error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}

// ── ล้างข้อมูลสแกน (admin) — ราย Release หรือ รายชิ้น · preview=true = นับก่อน ไม่ลบ ──
export async function clearScansRelease(releaseId, { preview = false } = {}) {
  const { data, error } = await supabase.rpc("authz_clear_scans_release", { p_token: authToken(), p_release_id: releaseId, p_preview: preview });
  if (error) { console.warn("clearScansRelease error", error); flagAuth(error); throw error; }
  return data;
}
export async function clearScansUnit(partUnitId, { preview = false } = {}) {
  const { data, error } = await supabase.rpc("authz_clear_scans_unit", { p_token: authToken(), p_part_unit_id: partUnitId, p_preview: preview });
  if (error) { console.warn("clearScansUnit error", error); flagAuth(error); throw error; }
  return data;
}
// ล้างสแกนเฉพาะขั้นตอน (admin / supervisor) — คืนผลดิบ { ok, reason, parents, later … } ให้หน้าจอถามต่อเอง
export async function scanClearPreview({ qr = null, partUnitId = null }) {
  const { data, error } = await supabase.rpc("scan_clear_preview", { p_token: authToken(), p_qr: qr, p_part_unit_id: partUnitId });
  if (error) { console.warn("scan_clear_preview error", error); flagAuth(error); throw error; }
  return data;
}
export async function scanClear({ partUnitId, recordId, reason, note, includeLater = false, clientId }) {
  const { data, error } = await supabase.rpc("scan_clear", {
    p_token: authToken(), p_part_unit_id: partUnitId, p_record_id: recordId, p_reason_code: reason, p_note: note || null,
    p_include_later: includeLater, p_client_id: clientId || null,
  });
  if (error) { console.warn("scan_clear error", error); flagAuth(error); throw error; }
  return data;
}
// ล้างสแกน "ทั้งชุด Release" — ทุก Part ใน (project + release_order) เดียวกัน
export async function clearScansReleaseGroup(projectId, releaseOrder, { preview = false } = {}) {
  const { data, error } = await supabase.rpc("authz_clear_scans_release_group", { p_token: authToken(), p_project_id: projectId, p_release_order: releaseOrder ?? null, p_preview: preview });
  if (error) { console.warn("clearScansReleaseGroup error", error); flagAuth(error); throw error; }
  return data;
}

const UNIT_SELECT = "*, part_master(*, projects(code, name, status)), release:releases(*)";

// หา part_unit จาก QR · ออนไลน์ = ถาม DB + เก็บแคช · ออฟไลน์/เน็ตมีปัญหา = อ่านแคช
// lastQrLookupOffline() ให้หน้าเครื่องบอก "ไม่มีข้อมูลในเครื่อง" แทน "ไม่พบในระบบ"
let _lastQrFromCache = false;
export const lastQrLookupOffline = () => _lastQrFromCache;
export async function findUnitByQr(qrCode) {
  const qr = String(qrCode || "").trim();
  _lastQrFromCache = false;
  if (!qr) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    _lastQrFromCache = true;
    return await getCachedUnitAny(qr);                    // ออฟไลน์ → แคช (QR ตรง · ไม่มี = แม่แบบของแถว Release)
  }
  const { data, error } = await supabase
    .from("part_units").select(UNIT_SELECT).eq("qr_code", qr).maybeSingle();
  if (error) {
    console.warn("findUnitByQr error", error);
    _lastQrFromCache = true;
    return (await getCachedUnitAny(qr)) || null;          // เน็ตสะดุด → ลองแคช
  }
  if (data) cacheUnit(data);                              // เก็บไว้ใช้ตอนเน็ตหลุด
  else uncacheUnit(qr);                                   // Modify: QR ถูกยกเลิก/ลบแล้ว → เอาออกจากแคช (ออฟไลน์จะไม่สแกนผ่าน)
  return data;
}

// ── Release Modify (M-01, M-02 …) · migration-release-modify.sql ─────────────────
// ประวัติ M + ต้นฉบับ M-00 + ขีดจำกัดต่อ Part (ทำแล้ว / QR ที่ยังไม่ใช้) ของ Release Order
export async function getReleaseModifyInfo(projectId, releaseOrder) {
  const { data, error } = await supabase.rpc("get_release_modify_info", { p_project_id: projectId, p_release_order: releaseOrder });
  if (error) {
    console.warn("get_release_modify_info error", error);
    return { ok: false, reason: isMissingFnErr(error) ? "not_installed" : "error", message: error.message };
  }
  return data || { ok: false, reason: "error" };
}
// บันทึก Modify ทั้งชุด (admin) — ทุกรายการใน transaction เดียว (พังรายการไหน = ไม่บันทึกเลยสักรายการ)
export async function applyReleaseModify({ projectId, releaseOrder, versionNo, reason, items, docDate }) {
  const args = {
    p_token: authToken(), p_project_id: projectId, p_release_order: releaseOrder,
    p_version_no: versionNo == null ? null : Number(versionNo), p_reason: reason, p_items: items || [],
  };
  if (docDate) args.p_doc_date = docDate;   // วันที่ของ M ตามเอกสาร (YYYY-MM-DD) · migration-release-modify-revert.sql
  const { data, error } = await supabase.rpc("apply_release_modify", args);
  if (error) {
    console.warn("apply_release_modify error", error);
    flagAuth(error);
    return { ok: false, reason: isMissingFnErr(error) ? (docDate ? "date_not_installed" : "not_installed") : "error", message: error.message };
  }
  return data || { ok: false, reason: "error" };
}
// ยกเลิก M / ย้อนกลับเวอร์ชัน (admin) · migration-release-modify-revert.sql
//   mode "cancel" + version "M-03" = ยกเลิกเฉพาะ M-03 · mode "rollback" + version "M-01" = ยกเลิกทุก M ที่เลขสูงกว่า (M-00 = กลับต้นฉบับ)
//   dryRun = ดูผลก่อน (ไม่บันทึก)
export async function revertReleaseModify({ projectId, releaseOrder, mode, version, reason, dryRun = false, docDate = null }) {
  const { data, error } = await supabase.rpc("revert_release_modify", {
    p_token: authToken(), p_project_id: projectId, p_release_order: releaseOrder,
    p_mode: mode, p_version: version, p_reason: reason || "", p_dry_run: !!dryRun, p_doc_date: docDate || null,
  });
  if (error) {
    console.warn("revert_release_modify error", error);
    flagAuth(error);
    return { ok: false, reason: isMissingFnErr(error) ? "revert_not_installed" : "error", message: error.message };
  }
  return data || { ok: false, reason: "error" };
}
// target "modify" = วันที่ของ M · "revert" = วันที่ยกเลิก · admin · เก็บประวัติ เดิม → ใหม่
export async function setReleaseModDate({ modId, target = "modify", date, note = "" }) {
  const { data, error } = await supabase.rpc("set_release_mod_date", {
    p_token: authToken(), p_mod_id: modId, p_target: target, p_date: date, p_note: note || null,
  });
  if (error) {
    console.warn("set_release_mod_date error", error);
    flagAuth(error);
    return { ok: false, reason: isMissingFnErr(error) ? "date_not_installed" : "error", message: error.message };
  }
  return data || { ok: false, reason: "error" };
}
// หน้าเครื่อง: QR นี้เคยถูกยกเลิกใน Modify ไหม (ออนไลน์เท่านั้น · ไม่มี migration = คืน null เงียบๆ)
export async function lookupCancelledQr(qr) {
  const q = String(qr || "").trim();
  if (!q) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  try {
    const { data, error } = await supabase.rpc("lookup_cancelled_qr", { p_qr: q });
    if (error) return null;
    return data && data.found ? data : null;
  } catch { return null; }
}

// ผู้ใช้เลือกแค่โปรเจค ระบบ resolve unit เอง · คืน [{ pmId, code, name, partName, length, doneCount, unit }] เรียงยังไม่เคยทำก่อน · [] ถ้าไม่พบ/ออฟไลน์
// done = จำนวนครั้งที่ขั้นตอนนี้เคยทำในโปรเจค (ที่ทำแล้วยังเลือกได้ ไว้แก้งานเสีย)
// unit ตัวแทน = ชิ้นของ release ที่ยังทำอยู่ (record ล่าสุดของขั้นตอน) ไม่งั้นชิ้นแรกของโปรเจค
export async function findManualPartOptions(partNo, operationId = null) {
  const p = String(partNo || "").trim();
  if (!p) return [];
  if (typeof navigator !== "undefined" && navigator.onLine === false) return [];  // ต้องมีเน็ต
  // 1) part_master (1 ต่อ 1 โปรเจค) ที่ part_no ตรง
  const { data: pms, error: e1 } = await supabase
    .from("part_master").select("id, part_no, part_name, default_length_mm, projects(code, name, status)")
    .ilike("part_no", p);   // ilike แค่ดึงตัวเลือก (_ % เป็น wildcard) → เทียบตรงข้างล่าง
  if (e1) { console.warn("findManualPartOptions (part_master) error", e1); return []; }
  // ตัดโปรเจคที่ "ปิดแล้ว" ออก — บันทึกไม่ได้อยู่แล้ว ไม่ต้องให้เลือก (ถ้าต้องแก้งาน ให้แอดมินเปิดโปรเจคก่อน)
  const masters = (pms || []).filter((m) => samePartNo(m.part_no, p) && m.projects?.status !== "closed");
  if (!masters.length) return [];
  const ids = masters.map((m) => m.id);
  // 2) ชิ้นงานของทุก part_master (ไว้ resolve + เอาความยาวเฉพาะชิ้น)
  const { data: units } = await supabase.from("part_units").select(UNIT_SELECT)
    .in("part_master_id", ids).order("unit_no", { ascending: true });
  const allUnits = units || [];
  // 3) บันทึกของ "ขั้นตอนนี้" (ไว้หา doneCount + release ที่ยังทำอยู่ ต่อโปรเจค)
  let recs = [];
  if (operationId) {
    const { data: r } = await supabase.from("machine_records")
      .select("part_master_id, release_id, recorded_at")
      .in("part_master_id", ids).eq("operation_id", operationId)
      .order("recorded_at", { ascending: false });
    recs = r || [];
  }
  const out = [];
  for (const m of masters) {
    const mUnits = allUnits.filter((u) => u.part_master_id === m.id);
    if (!mUnits.length) continue;                          // ไม่มีชิ้น = บันทึกไม่ได้ → ข้าม
    const mRecs = recs.filter((r) => r.part_master_id === m.id);   // เรียงใหม่→เก่าอยู่แล้ว
    let unit = null;
    if (mRecs.length && mRecs[0].release_id) unit = mUnits.find((u) => u.release_id === mRecs[0].release_id) || null;
    if (!unit) unit = mUnits[0];                           // ยังไม่เคยทำ → ชิ้นแรกของโปรเจค
    out.push({
      pmId: m.id, code: m.projects?.code || "", name: m.projects?.name || "",
      partName: m.part_name || "", length: unit.length_mm ?? m.default_length_mm,
      doneCount: mRecs.length, lastTs: mRecs[0]?.recorded_at || null, unit,
    });
  }
  // ยังไม่เคยทำขั้นตอนนี้ (0) ขึ้นก่อน · ในกลุ่มเดียวกันเรียง "งานล่าสุด" ขึ้นก่อน (โปรเจคที่กำลังทำลอยขึ้น)
  out.sort((a, b) => {
    const af = a.doneCount === 0 ? 0 : 1, bf = b.doneCount === 0 ? 0 : 1;
    if (af !== bf) return af - bf;
    return String(b.lastTs || "").localeCompare(String(a.lastTs || ""));
  });
  return out;
}

// โหลดชิ้นงานล่วงหน้ามาเก็บในเครื่อง (เรียกตอนออนไลน์) เพื่อให้สแกนออฟไลน์เจอข้อมูล
// จำกัดจำนวนไว้กันหน่วง — ดึงล็อตล่าสุดก่อน (โอกาสถูกสแกนสูงสุด)
let _prefetchingUnits = false;
// โหลดล่วงหน้าไม่เกิน 1 ครั้ง / 20 นาทีต่อเครื่อง — ไม่งั้นเน็ตกระพริบทีเดียวทุกแท็บเล็ตยิงคำขอหนักพร้อมกัน · force = บังคับโหลด
const PREFETCH_AT_KEY = "mls-prefetch-units-at";
const PREFETCH_EVERY_MS = 20 * 60 * 1000;
export async function prefetchUnitsForOffline(limit = 4000, { force = false } = {}) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
  if (_prefetchingUnits) return 0;                 // กันรันซ้อน (mount + online event) โหลดหลายพันแถวซ้ำ
  if (!force) {
    try { const at = Number(localStorage.getItem(PREFETCH_AT_KEY)) || 0; if (Date.now() - at < PREFETCH_EVERY_MS) return 0; } catch { /* ignore */ }
  }
  _prefetchingUnits = true;
  try {
    const pageSize = 1000; let from = 0; let total = 0;
    for (; from < limit;) {
      const { data, error } = await supabase
        .from("part_units").select(UNIT_SELECT)
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(from, Math.min(from + pageSize, limit) - 1);
      if (error) { console.warn("prefetchUnits error", error); break; }
      if (!data || !data.length) break;
      await cacheUnitsBulk(data);
      if (from === 0) { try { localStorage.setItem(PREFETCH_AT_KEY, String(Date.now())); } catch { /* ignore */ } }
      total += data.length;
      if (data.length < pageSize) break;
      from += pageSize;
    }
    // แม่แบบ 1 ก้อนต่อแถว Release (ไม่ใช่ทุก QR) → สแกนออฟไลน์เจอทุกป้ายของงานที่ปล่อยใน 400 วัน · ไม่เอาโปรเจคปิด / แถวยกเลิก
    try {
      const since = new Date(Date.now() - 400 * 86400000).toISOString();
      const PM = "id, project_id, part_no, part_name, material, unit_weight, routing, created_at, default_length_mm, mdf_no, rev, inventory_code, kind, projects(code, name, status)";
      for (let f = 0; f < 30000; f += 1000) {
        const { data, error } = await supabase.from("releases").select(`*, part_master(${PM})`)
          .gte("release_date", since).is("mod_cancelled_at", null).order("release_date", { ascending: false }).order("id", { ascending: true }).range(f, f + 999);
        if (error || !data || !data.length) break;
        const tpls = data.filter((r) => r.part_master && !(r.part_master.projects && r.part_master.projects.status === "closed"))
          .map(({ part_master, ...rel }) => ({ release_id: rel.id, part_master_id: rel.part_master_id, weight: rel.unit_weight ?? null, status: "released", part_master, release: rel }));
        await cacheReleaseTemplates(tpls);
        if (data.length < 1000) break;
      }
    } catch (e) { console.warn("prefetch release templates", e); }
    // Modify: QR ที่ถูกยกเลิก → ลบจากแคช กันเครื่องออฟไลน์สแกนผ่าน
    try {
      const { data: gone, error: gErr } = await supabase.rpc("list_cancelled_qr", { p_limit: 5000 });
      if (!gErr && Array.isArray(gone) && gone.length) await uncacheUnitsBulk(gone);
    } catch { /* ยังไม่ได้รัน migration → ข้าม */ }
    return total;
  } finally { _prefetchingUnits = false; }
}

// จำนวนที่บันทึกไปแล้วของล็อต/รีลีสนี้ (รวมทุกครั้งที่หน้าเครื่องกด SAVE)
// ใช้ทำ running number บนป้ายหน้าเครื่อง เช่น "101 OF 500"
//   ออนไลน์ = ยอดจริงจาก DB + งานที่ยังค้างคิว (ยังไม่ซิงค์) แล้ว snapshot ไว้
//   ออฟไลน์ = snapshot ล่าสุด + งานที่ค้างคิว
export async function getReleaseProgress(releaseId, operationId = null) {
  if (!releaseId) return 0;
  // นับ "แยกตามขั้นตอน (operation) ของเครื่องนี้" — เครื่องตัด/เจาะ/บาก มีตัวนับของตัวเอง
  // ยึดตามเครื่องจักรเป็นหลัก: เจาะไปกี่ชิ้น OF จำนวนสั่ง โดยไม่รวมยอดของขั้นตอนอื่น
  const key = releaseId + (operationId ? "|" + operationId : "");
  // นับงานค้างคิวเฉพาะขั้นตอนนี้ (กันเครื่องหลายขั้นตอนนับข้ามกันตอนออฟไลน์)
  const queued = queuedQtyForRelease(releaseId, operationId);
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return (await getCachedProgress(key)) + queued;
  }
  // รวมยอดฝั่ง server ครั้งเดียว (station_progress) ไม่ต้องโหลดทุกแถว
  const sp = await stationProgressRpc({ releaseId, operationId });
  if (sp.ok) {
    setCachedProgress(key, sp.done);
    return sp.done + queued;
  }
  if (sp.error) return (await getCachedProgress(key)) + queued;
  // ยังไม่รัน migration-audit-round11.sql → แบ่งหน้า + เรียงด้วย id กันแถวซ้ำ/หาย
  let done = 0; const pageSize = 1000; let from = 0;
  for (;;) {
    let q = supabase.from("machine_records").select("quantity").eq("release_id", releaseId);
    if (operationId) q = q.eq("operation_id", operationId);   // เฉพาะขั้นตอนของเครื่องนี้
    q = q.order("id", { ascending: true }).range(from, from + pageSize - 1);
    const { data, error } = await q;
    if (error) {
      console.warn("getReleaseProgress error", error);
      return (await getCachedProgress(key)) + queued;
    }
    done += (data || []).reduce((s, r) => s + (Number(r.quantity) || 0), 0);
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }
  setCachedProgress(key, done);                           // snapshot ไว้ใช้ออฟไลน์ (แยกตาม operation)
  return done + queued;
}

// station_progress RPC → { ok, done, unitOpCount, lock } · ยังไม่ติดตั้ง = { ok:false, missing:true } · พลาด = { ok:false, error }
let _spMissing = false;
async function stationProgressRpc({ releaseId, operationId, machineId = null, partUnitId = null, sinceIso = null }) {
  if (_spMissing) return { ok: false, missing: true };
  const { data, error } = await supabase.rpc("station_progress", {
    p_release_id: releaseId, p_operation_id: operationId || null, p_machine_id: machineId || null,
    p_part_unit_id: partUnitId || null, p_since: sinceIso || null,
  });
  if (error) {
    if (isMissingFnErr(error)) { _spMissing = true; return { ok: false, missing: true }; }
    console.warn("station_progress error", error);
    return { ok: false, error };
  }
  return {
    ok: true,
    done: Number(data?.done) || 0,
    unitOpCount: Number(data?.unit_op_count) || 0,
    lock: { finishedExists: !!data?.finished_exists, inProcessExists: !!data?.inprocess_exists },
    // holder = ใครบันทึกป้ายนี้ขั้นตอนนี้คนแรก (ไม่มี = null) · scope = unit / lot / null (ป้ายเก่า) · ฐานก่อนชุด 3 = null ทั้งคู่
    holder: data?.unit_holder || null,
    scope: data?.label_scope || null,
  };
}

// ข้อมูลตอนสแกนในคำขอเดียว คืน { done (รวมคิวแล้ว), dup, lock } · ออฟไลน์/พลาด = snapshot + ไม่ล็อก (fail-open)
export async function getStationScanInfo({ releaseId, operationId, machineId, partUnitId, sinceIso }) {
  const none = { finishedExists: false, inProcessExists: false };
  if (!releaseId || !operationId) return { done: null, dup: 0, lock: none };
  const key = releaseId + "|" + operationId;
  const queued = queuedQtyForRelease(releaseId, operationId);
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline) return { done: (await getCachedProgress(key)) + queued, dup: 0, lock: none };
  const sp = await stationProgressRpc({ releaseId, operationId, machineId, partUnitId, sinceIso });
  if (sp.ok) {
    setCachedProgress(key, sp.done);
    return { done: sp.done + queued, dup: sp.unitOpCount, lock: machineId ? sp.lock : none, holder: sp.holder, scope: sp.scope };
  }
  // ยังไม่ติดตั้ง/พลาด → แยกคำขอ แต่ยิงพร้อมกัน
  const [done, dup, lock] = await Promise.all([
    getReleaseProgress(releaseId, operationId),
    partUnitId ? countUnitOpRecords(partUnitId, operationId) : Promise.resolve(0),
    machineId ? getScanStatusLock(releaseId, operationId, machineId, sinceIso) : Promise.resolve(none),
  ]);
  return { done, dup, lock };
}

// นับว่าชิ้นนี้ (part_unit) เคยถูกบันทึก "ขั้นตอนนี้" ไปแล้วกี่ครั้ง — ใช้เตือน rework ตอนสแกน
// คืน 0 เมื่อไม่มี/ออฟไลน์/ผิดพลาด (ไม่บล็อกการทำงาน — แค่ข้อมูลเสริมสำหรับเตือน)
export async function countUnitOpRecords(partUnitId, operationId) {
  if (!partUnitId || !operationId) return 0;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
  const { count, error } = await supabase
    .from("machine_records")
    .select("id", { count: "exact", head: true })
    .eq("part_unit_id", partUnitId)
    .eq("operation_id", operationId);
  if (error) { console.warn("countUnitOpRecords error", error); return 0; }
  return count || 0;
}

// ── สถานะที่ "ล็อกไว้" ของ (release + ขั้นตอน + เครื่อง) สำหรับกฎเลือกสถานะหน้าเครื่อง ──
//   finishedExists  = เคยกด Finished ไปแล้ว → บังคับให้เลือกได้เฉพาะ Finished (กันย้อนกลับเป็น In Process)
//   inProcessExists = เคยกด In Process ไปแล้ว → เลือก Finished ได้เมื่อ "ครบตามจำนวน" เท่านั้น
// fail-open: ออฟไลน์ / พารามิเตอร์ไม่ครบ / error → { false, false } (ไม่ล็อก ไม่บล็อกการบันทึกงาน)
// sinceIso = เวลาที่ "เพิ่มจำนวน" ล่าสุด (releases.mod_qty_at) → นับเฉพาะบันทึกหลังจากนั้น
//   (เคยกด Finished ไปแล้ว แต่ออฟฟิศเพิ่มจำนวน → ปลดล็อกให้เลือก In Process ได้อีก)
export async function getScanStatusLock(releaseId, operationId, machineId, sinceIso = null) {
  const none = { finishedExists: false, inProcessExists: false };
  if (!releaseId || !operationId || !machineId) return none;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return none;
  try {
    const q = (st) => {
      let b = supabase
        .from("machine_records")
        .select("id", { count: "exact", head: true })
        .eq("release_id", releaseId)
        .eq("operation_id", operationId)
        .eq("machine_id", machineId)
        .eq("status", st);
      if (sinceIso && st === "finished") b = b.gte("recorded_at", sinceIso);   // เฉพาะล็อก Finished (In Process ยังนับทั้งหมด)
      return b;
    };
    const [fin, inp] = await Promise.all([q("finished"), q("inprocess")]);
    if (fin.error || inp.error) { console.warn("getScanStatusLock error", fin.error || inp.error); return none; }
    return { finishedExists: (fin.count || 0) > 0, inProcessExists: (inp.count || 0) > 0 };
  } catch (e) { console.warn("getScanStatusLock exception", e); return none; }
}

// ลบทั้งโปรเจค พร้อม Part Master / Release / QR / ประวัติสแกนทั้งหมดที่อยู่ใต้โปรเจคนั้น
// (ลบจากลูกไปหาแม่ตามลำดับ FK: scan_logs → part_units → releases → part_master → projects)
// Caller ต้องแจ้งเตือนผู้ใช้ก่อนเสมอ — ฟังก์ชันนี้ไม่เช็คว่ามีการสแกนไปแล้วหรือยัง
export async function deleteProjectCascade(projectId) {
  // cascade (scan_logs → part_units → releases → part_master → projects) ใน RPC เดียว
  const { error } = await supabase.rpc("authz_delete_project", { p_token: authToken(), p_project_id: projectId });
  if (error) { console.warn("deleteProjectCascade error", error); flagAuth(error); throw error; }
}

// ใช้ประเมินก่อนลบ/แก้ไขโปรเจค — บอกว่าใต้โปรเจคนี้มี Part/Release/QR ที่สแกนแล้วกี่ชิ้น
export async function getProjectImpact(projectId) {
  // RPC เดียว รวมงานหน้าเครื่องด้วย · ไม่มี RPC = นับเอง และ stationRecords = null (ไม่ทราบ)
  {
    const { data, error } = await supabase.rpc("project_delete_impact", { p_project_id: projectId });
    if (!error && data) {
      return {
        partCount: Number(data.part_count) || 0, releaseCount: Number(data.release_count) || 0,
        unitCount: Number(data.unit_count) || 0, scannedCount: Number(data.scanned_count) || 0,
        stationRecords: Number(data.station_records) || 0, stationPieces: Number(data.station_pieces) || 0,
      };
    }
    if (error && !isMissingFnErr(error)) {
      console.warn("project_delete_impact error", error);
      const e = new Error("impact_unknown: อ่านจำนวนข้อมูลที่จะถูกลบไม่ได้ — ลองใหม่อีกครั้ง (ยังไม่ได้ลบอะไร)");
      e.code = "impact_unknown"; throw e;
    }
  }
  // นับด้วย count query (head:true) + inner join ไม่ดึง id มานับ — PostgREST ตัดที่ 1000 แถวเงียบ ๆ
  // ยอดต่ำกว่าจริงทำให้ด่านยืนยันลบ (พิมพ์รหัส) อ่อนลง
  const [pc, rc, uc, sc] = await Promise.all([
    supabase.from("part_master").select("id", { count: "exact", head: true }).eq("project_id", projectId),
    supabase.from("releases").select("id, part_master!inner(project_id)", { count: "exact", head: true }).eq("part_master.project_id", projectId),
    supabase.from("part_units").select("id, part_master!inner(project_id)", { count: "exact", head: true }).eq("part_master.project_id", projectId),
    supabase.from("part_units").select("id, part_master!inner(project_id)", { count: "exact", head: true }).eq("part_master.project_id", projectId).neq("status", "released"),
  ]);
  // อ่านพลาด (เน็ต/5xx/timeout) ห้ามถือว่า 0 — ด่านยืนยันลบจะหายและประวัติสแกนถูกลบได้ → throw
  // เทส: test_63_src_sync (ข้อ 6)
  const bad = [pc, rc, uc, sc].find((x) => x.error || x.count == null);
  if (bad) {
    console.warn("getProjectImpact error", bad.error);
    const e = new Error("impact_unknown: อ่านจำนวนข้อมูลที่จะถูกลบไม่ได้ — ลองใหม่อีกครั้ง (ยังไม่ได้ลบอะไร)");
    e.code = "impact_unknown";
    throw e;
  }
  return {
    partCount: pc.count || 0,
    releaseCount: rc.count || 0,
    unitCount: uc.count || 0,
    scannedCount: sc.count || 0,
    stationRecords: null,   // ไม่ทราบ (ยังไม่ได้รัน migration รอบ 11)
  };
}

// จำนวนบันทึกงานหน้าเครื่องของ Release หนึ่ง (ใช้ยืนยันก่อนลบ) — อ่านไม่ได้ = โยน error (ห้ามถือว่า 0)
// เทส: test_63_src_sync (ข้อ 6)
export async function countReleaseStationRecords(releaseId) {
  const { count, error } = await supabase.from("machine_records")
    .select("id", { count: "exact", head: true }).eq("release_id", releaseId).gt("quantity", 0);
  if (error || count == null) { console.warn("countReleaseStationRecords error", error); throw (error || new Error("count_failed")); }
  return count;
}
// กรองที่ฐานข้อมูล (โหลดทุกโปรเจคหนักมาก): { projectId } · { releaseOrder } = เฉพาะเลขใบ · { ids } = เฉพาะแถว
export async function getReleasesFull(opts = {}) {
  const { projectId = null, releaseOrder = null, ids = null } = opts || {};
  // แบ่งหน้า 1000 กัน PostgREST ตัดเงียบ ๆ (releases เกิน 1000 ได้)
  // หน้าไหนโหลดพลาด = โยน error ไม่คืนรายการไม่ครบ
  const mk = (withCount) => supabase
    .from("releases")
    .select(`*, part_master${projectId ? "!inner" : ""}(part_no, part_name, kind, routing, project_id, material, projects(code, name, status)), employee:employees(name)`, withCount ? { count: "exact" } : undefined)
    .match(projectId ? { "part_master.project_id": projectId } : {})
    .match(releaseOrder ? { release_order: releaseOrder } : {})
    .order("release_date", { ascending: false })
    .order("id", { ascending: true });   // release_date ซ้ำได้ + แบ่งหน้า OFFSET = แถวซ้ำ/หาย → ต่อท้ายด้วย id
  try {
    if (ids) {   // ตาม id: ทีละ 150 (URL ไม่ยาวเกิน)
      const u = [...new Set(ids)]; let out = [];
      for (let i = 0; i < u.length; i += 150) { const r = await mk(false).in("id", u.slice(i, i + 150)); if (r.error) throw r.error; out = out.concat(r.data || []); }
      return out;
    }
    return await fetchAllPages(mk);
  }
  catch (error) { console.warn("getReleasesFull error", error); flagAuth(error); throw error; }
}

// สถิติ part_units (total / finished / in_progress) จัดกลุ่มตาม release_id
// ใช้ในหน้า Release Detail แสดงความคืบหน้าต่อ Part
export async function getUnitStatsByReleaseIds(releaseIds) {
  if (!releaseIds || releaseIds.length === 0) return {};
  // นับที่ฝั่ง DB (group by) — ไม่ติดเพดาน 1,000 แถวเหมือนการดึงมานับใน browser
  const { data, error } = await supabase.rpc("release_unit_stats", { p_release_ids: releaseIds });
  if (error) { console.warn("release_unit_stats error", error); return {}; }
  const stats = {};
  for (const r of data || []) {
    stats[r.release_id] = {
      total: Number(r.total) || 0,
      finished: Number(r.finished) || 0,
      inProgress: Number(r.in_progress) || 0,
    };
  }
  return stats;
}

// ความคืบหน้า "แยกตามขั้นตอน" ต่อ Release (จากงานหน้าเครื่อง machine_records)
// คืน { <release_id>: [ {op, seq, done, finished}, ... ] } — ดู release_op_progress RPC
export async function getReleaseOpProgress(releaseIds) {
  if (!releaseIds || releaseIds.length === 0) return {};
  const { data, error } = await supabase.rpc("release_op_progress", { p_release_ids: releaseIds });
  if (error) { console.warn("release_op_progress error", error); return {}; }
  return data || {};
}

// ความคืบหน้าของ Release "แยกตามเครื่องจักร" (พาร์ทนี้ทำจากเครื่องไหน ขั้นตอนไหน กี่ชิ้น สถานะอะไร)
// คืน array: [ { machine_id, code, name, done, finished, caps:[{name,seq,used}] }, ... ] เรียงเครื่องที่ทำมากสุดก่อน
// ดู release_machine_progress RPC (migration-release-machine-progress.sql)
export async function getReleaseMachineProgress(releaseId) {
  if (!releaseId) return [];
  const { data, error } = await supabase.rpc("release_machine_progress", { p_release_ids: [releaseId] });
  if (error) { console.warn("release_machine_progress error", error); return []; }
  const arr = data && (data[releaseId] ?? data[String(releaseId)]);
  return Array.isArray(arr) ? arr : [];
}

// ชนิดป้าย QR ต่อ Release บันทึกตอนพิมพ์ (migration-label-scope.sql) · scopes = { <release_id>: "unit" | "lot" }
// ยังไม่รัน SQL → { ok:false, reason:"not_installed" } (แอปจำในเครื่องแทน)
let _labelScopeMissing = false;
export async function saveReleaseLabelScopes(scopes) {
  const keys = Object.keys(scopes || {});
  if (!keys.length) return { ok: true, updated: 0 };
  if (_labelScopeMissing) return { ok: false, reason: "not_installed" };
  const { data, error } = await supabase.rpc("release_set_label_scope", { p_token: authToken(), p_scopes: scopes });
  if (error) {
    if (isMissingFnErr(error)) { _labelScopeMissing = true; return { ok: false, reason: "not_installed" }; }
    console.warn("release_set_label_scope error", error);
    return { ok: false, reason: "error", message: error.message };
  }
  return data && typeof data === "object" ? data : { ok: true };
}

// ความยาว material (หน้าเครื่อง) ที่ใช้จริง ต่อ Release — จาก machine_records.material_length_mm
// คืน { <release_id>: [ ความยาว, ... ] } (ค่าไม่ซ้ำ) · ดู release_material_lengths RPC
export async function getReleaseMaterialLengths(releaseIds) {
  if (!releaseIds || releaseIds.length === 0) return {};
  const { data, error } = await supabase.rpc("release_material_lengths", { p_release_ids: releaseIds });
  if (error) { console.warn("release_material_lengths error", error); return {}; }
  return data || {};
}

// เปลี่ยนสถานะงานหน้าเครื่องของ (Release + เครื่อง) เป็น finished / inprocess (admin/office/supervisor)
// ดู set_release_machine_status RPC · คืน { ok, updated } หรือโยน error
export async function setReleaseMachineStatus(releaseId, machineId, status) {
  const { data, error } = await supabase.rpc("set_release_machine_status", {
    p_token: authToken(), p_release_id: releaseId, p_machine_id: machineId, p_status: status,
  });
  if (error) { console.warn("set_release_machine_status error", error); flagAuth(error); throw error; }
  if (data && data.ok === false) throw new Error(data.reason || "failed");
  return data || { ok: true };
}

// แก้ "ความยาว material" (machine_records.material_length_mm) ของทุกสแกนใน Release ให้เป็นค่าเดียว
// ใช้ในหน้า Edit Release (แอดมิน/ออฟฟิศ) — material_length_mm เป็นข้อมูลประกอบ ไม่กระทบน้ำหนัก/จำนวน/ยอด
// ดู migration-set-release-material-length.sql
export async function setReleaseMaterialLength(releaseId, length) {
  const { data, error } = await supabase.rpc("set_release_material_length", {
    p_token: authToken(), p_release_id: releaseId, p_length: Number(length),
  });
  if (error) { console.warn("set_release_material_length error", error); flagAuth(error); throw error; }
  if (data && data.ok === false) throw new Error(data.reason || "failed");
  return data || { ok: true };
}

// แก้ "1 การสแกน" ครบทุกช่องรายสแกน (แอดมิน) — จำนวน/น้ำหนัก/เวลา/สถานะ/วันเวลา/ขั้นตอน · ดู migration-edit-scan.sql
// qty=0 → ลบทั้งสแกน · weight=null → คิดอัตโนมัติจากจำนวน · ช่องอื่น null = ไม่แก้
export async function editScan(partUnitId, scannedAt, opts = {}) {
  const { qty, weight, secs, status, recordedAt, opIds, matLen, slowReason, slowNote, machineId } = opts;
  const args = {
    p_token: authToken(),
    p_part_unit_id: partUnitId,
    p_scanned_at: scannedAt || null,
    p_new_qty: Number(qty),
    p_weight: weight == null || weight === "" ? null : Number(weight),
    p_process_seconds: secs == null ? null : Math.round(Number(secs)),
    p_status: status || null,
    p_recorded_at: recordedAt || null,
    p_operation_ids: opIds && opIds.length ? opIds : null,
    p_material_length_mm: matLen == null || matLen === "" ? null : Number(matLen),
    p_slow_reason: slowReason == null ? null : String(slowReason),   // null = ไม่แตะ · '' = ล้าง
    p_slow_note: slowNote == null ? null : String(slowNote),
  };
  // ยังไม่ได้รัน migration-edit-scan-machine.sql (ไม่มี p_machine_id) = ส่งแบบไม่ระบุเครื่อง
  let { data, error } = await supabase.rpc("edit_scan", machineId ? { ...args, p_machine_id: machineId } : args);
  if (error && machineId && isMissingFnErr(error)) ({ data, error } = await supabase.rpc("edit_scan", args));
  if (error) { console.warn("edit_scan error", error); flagAuth(error); throw error; }
  if (data && data.ok === false) throw new Error(editScanText(data));
  return data || { ok: true };
}

// ── รายงานปัญหาหน้าเครื่อง (เครื่องหยุด + รอบที่ช้า) · ดู migration-machine-reports.sql ──
// อ่านการหยุดที่ยังเปิดอยู่ (กู้สถานะตอนรีโหลด) → { open, reason, note, started_at } · พลาด = ถือว่าไม่หยุด
export async function getOpenDowntime(machineId) {
  const { data, error } = await supabase.rpc("get_open_downtime", { p_token: authToken(), p_machine_id: machineId });
  if (error) { console.warn("get_open_downtime error", error); return { ok: false, open: false }; }
  return data || { ok: true, open: false };
}
// รายการรายงานของเครื่องนี้ ตั้งแต่ since (คนงานหน้าเครื่องดูได้) → { downtime:[...], slow:[...] } · พลาด = ว่าง
export async function listMachineReports(machineId, since) {
  const { data, error } = await supabase.rpc("list_machine_reports", { p_token: authToken(), p_machine_id: machineId, p_since: since });
  if (error) { console.warn("list_machine_reports error", error); return { ok: false, downtime: [], slow: [] }; }
  return data || { ok: true, downtime: [], slow: [] };
}
// สรุปรายงานปัญหาให้แอดมิน (ตั้งแต่เวลา since) → { downtime:[...], slow:[...] }
export async function machineReportSummary(since) {
  const { data, error } = await supabase.rpc("machine_report_summary", { p_token: authToken(), p_since: since });
  if (error) { console.warn("machine_report_summary error", error); flagAuth(error); throw error; }
  if (data && data.ok === false) throw new Error(data.reason || "failed");
  return data || { ok: true, downtime: [], slow: [] };
}

// แจ้งหยุด / พร้อมทำงาน / เหตุผลรอบช้า ทำออฟไลน์ได้: เข้าคิวในเครื่องก่อน (เวลาที่กดจริง + client_id) แล้วส่งตามลำดับ (หยุด → พร้อม ไม่สลับกัน)
// ส่งซ้ำ (ตอบกลับหาย) = server คืนผลเดิม ไม่สร้างซ้ำ · ดู migration-round13.sql
// ev = { kind: 'stop'|'ready'|'slow', machine_id, reason, note, op_id, rec_id, rec_client, at, qid, owner, ts, attempts }
const EV_Q_KEY = "mls-stn-events";
const evListeners = new Set();
let _evMem = null;   // สำรองเมื่อ localStorage ใช้ไม่ได้
// เขียน localStorage ไม่ได้ (เต็ม) = ของในหน่วยความจำใหม่กว่า ไม่งั้นอ่านได้รายการเก่าแล้วเรื่องใหม่หายเงียบ
// เขียนได้ = อ่านจากที่เก็บตามปกติ ให้แท็บอื่นเห็นรายการเดียวกัน
let _evMemDirty = false;
function evRead() {
  if (_evMemDirty && _evMem) return _evMem;
  try { const raw = localStorage.getItem(EV_Q_KEY); if (raw) return JSON.parse(raw) || []; return _evMem || []; } catch { return _evMem || []; }
}
// คืน true = เก็บลงเครื่องได้
function evWrite(a) {
  _evMem = a;
  let ok = true;
  try { localStorage.setItem(EV_Q_KEY, JSON.stringify(a)); _evMemDirty = false; }
  catch (e) {
    ok = false; _evMemDirty = true;
    console.warn("evWrite failed (storage full?)", e);
    try { window.dispatchEvent(new CustomEvent("mls-storage-full")); } catch (_) { /* ignore */ }
  }
  evListeners.forEach((f) => { try { f(a.length); } catch (_) { /* ignore */ } });
  return ok;
}
export function onStationEvents(cb) { evListeners.add(cb); return () => evListeners.delete(cb); }
// จำนวนเรื่องที่ยังไม่ส่ง (ของบัญชีนี้ · ถ้าระบุเครื่อง = เฉพาะเครื่องนั้น)
export function stationEventsPending(machineId = null) {
  const me = sessionUser();
  return evRead().filter((it) => ownedByMe(it, me) && (!machineId || it.machine_id === machineId)).length;
}
const _evResults = new Map();   // qid → ผลจาก server (ให้ผู้ส่งรู้ผลหลัง flush)
let _evFlushP = null;   // รอบส่งที่กำลังทำอยู่ (เรียกซ้อน = รอรอบเดิม)
export function flushStationEvents() {
  if (_evFlushP) return _evFlushP;
  _evFlushP = _flushStationEvents().catch((e) => { console.warn("flushStationEvents", e); }).finally(() => { _evFlushP = null; });
  return _evFlushP;
}
async function _flushStationEvents() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const tok = authToken(); if (!tok) return;
  const me = sessionUser();
  const mine = evRead().filter((it) => ownedByMe(it, me));
  if (!mine.length) return;
  const done = new Set(); const bumped = new Map();
  let authExpired = false;
  const blockedMachines = new Set();   // เครื่องที่ส่งไม่ผ่าน (เน็ต) → เรื่องถัดไปของเครื่องนั้นรอ (คงลำดับ หยุด→พร้อม)
  const pendingWork = new Set(qRead().filter((q) => !_syncedQids.has(q.qid)).map((q) => q.qid));
  try {
    for (const it of mine) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) break;
      if (it.kind !== "slow" && blockedMachines.has(it.machine_id)) continue;
      // เหตุผลรอบช้าที่ผูกกับงานที่ยังอยู่ในคิว → รองานซิงค์ก่อน
      if (it.kind === "slow" && !it.rec_id && it.rec_client && pendingWork.has(it.rec_client)) continue;
      let data = null, error = null;
      try {
        if (it.kind === "stop") {
          ({ data, error } = await supabase.rpc("report_machine_stop_at", {
            p_token: tok, p_machine_id: it.machine_id, p_reason: it.reason || "", p_note: it.note || null,
            p_operation_id: it.op_id || null, p_at: it.at || null, p_client_id: it.qid,
          }));
          if (error && isMissingFnErr(error)) ({ data, error } = await supabase.rpc("report_machine_stop", {   // ยังไม่ได้รัน SQL รอบ 13
            p_token: tok, p_machine_id: it.machine_id, p_reason: it.reason || "", p_note: it.note || null, p_operation_id: it.op_id || null }));
        } else if (it.kind === "ready") {
          ({ data, error } = await supabase.rpc("machine_ready_at", { p_token: tok, p_machine_id: it.machine_id, p_at: it.at || null, p_client_id: it.qid }));
          if (error && isMissingFnErr(error)) ({ data, error } = await supabase.rpc("machine_ready", { p_token: tok, p_machine_id: it.machine_id }));
        } else if (it.kind === "slow") {
          if (it.rec_id) {
            ({ data, error } = await supabase.rpc("set_scan_slow_reason", { p_token: tok, p_record_id: it.rec_id, p_reason: it.reason || "", p_note: it.note || null }));
          } else {
            ({ data, error } = await supabase.rpc("set_scan_slow_reason_by_client", { p_token: tok, p_client_id: it.rec_client, p_reason: it.reason || "", p_note: it.note || null }));
            if (error && isMissingFnErr(error)) { done.add(it.qid); continue; }   // SQL เก่า: ผูกย้อนหลังไม่ได้ → ทิ้ง (ไม่ค้างคิวตลอดไป)
          }
        } else { done.add(it.qid); continue; }
      } catch (e) { error = e; }
      if (error) {
        if (isAuthError(error)) { authExpired = true; break; }
        if (isTransportErr(error)) break;                                  // เน็ตสะดุด → หยุดรอบนี้ (คงลำดับ) · error ที่มี SQLSTATE นับเป็นครั้งที่ลอง ไม่ค้างตลอดไป
        const at = (Number(it.attempts) || 0) + 1;
        if (at >= 20) { done.add(it.qid); _evResults.set(it.qid, { ok: false, reason: "retry_exhausted" }); }
        else { bumped.set(it.qid, at); blockedMachines.add(it.machine_id); }
        continue;
      }
      if (data && data.ok === false) {
        if (data.reason === "unauthorized") { authExpired = true; break; }
        if (data.reason === "not_found" && it.kind === "slow") {          // งานยังไม่ถึง server (หรือถูกปฏิเสธ) → ลองใหม่อีกพัก
          const at = (Number(it.attempts) || 0) + 1;
          if (at >= 40) done.add(it.qid); else bumped.set(it.qid, at);
          continue;
        }
        done.add(it.qid); _evResults.set(it.qid, data);                   // forbidden / bad_input → ทิ้ง (ส่งซ้ำก็ไม่ผ่าน)
        continue;
      }
      done.add(it.qid); _evResults.set(it.qid, data || { ok: true });
    }
  } finally {
    if (done.size || bumped.size) {
      evWrite(evRead().filter((it) => !done.has(it.qid)).map((it) => (bumped.has(it.qid) ? { ...it, attempts: bumped.get(it.qid) } : it)));
    }
    if (authExpired && typeof window !== "undefined") { try { window.dispatchEvent(new Event("mls-session-expired")); } catch (_) { /* ignore */ } }
  }
}
// ส่งเรื่อง 1 เรื่อง: เข้าคิว → ลองส่งทันที → คืน { ok, queued } หรือผลจาก server
export async function sendStationEvent(ev) {
  const it = {
    kind: ev.kind, machine_id: ev.machineId || null, reason: ev.reason || "", note: ev.note || null, op_id: ev.operationId || null,
    rec_id: ev.recordId || null, rec_client: ev.recordClientId || null,
    at: new Date().toISOString(), qid: newClientId(), owner: queueOwner(), ts: Date.now(),
  };
  const persisted = evWrite([...evRead(), it]);
  if (_evFlushP) await _evFlushP;          // มีรอบส่งค้างอยู่ (ไม่รวมเรื่องนี้) → รอจบแล้วส่งรอบใหม่
  await flushStationEvents();
  if (evRead().some((x) => x.qid === it.qid)) {
    // เก็บลงเครื่องไม่ได้ + ส่งไม่ผ่าน → แจ้งว่าไม่สำเร็จ ไม่งั้นเรื่องหายเมื่อรีโหลด
    // เอาออกจากคิวในหน่วยความจำด้วย กันส่งทีหลังซ้ำกับที่ผู้ใช้กดใหม่
    if (!persisted) {
      evWrite(evRead().filter((x) => x.qid !== it.qid));
      return { ok: false, reason: "storage_full", message: "ที่เก็บข้อมูลเต็ม — บันทึกไม่สำเร็จ" };
    }
    return { ok: true, queued: true, qid: it.qid };
  }
  const r = _evResults.get(it.qid) || { ok: true };
  _evResults.delete(it.qid);
  return r;
}
export function stationStop({ machineId, reason, note, operationId }) { return sendStationEvent({ kind: "stop", machineId, reason, note, operationId }); }
export function stationReady({ machineId }) { return sendStationEvent({ kind: "ready", machineId }); }
export function stationSlowReason({ machineId, recordId, recordClientId, reason, note }) {
  return sendStationEvent({ kind: "slow", machineId, recordId, recordClientId, reason, note });
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => { setTimeout(() => flushStationEvents(), 1200); });
  setInterval(() => { if (evRead().length) flushStationEvents(); }, 20000);
}

// รุ่นของแอป = ชื่อไฟล์ JS หลักที่โหลดอยู่ (เปลี่ยนทุก deploy) → ออฟฟิศเห็นว่าแท็บเล็ตไหนยังรันโค้ดเก่า
export function appBuildId() {
  try {
    const s = [...document.querySelectorAll("script[src]")].map((x) => x.getAttribute("src") || "").find((src) => /assets\/index-[\w-]+\.js/.test(src));
    const m = s && s.match(/index-([\w-]+)\.js/);
    return m ? m[1] : "dev";
  } catch { return "?"; }
}
function myQueueOldestAt() {
  const me = sessionUser();
  const ts = qRead().filter((it) => ownedByMe(it, me) && !_syncedQids.has(it.qid)).map((it) => Number(it.ts) || 0).filter((n) => n > 0);
  return ts.length ? new Date(Math.min(...ts)).toISOString() : null;
}
let _pingMissing = false;
export async function stationPing(info = {}) {
  const t = authToken(); if (!t || _pingMissing) return { ok: false };
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, offline: true };
  const payload = {
    ...info,
    queue_count: myQueueCount(), queue_oldest_at: myQueueOldestAt(),
    rejected_count: rejectedQueueCount(), events_pending: stationEventsPending(),
    app_version: appBuildId(), client_at: new Date().toISOString(),
  };
  try {
    const { data, error } = await supabase.rpc("station_ping", { p_token: t, p_info: payload });
    if (error) { if (isMissingFnErr(error)) _pingMissing = true; return { ok: false }; }
    return data || { ok: false };
  } catch { return { ok: false }; }
}
// ออฟฟิศ: สถานะหน้าเครื่องทุกเครื่อง → { ok, machines:[...] } · ยังไม่รัน SQL = { ok:false, missing:true }
export async function getStationStatusList() {
  const { data, error } = await supabase.rpc("station_status_list", { p_token: authToken() });
  if (error) { if (isMissingFnErr(error)) return { ok: false, missing: true }; flagAuth(error); return { ok: false, reason: error.message }; }
  return data || { ok: false };
}
// จอ TV (ไม่ล็อกอิน) → [{ code, name, state, reason, since, part_no, signal }] · พลาด = null (ไม่โชว์สถานะ)
export async function getTvMachineStatus() {
  try {
    const { data, error } = await supabase.rpc("tv_machine_status");
    if (error) return null;
    return Array.isArray(data) ? data : null;
  } catch { return null; }
}

// ── หน้าเครื่อง: ยอดวันนี้แยกขั้นตอน (แคชไว้ใช้ตอนออฟไลน์) ────────────────────────
const DAYOPS_KEY = "mls-day-ops";
export async function getStationDayOps() {
  const me = sessionUser();
  const day = bkkDay();
  let base = null;
  if (!(typeof navigator !== "undefined" && navigator.onLine === false)) {
    try {
      const { data, error } = await supabase.rpc("station_day_ops", { p_token: authToken() });
      if (!error && data && data.ok) {
        base = data.ops || [];
        try { localStorage.setItem(DAYOPS_KEY, JSON.stringify({ emp: me?.id || null, day, ops: base })); } catch { /* ignore */ }
      }
    } catch { /* ออฟไลน์/เน็ตสะดุด → ใช้แคช */ }
  }
  let fromCache = false;
  if (!base) {
    try {
      const c = JSON.parse(localStorage.getItem(DAYOPS_KEY) || "null");
      if (c && c.day === day && c.emp === (me?.id || null)) { base = c.ops || []; fromCache = true; }
    } catch { /* ignore */ }
  }
  // งานในคิวที่ยังไม่ซิงค์ (ของวันนี้) → บวกเป็น "รอซิงค์" ต่อขั้นตอน (ขั้นตอนร่วม = จำนวนของตัวหลักในสแกนเดียวกัน)
  const q = qRead().filter((it) => ownedByMe(it, me) && it.machineWork && !_syncedQids.has(it.qid)
    && bkkDay(new Date(it.machineWork.p_recorded_at || it.ts || Date.now())) === day);
  const pend = {};
  for (const it of q) {
    const mw = it.machineWork; const op = mw.p_operation_id || "?";
    let qty = Number(mw.p_quantity) || 0;
    if (qty === 0) {
      const t0 = new Date(mw.p_recorded_at || it.ts).getTime();
      const prim = q.filter((x) => (Number(x.machineWork.p_quantity) || 0) > 0 && x.machineWork.p_qr === mw.p_qr)
        .map((x) => ({ x, d: Math.abs(new Date(x.machineWork.p_recorded_at || x.ts).getTime() - t0) }))
        .filter((o) => o.d <= 60000).sort((a, b) => a.d - b.d)[0];
      qty = prim ? Number(prim.x.machineWork.p_quantity) || 0 : 0;
    }
    pend[op] = (pend[op] || 0) + qty;
  }
  return { ops: base || [], pending: pend, fromCache, known: !!base };
}

// ── เวลาปกติต่อชิ้น (เตือนเวลาผิดปกติตอนกด OK) · แคช 300 รายการล่าสุด ───────────────
const TYP_KEY = "mls-typical-time";
export async function getTypicalTime(partMasterId, operationId) {
  if (!partMasterId || !operationId) return null;
  const k = `${partMasterId}|${operationId}`;
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(TYP_KEY) || "{}") || {}; } catch { cache = {}; }
  const hit = cache[k];
  const fresh = hit && Date.now() - (hit.at || 0) < 6 * 3600 * 1000;
  if (fresh || (typeof navigator !== "undefined" && navigator.onLine === false)) return hit || null;
  try {
    const { data, error } = await supabase.rpc("station_typical_time", { p_token: authToken(), p_part_master_id: partMasterId, p_operation_id: operationId });
    if (error || !data || !data.ok) return hit || null;
    const v = { n: Number(data.n) || 0, median: data.median != null ? Number(data.median) : null, p25: data.p25 != null ? Number(data.p25) : null, p75: data.p75 != null ? Number(data.p75) : null, at: Date.now() };
    cache[k] = v;
    const keys = Object.keys(cache);
    if (keys.length > 300) keys.sort((a, b) => (cache[a].at || 0) - (cache[b].at || 0)).slice(0, keys.length - 300).forEach((x) => delete cache[x]);
    try { localStorage.setItem(TYP_KEY, JSON.stringify(cache)); } catch { /* ignore */ }
    return v;
  } catch { return hit || null; }
}

// ── สรุปรายงานฝั่ง server (แนวโน้ม / รายพนักงาน) · ดู report_summary_t ─────────────────
// คืน { ok, rows:[{ b, k, label, code, qty, kg, sec, scans, units, days }] } · ยังไม่รัน SQL = { ok:false, reason:'missing' }
export async function reportSummary({ from, to, bucket = "none", group = "none", filters = {} }) {
  const clean = {};
  Object.entries(filters || {}).forEach(([k, v]) => { if (v != null && v !== "") clean[k] = v; });
  const { data, error } = await supabase.rpc("report_summary_t", { p_token: authToken(), p_from: from, p_to: to, p_bucket: bucket, p_group: group, p_filters: clean });
  if (error) { if (isMissingFnErr(error)) return { ok: false, reason: "missing" }; flagAuth(error); return { ok: false, reason: error.message }; }
  return data || { ok: false, reason: "error" };
}

// ดู migration-capacity-backlog (ขนาดแผงมาจากแบบ)
export async function capacityArea({ from, to, filters = {} }) {
  const clean = {}; Object.entries(filters || {}).forEach(([k, v]) => { if (v != null && v !== "") clean[k] = v; });
  const { data, error } = await supabase.rpc("capacity_area", { p_token: authToken(), p_from: from, p_to: to, p_filters: clean });
  if (error) { if (isMissingFnErr(error)) return { ok: false, reason: "missing" }; flagAuth(error); return { ok: false, reason: error.message }; }
  return data || { ok: false, reason: "error" };
}
// งานค้างต่อแผนก = ปล่อยแล้ว − สแกนทำแล้ว · ดู migration-capacity-backlog
export async function capacityBacklog(filters = {}) {
  const clean = {}; Object.entries(filters || {}).forEach(([k, v]) => { if (v != null && v !== "") clean[k] = v; });
  const { data, error } = await supabase.rpc("capacity_backlog", { p_token: authToken(), p_filters: clean });
  if (error) { if (isMissingFnErr(error)) return { ok: false, reason: "missing" }; flagAuth(error); return { ok: false, reason: error.message }; }
  return data || { ok: false, reason: "error" };
}

// ── ลำดับคอลัมน์ในตาราง (2 ระดับ: company ค่ากลาง + user รายคน) · ดู migration-column-prefs.sql ──
export async function getColumnPrefs() {
  const { data, error } = await supabase.rpc("get_column_prefs", { p_token: authToken() });
  if (error) { console.warn("get_column_prefs error", error); return { company: {}, user: {} }; }
  return { company: (data && data.company) || {}, user: (data && data.user) || {} };
}
export async function setColumnPref(scope, tableId, colOrder) {
  const { data, error } = await supabase.rpc("set_column_pref", { p_token: authToken(), p_scope: scope, p_table_id: tableId, p_col_order: colOrder });
  if (error) { console.warn("set_column_pref error", error); flagAuth(error); throw error; }
  if (data && data.ok === false) throw new Error(data.reason || "failed");
  return data || { ok: true };
}
export async function setColumnPrefsBulk(scope, prefs) {
  const { data, error } = await supabase.rpc("set_column_prefs_bulk", { p_token: authToken(), p_scope: scope, p_prefs: prefs || {} });
  if (error) { console.warn("set_column_prefs_bulk error", error); flagAuth(error); throw error; }
  if (data && data.ok === false) throw new Error(data.reason || "failed");
  return data || { ok: true };
}
export async function clearColumnPref(scope, tableId) {
  const { data, error } = await supabase.rpc("clear_column_pref", { p_token: authToken(), p_scope: scope, p_table_id: tableId });
  if (error) { console.warn("clear_column_pref error", error); flagAuth(error); throw error; }
  return data || { ok: true };
}
export async function clearColumnPrefs(scope) {
  const { data, error } = await supabase.rpc("clear_column_prefs", { p_token: authToken(), p_scope: scope });
  if (error) { console.warn("clear_column_prefs error", error); flagAuth(error); throw error; }
  return data || { ok: true };
}

// ปรับ "จำนวนที่ทำเสร็จ (done)" ของเครื่องต่อ Release (แอดมิน) — เพิ่ม/ลด
// target > done → สร้างสแกน (co-tick ครบขั้นตอนของเครื่อง) ให้ชิ้นที่ยังไม่ทำ · target < done → ลบสแกนเครื่องนี้ออก
// ดู migration-set-release-machine-done.sql
export async function setReleaseMachineDone(releaseId, machineId, target) {
  const { data, error } = await supabase.rpc("set_release_machine_done", {
    p_token: authToken(), p_release_id: releaseId, p_machine_id: machineId, p_target: Number(target),
  });
  if (error) { console.warn("set_release_machine_done error", error); flagAuth(error); throw error; }
  if (data && data.ok === false) {
    const e = new Error(data.message || data.reason || "failed");
    e.code = data.reason; e.data = data;
    throw e;
  }
  return data || { ok: true };
}

// ความคืบหน้า "เสร็จ" ต่อโปรเจค จากงานหน้าเครื่อง (ขั้นตอนสุดท้าย) — ดู migration 13
// คืน { <project_id>: { finished, weight } }
export async function getProjectStationProgress() {
  const { data, error } = await supabase.rpc("project_station_progress");
  if (error) { console.warn("project_station_progress error", error); return {}; }
  return data || {};
}

// เลือกคอลัมน์ชัดเจน: สิทธิ์อ่าน password_hash ถูกเพิกถอน select * จะ error
// อ่านผ่าน employees_list (ต้องล็อกอิน) · ยังไม่ติดตั้ง = อ่านตารางตรง
let _empListMissing = false;
export async function getEmployees() {
  if (!_empListMissing) {
    const { data, error } = await supabase.rpc("employees_list", { p_token: authToken() });
    if (!error) return Array.isArray(data) ? data : [];
    if (!isMissingFnErr(error)) { console.warn("employees_list error", error); flagAuth(error); return []; }
    _empListMissing = true;
  }
  const { data, error } = await supabase
    .from("employees")
    .select("id, code, name, role, active, department_id, machine_id, operation_id, created_at")
    .order("code", { ascending: true });
  if (error) { console.warn("getEmployees error", error); return []; }
  return data || [];
}

// ── RPC wrappers (atomic operations ฝั่ง DB — ดู migration-fixes.sql) ─────────

// ── Offline scan queue (localStorage) — โหมดหน้าเครื่องกันสแกนหายเมื่อเน็ตสะดุด ────
const SCAN_Q_KEY = "mls-scan-queue";
const scanQListeners = new Set();
function qRead() { try { return JSON.parse(localStorage.getItem(SCAN_Q_KEY)) || []; } catch { return []; } }
// เขียนคิวลง localStorage แบบ "ไม่โยน error" — ถ้าที่เก็บเต็ม (quota/โหมดส่วนตัว) จะ
// warn + แจ้ง event แทนที่จะทำให้ flush ค้าง (ดู B4 ในรายงานคุณภาพ) · คืน true=สำเร็จ
function qWrite(a) {
  try {
    localStorage.setItem(SCAN_Q_KEY, JSON.stringify(a));
    scanQListeners.forEach((f) => { try { f(a.length); } catch (_) {} });
    return true;
  } catch (e) {
    console.warn("qWrite failed (storage full?)", e);
    try { window.dispatchEvent(new CustomEvent("mls-storage-full")); } catch (_) { /* ignore */ }
    return false;
  }
}
export function onScanQueue(cb) { scanQListeners.add(cb); return () => scanQListeners.delete(cb); }
// ใช้ทำ running number ให้ตรงตอนออฟไลน์ · แยกตามขั้นตอน (operation) ด้วย
// กันเครื่องหลายขั้นตอนที่สลับงานบน release เดียวกันนับยอดข้ามกันจนเกินจริง
function queuedQtyForRelease(releaseId, operationId = null) {
  if (!releaseId) return 0;
  return qRead().reduce((s, it) => {
    if (it.release_id !== releaseId) return s;
    if (_syncedQids.has(it.qid)) return s;   // server รับแล้ว (ยังไม่ได้ลบจากที่เก็บ) → นับใน DB แล้ว ไม่นับซ้ำ
    // ถ้าระบุขั้นตอน → นับเฉพาะงานค้างของขั้นตอนนั้น (machineWork ที่ p_operation_id ตรง)
    if (operationId && it.machineWork && it.machineWork.p_operation_id !== operationId) return s;
    return s + (Number(it.machineWork?.p_quantity) || 0);
  }, 0);
}
function isNetworkErr(error) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  // เน็ตสะดุด + server ล่มชั่วคราว (5xx / รับโหลดไม่ไหว) = retriable ทั้งหมด
  //   (logical reject ที่ "ห้าม retry" มาทาง data.ok=false ไม่ได้ throw → error ที่ throw = infra/เน็ตเสมอ)
  const msg = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`;
  return /abort|failed to fetch|network ?error|load failed|timed? ?out|fetch|connection|econn|socket|unavailable|temporar|overload|too many request|rate limit|bad gateway|gateway time|internal server|server error/i.test(msg);
}
// แยก "ส่งไม่ถึง server" (เน็ต/timeout/abort/502-504) จาก error ที่มี SQLSTATE (server ประมวลผลแล้ว → นับเป็นครั้งที่ลอง กันค้างหัวคิวตลอดไป)
// ใช้เฉพาะตอนซิงค์คิว · ตอนบันทึกสดยังตัดสินใจ "เข้าคิว" ด้วย isNetworkErr
function hasSqlState(error) {
  const c = String((error && error.code) || "");
  return /^[0-9A-Z]{5}$/.test(c) && !/^08/.test(c);   // 08xxx = connection exception (ถือเป็นเน็ต)
}
function isTransportErr(error) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (!error) return false;
  const st = Number(error.status);
  if (error.status != null && (st === 0 || st === 502 || st === 503 || st === 504)) return true;
  if (error.name === "AbortError") return true;
  if (hasSqlState(error)) return false;
  return isNetworkErr(error);
}
// error = "ยังไม่มี RPC" (ยังไม่ได้รัน migration) → fallback ใช้ตัวเดิม · จับแค่ PGRST202 / "could not find the function" / 42883 "function … does not exist"
// ("does not exist" แบบอื่นอาจเป็น relation/column) · fnName (ไม่บังคับ) = ต้องเอ่ยชื่อนั้น กัน 42883 ของฟังก์ชันที่ถูกเรียกข้างใน
function isMissingFnErr(error, fnName) {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = `${error.message || ""} ${error.details || ""} ${error.hint || ""}`;
  const missing = code === "PGRST202"
    || /could not find the .*function/i.test(msg)
    || ((code === "42883" || !code) && /function\s+\S+.*does not exist/i.test(msg));
  if (!missing) return false;
  return !fnName || msg.toLowerCase().includes(String(fnName).toLowerCase());
}
// ฟังก์ชันไม่มีแน่ๆ (PostgREST หาไม่เจอใน schema cache + เอ่ยชื่อ) — ใช้ตัดสินใจ "จำถาวร" ในเครื่อง
function isMissingFnSure(error, fnName) {
  return !!error && String(error.code || "") === "PGRST202" && isMissingFnErr(error, fnName);
}

// ── คิว "ซิงค์ไม่สำเร็จถาวร" — งานที่ทำออฟไลน์แล้วพอจะซิงค์ กลับเจอว่า QR/ล็อตถูกลบ
//    หรือถูกแก้ฝั่งออฟฟิศ (not_found ฯลฯ) → ไม่ทิ้งเงียบ เก็บไว้ให้แจ้ง/ลองใหม่ได้
const REJECT_Q_KEY = "mls-scan-rejected";
const rejectListeners = new Set();
function rjRead() { try { return JSON.parse(localStorage.getItem(REJECT_Q_KEY)) || []; } catch { return []; } }
// เขียนไม่ได้ (ที่เก็บเต็ม) → คืน false · ถ้า throw งานจะหายจากทั้ง 2 คิว
function rjWrite(a) {
  try { localStorage.setItem(REJECT_Q_KEY, JSON.stringify(a)); }
  catch (e) {
    console.warn("rjWrite failed (storage full?)", e);
    try { window.dispatchEvent(new CustomEvent("mls-storage-full")); } catch (_) { /* ignore */ }
    return false;
  }
  rejectListeners.forEach((f) => { try { f(a.length); } catch (_) {} });
  return true;
}
function pushRejected(item, reason) {
  const a = rjRead();
  if (item.qid && a.some((r) => r.qid === item.qid)) return true;   // มีอยู่แล้ว (กันซ้ำ)
  a.push({ ...item, reason, rejectedAt: Date.now() });
  return rjWrite(a);
}
// งานที่ส่งไม่สำเร็จ "นอกคิว" (เช่น ขั้นตอนร่วมที่บันทึกพลาดตอนออนไลน์) → เก็บเข้า "งานค้างซิงค์" ให้ออฟฟิศเห็น
export function addRejected(item, reason) {
  const it = { ...item, qid: item.qid || newClientId(), ts: item.ts || Date.now(), owner: item.owner || queueOwner() };
  const ok = pushRejected(it, reason);
  if (ok) { try { reportDeadLetter([{ ...it, reason, rejectedAt: Date.now() }]); } catch (_) { /* ignore */ } }
  return ok;
}
export function rejectedQueueCount() { return rjRead().length; }
export function onRejectedQueue(cb) { rejectListeners.add(cb); return () => rejectListeners.delete(cb); }
export function listRejected() { return rjRead(); }
// เอากลับเข้าคิวลองซิงค์ใหม่ (เช่นหลังออฟฟิศกู้ล็อตคืน)
let _retryAfterFlush = false;
// หลายแท็บ: ซิงค์คิว / ย้าย rejected กลับคิว ใช้ Web Lock เดียวกัน ไม่ทับกัน
// เบราว์เซอร์ไม่มี navigator.locks = กันได้เฉพาะในแท็บเดียว
const SCAN_Q_LOCK = "mls-scan-queue";
function hasLocks() { try { return typeof navigator !== "undefined" && !!navigator.locks && typeof navigator.locks.request === "function"; } catch { return false; } }
export function retryRejected() {
  if (!hasLocks()) { _retryRejected(); return; }
  try { navigator.locks.request(SCAN_Q_LOCK, () => { _retryRejected(); }).catch((e) => console.warn("retryRejected lock", e)); }
  catch (e) { console.warn("retryRejected lock", e); _retryRejected(); }
}
function _retryRejected() {
  // กำลังซิงค์ = รอให้จบรอบก่อน ไม่งั้นงานที่เพิ่งย้ายไป rejected (qid อยู่ใน done)
  // ถูกย้ายกลับคิวหลัก แล้ว commit() ลบทิ้งตาม qid → หายจากทั้ง 2 คิว
  if (_flushing) { _retryAfterFlush = true; return; }
  const rj = rjRead(); if (!rj.length) return;
  const q = qRead();
  // ตัด attempts ออก ไม่งั้น item ที่เคยพลาดหลายครั้งชน MAX_ATTEMPTS ทันทีที่ retry
  for (const it of rj) { const { reason, rejectedAt, attempts, ...orig } = it; q.push(orig); }
  // ที่เก็บเต็ม: เขียนคิวหลักไม่สำเร็จ = คงคิว rejected ไว้ ไม่งั้นงานที่ทำจริงหาย
  if (!qWrite(q)) { try { window.dispatchEvent(new CustomEvent("mls-storage-full")); } catch (_) { /* ignore */ } return; }
  rjWrite([]); flushScanQueue();
}
export function clearRejected() { rjWrite([]); }

// งานในคิวติดป้าย owner (พนักงาน + เครื่อง) · ซิงค์เฉพาะของคนที่ล็อกอินอยู่ กันงานไปลงชื่อ/เครื่องคนอื่น
// งานเก่าที่ไม่มีป้าย = ส่งได้เลย
function ownedByMe(it, me) {
  if (!it || !it.owner || !it.owner.emp) return true;
  return !!me && it.owner.emp === me.id;
}
// งานค้างที่ "ไม่ใช่ของคนที่ล็อกอินอยู่" จัดกลุ่มตามเจ้าของ → หน้าเครื่องโชว์แถบ "มีงานของ … รอซิงค์"
export function queueForeignOwners() {
  const me = sessionUser();
  const m = new Map();
  for (const it of qRead()) {
    if (ownedByMe(it, me)) continue;
    const k = it.owner.emp;
    const cur = m.get(k) || { emp: k, code: it.owner.code, name: it.owner.name, machineCode: it.owner.machineCode, count: 0 };
    cur.count += 1; m.set(k, cur);
  }
  return [...m.values()];
}
export function myQueueCount() { const me = sessionUser(); return qRead().filter((it) => ownedByMe(it, me)).length; }

// ชิ้นที่ชนกับเครื่องอื่นตอนซิงค์: server ลงรายการให้ออฟฟิศแล้ว (sync_dead_letter) ที่เครื่องเก็บไว้ให้พนักงานเห็นจนกว่าจะรับทราบ
// ไม่อยู่ในคิว / "ซิงค์ไม่สำเร็จ" → ไม่มีปุ่มลองใหม่ (ส่งซ้ำก็ชนเหมือนเดิม)
const CONFLICT_KEY = "mls-sync-conflicts";
const conflictListeners = new Set();
function cfRead() { try { return JSON.parse(localStorage.getItem(CONFLICT_KEY)) || []; } catch { return []; } }
function cfWrite(a) {
  try { localStorage.setItem(CONFLICT_KEY, JSON.stringify(a.slice(-50))); } catch (e) { console.warn("conflict list write failed", e); }
  conflictListeners.forEach((f) => { try { f(a.length); } catch (_) { /* ignore */ } });
}
function noteSyncConflicts(item, data) {
  const a = cfRead();
  for (const c of data.conflicts || []) {
    const key = `${item.qid}:${c.qr}`;
    if (a.some((x) => x.key === key)) continue;
    const h = (c.holders || [])[0] || null;
    // ชนตอนสแกนจบงาน (kind scan) มี จำนวน / ยอดทำแล้ว / จำนวนสั่ง / สถานะของเครื่องที่ทำไปก่อน
    a.push({ key, qr: c.qr, part_no: c.part_no || null, reason: c.reason, box: data.box || null, remain: c.remain ?? null,
             kind: item.machineWork ? "scan" : "pack", qty: c.qty ?? null, done: c.done ?? null, total: c.total ?? null,
             holder: h ? { box: h.box ?? null, machine: h.machine, at: h.at, qty: h.qty ?? null, status: h.status ?? null } : null, at: Date.now() });
  }
  cfWrite(a);
}
export function listSyncConflicts() { return cfRead(); }
export function clearSyncConflicts() { cfWrite([]); }
export function onSyncConflicts(cb) { conflictListeners.add(cb); return () => conflictListeners.delete(cb); }

// ── รายงานคิว rejected ขึ้น server (dead-letter) ให้ office เห็นราย "เครื่อง" (#14) ──
// best-effort — server กันซ้ำด้วย qid · เรียกหลัง flush เมื่อมี reject ใหม่ + ตอนเปิดหน้าเครื่อง
export async function reportDeadLetter(items) {
  const list = (items || rjRead()).filter((it) => it && it.qid);
  if (!list.length) return;
  const payload = list.map((it) => {
    const mw = it.machineWork, asm = it.assembly;
    // งานประกอบ/แพ็ก (asm): ใส่เบอร์แม่ที่ช่อง qr + รายละเอียดใน detail (jsonb) ให้ออฟฟิศรู้ว่าเบอร์ไหนพัง
    // kind คงแค่ {machine_work|qr} (กันชน CHECK constraint)
    return {
      qid: it.qid,
      kind: mw ? "machine_work" : "qr",
      // machine_work ส่ง qr ด้วย: QR ขึ้นต้นด้วยเบอร์ชิ้น (เบอร์-รหัสล็อต-ลำดับ) ตามงานได้แม้ QR ถูกยกเลิก / ลบไปแล้ว
      qr: mw ? (mw.p_qr || it.qr || null) : (it.qr || asm?.p_parent_qr || null),
      detail: mw
        ? { release_id: mw.p_release_id || it.release_id || null, operation_id: mw.p_operation_id, quantity: mw.p_quantity, qr: mw.p_qr || null, status: mw.p_status || null, material_length: mw.p_material_length ?? null, recorded_at: mw.p_recorded_at || null }
        : asm
          ? { type: "assembly", parent_qr: asm.p_parent_qr, child_qrs: asm.p_child_qrs, child_count: (asm.p_child_qrs || []).length, operation_id: asm.p_operation_id }
          : null,
      reason: it.reason || null,
      client_ts: String(it.rejectedAt || it.ts || Date.now()),
    };
  });
  // ส่งพลาดให้ลองใหม่เองอีกครั้ง ไม่งั้นออฟฟิศไม่เห็นงานค้างจนกว่าจะเปิดหน้าใหม่ (server กันซ้ำด้วย qid)
  let ok = false;
  try {
    const { error } = await supabase.rpc("report_dead_letter", { p_token: authToken(), p_items: payload });
    if (error) console.warn("reportDeadLetter failed:", error.message || error);   // supabase-js คืน error (ไม่ throw)
    else ok = true;
  } catch (e) { console.warn("reportDeadLetter failed:", e?.message || e); }
  if (!ok && typeof window !== "undefined" && !_dlRetry) {
    _dlRetry = setTimeout(() => { _dlRetry = null; if (rjRead().length) reportDeadLetter(); }, 5 * 60 * 1000);
  }
  return ok;
}
let _dlRetry = null;
// อ่าน dead-letter (admin) · ทำเครื่องหมายจัดการแล้ว (admin)
export async function listDeadLetter(includeResolved = false) {
  const { data, error } = await supabase.rpc("authz_list_dead_letter", { p_token: authToken(), p_include_resolved: includeResolved });
  if (error) { console.warn("authz_list_dead_letter error", error); flagAuth(error); throw error; }
  return data || [];
}
// type = 'pack_conflict' (แพ็กใส่บั้ง · ค่าเริ่ม) / 'scan_conflict' (สแกนจบงานซ้ำ) · ฐานเก่าไม่มี p_type = ได้เฉพาะแพ็ก
// ออฟฟิศไม่ต้องเป็น Admin
export async function listPackConflicts(type) {
  const args = { p_token: authToken() };
  if (type && type !== "pack_conflict") args.p_type = type;
  const { data, error } = await supabase.rpc("list_pack_conflicts", args);
  if (error && args.p_type && isMissingFnErr(error, "list_pack_conflicts")) return [];
  if (error) { if (isMissingFnErr(error, "list_pack_conflicts")) return []; console.warn("list_pack_conflicts error", error); flagAuth(error); throw error; }
  return data || [];
}
export async function resolveDeadLetter(id) {
  const { error } = await supabase.rpc("authz_resolve_dead_letter", { p_token: authToken(), p_id: id });
  if (error) { console.warn("authz_resolve_dead_letter error", error); flagAuth(error); throw error; }
}

// components = [{ child_pm_id, qty }] แทนที่ทั้งชุด · ลูกต้องอยู่โปรเจคเดียวกัน (DB บังคับ)
// source = หน้าที่มา (part_master / bunk_import / release / plan / library) ให้ฐานเก็บประวัติ · ฐานก่อนชุด 3 ไม่มี p_source
export async function setBom(parentPmId, components, source) {
  const args = { p_token: authToken(), p_parent_pm_id: parentPmId, p_components: components };
  let { data, error } = await supabase.rpc("authz_set_bom", { ...args, p_source: source || null });
  if (error && isMissingFnErr(error, "authz_set_bom")) ({ data, error } = await supabase.rpc("authz_set_bom", args));
  if (error) { console.warn("authz_set_bom error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "unknown" };
}
// ทีละ limit ครั้งที่บันทึก · before = เวลาของครั้งเก่าสุดที่ได้แล้ว · ฐานก่อนชุด 3 = { ok:false, missing:true }
// { ok, more, rows: [{ save_id, at, change: add|remove|qty, child_part_no, qty_before, qty_after, source, actor_code, actor_name }] }
export async function getBomHistory(parentPmId, { limit = 30, before = null } = {}) {
  const { data, error } = await supabase.rpc("authz_bom_history", { p_token: authToken(), p_parent_pm_id: parentPmId, p_limit: limit, p_before: before });
  if (error) {
    if (isMissingFnErr(error, "authz_bom_history")) return { ok: false, missing: true, rows: [] };
    console.warn("authz_bom_history error", error); flagAuth(error); throw error;
  }
  return data || { ok: false, rows: [] };
}
// strict:true = อ่านไม่ได้ให้โยน error (หน้าแก้ BOM: ถ้าได้ [] แล้วกดบันทึกจะทับ BOM จริงเป็นว่าง) · ค่าเริ่มต้นคืน []
export async function getBom(parentPmId, { strict = false } = {}) {
  const { data, error } = await supabase.rpc("get_bom", { p_parent_pm_id: parentPmId });
  if (error) { console.warn("get_bom error", error); if (strict) { flagAuth(error); throw error; } return []; }
  return data || [];
}

// ── operation: สร้าง / ตั้งประเภทงาน (op_type) — ผ่าน RPC เฉพาะ (แอดมิน) เลี่ยง authz allow-list ──
export async function createOperation({ name, seq, opType }) {
  const { data, error } = await supabase.rpc("create_operation", {
    p_token: authToken(), p_name: name, p_seq: seq ?? null, p_op_type: opType || "machining",
  });
  if (error) { console.warn("create_operation error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}
export async function setOperationType(operationId, opType) {
  const { data, error } = await supabase.rpc("set_operation_type", {
    p_token: authToken(), p_operation_id: operationId, p_op_type: opType,
  });
  if (error) { console.warn("set_operation_type error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}

// เก็บ "บันทึกประกอบ/แพ็ก" เข้าคิว offline (localStorage เดียวกับงานตัด) → ซิงค์เองเมื่อเน็ตกลับ
// qid = client_id (uuid) → กันซ้ำทั้งฝั่ง flush และฝั่ง DB (record_assembly idempotent ด้วย p_client_id)
function queueAssembly(p) {
  const a = qRead();
  a.push({ assembly: {
    p_parent_qr: p.parentQr, p_child_qrs: p.childQrs,
    p_operation_id: p.operationId ?? null, p_client_id: p.clientId, p_recorded_at: p.recordedAt ?? null,
    p_parent_qty: p.parentQty ?? 1,   // จำนวนที่จะทำ (ซับ) → machine_record.quantity ฝั่ง server
  }, qid: p.clientId, ts: Date.now(), owner: p.owner || queueOwner() });
  if (!qWrite(a)) return { ok: false, reason: "storage_full", message: "ที่เก็บข้อมูลเต็ม — บันทึกไม่สำเร็จ" };
  return { ok: true, queued: true };
}

// บันทึกการประกอบจากหน้าเครื่อง — คืนผลตรวจครบตาม BOM · เน็ตหลุด/สะดุด = เก็บเข้าคิวซิงค์ทีหลัง
export async function recordAssembly({ parentQr, childQrs, operationId, clientId, recordedAt, parentQty }, { allowQueue = true } = {}) {
  // childQrs รับได้ทั้ง ["qr",...] และ [{qr,qty},...] (นับจำนวนรวม) · parentQty = จำนวนที่จะทำของเบอร์แม่
  const p = { parentQr, childQrs, operationId, clientId: clientId ?? newClientId(), recordedAt: recordedAt ?? new Date().toISOString(), parentQty: Math.max(1, Math.floor(Number(parentQty) || 1)),
    owner: queueOwner() };   // จำเจ้าของก่อนยิงคำขอ
  if (allowQueue && typeof navigator !== "undefined" && navigator.onLine === false) return queueAssembly(p);
  const { data, error } = await supabase.rpc("record_assembly", {
    p_token: authToken(), p_parent_qr: p.parentQr, p_child_qrs: p.childQrs,
    p_operation_id: p.operationId, p_client_id: p.clientId, p_recorded_at: p.recordedAt, p_parent_qty: p.parentQty,
  });
  if (error) {
    if (allowQueue && isNetworkErr(error)) return queueAssembly(p);   // เน็ตสะดุด → เข้าคิว (ไม่ทิ้งงาน)
    console.warn("record_assembly error", error); flagAuth(error); throw error;
  }
  return data || { ok: false, reason: "error" };
}

// ประกอบเป็น "รอบ": จำนวนเบอร์แม่ (บวกยอดผลิต · 0 = ใส่ของเพิ่มในชิ้นเดิม) + ลูกพร้อมจำนวน (QR เดิมใส่ซ้ำ = บวกจำนวน)
// ยังไม่รัน migration-round24 → ใช้ record_assembly (ผลมี legacy:true)
// สถานะ "server มีฟังก์ชันไหม" จำในเครื่องไว้ใช้ตอนออฟไลน์ · ออนไลน์ตรวจใหม่ทุกครั้งที่เปิดหน้า
const ASM_BATCH_KEY = "mls-asm-batch";
let _rabState = null;          // true = มี · false = ยังไม่มี · null = ยังไม่รู้
let _rabMissingNow = false;    // หน้านี้เพิ่งเจอว่าไม่มี → ไม่ลองซ้ำจนกว่าจะเปิดหน้าใหม่
function rabRead() {
  if (_rabState !== null) return _rabState;
  try { const v = localStorage.getItem(ASM_BATCH_KEY); if (v === "1") _rabState = true; else if (v === "0") _rabState = false; } catch { /* ignore */ }
  return _rabState;
}
// persist=false → จำแค่ในหน้านี้ (error กำกวม ไม่จำ "ไม่มี" ถาวรในเครื่อง)
function rabSet(v, persist = true) {
  _rabState = !!v; if (!v) _rabMissingNow = true;
  if (!persist) return;
  try { localStorage.setItem(ASM_BATCH_KEY, v ? "1" : "0"); } catch { /* ignore */ }
}
export function assemblyBatchSupported() { return rabRead() === true && !_rabMissingNow; }
// server รองรับ "บั้ง" ในรอบบันทึกไหม (get_assembly_batches คืน caps: ['package']) จำไว้ใช้ตอนออฟไลน์
const ASM_PACK_KEY = "mls-asm-batch-pack";
let _rapState = null;
function rapSet(v) { _rapState = !!v; try { localStorage.setItem(ASM_PACK_KEY, v ? "1" : "0"); } catch { /* ignore */ } }
export function assemblyPackSupported() {
  if (_rabMissingNow) return false;
  if (_rapState === null) { try { _rapState = localStorage.getItem(ASM_PACK_KEY) === "1"; } catch { _rapState = false; } }
  return !!_rapState;
}
// server รองรับ "บั้งซ้อนบั้ง" ไหม (caps: 'nested')
const ASM_NEST_KEY = "mls-asm-batch-nest";
let _rnsState = null;
function rnsSet(v) { _rnsState = !!v; try { localStorage.setItem(ASM_NEST_KEY, v ? "1" : "0"); } catch { /* ignore */ } }

function queueAssemblyBatch(p) {
  const a = qRead();
  a.push({ assembly: {
    batch: true,
    p_parent_qr: p.parentQr, p_child_qrs: p.children,
    p_operation_id: p.operationId ?? null, p_client_id: p.clientId, p_recorded_at: p.recordedAt ?? null,
    p_parent_qty: p.parentQty,
  }, qid: p.clientId, ts: Date.now(), owner: p.owner || queueOwner() });
  if (!qWrite(a)) return { ok: false, reason: "storage_full", message: "ที่เก็บข้อมูลเต็ม — บันทึกไม่สำเร็จ" };
  return { ok: true, queued: true };
}

// children = [{ qr, qty }] · parentQty = จำนวนเบอร์แม่ที่ทำรอบนี้ (0 ได้)
export async function recordAssemblyBatch({ parentQr, children, parentQty, operationId, clientId, recordedAt }, { allowQueue = true } = {}) {
  const p = {
    parentQr, children: (children || []).map((c) => ({ qr: c.qr, qty: Math.max(1, Math.floor(Number(c.qty) || 1)) })),
    parentQty: Math.max(0, Math.floor(Number(parentQty) || 0)), operationId: operationId ?? null,
    clientId: clientId ?? newClientId(), recordedAt: recordedAt ?? new Date().toISOString(),
    owner: queueOwner(),   // จำเจ้าของก่อนยิงคำขอ
  };
  const legacy = async () => {
    const r = await recordAssembly({ parentQr: p.parentQr, childQrs: p.children, operationId: p.operationId, clientId: p.clientId,
      recordedAt: p.recordedAt, parentQty: Math.max(1, p.parentQty) }, { allowQueue });
    return r ? { ...r, legacy: true } : r;
  };
  if (_rabMissingNow) return legacy();
  if (allowQueue && typeof navigator !== "undefined" && navigator.onLine === false) return queueAssemblyBatch(p);
  const { data, error } = await supabase.rpc("record_assembly_batch", {
    p_token: authToken(), p_parent_qr: p.parentQr, p_parent_qty: p.parentQty, p_children: p.children,
    p_operation_id: p.operationId, p_client_id: p.clientId, p_recorded_at: p.recordedAt,
  });
  if (error) {
    if (isMissingFnErr(error, "record_assembly_batch")) { rabSet(false, isMissingFnSure(error, "record_assembly_batch")); return legacy(); }
    if (allowQueue && isNetworkErr(error)) return queueAssemblyBatch(p);
    console.warn("record_assembly_batch error", error); flagAuth(error); throw error;
  }
  rabSet(true);
  return data || { ok: false, reason: "error" };
}

// null = ยังไม่รัน SQL รอบ 24 หรือออฟไลน์
export async function getAssemblyBatches(parentQr) {
  if (_rabMissingNow) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  const { data, error } = await supabase.rpc("get_assembly_batches", { p_parent_qr: parentQr });
  if (error) {
    if (isMissingFnErr(error, "get_assembly_batches")) { rabSet(false, isMissingFnSure(error, "get_assembly_batches")); return null; }
    console.warn("get_assembly_batches error", error); return null;
  }
  if (data && data.ok) { rabSet(true); rapSet(Array.isArray(data.caps) && data.caps.includes("package")); rnsSet(Array.isArray(data.caps) && data.caps.includes("nested")); }
  return data || null;
}

// อยู่ในอะไรบ้างทุกชนิด (ซับ/แผง/บั้ง) · ยังไม่รัน SQL รอบ 28 = null (ใช้ assemblyChildParents แทน)
let _apoMissing = false;
export async function assemblyParentsOf(childQr) {
  if (_apoMissing || !childQr) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  try {
    const { data, error } = await supabase.rpc("assembly_parents_of", { p_child_qr: childQr });
    if (error) { if (isMissingFnErr(error)) _apoMissing = true; return null; }
    return Array.isArray(data) ? data : [];
  } catch { return null; }
}

// ออฟไลน์ / ยังไม่รัน SQL = null (หน้าแพ็กแผงไม่เตือน)
let _acpMissing = false;
export async function assemblyChildParents(childQr) {
  if (_acpMissing || !childQr) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  try {
    const { data, error } = await supabase.rpc("assembly_child_parents", { p_child_qr: childQr });
    if (error) { if (isMissingFnErr(error)) _acpMissing = true; return null; }
    return Array.isArray(data) ? data : [];
  } catch { return null; }
}

// จด "เอาลูกออก" ลงประวัติรายรอบ (best-effort · เรียกหลัง removeAssemblyChild สำเร็จ)
export async function logAssemblyRemoval({ parentUnitId, childUnitId, qty, operationId }) {
  if (_rabMissingNow) return null;
  try {
    const { data, error } = await supabase.rpc("assembly_log_removal", {
      p_token: authToken(), p_parent_unit_id: parentUnitId, p_child_unit_id: childUnitId,
      p_qty: qty ?? null, p_operation_id: operationId ?? null,
    });
    if (error) { if (isMissingFnErr(error, "assembly_log_removal")) rabSet(false, isMissingFnSure(error, "assembly_log_removal")); return null; }
    return data;
  } catch { return null; }
}

// เอาลูกที่ติดตั้งแล้วออกจากเบอร์แม่ (ไว้ "แก้" งานที่เสร็จแล้ว) — ต้องออนไลน์ (ลบทันที ไม่เข้าคิว)
export async function removeAssemblyChild(parentUnitId, childUnitId) {
  const { data, error } = await supabase.rpc("remove_assembly_child", {
    p_token: authToken(), p_parent_unit_id: parentUnitId, p_child_unit_id: childUnitId,
  });
  if (error) { console.warn("remove_assembly_child error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}

// โหลดสถานะประกอบ "สะสม" ของเบอร์แม่ (BOM + ที่ติดตั้งไปแล้วข้ามสเตชัน) — ใช้ตอนสแกนเบอร์แม่
// รองรับ offline: ออนไลน์ = โหลดจาก DB + แคชไว้ · ออฟไลน์/เน็ตสะดุด = อ่านจากแคช (เปิดเบอร์ที่เคยโหลดได้)
export async function getAssemblyState(parentQr) {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline) {
    const c = await getCachedAsmState(parentQr);
    return c ? { ...c, offline: true } : { ok: false, reason: "offline_no_cache" };
  }
  const { data, error } = await supabase.rpc("get_assembly_state", { p_parent_qr: parentQr });
  if (error) {
    flagAuth(error);
    if (isNetworkErr(error)) {                                   // เน็ตสะดุด → ลองแคช
      const c = await getCachedAsmState(parentQr);
      if (c) return { ...c, offline: true };
    }
    console.warn("get_assembly_state error", error); throw error;
  }
  const st = data || { ok: false, reason: "error" };
  if (st && st.ok) { try { await setCachedAsmState(parentQr, st); } catch { /* ignore */ } }   // แคชไว้ใช้ offline
  return st;
}

// prefetch สถานะเบอร์แม่ที่กำลังทำ (assembly+packing) ลงแคช — เรียกตอนเข้าหน้า/เน็ตกลับ
// best-effort + bounded (กันยิง RPC เยอะ) → เปิดเบอร์ที่ยังไม่เคยสแกนตอน offline ได้
let _prefetchingAsm = false;
export async function prefetchAssemblyForOffline(limit = 120, dept) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
  if (_prefetchingAsm) return 0;                   // กันรันซ้อน (mount + online event + เน็ตกระพริบ) = ยิง RPC ซ้ำเป็นชุด
  _prefetchingAsm = true;
  try {
    let parents = [];
    try {
      // สเตชันติดกระจกแคชหน้าต่าง/แผงที่ประกอบเสร็จ (รอติดกระจกก่อน)
      const lists = dept === "glazing"
        ? [((await listGlazingParents()) || []).filter((p) => !p.glazed)]
        : await Promise.all([listAssemblyParents("assembly"), listAssemblyParents("panel"), listAssemblyParents("packing")]);
      const seen = new Set();
      lists.flat().forEach((p) => { if (p && p.qr_code && !seen.has(p.qr_code)) { seen.add(p.qr_code); parents.push(p.qr_code); } });
    } catch { return 0; }
    parents = parents.slice(0, limit);
    // ขนานแบบจำกัด concurrency: ทีละตัวช้ามาก (~120 round-trip/เครื่อง) และหลายเครื่อง reconnect พร้อมกันจะ burst
    let n = 0, idx = 0;
    const CONC = 4;
    const worker = async () => {
      while (idx < parents.length) {
        if (typeof navigator !== "undefined" && navigator.onLine === false) return;   // เน็ตหลุดกลางคัน → หยุด
        const qr = parents[idx++];
        try {
          const { data, error } = await supabase.rpc("get_assembly_state", { p_parent_qr: qr });
          if (!error && data && data.ok) { await setCachedAsmState(qr, data); n++; }
        } catch { /* ข้ามตัวที่พลาด */ }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONC, parents.length) }, worker));
    return n;
  } finally { _prefetchingAsm = false; }
}

// ข้อมูลชิ้นส่วน (ความยาว + kind) ของลูกใน BOM — ใช้เติมให้หน้าประกอบวาดผัง + ป้ายจุดติดตั้ง
// อ่านตรง (anon SELECT part_master อนุญาต) ไม่ต้องแก้ RPC/ฐานข้อมูล
export async function getPartMeta(ids) {
  const list = Array.from(new Set((ids || []).filter(Boolean)));
  if (!list.length) return {};
  const { data, error } = await supabase
    .from("part_master")
    .select("id, part_no, part_name, default_length_mm, kind")
    .in("id", list);
  if (error) { console.warn("getPartMeta error", error); return {}; }
  const m = {};
  (data || []).forEach((r) => { m[r.id] = r; });
  return m;
}

// รายละเอียดยูนิต (QR + เบอร์ชิ้น) จาก part_unit id หลายตัว — ใช้หน้า "ตรวจงานประกอบ" หลังบ้าน
// โชว์ว่าที่สแกนเข้าเบอร์แม่คือ QR/ชิ้นไหนบ้าง · อ่านตรง (anon SELECT part_units อนุญาต)
export async function getUnitsByIds(ids) {
  const list = Array.from(new Set((ids || []).filter(Boolean)));
  if (!list.length) return {};
  const { data, error } = await supabase
    .from("part_units")
    .select("id, qr_code, status, part_master(part_no, part_name, kind, pkg_meta)")
    .in("id", list);
  if (error) { console.warn("getUnitsByIds error", error); return {}; }
  const m = {};
  (data || []).forEach((u) => { m[u.id] = { qr_code: u.qr_code, part_no: u.part_master?.part_no || "", part_name: u.part_master?.part_name || "",
    kind: u.part_master?.kind || "part", bunk_no: u.part_master?.pkg_meta?.bunk_no || null, status: u.status || "" }; });
  return m;
}

// ยังไม่รัน migration-round22-glazing.sql → คืน null (หน้าสเตชันเหลือสแกน QR อย่างเดียว ไม่พัง)
let _lgpMissing = false;
export async function listGlazingParents(limit = 500) {
  if (_lgpMissing) return null;
  const { data, error } = await supabase.rpc("list_glazing_parents", { p_limit: limit });
  if (error) {
    if (isMissingFnErr(error)) { _lgpMissing = true; return null; }
    console.warn("list_glazing_parents error", error); return [];
  }
  return (Array.isArray(data) ? data : []).map((u) => ({
    id: u.id, qr_code: u.qr_code, status: u.status, part_no: u.part_no || u.qr_code, part_name: u.part_name || "",
    kind: u.kind || "part", project_code: u.project_code || "", glazed: !!u.glazed, glazed_qty: Number(u.glazed_qty) || 0,
  }));
}

// รายการ "เบอร์แม่" ที่ยังประกอบไม่เสร็จ (ให้เลือกในหน้าประกอบ/แพ็ก แทนการสแกนอย่างเดียว)
// assembly = แผง + ซับ · packing = บั้ง(package) · ตัดโปรเจคที่ปิด · อ่านตรง (anon SELECT)
let _lapMissing = false;
let _laoMissing = false;   // list_assembly_open ยังไม่ติดตั้ง
export async function listAssemblyParents(dept) {
  // แยกชนิดตามสเตชัน: แพ็ก/แพ็กแผง/แพ็กไซต์→package · แผง→panel · ประกอบ(ซับ)→subassembly · อื่น ๆ→ทั้ง panel+sub
  const packDepts = ["packing", "packpanel", "packsite"];
  const kinds = packDepts.includes(dept) ? ["package"]
    : dept === "panel" ? ["panel"]
    : dept === "assembly" ? ["subassembly"]
    : ["panel", "subassembly"];
  const wantPack = dept === "packpanel" ? "panel" : dept === "packsite" ? "site" : null;   // แพ็กแผง/ไซต์ = เฉพาะบั้งที่ติดป้ายตรงกัน (legacy packing = ทุกบั้ง)
  // ซับ/แผง รวมที่เคยบันทึกแล้วด้วย (กลับมาใส่เพิ่มได้ · ไม่ปิดงาน) · ไม่มี list_assembly_open (migration-round22-glazing.sql) = เฉพาะที่ยังไม่เคยบันทึก
  // สเตชันแพ็กใช้รายการนี้ด้วย (ไม่ปิดบั้ง) เฉพาะ server ที่คืน pack_type (migration-round25-packing.sql)
  const isPackList = packDepts.includes(dept);
  if ((dept === "assembly" || dept === "panel" || isPackList) && !_laoMissing) {
    const { data: d3, error: e3 } = await supabase.rpc("list_assembly_open", { p_kinds: kinds, p_limit: 2000 });
    const arr = !e3 && Array.isArray(d3) ? d3 : null;
    const hasPackType = !!arr && (arr.length === 0 || Object.prototype.hasOwnProperty.call(arr[0], "pack_type"));
    if (arr && (!isPackList || hasPackType)) {
      return arr.map((u) => ({
        id: u.id, qr_code: u.qr_code, status: u.status, part_no: u.part_no || u.qr_code, part_name: u.part_name || "",
        kind: u.kind || "part", pack_type: u.pack_type || null, bunk_no: u.bunk_no || null,
        project_code: u.project_code || "", project_status: u.project_status || "",
        items: Number(u.items) || 0, items_qty: Number(u.items_qty) || 0,
      })).filter((r) => !wantPack || r.pack_type === wantPack);
    }
    if (e3) { if (isMissingFnErr(e3)) _laoMissing = true; else { console.warn("list_assembly_open error", e3); } }
  }
  // คัดฝั่ง server (ตัดโปรเจคปิด/ชนิดบั้ง/เสร็จแล้ว) ก่อนจำกัดจำนวน · กรองฝั่งเครื่องหลังจำกัดจะทำให้เบอร์แม่ของโปรเจคเปิดหายจากตัวเลือก
  if (!_lapMissing) {
    const { data: d2, error: e2 } = await supabase.rpc("list_assembly_parents", { p_kinds: kinds, p_pack_type: wantPack, p_limit: 2000 });
    if (!e2) {
      return (Array.isArray(d2) ? d2 : []).map((u) => ({
        id: u.id, qr_code: u.qr_code, status: u.status, part_no: u.part_no || u.qr_code, part_name: u.part_name || "",
        kind: u.kind || "part", pack_type: u.pack_type || null, project_code: u.project_code || "", project_status: u.project_status || "",
      }));
    }
    if (isMissingFnErr(e2)) _lapMissing = true; else { console.warn("list_assembly_parents error", e2); return []; }
  }
  const { data, error } = await supabase
    .from("part_units")
    .select("id, qr_code, status, part_master!inner(part_no, part_name, kind, pkg_meta, projects(code, name, status))")
    .in("part_master.kind", kinds)
    .neq("status", "finished")
    .limit(600);
  if (error) { console.warn("listAssemblyParents error", error); return []; }
  const rows = (data || []).map((u) => ({
    id: u.id,
    qr_code: u.qr_code,
    status: u.status,
    part_no: u.part_master?.part_no || u.qr_code,
    part_name: u.part_master?.part_name || "",
    kind: u.part_master?.kind || "part",
    pack_type: u.part_master?.pkg_meta?.pack_type || null,
    project_code: u.part_master?.projects?.code || "",
    project_status: u.part_master?.projects?.status || "",
  })).filter((r) => r.project_status !== "closed")
    .filter((r) => !wantPack || r.pack_type === wantPack);
  // กำลังทำ (in_progress) ขึ้นก่อน แล้วเรียงตามเบอร์
  const doing = (s) => /progress/i.test(s || "");
  rows.sort((a, b) => (doing(b.status) - doing(a.status)) || String(a.part_no).localeCompare(String(b.part_no)));
  return rows;
}

// บันทึก "ฟอร์มบั้ง (packing manifest)" ลง part_master ของ package (office ขึ้นไป)
// ผ่าน RPC เฉพาะ authz_set_manifest (เลี่ยง allow-list ของ authz_update ที่ไม่รู้จักคอลัมน์ใหม่)
export async function setPkgManifest(pmId, manifest, meta) {
  const { data, error } = await supabase.rpc("authz_set_manifest", {
    p_token: authToken(), p_pm_id: pmId, p_manifest: manifest ?? null, p_meta: meta ?? null,
  });
  if (error) { console.warn("authz_set_manifest error", error); flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}

// ฐานที่ยังไม่ได้รัน migration ของตู้ / แพ็กกิ้ง / จัดบั้ง → คืน not_installed แทน error
const cpMissing = (e) => !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(String(e.message || "")));

// ต้องรัน migration-packing-table
export async function packingList(projectId) {
  const { data, error } = await supabase.rpc("packing_list", { p_token: authToken(), p_project_id: projectId });
  if (error) { if (cpMissing(error)) return { ok: false, reason: "not_installed", boxes: [] }; flagAuth(error); throw error; }
  return { ok: true, boxes: (data && data.boxes) || [], mods: (data && data.mods) || [], dates: (data && data.dates) || {} };
}
export async function packingSave(projectId, boxes, deleteIds, mode, reason, changes) {
  const { data, error } = await supabase.rpc("packing_save", { p_token: authToken(), p_project_id: projectId, p_boxes: boxes || [], p_delete: deleteIds || [], p_mode: mode, p_reason: reason || "", p_changes: changes || [] });
  if (error) { if (cpMissing(error)) return { ok: false, reason: "not_installed" }; flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}

// คืนวันที่ของแต่ละชิป { "#BB06": "ปปปป-ดด-วว" } · ยังไม่ติดตั้ง = {}
export async function getShipmentDates(projectId) {
  const { data, error } = await supabase.rpc("shipment_dates_get", { p_token: authToken(), p_project_id: projectId });
  if (error) { if (cpMissing(error)) return {}; flagAuth(error); throw error; }
  return data && typeof data === "object" ? data : {};
}
export async function setShipmentDates(projectId, dates) {
  const { data, error } = await supabase.rpc("shipment_dates_set", { p_token: authToken(), p_project_id: projectId, p_dates: dates || {} });
  if (error) { if (cpMissing(error)) return { ok: false, reason: "not_installed" }; flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}

// คืนขนาดตู้ { "CNTR-004": "1X45'" } · ยังไม่ได้รัน migration-container-size = {}
export async function getContainerSizes(projectId) {
  const { data, error } = await supabase.rpc("container_sizes_get", { p_token: authToken(), p_project_id: projectId });
  if (error) { if (cpMissing(error)) return {}; flagAuth(error); throw error; }
  return data && typeof data === "object" ? data : {};
}
export async function setContainerSizes(projectId, sizes) {
  const { data, error } = await supabase.rpc("container_sizes_set", { p_token: authToken(), p_project_id: projectId, p_sizes: sizes || {} });
  if (error) { if (cpMissing(error)) return { ok: false, reason: "not_installed" }; flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}
// ที่โหลดของแต่ละชิป ("Total – Loading at Artclad / Wangnoi") · migration-container-size
export async function getShipmentSites(projectId) {
  const { data, error } = await supabase.rpc("shipment_sites_get", { p_token: authToken(), p_project_id: projectId });
  if (error) { if (cpMissing(error)) return {}; flagAuth(error); throw error; }
  return data && typeof data === "object" ? data : {};
}
export async function setShipmentSites(projectId, sites) {
  const { data, error } = await supabase.rpc("shipment_sites_set", { p_token: authToken(), p_project_id: projectId, p_sites: sites || {} });
  if (error) { if (cpMissing(error)) return { ok: false, reason: "not_installed" }; flagAuth(error); throw error; }
  return data || { ok: false, reason: "error" };
}

// ต้องรัน migration-bunk-edit
export async function bunkBoard(projectId) {
  const { data, error } = await supabase.rpc("bunk_board", { p_token: authToken(), p_project_id: projectId });
  if (error) { if (cpMissing(error)) return { ok: false, reason: "not_installed", bunks: [] }; flagAuth(error); throw error; }
  return { ok: true, bunks: Array.isArray(data) ? data : [] };
}
// อัป 1 รูป (blob) → คืน path ในบัคเก็ต 'packing-photos'
// ขอ "ตั๋ว" ก่อน (ต้องล็อกอิน) → อัปที่ <ตั๋ว>/ชื่อไฟล์ (ไฟล์ lockdown บังคับ) · ยังไม่ติดตั้ง = อัปแบบไม่มีโฟลเดอร์
let _upTk = null, _upTkMissing = false;
async function packingUploadTicket() {
  if (_upTkMissing) return null;
  // ตั๋วผูกกับ session → จำแยกตาม token (เปลี่ยนคน / ล็อกอินใหม่ = ขอตั๋วใหม่)
  const tk = authToken();
  if (_upTk && _upTk.tk === tk && _upTk.exp - Date.now() > 90 * 1000) return _upTk.id;
  const { data, error } = await supabase.rpc("packing_upload_ticket", { p_token: tk });
  if (error) { if (isMissingFnErr(error)) _upTkMissing = true; else console.warn("packing_upload_ticket error", error); return null; }
  if (!data || !data.ok || !data.ticket) return null;
  const exp = new Date(data.expires_at).getTime();
  _upTk = { id: data.ticket, tk, exp: isFinite(exp) ? exp : Date.now() + 15 * 60 * 1000 };
  return _upTk.id;
}
export async function uploadPackingPhoto(blob, keyHint = "pack") {
  const tk = await packingUploadTicket();
  const file = `${keyHint}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const path = tk ? `${tk}/${file}` : file;
  const { data, error } = await supabase.storage.from("packing-photos").upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) { console.warn("uploadPackingPhoto error", error); throw error; }
  return data?.path || path;
}
// ผูก path รูปกับเบอร์แพ็ก (เรียกหลังอัปโหลดรูปสำเร็จ)
export async function recordPackingPhotos(parentQr, paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return { ok: true, saved: 0 };
  const { data, error } = await supabase.rpc("record_packing_photos", { p_token: authToken(), p_parent_qr: parentQr, p_paths: list });
  if (error) { console.warn("record_packing_photos error", error); flagAuth(error); throw error; }
  return data || { ok: false };
}

// พยายามส่งคิวที่ค้างขึ้น server (เรียกตอนเน็ตกลับ/เป็นระยะ)
// ⚠️ ปลอดภัยต่อการเรียกซ้อน: มี guard กันรันพร้อมกัน + เอาออกจากคิวตาม "qid" (ไม่ทับของ
//    ที่ถูก enqueue ระหว่างซิงค์) — กันงานออฟไลน์หายจากการเขียนทับคิว
//   • A1  ส่งเฉพาะงานของคนที่ล็อกอินอยู่ (owner) ด้วย token ของคนนั้น · ไม่มี token = ไม่ยิงเลย
//   • B18 เอาออกจากคิว "ทีละรายการ" ที่ส่งสำเร็จ (รวมเขียนทุก 10 รายการ + ระหว่างนั้นไม่นับซ้ำด้วย _syncedQids) · ปิดแท็บกลางทางไม่ส่งซ้ำทั้งหมด
//   • B28 ย้ายไป rejected "ก่อน" แล้วค่อยลบจากคิวหลัก (ที่เก็บเต็ม = คงไว้ในคิวหลัก ไม่หาย)
//   • หยุดรอบทันทีเมื่อ token หมดอายุ / เน็ตหลุด / server สะดุดติดกัน 2 รายการ
let _flushing = false;
const _syncedQids = new Set();   // qid ที่ server รับแล้ว แต่ยังไม่ได้ลบออกจากที่เก็บ (ไม่นับซ้ำในยอดค้าง)
let _flushLockWait = false;      // รอ Web Lock อยู่ (เรียกซ้อนในแท็บเดียว = ไม่ต่อคิวเพิ่ม)
export async function flushScanQueue() {
  if (_flushing || _flushLockWait) return;
  if (!hasLocks()) return _flushScanQueue();
  _flushLockWait = true;
  try {
    return await navigator.locks.request(SCAN_Q_LOCK, () => { _flushLockWait = false; return _flushScanQueue(); });
  } catch (e) { console.warn("flushScanQueue lock", e); }
  finally { _flushLockWait = false; }
}
async function _flushScanQueue() {
  if (_flushing) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const tok = authToken();
  if (!tok) return;                                // ยังไม่ล็อกอิน / ออกจากระบบแล้ว → ไม่ยิง (งานคงอยู่ในคิว)
  const me = sessionUser();
  let a = qRead();
  if (a.length === 0) return;
  let migrated = false;
  a = a.map((it) => (it.qid ? it : (migrated = true, { ...it, qid: newClientId() })));
  if (migrated) qWrite(a);
  const mine = a.filter((it) => ownedByMe(it, me));
  if (mine.length === 0) return;                   // มีแต่งานของคนอื่น → รอเจ้าของล็อกอิน

  _flushing = true;
  const done = new Set();          // qid ที่จัดการเสร็จ (สำเร็จ / ย้ายไป rejected แล้ว) → เอาออกจากคิว
  const bumped = new Map();        // qid -> จำนวนครั้งที่ลองแล้วพลาด (error ที่ไม่ใช่เน็ต)
  let newRejects = 0;
  let authExpired = false;
  let syncedMw = 0;                // งานหน้าเครื่องที่ซิงค์สำเร็จรอบนี้ → แจ้งหน้าเครื่องให้โหลดตารางใหม่
  const MAX_ATTEMPTS = 12;        // ~3 นาที (flush ทุก 15 วิ) ก่อนยอมแพ้ → ย้ายไป rejected (H3)
  const MAX_ATTEMPTS_SERVER = 40;  // server สะดุดชั่วคราว (มี SQLSTATE เช่น statement timeout) → ให้เวลานานกว่า (~10 นาที)
  const commit = () => {           // เขียนคิวใหม่: ลบที่เสร็จ + อัปเดตจำนวนครั้งที่พลาด (อ่านคิวล่าสุดก่อนเสมอ)
    if (!done.size && !bumped.size) return;
    const cur = qRead();
    const ok = qWrite(cur.filter((it) => !done.has(it.qid))
                        .map((it) => (bumped.has(it.qid) ? { ...it, attempts: bumped.get(it.qid) } : it)));
    if (ok) { for (const q of done) _syncedQids.delete(q); done.clear(); bumped.clear(); }
  };
  const toRejected = (item, reason) => {
    if (pushRejected(item, reason)) { done.add(item.qid); newRejects++; return true; }
    return false;                                  // เก็บ rejected ไม่ได้ (ที่เก็บเต็ม) → คงไว้ในคิวหลัก
  };
  try {
    for (const item of mine) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) break;
      let data, error;
      try {
        if (item.assembly && item.assembly.batch) {
          // server ยังไม่มีฟังก์ชันรอบประกอบ = ส่งแบบ record_assembly
          const a = item.assembly;
          const args = {
            p_token: tok, p_parent_qr: a.p_parent_qr, p_parent_qty: Math.max(0, Number(a.p_parent_qty) || 0), p_children: a.p_child_qrs || [],
            p_operation_id: a.p_operation_id ?? null, p_client_id: a.p_client_id ?? item.qid, p_recorded_at: a.p_recorded_at ?? null,
          };
          // p_partial: ชิ้นที่ชนกับเครื่องอื่น server ลงรายการให้ออฟฟิศ แล้วบันทึกชิ้นที่เหลือ
          // server ก่อน go-live-3 ไม่มีพารามิเตอร์นี้ = ส่งโดยไม่ใส่
          ({ data, error } = await supabase.rpc("record_assembly_batch", { ...args, p_partial: true }));
          if (error && isMissingFnErr(error)) ({ data, error } = await supabase.rpc("record_assembly_batch", args));
          if (error && isMissingFnErr(error)) {
            ({ data, error } = await supabase.rpc("record_assembly", {
              p_token: tok, p_parent_qr: a.p_parent_qr, p_child_qrs: a.p_child_qrs || [], p_operation_id: a.p_operation_id ?? null,
              p_client_id: a.p_client_id ?? item.qid, p_recorded_at: a.p_recorded_at ?? null, p_parent_qty: Math.max(1, Number(a.p_parent_qty) || 1),
            }));
          }
        } else if (item.assembly) {
          ({ data, error } = await supabase.rpc("record_assembly", { ...item.assembly, p_token: tok }));
        } else if (item.machineWork) {
          // p_queued: ป้ายที่เครื่องอื่นจบแล้ว / เกินล็อต server ลงรายการให้ออฟฟิศ (ตอบ reported = เอาออกจากคิว)
          // ฐานที่ไม่มีพารามิเตอร์นี้ (ก่อน go-live-3 / ถอย rollback-scan-dup) = ส่งโดยไม่ใส่
          const mwArgs = { ...item.machineWork, p_token: tok };
          ({ data, error } = await supabase.rpc("record_machine_work", { ...mwArgs, p_queued: true }));
          if (error && isMissingFnErr(error)) ({ data, error } = await supabase.rpc("record_machine_work", mwArgs));
        } else {
          // ผ่านตัวห่อ idem (p_client_id = qid) → commit แล้ว response หาย ลองซ้ำไม่บันทึกซ้ำ
          ({ data, error } = await supabase.rpc("record_scan_by_qr_idem", { p_token: tok, p_qr: item.qr, p_client_id: item.qid }));
          if (error && isMissingFnErr(error)) ({ data, error } = await supabase.rpc("record_scan_by_qr", { p_token: tok, p_qr: item.qr }));
        }
      } catch (e) { error = e; }
      if (error) {
        if (isAuthError(error)) { authExpired = true; break; }          // token หมดอายุ → หยุด รอล็อกอินใหม่ (งานคงอยู่)
        if (typeof navigator !== "undefined" && navigator.onLine === false) break;
        // ส่งไม่ถึง server → หยุดรอบทันที คงลำดับ (continue จะส่งรายการหลังก่อนรายการแรก)
        if (isTransportErr(error)) break;
        const at = (Number(item.attempts) || 0) + 1;
        const cap = isNetworkErr(error) ? MAX_ATTEMPTS_SERVER : MAX_ATTEMPTS;   // มี SQLSTATE แต่ดูเป็นชั่วคราว (timeout/overload)
        if (at >= cap) toRejected(item, "retry_exhausted");
        else bumped.set(item.qid, at);
        continue;
      }
      if (data && Array.isArray(data.conflicts) && data.reported) noteSyncConflicts(item, data);
      if (data && data.ok === false) {
        if (data.reason === "unauthorized") { authExpired = true; break; }
        // ชนทั้งรอบ: server ลงรายการให้ออฟฟิศแล้ว → เอาออกจากคิวเลย ไม่เข้า "ซิงค์ไม่สำเร็จ"
        if (data.reported) { done.add(item.qid); continue; }
        toRejected(item, data.reason);             // ลบ/แก้ฝั่งออฟฟิศ → rejected (ทั้ง machine/office)
      } else {
        // ใส่แถวเข้า snapshot ก่อนเอาออกจากคิว → ตารางหน้าเครื่องไม่หายระหว่างรอ machine_day
        if (item.machineWork) { await mergeSyncedIntoSnapshot([syncedRowFor(item, data)]); syncedMw++; bumpCachedProgress(item.release_id, item.machineWork.p_operation_id, countedQty(data, item.machineWork.p_quantity)); }
        done.add(item.qid); _syncedQids.add(item.qid);   // ok / deduped = สำเร็จ
      }
      if (done.size >= 10) { try { commit(); } catch (e) { console.warn("flush commit failed", e); } }
    }
  } finally {
    _flushing = false;                             // ปลดล็อกก่อนเสมอ กันค้างถาวรถ้าเขียน localStorage พลาด
    try { commit(); } catch (e) { console.warn("flush finalize failed", e); }
    if (_retryAfterFlush) { _retryAfterFlush = false; setTimeout(() => { try { retryRejected(); } catch (_) { /* ignore */ } }, 0); }
    if (newRejects) { try { reportDeadLetter(); } catch (_) { /* ignore */ } }
    if (authExpired && typeof window !== "undefined") {
      try { window.dispatchEvent(new Event("mls-session-expired")); } catch (_) { /* ignore */ }
    }
    if (syncedMw > 0 && typeof window !== "undefined") {
      try { window.dispatchEvent(new CustomEvent("mls-queue-synced", { detail: { machineWork: syncedMw } })); } catch (_) { /* ignore */ }
    }
    if (!authExpired && evRead().length) setTimeout(() => { flushStationEvents(); }, 300);
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => { flushScanQueue(); });
  setInterval(() => { if (qRead().length) flushScanQueue(); }, 15000);
}

// ── "งานที่กำลังทำ" หน้าเครื่อง (สแกนรอบแรกแล้ว ยังไม่กด OK) → ออฟฟิศเห็นสถานะ In Process ──
//   หน้าเครื่องบอก "สถานะที่ต้องการ" (มีงาน / ไม่มีงาน) → เก็บลงเครื่องก่อน แล้วค่อยส่ง (ทีละคำสั่ง ตามลำดับ)
//   ออฟไลน์ = เก็บไว้ ส่งตอนเน็ตกลับ (ส่งเฉพาะ "สถานะล่าสุด" — ไม่ต้องส่งย้อนทุกครั้ง)
//   ส่งไม่ได้ ไม่กระทบงานหน้าเครื่องเลย (best-effort) · ยังไม่ได้รัน SQL = เงียบ ไม่ลองซ้ำ
//   job = null (ไม่มีงาน) | { releaseId, partUnitId, operationIds:[...], startedAt (ms/ISO) }
//   ดู station_job_set (migration-part-machine-status.sql)
const AJ_KEY = "mls-active-job";
let _ajMem = null;             // สำรองเมื่อ localStorage ใช้ไม่ได้
let _ajBusy = false, _ajAgain = false, _ajTimer = null, _ajMissing = false;
// เขียน localStorage ไม่ได้ → ใช้ค่าในหน่วยความจำ (ในที่เก็บเป็นสถานะเก่า) · ajWrite คืน true/false
let _ajMemDirty = false;
function ajRead() {
  if (_ajMemDirty) return _ajMem;
  try { const raw = localStorage.getItem(AJ_KEY); if (raw) return JSON.parse(raw); } catch { /* ignore */ }
  return _ajMem;
}
function ajWrite(v) {
  _ajMem = v;
  try { localStorage.setItem(AJ_KEY, JSON.stringify(v)); _ajMemDirty = false; return true; }
  catch { _ajMemDirty = true; return false; }
}
function ajKey(job) {
  if (!job || !job.releaseId) return "";
  const t = job.startedAt ? new Date(job.startedAt).getTime() : 0;
  // ไม่รวมป้าย (partUnitId): กู้งานหลังรีโหลด ป้ายอาจเปลี่ยน แต่ยังเป็นงานเดิม (release + ขั้นตอน + เวลาเริ่ม)
  return [job.releaseId, (job.operationIds || []).filter(Boolean).join(","), t].join("|");
}
export function reportActiveJob(job) {
  const key = ajKey(job);
  const cur = ajRead();
  if (cur && cur.key === key) { if (!cur.sent) scheduleActiveJobFlush(); return; }
  // sentKey = สถานะล่าสุดที่เซิร์ฟเวอร์รู้แล้ว → เปลี่ยนแล้วเปลี่ยนกลับ (เช่นรีโหลด: ล้าง → กู้งานเดิม) ไม่ต้องส่งซ้ำ
  const sentKey = cur ? (cur.sent ? cur.key : cur.sentKey) : undefined;
  const same = sentKey !== undefined && sentKey === key;
  ajWrite({ key, job: key ? {
    releaseId: job.releaseId, partUnitId: job.partUnitId || null,
    operationIds: (job.operationIds || []).filter(Boolean),
    startedAt: job.startedAt ? new Date(job.startedAt).toISOString() : null,
  } : null, sent: same, sentKey, ts: Date.now() });
  if (!same) scheduleActiveJobFlush();
}
// หน่วงสั้นๆ รวมการเปลี่ยนที่เกิดติดกัน (เช่นตอนเปิดหน้า: ล้าง → กู้งานค้าง) ให้เหลือคำสั่งเดียว
function scheduleActiveJobFlush(delay = 400) {
  clearTimeout(_ajTimer);
  _ajTimer = setTimeout(() => { flushActiveJob(); }, delay);
}
export async function flushActiveJob() {
  if (_ajMissing) return;
  if (_ajBusy) { _ajAgain = true; return; }
  const cur = ajRead();
  if (!cur || cur.sent) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const tok = authToken();
  if (!tok) return;
  _ajBusy = true;
  try {
    const j = cur.job;
    const { data, error } = await supabase.rpc("station_job_set", j ? {
      p_token: tok, p_release_id: j.releaseId, p_part_unit_id: j.partUnitId || null,
      p_operation_ids: j.operationIds && j.operationIds.length ? j.operationIds : null,
      p_started_at: j.startedAt || null,
    } : { p_token: tok, p_release_id: null });
    let done = true;
    if (error) {
      if (isMissingFnErr(error)) { _ajMissing = true; console.info("station_job_set ยังไม่มีใน DB (รัน migration-part-machine-status.sql) — ข้ามการแจ้งงานที่กำลังทำ"); }
      else if (isNetworkErr(error) || isAuthError(error)) done = false;   // เน็ต/ token → ลองใหม่ภายหลัง
      else console.warn("station_job_set error", error);
    } else if (data && data.ok === false && data.reason !== "unauthorized") {
      console.warn("station_job_set rejected", data.reason);
    } else if (data && data.ok === false) done = false;                     // token หมด → รอล็อกอินใหม่
    if (done) {
      const now = ajRead();
      if (now && now.key === cur.key) ajWrite({ ...now, sent: true, sentKey: cur.key });
      else { if (now) ajWrite({ ...now, sentKey: cur.key }); _ajAgain = true; }   // ระหว่างส่งมีการเปลี่ยน → ส่งรอบใหม่ (ด้านล่าง)
    }
  } catch (e) {
    console.warn("station_job_set exception", e);
  } finally {
    _ajBusy = false;
    if (_ajAgain) { _ajAgain = false; scheduleActiveJobFlush(50); }
  }
}
// ออกจากระบบ: ล้างงานที่กำลังทำก่อน token หมด (รอไม่เกิน ~2.5 วิ · พลาด = ช่างอื่นสแกน/หมดอายุ 12 ชม. เอง)
export async function clearActiveJobNow(timeoutMs = 2500) {
  const cur = ajRead();
  if (!cur || (!cur.job && cur.sent)) return;   // ไม่เคยแจ้งงาน / ล้างไปแล้ว → ไม่ต้องยิง
  reportActiveJob(null);
  clearTimeout(_ajTimer);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = Date.now() + timeoutMs;
  try {
    while (Date.now() < until) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (_ajMissing) return;
      const c = ajRead();
      if (!c || c.sent) return;
      await Promise.race([flushActiveJob(), sleep(Math.max(0, until - Date.now()))]);
      const c2 = ajRead();
      if (!c2 || c2.sent) return;
      await sleep(150);   // กำลังส่งคำสั่งก่อนหน้าอยู่ / เน็ตสะดุด → รอแล้วลองอีก (ภายในเวลาที่กำหนด)
    }
  } catch { /* ignore */ }
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => { scheduleActiveJobFlush(1500); });
  setInterval(() => { const c = ajRead(); if (c && !c.sent && !_ajMissing) flushActiveJob(); }, 20000);
}

// ── บันทึก Material (INV Code) — แยกตามโปรเจค + Center Stock · ดู migration-materials.sql ──
//   ยังไม่ได้รัน SQL → { ok:false, reason:"not_installed" } (หน้าเว็บแจ้ง/ข้ามเงียบ ไม่พัง)
function matRes(data, error, fn) {
  if (error) {
    if (isMissingFnErr(error)) return { ok: false, reason: "not_installed" };
    console.warn(fn + " error", error);
    flagAuth(error);
    return { ok: false, reason: isNetworkErr(error) ? "network" : "error", message: error.message };
  }
  return data || { ok: false, reason: "error" };
}
// รายการของโปรเจค (+ Center Stock เสมอ) → { ok, project:[...], center:[...], counts:{...} }
export async function getMaterials(projectId = null) {
  const { data, error } = await supabase.rpc("materials_list", { p_project_id: projectId || null });
  if (error) return matRes(null, error, "materials_list");
  return { ok: true, project: data?.project || [], center: data?.center || [], counts: data?.counts || {} };
}
const matTxt = (v) => (v == null ? null : String(v).trim() === "" ? null : String(v).trim());
// id=null = เพิ่ม · projectId=null = Center Stock · คืน { ok, row } | { ok:false, reason } · desc / wid: undefined = ไม่แตะ, "" = ล้าง
// DB ยังไม่รัน migration-round14.sql = บันทึกไม่มี desc + descMissing · ไม่รัน migration-sheet-width = + widMissing
export async function saveMaterial({ id = null, projectId = null, inv, wpm, len, qty, note, desc, wid, paint, wpm2 }) {
  const base = {
    p_token: authToken(), p_id: id || null, p_project_id: projectId || null, p_inv: String(inv || "").trim(),
    p_wpm: matTxt(wpm), p_len: matTxt(len), p_qty: matTxt(qty), p_note: matTxt(note),
  };
  // พื้นที่พ่นสี (ตร.ม./ม.) และ กก./ตร.ม. (วัสดุแผ่น): undefined = ไม่แตะ · p_paint null = ไม่แตะ
  // ยังไม่รัน migration-material-paint → บันทึกโดยไม่มีช่องนี้
  if (wpm2 !== undefined && !_matWpm2Missing && !_matWidMissing && !_matDescMissing) {
    const { data, error } = await supabase.rpc("material_save", { ...base, p_desc: desc === undefined ? null : String(desc ?? "").trim(), p_width: wid === undefined ? null : String(wid ?? "").trim(), p_paint: paint === undefined ? null : String(paint ?? "").trim(), p_wpm2: String(wpm2 ?? "").trim() });
    if (!(error && isMissingFnErr(error))) return matRes(data, error, "material_save");
    _matWpm2Missing = true;
  }
  if (paint !== undefined && !_matPaintMissing && !_matWidMissing && !_matDescMissing) {
    const { data, error } = await supabase.rpc("material_save", { ...base, p_desc: desc === undefined ? null : String(desc ?? "").trim(), p_width: wid === undefined ? null : String(wid ?? "").trim(), p_paint: String(paint ?? "").trim() });
    if (!(error && isMissingFnErr(error))) return matRes(data, error, "material_save");
    _matPaintMissing = true;
  }
  if (wid !== undefined && !_matWidMissing && !_matDescMissing) {
    const { data, error } = await supabase.rpc("material_save", { ...base, p_desc: desc === undefined ? null : String(desc ?? "").trim(), p_width: String(wid ?? "").trim() });
    if (!(error && isMissingFnErr(error))) return matRes(data, error, "material_save");
    _matWidMissing = true;
  }
  const r = await saveMaterialBase(base, desc);
  if (r && r.ok && wid !== undefined && String(wid ?? "").trim()) r.widMissing = true;
  return r;
}
let _matWidMissing = false;
let _matPaintMissing = false;
let _matWpm2Missing = false;
async function saveMaterialBase(base, desc) {
  if (desc !== undefined && !_matDescMissing) {
    const { data, error } = await supabase.rpc("material_save", { ...base, p_desc: String(desc ?? "").trim() });
    if (!(error && isMissingFnErr(error))) return matRes(data, error, "material_save");
    _matDescMissing = true;
  }
  const { data, error } = await supabase.rpc("material_save", base);
  const r = matRes(data, error, "material_save");
  if (r && r.ok && desc !== undefined && String(desc ?? "").trim()) r.descMissing = true;
  return r;
}
let _matDescMissing = false;
// เพิ่มหลายรายการ (วางจาก Excel) · onDup: "skip" | "update" → { ok, added, updated, skipped:[{inv, reason}] }
export async function upsertMaterials(projectId, items, onDup = "skip") {
  const { data, error } = await supabase.rpc("materials_upsert_many", {
    p_token: authToken(), p_project_id: projectId || null, p_on_dup: onDup,
    p_items: (items || []).map((it) => ({ inv: String(it.inv || "").trim(), desc: matTxt(it.desc), wpm: matTxt(it.wpm), len: matTxt(it.len), width: matTxt(it.wid), qty: matTxt(it.qty), note: matTxt(it.note),
      ...(it.paint !== undefined ? { paint: matTxt(it.paint) } : {}), ...(it.wpm2 !== undefined ? { wpm2: matTxt(it.wpm2) } : {}), ...(it.fin ? { fin: String(it.fin).trim() } : {}), ...(it.src ? { src: it.src, ref: it.ref || null } : {}) })),
  });
  return matRes(data, error, "materials_upsert_many");
}
export async function deleteMaterial(id) {
  const { data, error } = await supabase.rpc("material_delete", { p_token: authToken(), p_id: id });
  return matRes(data, error, "material_delete");
}
// หลังสร้าง Release: INV ที่ยังไม่มี (ทั้งโปรเจค + Center Stock) → เพิ่มเข้าโปรเจค · items: [{inv, wpm}] → { ok, added:[], filled:[] }
export async function addMaterialsFromRelease(projectId, releaseOrder, items) {
  const list = (items || []).filter((it) => String(it.inv || "").trim()).map((it) => ({ inv: String(it.inv).trim(), wpm: matTxt(it.wpm) }));
  if (!projectId || list.length === 0) return { ok: true, added: [], filled: [] };
  const { data, error } = await supabase.rpc("materials_add_from_release", {
    p_token: authToken(), p_project_id: projectId, p_release_order: releaseOrder || null, p_items: list,
  });
  return matRes(data, error, "materials_add_from_release");
}
// dryRun = นับอย่างเดียว · คืน { ok, releases, units, parts, missing_inv } · เติมน้ำหนัก/ชิ้นเฉพาะ Release/QR/Part ที่ยังเป็น 0
// ยังไม่รัน migration-material-paint = { ok:false, reason:"not_installed" }
export async function applyMaterialWeights(projectId, dryRun = true) {
  const { data, error } = await supabase.rpc("apply_material_weights", { p_token: authToken(), p_project_id: projectId, p_dry_run: !!dryRun });
  return matRes(data, error, "apply_material_weights");
}
// คืน { ok, items:[{ code, desc, mode, source }] } · ยังไม่รัน migration-material-paint = { ok:false, reason:"not_installed" }
export async function getFinishes(projectId) {
  if (!projectId) return { ok: true, items: [] };
  const { data, error } = await supabase.rpc("finishes_list", { p_project_id: projectId });
  if (error) return matRes(null, error, "finishes_list");
  return { ok: true, items: Array.isArray(data) ? data : [] };
}
// items: [{ code, desc?, mode?, source? }] · desc ว่าง = ไม่แตะคำอธิบายเดิม · มีคีย์ mode ("" = ล้าง) = ตั้งวิธีคิด kg / area / skip
export async function saveFinishes(projectId, items) {
  const { data, error } = await supabase.rpc("finishes_save", { p_token: authToken(), p_project_id: projectId, p_items: items || [] });
  return matRes(data, error, "finishes_save");
}
export async function backfillMaterials(projectId, dryRun = true) {
  const { data, error } = await supabase.rpc("materials_backfill", { p_token: authToken(), p_project_id: projectId, p_dry_run: !!dryRun });
  return matRes(data, error, "materials_backfill");
}

// สถานะเครื่องจักรต่อ Release (หน้า Release → ตาราง Part: ชิปเครื่อง + ตารางเครื่องใต้แถว)
//   คืน { ok:true, data:{ <release_id>: [ {machine_id, code, name, done, finished, run_seconds, first_at,
//         last_at, batches, ops:[{name,seq,done}], employees:[...], last_employee, active:{...}|null} ] } }
//   ยังไม่ได้รัน migration-part-machine-status.sql → { ok:false, reason:"not_installed" }
export async function getReleaseMachineStatus(releaseIds) {
  const ids = [...new Set((releaseIds || []).filter(Boolean))];
  if (ids.length === 0) return { ok: true, data: {} };
  const out = {};
  for (let i = 0; i < ids.length; i += 200) {   // แบ่งชุด กัน URL/payload ใหญ่เกิน
    const { data, error } = await supabase.rpc("release_machine_status", { p_release_ids: ids.slice(i, i + 200) });
    if (error) {
      if (isMissingFnErr(error)) return { ok: false, reason: "not_installed" };
      console.warn("release_machine_status error", error);
      return { ok: false, reason: "error", message: error.message };
    }
    Object.assign(out, data || {});
  }
  return { ok: true, data: out };
}

// คืน Release Order ใบล่าสุดของแต่ละ Part (ให้ QR บั้งใช้ใบเดียวกับแผงในบั้ง)
export async function releaseOrdersOfParts(ids) {
  const out = new Map(); const list = [...new Set((ids || []).filter(Boolean))];
  for (let i = 0; i < list.length; i += 200) {
    const { data, error } = await supabase.from("releases").select("id,part_master_id,release_order").in("part_master_id", list.slice(i, i + 200)).order("id", { ascending: true });
    if (error) throw error;
    for (const r of data || []) if (r.release_order) out.set(r.part_master_id, r.release_order);
  }
  return out;
}

// ค่าข้อความ ("1,000" / "abc") ทำให้ฐานตอบ error อังกฤษ → ตัดจุลภาค/ช่องว่าง · ยังไม่ใช่ตัวเลข = แจ้งภาษาไทยว่าเบอร์ไหน ช่องไหน
const REL_NUM_FIELDS = { qty: "จำนวน", length_mm: "ความยาว", unit_weight: "น้ำหนัก" };
export function cleanReleaseRows(rows) {
  return (rows || []).map((r) => {
    if (!r || typeof r !== "object") return r;
    const o = { ...r };
    for (const [k, label] of Object.entries(REL_NUM_FIELDS)) {
      const v = o[k];
      if (typeof v !== "string") continue;
      const t = v.replace(/[,\s]/g, "");
      if (t === "") { o[k] = k === "qty" ? 0 : null; continue; }
      if (!/^-?\d+(\.\d+)?$/.test(t) || (k === "qty" && !/^-?\d+$/.test(t))) throw new Error(`${label}ของ ${o.code || "-"} ไม่ใช่ตัวเลข ("${v}") — ใส่เป็นตัวเลขล้วน${k === "qty" ? " (จำนวนเต็ม)" : ""}`);
      o[k] = Number(t);
    }
    return o;
  });
}

export async function createReleaseBatch({ projectId, releaseOrder, releaseDate, releasedBy, makeQr, rows: rawRows, planRo = "", limits = null }) {
  const rows = cleanReleaseRows(rawRows);
  // ตรวจยอดใน DB (migration-sim-fixes): ล็อกต่อใบ + ตรวจ + สร้างใน transaction เดียว · ยังไม่รัน = ใช้ create_release_batch
  if (planRo && Array.isArray(limits) && limits.length) {
    const r = await supabase.rpc("create_release_batch_checked", {
      p_token: authToken(), p_project_id: projectId, p_release_order: releaseOrder || null, p_release_date: releaseDate || null,
      p_released_by: releasedBy || null, p_make_qr: !!makeQr, p_rows: rows, p_plan_ro: planRo, p_limits: limits,
    });
    if (!r.error) return r.data || { releasesCreated: 0, partsCreated: 0, unitsCreated: 0 };
    if (!isMissingFnErr(r.error, "create_release_batch_checked")) {
      const m = String(r.error.message || "");
      if (/over_release:/.test(m)) { const e = new Error("ปล่อยไม่ได้ — จะเกินยอดที่ต้องใช้ (มีคนปล่อยไปก่อนในอีกหน้าต่าง):\n" + m.replace(/^.*over_release:\s*/, "").split("; ").filter(Boolean).join("\n") + "\nรีเฟรชหน้าแล้วเลือกใหม่"); e.code = "over"; throw e; }
      console.warn("create_release_batch_checked error", r.error); throw r.error;
    }
  }
  const { data, error } = await supabase.rpc("create_release_batch", {
    p_token: authToken(),
    p_project_id: projectId,
    p_release_order: releaseOrder || null,
    p_release_date: releaseDate || null,
    p_released_by: releasedBy || null,
    p_make_qr: !!makeQr,
    p_rows: rows,
  });
  if (error) {
    console.warn("create_release_batch error", error);
    throw error;
  }
  return data || { releasesCreated: 0, partsCreated: 0, unitsCreated: 0 };
}

// id ของทุก Release ใน (โปรเจค + เลข Release Order) — ใช้ตั้ง MDF ทั้งใบ / แก้หัวเอกสารทั้งใบ (ทุกแผนก)
export async function listReleaseIdsOfOrder(projectId, releaseOrder) {
  const ro = String(releaseOrder || "").trim();
  if (!projectId || !ro) return [];
  const { data, error } = await supabase
    .from("releases")
    .select("id, part_master!inner(project_id)")
    .eq("part_master.project_id", projectId)
    .eq("release_order", ro)
    .order("id", { ascending: true })
    .range(0, 4999);
  if (error) { console.warn("listReleaseIdsOfOrder error", error); throw error; }
  return (data || []).map((r) => r.id);
}

// กันสร้าง/นำเข้าซ้ำตอน retry หลังเน็ตวูบ (create_release_batch ไม่ idempotent) · เลข Order ว่าง = ข้ามการเช็ค
// เทียบแบบเลขเดียวกัน P-9 = P-09 = P-009 (ข้อมูลเก่าสะกดต่างกัน) · ส่วนท้าย "(…)" เทียบด้วย
export function releaseOrderKey(raw) {
  const s = String(raw || "").trim().toUpperCase();
  // ล็อต "P-142.1" (ปล่อยงานใหม่): P-142.1 ≠ P-142 ≠ P-142.2
  const m = s.match(/^P\s*-?\s*0*(\d+)(?:\.0*(\d+))?\s*(\(.*\))?$/);
  return m ? `P-${Number(m[1])}${m[2] ? "." + Number(m[2]) : ""}${m[3] ? m[3].replace(/\s+/g, "") : ""}` : s.replace(/\s+/g, "");
}
export async function releaseOrderExists(projectId, releaseOrder) {
  const ro = String(releaseOrder || "").trim();
  if (!projectId || !ro) return false;
  const { data, error } = await supabase
    .from("releases")
    .select("id, part_master!inner(project_id)")
    .eq("part_master.project_id", projectId)
    .eq("release_order", ro)
    .limit(1);
  // เช็คไม่ได้ = โยน error · คืน false จะทำให้ตัวกันใบซ้ำปล่อยผ่านตอนเน็ตสะดุด
  if (error) { console.warn("releaseOrderExists error", error); flagAuth(error); throw error; }
  if ((data || []).length > 0) return true;
  // สะกดต่าง (P-9 / P-009) → ดูเลขใบทั้งหมดของโปรเจค (คอลัมน์เดียว · แบ่งหน้า)
  const key = releaseOrderKey(ro);
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data: d2, error: e2 } = await supabase
      .from("releases")
      .select("release_order, part_master!inner(project_id)")
      .eq("part_master.project_id", projectId)
      .not("release_order", "is", null)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (e2) { console.warn("releaseOrderExists error", e2); flagAuth(e2); throw e2; }   // เช็คไม่ได้ = โยน error (กันใบซ้ำ)
    if ((d2 || []).some((r) => releaseOrderKey(r.release_order) === key)) return true;
    if (!d2 || d2.length < pageSize) return false;
  }
}

// สร้าง/แก้ไขพนักงาน + ตั้งรหัสผ่าน โดย client ไม่ต้องแตะ hash (DB hash ด้วย bcrypt)
// ส่ง id=null เพื่อสร้างใหม่, password="" เพื่อไม่เปลี่ยนรหัสตอนแก้ไข
export async function upsertEmployee(emp) {
  const { data, error } = await supabase.rpc("upsert_employee", {
    p_token: authToken(),
    p_id: emp.id || null,
    p_code: emp.code,
    p_name: emp.name,
    p_password: emp.password || "",
    p_role: emp.role || "operator",
    p_department_id: emp.department_id || null,
    p_machine_id: emp.machine_id || null,
    p_operation_id: emp.operation_id || null,
    p_active: emp.active ?? true,
  });
  if (error) {
    console.warn("upsert_employee error", error);
    flagAuth(error);
    throw error;
  }
  return data; // uuid
}

// คำนวณสถานะชิ้นงานย้อนหลังของ Part หนึ่ง (หลังตั้ง/แก้ Routing) — คืน { updated, finished }
export async function recalcPartStatus(partMasterId) {
  const { data, error } = await supabase.rpc("recalc_part_status", { p_token: authToken(), p_part_master_id: partMasterId });
  if (error) { console.warn("recalc_part_status error", error); throw error; }
  return data || { updated: 0, finished: 0 };
}

// ── สำรองข้อมูล (Backup / Export) ────────────────────────────────────────
// ดึงข้อมูล "ทุกตารางหลัก" ออกมาเป็นก้อน JSON เดียว เพื่อดาวน์โหลดเก็บเอง
// (สำรองอีกชั้นนอกเหนือจากแบ็คอัพอัตโนมัติของ Supabase) — อ่านอย่างเดียว ไม่แก้ข้อมูล
// หมายเหตุ: ไม่รวม employees — คอลัมน์ password_hash ถูกซ่อนจาก anon (security-hardening)
//   ทำให้ select * ล้มเหลว/ได้ 0 แถว และนำเข้ากลับก็ชน NOT NULL · จัดการพนักงานที่ Setup
export const BACKUP_TABLES = [
  "projects", "part_master", "releases", "part_units",
  "scan_logs", "machine_records", "operations", "machines",
  "machine_operations", "departments",
];

// ตารางที่ import_backup ไม่รู้จัก เก็บแยกใน dump.extra (ไม่กระทบการ import) · admin · คืน null = ยังไม่ติดตั้ง/ไม่มีสิทธิ์
export async function exportBackupExtra() {
  const { data, error } = await supabase.rpc("backup_extra_export", { p_token: authToken() });
  if (error) { if (!isMissingFnErr(error)) { console.warn("backup_extra_export error", error); throw error; } return null; }
  return data || {};
}
export async function importBackupExtra(extra) {
  const { data, error } = await supabase.rpc("backup_extra_import", { p_token: authToken(), p_data: extra });
  if (error) { if (isMissingFnErr(error)) return { ok: false, missing: true }; console.warn("backup_extra_import error", error); throw error; }
  return data || { ok: false };
}
export async function exportAllData(onProgress) {
  const tables = {};
  const counts = {};
  for (let i = 0; i < BACKUP_TABLES.length; i++) {
    const t = BACKUP_TABLES[i];
    if (onProgress) onProgress({ table: t, index: i, total: BACKUP_TABLES.length });
    const rows = await listRows(t, { strict: true });   // backup ต้องครบ: error กลางคันให้ล้ม ไม่คืนบางส่วนเงียบ
    tables[t] = rows;
    counts[t] = rows.length;
  }
  if (onProgress) onProgress({ table: "extra", index: BACKUP_TABLES.length - 1, total: BACKUP_TABLES.length });
  const extra = await exportBackupExtra();   // พลาด = โยน error (backup ต้องครบ) · ยังไม่ติดตั้ง = null
  const extraCounts = {};
  if (extra) for (const [k, v] of Object.entries(extra)) extraCounts[k] = Array.isArray(v) ? v.length : 0;
  return {
    ...(extra ? { extra } : {}),
    _meta: {
      extraCounts: extra ? extraCounts : null,
      app: "machining-line-system",
      version: 1,
      exportedAt: new Date().toISOString(),
      counts,
      totalRows: Object.values(counts).reduce((a, b) => a + b, 0) + Object.values(extraCounts).reduce((a, b) => a + b, 0),
    },
    tables,
  };
}

// ── จุดกู้คืนในแอป (Restore Points) — ผ่าน RPC (ตรวจ admin ฝั่ง DB) ─────────
export async function ensureDailyBackup() {
  const { data, error } = await supabase.rpc("ensure_daily_backup", { p_token: authToken() });
  if (error) { console.warn("ensure_daily_backup", error); return null; }
  return data;
}
export async function listBackups() {
  const { data, error } = await supabase.rpc("list_backups", { p_token: authToken() });
  if (error) { console.warn("list_backups", error); throw error; }
  return data || [];
}
export async function snapshotAllProjects(kind = "manual") {
  const { data, error } = await supabase.rpc("snapshot_all_projects", { p_token: authToken(), p_kind: kind });
  if (error) { console.warn("snapshot_all_projects", error); throw error; }
  return data;
}
export async function restoreBackup(backupId, mode = "merge") {
  const { data, error } = await supabase.rpc("restore_backup", { p_token: authToken(), p_backup_id: backupId, p_mode: mode });
  if (error) { console.warn("restore_backup", error); throw error; }
  return data;
}
// นำเข้าไฟล์สำรอง (JSON ที่ดาวน์โหลดไว้) กลับเข้าระบบ — เติมเฉพาะที่หายไป (merge)
export async function importBackup(tables, mode = "merge") {
  const { data, error } = await supabase.rpc("import_backup", { p_token: authToken(), p_data: tables, p_mode: mode });
  if (error) { console.warn("import_backup", error); throw error; }
  return data;
}

// รวมยอดฝั่ง DB — แทนการโหลด part_units ทุกแถวมาคำนวณใน browser
export async function getProjectSummary() {
  const { data, error } = await supabase.rpc("project_summary");
  if (error) { console.warn("project_summary error", error); return []; }
  return data || [];
}
// คืน { part_master_id: { finished, done } } จากงานหน้าเครื่อง · ยังไม่ติดตั้ง = null
export async function getPartStationProgress() {
  const { data, error } = await supabase.rpc("part_station_progress");
  if (error) { if (!isMissingFnErr(error)) console.warn("part_station_progress error", error); return null; }
  return data || {};
}
// part_summary คืนแบบ TABLE → API ตัดที่ 1,000 แถว · อ่านทีละ 1,000 (เรียง id กันหน้าซ้ำ/หาย) แล้วเรียงจำนวนมาก→น้อย
export async function getPartSummary() {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.rpc("part_summary").order("id", { ascending: true }).range(from, from + 999);
    if (error) { console.warn("part_summary error", error); return all.length ? all : []; }
    all.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return all.sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0));
}

// รวม scan_logs + machine_records ผ่าน report_logs (migration-station-report-merge.sql) รูปทรงเดียวกับ scan_logs ให้ metrics.js ใช้ได้
// โหลดพลาด = โยน error (คืน [] จะทำให้รายงาน/TV โชว์ "ไม่มีงาน" และ Export ได้ศูนย์)
function reportErr(name, error) {
  console.warn(name + " error", error);
  const e = new Error(isNetworkErr(error) ? "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ / หมดเวลา" : (error?.message || "โหลดข้อมูลไม่สำเร็จ"));
  e.cause = error;
  return e;
}
// รายงานผ่านตัว _t (ต้องล็อกอิน · ช่วงไม่เกิน 400 วัน) · ยังไม่ติดตั้ง = ตัวไม่มี _t
const _rptTMissing = {};
async function rpcReport(name, args) {
  if (!_rptTMissing[name]) {
    const r = await supabase.rpc(name + "_t", { p_token: authToken(), ...args });
    if (!r.error) return r;
    if (!isMissingFnErr(r.error)) { flagAuth(r.error); return r; }
    _rptTMissing[name] = true;
  }
  return supabase.rpc(name, args);
}
export async function getScanLogsBetween(fromIso, toIso) {
  // ช่วงยาวกว่า 1 ปี (เช่นช่วงเองแบบไม่ใส่วันเริ่ม) → ดึงทีละ ≤ 365 วัน แล้วต่อกัน (server จำกัด 400 วันต่อครั้ง)
  const F = new Date(fromIso).getTime(), T = new Date(toIso).getTime();
  const SPAN = 365 * 24 * 3600 * 1000;
  if (isFinite(F) && isFinite(T) && T - F > SPAN) {
    let out = [];
    for (let to = T; to > F; ) {
      const from = Math.max(F, to - SPAN);
      const { data, error } = await rpcReport("report_logs", { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() });
      if (error) throw reportErr("report_logs", error);
      // ขอบช่วงรวมทั้งสองด้าน → แถวที่เวลา "ตรงขอบพอดี" อยู่ในช่วงถัดไปแล้ว — ตัดออกจากช่วงเก่า (กันนับซ้ำ)
      const rows = (data || []).filter((l) => to === T || new Date(l.scanned_at).getTime() !== to);
      out = out.concat(rows);
      to = from;
    }
    return out;
  }
  const { data, error } = await rpcReport("report_logs", { p_from: fromIso, p_to: toIso });
  if (error) throw reportErr("report_logs", error);
  return data || [];
}
// จอ TV (ไม่ล็อกอิน): เฉพาะวันนี้ ไม่มีชื่อพนักงาน · ยังไม่ติดตั้ง = report_logs
let _todayMissing = false;
export async function getScanLogsToday(fromIso, toIso) {
  if (!_todayMissing) {
    const { data, error } = await supabase.rpc("report_logs_today");
    if (!error) return data || [];
    if (!isMissingFnErr(error)) throw reportErr("report_logs_today", error);
    _todayMissing = true;
  }
  const { data, error } = await supabase.rpc("report_logs", { p_from: fromIso, p_to: toIso });
  if (error) throw reportErr("report_logs", error);
  return data || [];
}

// report_logs_today_since (migration-scale-prep.sql): sinceIso null = ทั้งวัน · มีค่า = เฉพาะแถวที่ลง DB หลังเวลานั้น
// คืน { ok, now, full, fp: {n,q,w} ตัวเลขตรวจทั้งวัน, rows } · ยังไม่รัน SQL = { missing: true }
let _sinceMissing = false;
export async function getScanLogsTodaySince(sinceIso) {
  if (_sinceMissing) return { missing: true };
  const { data, error } = await supabase.rpc("report_logs_today_since", { p_since: sinceIso || null });
  if (error) {
    if (isMissingFnErr(error)) { _sinceMissing = true; return { missing: true }; }
    throw reportErr("report_logs_today_since", error);
  }
  return { ok: true, now: data?.now || null, full: !!data?.full, fp: data?.fp || null, rows: Array.isArray(data?.rows) ? data.rows : [] };
}

// เหตุผล "รอบช้า" (รายงานการทำงาน) ต่อการสแกน ในช่วงเวลา — ออฟฟิศเอาไปจับคู่กับแถวสแกน (part_unit + เวลา)
export async function listScanSlow(fromIso, toIso) {
  const { data, error } = await rpcReport("list_scan_slow", { p_from: fromIso, p_to: toIso });
  if (error) {
    if (isMissingFnErr(error)) return [];          // ยังไม่ได้ติดตั้งรายงานเครื่อง → ไม่มีเหตุผลช้า (ไม่ใช่ error)
    throw reportErr("list_scan_slow", error);
  }
  return data || [];
}

// ทีละ 150 แถว Release (กัน URL ยาวเกิน) · แบ่งหน้า 1000
export async function unitsOfReleases(releaseIds) {
  const ids = [...new Set((releaseIds || []).filter(Boolean))]; const out = [];
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("part_units").select("id, release_id, unit_no, status").in("release_id", chunk).order("id", { ascending: true }).range(from, from + 999);
      if (error) { flagAuth(error); throw error; }
      out.push(...(data || [])); if (!data || data.length < 1000) break;
    }
  }
  return out;
}
export async function getAssemblyLogsBetween(fromIso, toIso) {
  // server จำกัดช่วงไม่เกิน 400 วันต่อครั้ง → ดึงทีละ ≤ 365 วันแล้วต่อกัน · report_assembly ใช้ช่วง [from, to) ไม่มีแถวซ้ำที่ขอบ
  const F = new Date(fromIso).getTime(), T = new Date(toIso).getTime(); const SPAN = 365 * 24 * 3600 * 1000;
  const wins = []; if (isFinite(F) && isFinite(T) && T - F > SPAN) { for (let to = T; to > F; ) { const from = Math.max(F, to - SPAN); wins.push([new Date(from).toISOString(), new Date(to).toISOString()]); to = from; } } else wins.push([fromIso, toIso]);
  let out = [];
  for (const [f, t] of wins) {
    const { data, error } = await rpcReport("report_assembly", { p_from: f, p_to: t });
    if (error) {
      if (isMissingFnErr(error)) return [];
      throw reportErr("report_assembly", error);
    }
    out = out.concat(data || []);
  }
  return out;
}

// ── หน้าเครื่อง (Machine Station) ────────────────────────────────────────
// ดึงบันทึกงานของ "เครื่องของ token นี้" เฉพาะวันนี้ + ยอดรวมประจำวัน (จาก DB)
// คืน { ok, daily:{quantity,weight,process_seconds}, records:[...] }
// (เครื่อง/พนักงานดึงจาก session token ฝั่ง DB — client ปลอมไม่ได้)
export async function getMachineDay() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return offlineMachineDay();                           // ออฟไลน์ → snapshot + งานค้างคิว
  }
  const { data, error } = await supabase.rpc("machine_day", { p_token: authToken() });
  if (error) {
    console.warn("machine_day error", error);
    // เน็ตสะดุด/server พลาด → ใช้ snapshot + ธง stale ให้หน้าเครื่องขึ้นแถบเตือน (ไม่งั้นดูเหมือนตารางหายโดยไม่รู้สาเหตุ)
    const off = await offlineMachineDay();
    return { ...off, stale: true, error: error.message || error.details || error.code || String(error) };
  }
  if (data && data.ok !== false) setDaySnapshot({ ...data, _day: bkkDay() });    // เก็บ snapshot ล่าสุดไว้ใช้ออฟไลน์ (+ วันที่ไทยของ snapshot)
  return data || { ok: false };
}

// รายการขั้นตอนที่เครื่องนี้ทำได้ (สำหรับปุ่มเลือกขั้นตอนบนหน้าเครื่อง)
// เก็บ cache ไว้ใช้ตอนออฟไลน์ด้วย (localStorage)
const MOPS_KEY = "mls-machine-ops";
export async function getMachineOps() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    try { return JSON.parse(localStorage.getItem(MOPS_KEY)) || []; } catch { return []; }
  }
  const { data, error } = await supabase.rpc("machine_ops", { p_token: authToken() });
  if (error) {
    console.warn("machine_ops error", error);
    try { return JSON.parse(localStorage.getItem(MOPS_KEY)) || []; } catch { return []; }
  }
  const list = data || [];
  // RPC machine_ops รุ่นเก่าอาจไม่คืน op_type / is_assembly / seq → อ่านตรงจากตาราง operations
  try {
    const ids = list.map((o) => o.id).filter(Boolean);
    const needType = !(list[0] && "op_type" in list[0]);
    const needSeq = !(list[0] && "seq" in list[0]);
    if (ids.length && (needType || needSeq)) {
      const { data: ops } = await supabase.from("operations").select("id, seq, is_assembly, op_type").in("id", ids);
      const m = new Map((ops || []).map((o) => [o.id, o]));
      for (const o of list) {
        const e = m.get(o.id);
        if (needSeq && e && e.seq != null) o.seq = e.seq;
        if (needType) { o.op_type = (e && e.op_type) || "machining"; o.is_assembly = e ? !!e.is_assembly : (o.op_type !== "machining"); }
      }
    }
  } catch { /* ignore — ถ้าเติมไม่ได้ ถือว่าเป็น machining ปกติ */ }
  try { localStorage.setItem(MOPS_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  return list;
}

// สร้างภาพ "วันนี้" ตอนออฟไลน์ = snapshot ล่าสุด + งานที่ยังค้างคิว (ยังไม่ซิงค์)
async function offlineMachineDay() {
  let snap = (await getDaySnapshot()) || { ok: true, daily: { quantity: 0, weight: 0, process_seconds: 0 }, records: [] };
  const today = bkkDay();
  // snapshot ของเมื่อวาน (ออฟไลน์ข้ามเที่ยงคืน) → ยอดวันนี้เริ่มที่ 0 (ตารางสัปดาห์คงไว้)
  if (snap._day && snap._day !== today) snap = { ...snap, daily: { quantity: 0, weight: 0, process_seconds: 0 } };
  const me = sessionUser();
  const q = qRead().filter((it) => it.machineWork && !_syncedQids.has(it.qid) && ownedByMe(it, me));
  if (!q.length) return { ...snap, offline: true };
  const daily = { ...(snap.daily || { quantity: 0, weight: 0, process_seconds: 0 }) };
  const records = Array.isArray(snap.records) ? [...snap.records] : [];
  let item = records.length;
  for (const it of q) {
    const mw = it.machineWork;
    if (!(Number(mw.p_quantity) > 0)) continue;   // ขั้นตอนที่ติ๊กร่วม (co-tick จำนวน 0) ไม่โชว์เป็นแถว (บวก 0 ยอดรวมไม่กระทบ)
    const isToday = !mw.p_recorded_at || bkkDay(new Date(mw.p_recorded_at)) === today;
    if (isToday) {   // ยอด "วันนี้" = เฉพาะงานค้างที่ทำวันนี้ (งานเมื่อวานที่ยังไม่ซิงค์ ยังขึ้นเป็นแถวรอซิงค์)
      daily.quantity = (Number(daily.quantity) || 0) + (Number(mw.p_quantity) || 0);
      daily.process_seconds = (Number(daily.process_seconds) || 0) + (Number(mw.p_process_seconds) || 0);
      daily.weight = (Number(daily.weight) || 0) + (Number(it.weight) || 0);
    }
    records.push({
      id: "q-" + (it.ts || item), item: ++item,
      qty: Number(mw.p_quantity) || 0, status: mw.p_status,
      process_seconds: Number(mw.p_process_seconds) || 0,
      weight: Number(it.weight) || 0,
      materials_length: mw.p_material_length, pending: true,   // ธง = ยังไม่ซิงค์
      // ข้อมูลงานที่รอซิงค์เก็บมากับคิว · ยอดสะสมไม่รู้ตอนออฟไลน์ (ว่าง)
      ...(it.view ? { part_no: it.view.part_no, rel_no: it.view.rel_no, mdf_no: it.view.mdf_no, rev: it.view.rev, req: it.view.req,
        length_mm: it.view.length_mm, weight: it.view.unit_weight ?? (Number(it.weight) || 0), inventory_code: it.view.inventory_code } : {}),
    });
  }
  return { ok: true, daily, records, offline: true };
}

// ซิงค์สำเร็จแล้วใส่แถวเข้า snapshot ตาราง (IndexedDB) ทันที (ใช้แถวจาก server ถ้ามี)
// ไม่งั้นถ้า machine_day โหลดพลาดหลังซิงค์ แถวที่ทำออฟไลน์หายจากจอ · machine_day สำเร็จจะแทนทั้งก้อน
function syncedRowFor(item, data) {
  const mw = item && item.machineWork;
  if (!mw) return null;
  const sr = data && data.row;
  if (sr && typeof sr === "object") {
    const q = Number(sr.qty ?? mw.p_quantity) || 0;
    if (!(q > 0)) return null;      // ขั้นตอนร่วม (co-tick จำนวน 0) ไม่ขึ้นเป็นแถว
    // weight ของแถวจาก server = น้ำหนัก "ต่อชิ้น" → ยอดวันนี้ใช้ จำนวน × ต่อชิ้น
    // server นับน้อยกว่าที่พิมพ์ (ปิดงาน In Process) → น้ำหนักที่คิดไว้ล่วงหน้าใช้ไม่ได้
    const sameQty = data.counted == null || Number(data.counted) === Number(mw.p_quantity);
    return { row: sr, at: mw.p_recorded_at, w: Number(item.weight) > 0 && sameQty ? Number(item.weight) : q * (Number(sr.weight) || 0) };
  }
  if (!(Number(mw.p_quantity) > 0)) return null;
  return {
    at: mw.p_recorded_at,
    row: {
      id: "s-" + item.qid,
      day: mw.p_recorded_at ? bkkDay(new Date(mw.p_recorded_at)).slice(5).replace("-", ".") : undefined,
      qty: Number(mw.p_quantity) || 0, status: mw.p_status,
      process_seconds: Number(mw.p_process_seconds) || 0,
      weight: Number(item.weight) || 0,
      materials_length: mw.p_material_length,
    },
  };
}
async function mergeSyncedIntoSnapshot(entries) {
  const list = (entries || []).filter(Boolean);
  if (!list.length) return;
  try {
    const today = bkkDay();
    const snap = (await getDaySnapshot()) || { ok: true, daily: { quantity: 0, weight: 0, process_seconds: 0 }, records: [], _day: today };
    const records = Array.isArray(snap.records) ? [...snap.records] : [];
    const ids = new Set(records.map((r) => r && r.id).filter(Boolean));
    const daily = { ...(snap.daily || { quantity: 0, weight: 0, process_seconds: 0 }) };
    let changed = false;
    for (const { row, at, w } of list) {
      if (row.id && ids.has(row.id)) continue;                     // มีใน snapshot แล้ว (server ส่งมาแล้ว) → ไม่ซ้ำ
      records.push(row); if (row.id) ids.add(row.id); changed = true;
      const isToday = !at || bkkDay(new Date(at)) === today;
      if (snap._day === today && isToday) {
        daily.quantity = (Number(daily.quantity) || 0) + (Number(row.qty) || 0);
        daily.process_seconds = (Number(daily.process_seconds) || 0) + (Number(row.process_seconds) || 0);
        daily.weight = (Number(daily.weight) || 0) + (w != null ? Number(w) || 0 : Number(row.weight) || 0);
      }
    }
    if (changed) await setDaySnapshot({ ...snap, ok: true, daily, records });
  } catch (e) { console.warn("mergeSyncedIntoSnapshot", e); }
}

// heartbeat: บอกเซิร์ฟเวอร์ว่าเครื่องนี้ยังใช้บัญชีอยู่ (กันเครื่องอื่นเข้าแทน) +
// เช็คว่าถูก superseded (โดนเข้าแทน) หรือยัง · fail-safe: error = ถือว่ายังปกติ
// disabled = บัญชีถูกปิด (มากับ expired) → หน้าเว็บบอกเหตุให้ตรง · เทส: test_62
export async function sessionHeartbeat() {
  const t = authToken(); if (!t) return { ok: false };
  try {
    const { data, error } = await supabase.rpc("session_heartbeat", { p_token: t });
    if (error) return { ok: false };
    return data || { ok: false };
  } catch { return { ok: false }; }
}

// บันทึกงาน 1 ครั้งจากหน้าเครื่อง (atomic) — ถ้าเน็ตหลุด เก็บเข้าคิว localStorage ไว้ซิงค์ทีหลัง
// • p_client_id = UUID ต่อการบันทึก (สร้างครั้งเดียว) → กันข้อมูลซ้ำตอนซิงค์ (idempotency)
// • p_recorded_at = เวลาจริงบนเครื่องตอนกดบันทึก → ซิงค์ทีหลัง 5 วันก็ยังได้วัน/เวลาที่ทำจริง
// คืน { ok, reason?, message?, row?, daily? } หรือ { ok:true, queued:true }
export async function recordMachineWork(
  { qr, quantity, materialLengthMm, processSeconds, status, releaseId, clientId, recordedAt, operationId, weight, view = null },
  { allowQueue = true } = {}
) {
  const payload = {
    p_token: authToken(),
    p_qr: String(qr || "").trim(),
    p_quantity: Number(quantity) || 0,
    p_material_length: materialLengthMm == null || materialLengthMm === "" ? null : Number(materialLengthMm),
    p_process_seconds: Number(processSeconds) || 0,
    p_status: status || "inprocess",
    p_client_id: clientId || newClientId(),               // idempotency key (คงเดิมทุกครั้งที่ลองซิงค์)
    p_recorded_at: recordedAt || new Date().toISOString(), // เวลาจริงตอนสแกน (เครื่องนี้)
    p_operation_id: operationId || null,                   // ขั้นตอนที่เลือกบนจอ (null = ใช้ของบัญชี)
  };
  // จำเจ้าของก่อนยิง: ตอบ unauthorized แล้ว session ถูกล้างก่อนเข้าคิว จะได้ owner null
  // งานจะเป็นของใครก็ได้ (คนอื่นล็อกอินแล้วซิงค์ในชื่อตัวเอง)
  const owner = queueOwner();
  const { data, error } = await supabase.rpc("record_machine_work", payload);
  if (error) {
    if (allowQueue && isNetworkErr(error)) {
      // เก็บ release_id + weight ไว้นอก payload (RPC ไม่รับ) เพื่อคำนวณ running number/ยอดน้ำหนักออฟไลน์
      //   (น้ำหนักคิดฝั่งเซิร์ฟเวอร์ = จำนวน × น้ำหนักต่อชิ้น · ออฟไลน์เก็บค่าที่คำนวณไว้ล่วงหน้ามาโชว์)
      const a = qRead();
      const { p_token: _omitToken, ...mwNoToken } = payload;   // ไม่เก็บ token ลงคิว (ซิงค์ใช้ token ของคนที่ล็อกอิน)
      a.push({ machineWork: mwNoToken, release_id: releaseId || null, weight: Number(weight) || 0, qid: payload.p_client_id, ts: Date.now(), owner: owner || queueOwner(), ...(view ? { view } : {}) });
      // เขียนคิวไม่ได้ (ที่เก็บเต็ม/โหมดส่วนตัว) อย่าบอกว่าสำเร็จ งานจะหายเงียบ
      if (!qWrite(a)) return { ok: false, reason: "storage_full", message: "ที่เก็บข้อมูลเต็ม — บันทึกไม่สำเร็จ" };
      return { ok: true, queued: true };
    }
    console.warn("record_machine_work error", error);
    flagAuth(error);   // token หมด/เพี้ยน → เด้ง login ไม่ให้บันทึกหลุดเงียบ
    return { ok: false, reason: "error", message: error.message };
  }
  // token หมดระหว่างงาน (server ตอบ unauthorized เป็นข้อมูล) → เข้าคิวในชื่อคนนี้ + ให้ล็อกอินใหม่
  // ล็อกอินบัญชีเดิม = ซิงค์เอง (client_id กันซ้ำ)
  if (allowQueue && data && data.ok === false && data.reason === "unauthorized") {
    const a = qRead();
    const { p_token: _omitToken, ...mwNoToken } = payload;
    a.push({ machineWork: mwNoToken, release_id: releaseId || null, weight: Number(weight) || 0, qid: payload.p_client_id, ts: Date.now(), owner: owner || queueOwner(), ...(view ? { view } : {}) });
    if (qWrite(a)) {
      try { window.dispatchEvent(new Event("mls-session-expired")); } catch (_) { /* ignore */ }
      return { ok: true, queued: true, authExpired: true };
    }
  }
  if (data && data.ok !== false) {
    bumpCachedProgress(releaseId, payload.p_operation_id, countedQty(data, payload.p_quantity));
    // ใส่แถวที่เพิ่งบันทึกเข้า snapshot ทันที (มีแล้ว = ข้าม) ไม่งั้นเน็ตหลุดก่อน machine_day โหลด ยอดวันนี้ตอนออฟไลน์จะขาด
    const { p_token: _t, ...mw } = payload;
    mergeSyncedIntoSnapshot([syncedRowFor({ machineWork: mw, qid: payload.p_client_id, weight: Number(weight) || 0 }, data)]);
  }
  return data || { ok: false, reason: "error" };
}
// ยอด "ทำแล้ว" ในเครื่องบวกเพิ่มตอนบันทึก / ซิงค์สำเร็จ กันค้างค่าเก่าเมื่อ server ล่ม
// ปิดงาน In Process → Finished: server นับเฉพาะส่วนที่ยังไม่นับ (data.counted) ยอดในเครื่องตาม server ไม่ใช่ตัวที่พิมพ์
function countedQty(data, entered) {
  const c = data && data.counted;
  return c == null || !Number.isFinite(Number(c)) ? entered : Number(c);
}
async function bumpCachedProgress(releaseId, operationId, qty) {
  const n = Number(qty) || 0; if (!releaseId || !operationId || !(n > 0)) return;
  try { const k = releaseId + "|" + operationId; await setCachedProgress(k, (await getCachedProgress(k)) + n); } catch { /* ไม่สำคัญพอจะทำให้บันทึกพัง */ }
}
