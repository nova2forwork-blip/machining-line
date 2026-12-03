-- 2026-12-03 ผู้ใช้: "อันนี้คือมาร์กกิ้ง ไม่จำเป็นต้องปล่อย"
-- แผงที่แบบเป็น MARKING DRAWING (เบอร์ MTG… ที่ลงเป็นแบบแผงของใบ) → ใส่ marking: true ใน plan.pdfs
-- แอปจะไม่นับแผงนี้เป็น "ยังไม่ปล่อย" (ใบที่สร้างใหม่ใส่ธงให้เองตอนบันทึก) · รันซ้ำได้
update release_plans rp
set plan = jsonb_set(rp.plan, '{pdfs}', (
  select jsonb_agg(case when d->>'kind' = 'panel' and d->>'code' ilike 'MTG%' then d || '{"marking": true}'::jsonb else d end order by i)
  from jsonb_array_elements(rp.plan->'pdfs') with ordinality as t(d, i)))
where jsonb_typeof(rp.plan->'pdfs') = 'array'
  and exists (select 1 from jsonb_array_elements(rp.plan->'pdfs') d where d->>'kind' = 'panel' and d->>'code' ilike 'MTG%' and coalesce((d->>'marking')::boolean, false) = false);
