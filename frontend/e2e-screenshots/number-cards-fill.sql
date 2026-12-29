-- LOCAL FAKE DATA ONLY (number-cards.spec.ts runs on it, in bdp_local_test).
-- More than a page of 50 of everything the numbers on Students and Lessons count,
-- and of what they must not count (docs/ARCHITECTURE.md §132). It has an instructor
-- of its own, whose lessons are early in the morning. Made once; a second run does
-- nothing.
begin;
create temp table d on commit drop as
 select today, date_trunc('month', today)::date m, (date_trunc('month', today) - interval '1 month')::date lm, today - extract(dow from today)::int sun
 from (select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant'
       and not exists (select 1 from instructors where tenant_id=:'tenant' and full_name='Nell Numbers')) t;
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', 'Nell Numbers', 'nell.numbers@example.com', '555-0178', 'active', 'w2_employee', today - 400 from d;
-- g: 0-59 added this month, 60-119 last month (one a day, so some after the same day), 120-179 long ago.
create temp table f on commit drop as
 select g, gen_random_uuid() id, gen_random_uuid() btw, gen_random_uuid() de,
  case when g < 60 then m + (g % (today - m + 1)) when g < 120 then lm + (g % (m - lm)) else today - 300 end added,
  -- 0-49 active, 50-59 also active; 60-99 finished driving; 100-109 dropped; 110-119 finished and archived.
  case when g between 60 and 99 or g between 110 and 119 then 'done' when g between 100 and 109 then 'dropped' else 'active' end kind,
  case when g % 2 = 0 then m + (g % (today - m + 1)) else lm + (g % (m - lm)) end finished
 from d cross join generate_series(0, 179) g;
insert into students (id, tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, address_line1, city, state, zip_code, created_at, archived_at)
 select id, :'tenant', 'Test Count' || lpad(g::text, 3, '0'), 'Test', 'Count' || lpad(g::text, 3, '0'), 'count' || g || '@example.com', '(555) 010-0199', case when g >= 170 then today - 6300 else '1990-01-01' end, '1 Test St', 'Los Angeles', 'CA', '90001',
  -- 9:30 PM at the school: already the next day in UTC.
  ((added + time '21:30') at time zone (select timezone from tenant_settings where tenant_id=:'tenant')) at time zone 'UTC',
  case when g between 110 and 119 then now() at time zone 'UTC' end from f, d;
insert into enrollments (id, tenant_id, student_id, program_type, status, hours_required, enrollment_date, completed, completed_at)
 select btw, :'tenant', id, 'driver_training', case kind when 'done' then 'completed' when 'dropped' then 'withdrawn' else 'active' end,
  -- 170-179, minors, have had all their hours: something to finish.
  case when g >= 170 then 1 else 6 end, added, kind = 'done',
  case when kind = 'done' then ((finished + time '21:30') at time zone (select timezone from tenant_settings where tenant_id=:'tenant')) at time zone 'UTC' end from f;
-- Some have finished drivers ed too: twice in one month is one student.
insert into enrollments (id, tenant_id, student_id, program_type, status, hours_required, enrollment_date, completed, completed_at)
 select de, :'tenant', id, 'driver_education', 'completed', 30, added, true,
  ((m + time '21:30') at time zone (select timezone from tenant_settings where tenant_id=:'tenant')) at time zone 'UTC' from f, d where g % 5 = 0;
-- Two lessons for each of 120-179 this month, and one for each of 0-54 from today on.
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
 select :'tenant', i.id, btw, day, st, st + len, extract(epoch from len) / 60, 'behind_wheel', 0,
  case when day < today then case when n % 11 = 0 then 'no_show' when n % 7 = 0 then 'cancelled' else 'completed' end when n % 13 = 0 then 'cancelled' else 'scheduled' end, 1
 from (select btw, n, case when g >= 120 then greatest(m, sun - 7) + (n % (today - greatest(m, sun - 7) + 1)) else today + (n % 9) end as day,
              time '03:00' + (n % 5) * interval '45 minutes' st, case when n % 3 = 0 then interval '45 minutes' else interval '40 minutes' end len, today
       from (select f.*, g * 2 + k n from f cross join generate_series(0, 1) k where g >= 120 or (g < 55 and k = 0)) x cross join d) l
 cross join instructors i where i.tenant_id=:'tenant' and i.full_name='Nell Numbers';
commit;
