// node scripts/storage-copy.mjs <export|import|compare> — ย้ายไฟล์ใน Supabase Storage ทุก bucket (วันตัดระบบ Cloud → เครื่อง local)
//
// ทำไม: pg_dump ย้ายแค่แถวใน storage.objects (รายชื่อไฟล์) ไม่มีตัวไฟล์ — ต้องดึงไฟล์จริงแยก แล้วเทียบว่าตรงกัน
//
//   export   ดึงทุกไฟล์ทุก bucket จากต้นทาง → โฟลเดอร์ (ค่าเริ่มต้น .sim/storage-export/<วันที่>/)
//            + manifest.json (bucket: public / ชนิดไฟล์ / ขนาดสูงสุด · ไฟล์: ชื่อ ขนาด ชนิด sha256)
//            env: SRC_URL  SRC_SERVICE_KEY
//   import   อัปโหลดทุกไฟล์ใน manifest ขึ้นปลายทาง (upsert · bucket ที่ยังไม่มีสร้างตาม manifest)
//            env: DST_URL  DST_SERVICE_KEY
//   compare  เทียบปลายทางกับ manifest: (1) แถวใน storage.objects (list ผ่าน API) ต่อ bucket ต้องเท่ากัน ไม่ขาด ไม่เกิน
//            (2) ทุกไฟล์ดาวน์โหลดได้จริง และ sha256 ตรง (= ตัวไฟล์อยู่บนดิสก์จริง ไม่ใช่มีแค่แถว)
//            env: DST_URL  DST_SERVICE_KEY · ผ่าน = exit 0
//
// ตัวเลือก: --dir=<โฟลเดอร์>  --bucket=<ชื่อ> (เฉพาะ bucket เดียว)  --prefix=<โฟลเดอร์ย่อย> (เฉพาะส่วนนี้ · ใช้ทดสอบ)
// key ส่งทาง env เท่านั้น ไม่พิมพ์ออกจอ ไม่เขียนลงไฟล์ · โฟลเดอร์ปลายทางควรอยู่ใน .sim/ (ไม่ขึ้น GitHub)
// ใช้ service key → ข้าม policy ทุกตัว (รวมตั๋วของ go-live-sec) ได้ตามปกติ
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const [mode] = process.argv.slice(2);
const opt = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : d; };
const DIR = path.resolve(opt("dir", path.join(".sim", "storage-export", new Date().toISOString().slice(0, 10))));
const ONLY = opt("bucket", ""), PREFIX = opt("prefix", "").replace(/^\/+|\/+$/g, "");
const MANIFEST = path.join(DIR, "manifest.json");
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const die = (m) => { console.error("✗ " + m); process.exit(2); };

function client(prefix) {
  const url = process.env[prefix + "_URL"], key = process.env[prefix + "_SERVICE_KEY"];
  if (!url || !key) die(`ต้องตั้ง env ${prefix}_URL และ ${prefix}_SERVICE_KEY`);
  return createClient(url, key, { auth: { persistSession: false } });
}

// list ทุกไฟล์ใน bucket (เดินเข้าโฟลเดอร์ย่อย · หน้าละ 1000)
async function listAll(sb, bucket, prefix = "") {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await sb.storage.from(bucket).list(prefix, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`);
    for (const it of data) {
      const p = prefix ? `${prefix}/${it.name}` : it.name;
      if (it.id === null) out.push(...await listAll(sb, bucket, p));   // โฟลเดอร์
      else out.push({ name: p, size: it.metadata?.size ?? null, mimetype: it.metadata?.mimetype ?? null });
    }
    if (data.length < 1000) break;
  }
  return out;
}
async function buckets(sb) {
  const { data, error } = await sb.storage.listBuckets();
  if (error) throw new Error("listBuckets: " + error.message);
  return data.filter((b) => !ONLY || b.id === ONLY);
}
async function download(sb, bucket, name) {
  const { data, error } = await sb.storage.from(bucket).download(name);
  if (error) throw new Error(error.message || "download ไม่ได้");
  return Buffer.from(await data.arrayBuffer());
}

async function doExport() {
  const sb = client("SRC");
  fs.mkdirSync(DIR, { recursive: true });
  const man = { at: new Date().toISOString(), buckets: [] };
  for (const b of await buckets(sb)) {
    const files = await listAll(sb, b.id, PREFIX);
    const entry = { id: b.id, public: b.public, allowed_mime_types: b.allowed_mime_types ?? null, file_size_limit: b.file_size_limit ?? null, files: [] };
    for (const f of files) {
      const buf = await download(sb, b.id, f.name);
      const dest = path.join(DIR, "files", b.id, ...f.name.split("/"));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      entry.files.push({ name: f.name, size: buf.length, mimetype: f.mimetype, sha256: sha(buf) });
    }
    man.buckets.push(entry);
    console.log(`  ${b.id}: ${entry.files.length} ไฟล์ · ${(entry.files.reduce((a, x) => a + x.size, 0) / 1048576).toFixed(1)} MB`);
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(man, null, 1));
  const n = man.buckets.reduce((a, b) => a + b.files.length, 0);
  console.log(`✓ export ${man.buckets.length} bucket · ${n} ไฟล์ → ${path.relative(process.cwd(), DIR)}`);
}

function readManifest() {
  if (!fs.existsSync(MANIFEST)) die(`ไม่มี ${MANIFEST} — export ก่อน หรือใส่ --dir=`);
  const man = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  man.buckets = man.buckets.filter((b) => !ONLY || b.id === ONLY);
  return man;
}

async function doImport() {
  const sb = client("DST"), man = readManifest();
  const have = new Set((await sb.storage.listBuckets()).data?.map((b) => b.id) || []);
  let n = 0, bad = 0;
  for (const b of man.buckets) {
    if (!have.has(b.id)) {
      const { error } = await sb.storage.createBucket(b.id, { public: b.public, allowedMimeTypes: b.allowed_mime_types || undefined, fileSizeLimit: b.file_size_limit || undefined });
      if (error) die(`สร้าง bucket ${b.id} ไม่ได้: ${error.message}`);
      console.log(`  สร้าง bucket ${b.id} (ไม่มีในปลายทาง)`);
    }
    for (const f of b.files) {
      const buf = fs.readFileSync(path.join(DIR, "files", b.id, ...f.name.split("/")));
      if (sha(buf) !== f.sha256) { bad++; console.error(`  ✗ ไฟล์ในโฟลเดอร์ไม่ตรง manifest: ${b.id}/${f.name}`); continue; }
      const { error } = await sb.storage.from(b.id).upload(f.name, buf, { upsert: true, contentType: f.mimetype || "application/octet-stream" });
      if (error) { bad++; console.error(`  ✗ ${b.id}/${f.name}: ${error.message}`); } else n++;
    }
  }
  console.log(`${bad ? "✗" : "✓"} import ${n} ไฟล์${bad ? ` · ไม่สำเร็จ ${bad}` : ""}`);
  if (bad) process.exit(1);
}

async function doCompare() {
  const sb = client("DST"), man = readManifest();
  let fail = 0;
  for (const b of man.buckets) {
    const rows = await listAll(sb, b.id, PREFIX).catch((e) => { fail++; console.error(`  ✗ ${b.id}: ${e.message}`); return null; });
    if (!rows) continue;
    const want = new Map(b.files.map((f) => [f.name, f])), got = new Set(rows.map((r) => r.name));
    const missing = [...want.keys()].filter((x) => !got.has(x)), extra = [...got].filter((x) => !want.has(x));
    let badHash = 0, noFile = 0;
    for (const f of b.files) {
      if (!got.has(f.name)) continue;
      try { if (sha(await download(sb, b.id, f.name)) !== f.sha256) badHash++; } catch { noFile++; }
    }
    const ok = !missing.length && !extra.length && !badHash && !noFile;
    if (!ok) fail++;
    console.log(`${ok ? "✓" : "✗"} ${b.id}: manifest ${want.size} · แถวใน storage.objects ${rows.length}` +
      `${missing.length ? ` · ขาด ${missing.length}` : ""}${extra.length ? ` · เกิน ${extra.length}` : ""}` +
      `${noFile ? ` · มีแถวแต่ไม่มีไฟล์ ${noFile}` : ""}${badHash ? ` · เนื้อไฟล์ไม่ตรง ${badHash}` : ""}`);
    for (const x of [...missing.slice(0, 5).map((m) => "ขาด " + m), ...extra.slice(0, 5).map((m) => "เกิน " + m)]) console.log("    - " + x);
  }
  console.log(fail ? `✗ ไม่ตรง ${fail} bucket` : `✓ ตรงทุก bucket (${man.buckets.length})`);
  process.exit(fail ? 1 : 0);
}

const run = { export: doExport, import: doImport, compare: doCompare }[mode];
if (!run) die("ใช้: node scripts/storage-copy.mjs <export|import|compare> [--dir=] [--bucket=] [--prefix=]");
run().catch((e) => die(e.message));
