-- LOCAL FAKE DATA ONLY (student-menu.spec.ts runs on it, in bdp_local_test).
-- Students for the "..." menu, with an instructor of their own so that nothing
-- overlaps. Made once; a second run does nothing.
begin;
create temp table f(n, name, age, done, fees, guardians, email) on commit drop as values
 (0, 'Mira Stone', 16, 1, array[]::text[], '[["Dana","Stone","mother"],["Bill","Stone","father"]]'::jsonb, 'mira.stone@example.com'),
 (1, 'Max Alldone', 16, 3, array[]::text[], '[["Rita","Alldone","mother"]]', 'max@example.com'),
 (2, 'Fay Owing', 16, 3, array['No-show'], '[["Lou","Owing","other"]]', 'fay@example.com'),
 (3, 'Tom Twofees', 17, 1, array['No-show','Late cancellation'], '[["Mia","Twofees","mother"]]', 'tom@example.com'),
 (4, 'Maximiliana-Alexandra Featherstonehaugh', 16, 1, array[]::text[], '[["Bartholomew-Christopher","Featherstonehaugh","father"]]', 'maximiliana.alexandra.featherstonehaugh.the.third@a-very-long-family-domain-name.example.com'),
 (5, 'Zed Newcomer', 24, 0, array[]::text[], '[]', 'zed@example.com');
delete from f using students s where s.tenant_id=:'tenant' and s.full_name=f.name;
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', 'Moe Menu', 'moe.menu@example.com', '555-0177', 'active', 'w2_employee', current_date - 400
 where not exists (select 1 from instructors where tenant_id=:'tenant' and full_name='Moe Menu');
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, address_line1, city, state, zip_code)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), email, '(555) 010-018' || n, (today - make_interval(years => age, days => 40))::date, '1 Test St', 'Los Angeles', 'CA', '90001' from f, d;
insert into guardians (tenant_id, first_name, last_name, phone, email)
 select :'tenant', g->>0, g->>1, '(555) 010-01' || n || nr, lower(g->>0) || '@example.com' from f cross join lateral jsonb_array_elements(guardians) with ordinality x(g, nr);
insert into student_guardians (tenant_id, student_id, guardian_id, is_primary, relationship)
 select :'tenant', s.id, gu.id, nr = 1, g->>2 from f cross join lateral jsonb_array_elements(guardians) with ordinality x(g, nr)
 join students s on s.tenant_id=:'tenant' and s.full_name=name join guardians gu on gu.tenant_id=:'tenant' and gu.first_name=g->>0 and gu.last_name=g->>1;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', s.id, 'driver_training', 'active', 6, today - 30 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
 select :'tenant', i.id, e.id, today - 4 + g, time '06:00' + n * interval '2 hours', time '08:00' + n * interval '2 hours', 120, 'behind_wheel', 0, 'completed', g
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id
 join instructors i on i.tenant_id=:'tenant' and i.full_name='Moe Menu' cross join lateral generate_series(1, done) g;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
 select :'tenant', i.id, e.id, today - 10 - g::int, time '06:00' + n * interval '2 hours', time '08:00' + n * interval '2 hours', 120, 'behind_wheel', 0, 'no_show', 1
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id
 join instructors i on i.tenant_id=:'tenant' and i.full_name='Moe Menu' cross join lateral unnest(fees) with ordinality x(reason, g);
insert into fee_flags (tenant_id, student_id, lesson_id, amount, reason, enrollment_id, payee)
 select :'tenant', s.id, l.id, 50, reason, l.enrollment_id, 'school'
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name cross join lateral unnest(fees) with ordinality x(reason, g)
 join enrollments e on e.student_id=s.id join lessons l on l.enrollment_id=e.id and l.date=today - 10 - g::int;
commit;
