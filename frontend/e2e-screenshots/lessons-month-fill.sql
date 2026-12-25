-- LOCAL FAKE DATA ONLY (lessons-month.spec.ts runs it on bdp_local_test, after
-- new-lessons-busy-week.sql). Fills three months, last month to next month, around
-- the busy week: about 70 lessons a week, a few past ones nobody marked, no-shows,
-- cancelled ones, and next Sunday full.
begin;
create temp table d on commit drop as
 select today, today - extract(dow from today)::int as sunday, date_trunc('month', today)::date - 38 as first, (date_trunc('month', today) + interval '2 months')::date + 7 as last
 from (select (now() at time zone timezone)::date as today from tenant_settings where tenant_id=:'tenant') t;
delete from lessons using d where tenant_id=:'tenant' and date between d.first and d.last and date not between sunday and sunday+6;
create temp table i on commit drop as
 select id, row_number() over (order by full_name, id) - 1 n, full_name from instructors where tenant_id=:'tenant';
create temp table e on commit drop as
 select x.id, row_number() over (order by s.full_name, s.id) - 1 n, count(*) over () total from students s
 join lateral (select id from enrollments where student_id=s.id order by created_at desc limit 1) x on true
 where s.tenant_id=:'tenant' and s.archived_at is null and s.full_name not in ('Joy Lane','Priya Shah');
insert into lessons (tenant_id,instructor_id,enrollment_id,date,start_time,end_time,duration,status,lesson_type,cost,notes,created_by,pickup_address)
 select :'tenant', g.instructor, e.id, g.date, g.st, g.st + interval '2 hours', 120,
  case when h % 17 = 0 then 'cancelled' when g.date >= d.today then 'scheduled' when g.date > d.today - 12 and h % 23 = 0 then 'scheduled' when h % 19 = 0 then 'no_show' else 'completed' end,
  'behind_wheel', 100, 'month-fill', (select user_id from user_tenant_memberships where tenant_id=:'tenant' and role='owner' limit 1), '18 Orange Ave, National City, CA 91910'
 from d, lateral (
   select i.id instructor, day::date as date, st, extract(dow from day)::int dow, (i.n * 31 + (day::date - date '2020-01-01') * 7 + pos * 11)::int h
   from i, generate_series(d.first, d.last, interval '1 day') day,
     unnest(case when extract(dow from day) = 0 then array['09:00','11:15']::time[] else array['08:00','10:15','12:30','14:45']::time[] end) with ordinality p(st, pos)
   where (extract(dow from day) between 1 and 5 or (extract(dow from day) = 6 and pos <= 2) or (extract(dow from day) = 0 and i.full_name in ('Marcus Webb','Luis Ortega')))
 ) g join e on e.n = g.h % e.total
 where g.date not between d.sunday and d.sunday + 6
   -- Thinner the further away; next Sunday is full.
   and (g.date = d.sunday + 7 and h % 17 <> 0 or g.date <> d.sunday + 7 and h % 10 < case when g.date < d.today + 14 then 8 else 5 end);
-- The full Sunday has no gaps, whatever the numbers above left out.
insert into lessons (tenant_id,instructor_id,enrollment_id,date,start_time,end_time,duration,status,lesson_type,cost,notes,created_by)
 select :'tenant', i.id, (select id from e where n = 3), d.sunday + 7, st, st + interval '2 hours', 120, 'scheduled', 'behind_wheel', 100, 'month-fill', (select user_id from user_tenant_memberships where tenant_id=:'tenant' and role='owner' limit 1)
 from d, i, unnest(array['09:00','11:15']::time[]) st
 where i.full_name in ('Marcus Webb','Luis Ortega')
   and not exists (select 1 from lessons l where l.tenant_id=:'tenant' and l.instructor_id=i.id and l.date=d.sunday+7 and l.start_time=st and l.status='scheduled');
commit;
