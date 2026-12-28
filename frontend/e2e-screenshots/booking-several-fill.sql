-- LOCAL FAKE DATA ONLY (booking-several.spec.ts runs on it, in bdp_local_test).
-- Students under 18, counted by hours. Made once; a second run does nothing.
begin;
create temp table f(name, hours, owed, paid, permit) on commit drop as values
 -- The permit runs out on the Wednesday of next week.
 ('Mia Reyes', 6, 0, 0, true), ('Olga Sixfold', 14, 1, 0, false), ('Dex Partly', 6, 0, 50, false),
 ('Maximiliana-Alexandra Featherstonehaugh-Several', 14, 1, 0, true);
delete from f using students s where s.tenant_id=:'tenant' and s.full_name=f.name;
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', 'Pia Earlier', 'pia.earlier@example.com', '555-0179', 'inactive', 'w2_employee', current_date - 400
 where not exists (select 1 from instructors where tenant_id=:'tenant' and full_name='Pia Earlier');
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, address_line1, city, state, zip_code, learner_permit_expiration, pickup_address_different_from_home, pickup_address_line1, pickup_city, pickup_state, pickup_zip_code)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), lower(split_part(name,' ',1)) || '.several@example.com', '(555) 010-0191', today - interval '16 years 5 months',
  '342 Test Ave', 'National City', 'CA', '91950', case when permit then today - extract(dow from today)::int + 10 end, false, null, null, null, null from f cross join d;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', s.id, 'driver_training', 'active', hours, today - 30 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number, pickup_address)
 select :'tenant', i.id, e.id, today - 9, '10:00', '12:00', 120, 'behind_wheel', 150, 'completed', 1, 'Bayview High, 1 School Rd, National City, CA 91950'
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id
 join instructors i on i.tenant_id=:'tenant' and i.full_name='Pia Earlier' where owed = 1;
insert into payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status, confirmation_date)
 select :'tenant', e.id, today - 9, paid, 'cash', 'lesson_payment', 'confirmed', now()
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id where paid > 0;
commit;
