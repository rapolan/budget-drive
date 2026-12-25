-- LOCAL FAKE DATA ONLY (new-lessons.spec.ts runs it on bdp_local_test, after
-- new-lessons-busy-week.sql). Gives List something to search: 1,200 older lessons
-- in every end state and 40 later ones, away from the busy week the pictures use.
begin;
delete from lessons where tenant_id=:'tenant' and notes='list-fill';
create temp table e on commit drop as
 select x.id, row_number() over (order by s.full_name, s.id) - 1 n, count(*) over () total from students s
 join lateral (select id from enrollments where student_id=s.id order by created_at desc limit 1) x on true
 where s.tenant_id=:'tenant' and s.archived_at is null and s.full_name not in ('Joy Lane','Priya Shah');
create temp table i on commit drop as
 select id, row_number() over (order by full_name, id) - 1 n, count(*) over () total from instructors where tenant_id=:'tenant';
insert into lessons (tenant_id,instructor_id,enrollment_id,date,start_time,end_time,duration,status,lesson_type,cost,notes,created_by,pickup_address)
 select :'tenant', i.id, e.id, today + case when g < 40 then 30 + g / 4 else -8 - (g - 40) / 5 end, st, st + interval '2 hours', 120,
  case when g < 40 then 'scheduled' when g % 13 = 0 then 'no_show' when g % 9 = 0 then 'cancelled' else 'completed' end,
  'behind_wheel', 100, 'list-fill', (select user_id from user_tenant_memberships where tenant_id=:'tenant' and role='owner' limit 1),
  case when g % 11 = 0 then null else (array['18 Orange Ave, National City','240 Kettner Blvd, San Diego','77 Bay Blvd, Chula Vista','9 Bonita Rd, Bonita'])[1 + g % 4] || ', CA 91910' end
 from generate_series(0, 1239) g
 join i on i.n = g % i.total join e on e.n = (g * 7) % e.total
 cross join lateral (select (array['08:00','10:15','12:30','14:45'])[1 + g % 4]::time st) t
 cross join (select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant') d;
commit;
