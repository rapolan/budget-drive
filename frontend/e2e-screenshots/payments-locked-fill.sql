-- LOCAL FAKE DATA ONLY (payments-locked.spec.ts runs on it, in bdp_local_test).
-- For each role and width: "Lock ..." with money owed, a fee for the school and
-- three confirmed payments, and "Credit ..." who has left with credit.
-- Made once; a second run does nothing.
begin;
create temp table f(name, credit) on commit drop as
 select k || ' ' || initcap(r) || w, k = 'Credit' from unnest(array['Lock','Credit']) k, unnest(array['owner','admin','staff']) r, unnest(array[390,1366]) w;
delete from f using students s where s.tenant_id=:'tenant' and s.full_name=f.name;
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, address_line1, city, state, zip_code)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), replace(lower(name),' ','.') || '@example.com', '(555) 010-0191', '1995-01-01', '1 Test St', 'Los Angeles', 'CA', '90001' from f;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date, completed, completed_at)
 select :'tenant', s.id, 'driver_training', case when credit then 'completed' else 'active' end, 6, today - 30, credit, case when credit then now() end from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name;
create temp table e on commit drop as select f.*, e.id, s.id student from f join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id;
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date) 
 select :'tenant', 'Lou Left', 'lou.left@example.com', '555-0179', 'inactive', 'w2_employee', current_date - 400
 where not exists (select 1 from instructors where tenant_id=:'tenant' and full_name='Lou Left');
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
 select :'tenant', i.id, e.id, today - n, '10:00', '12:00', 120, 'behind_wheel', case when credit then 50 else 400 end, case n when 9 then 'completed' else 'no_show' end, 1
 from e cross join d cross join unnest(array[9, 8]) n join instructors i on i.tenant_id=:'tenant' and i.full_name='Lou Left' where n = 9 or not credit;
insert into fee_flags (tenant_id, student_id, enrollment_id, lesson_id, amount, reason, status, payee)
 select :'tenant', student, e.id, l.id, 50, 'No-show', 'outstanding', 'school' from e join lessons l on l.enrollment_id=e.id and l.status='no_show';
insert into payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status, confirmation_date)
 select :'tenant', id, today - 9, amount, method, 'lesson_payment', 'confirmed', now() from e cross join d
 join (values (false, 100, 'cash'), (false, 60, 'check'), (false, 70, 'zelle'), (true, 140, 'cash')) p(c, amount, method) on c = credit;
commit;
