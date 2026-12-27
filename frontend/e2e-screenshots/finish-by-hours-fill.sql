-- LOCAL FAKE DATA ONLY (finish-by-hours.spec.ts runs it on bdp_local_test).
-- Students whose driving hours and lessons differ, with an instructor of their
-- own so that nothing overlaps. Made once; a second run does nothing.
begin;
create temp table f(n, name, age, required, minutes, booked, cost) on commit drop as values
 (0, 'Leo Park', 16, 6, array[120,120], null::int, 0),
 (1, 'Mia Stone', 16, 6, array[60,60,60], null, 0),
 (2, 'Ava Reed', 17, 6, array[90], 120, 0),
 (3, 'Noah Quist', 17, 6, array[120,120,120], null, 0),
 (4, 'Maximiliana-Alexandrina Featherstonehaugh', 16, 6, array[90,90,90], null, 150),
 (5, 'Olga Past', 17, 6, array[120,120,120,60], null, 0),
 (6, 'Dana Cole', 34, 6, array[120,120], null, 0),
 (7, 'Nils Nodate', null, 6, array[60,60,60], null, 0),
 (8, 'Tess Twelve', 17, 12, array[105,105,105,105,105,105], null, 0);
delete from f using students s where s.tenant_id=:'tenant' and s.full_name=f.name;
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', 'Hana Hours', 'hana.hours@example.com', '555-0177', 'active', 'w2_employee', current_date - 400
 where not exists (select 1 from instructors where tenant_id=:'tenant' and full_name='Hana Hours');
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, address_line1, city, state, zip_code)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), 'student' || n || '@example.com', '555-018' || n, (today - make_interval(years => age, days => 40))::date, '1 Test St', 'Los Angeles', 'CA', '90001' from f, d;
insert into guardians (tenant_id, first_name, last_name, phone) select :'tenant', 'Gil', 'Hours' || n, '555-019' || n from f where age < 18
 and not exists (select 1 from guardians g where g.tenant_id=:'tenant' and g.last_name='Hours' || n);
insert into student_guardians (tenant_id, student_id, guardian_id, is_primary)
 select :'tenant', s.id, g.id, true from f join students s on s.tenant_id=:'tenant' and s.full_name=name join guardians g on g.tenant_id=:'tenant' and g.last_name='Hours' || n;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', s.id, 'driver_training', 'active', required, today - 30 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
 select :'tenant', i.id, e.id, l.day, time '04:00' + n * interval '2 hours', time '04:00' + n * interval '2 hours' + make_interval(mins => l.minutes), l.minutes, 'behind_wheel', cost, l.status, l.number
 from f join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id
 join instructors i on i.tenant_id=:'tenant' and i.full_name='Hana Hours' cross join d
 cross join lateral (
  select today - (cardinality(f.minutes) + 1 - g)::int as day, f.minutes[g] as minutes, 'completed' as status, g as number from generate_subscripts(f.minutes, 1) g
  union all select today + 5, booked, 'scheduled', cardinality(f.minutes) + 1 where booked is not null
 ) l;
commit;
