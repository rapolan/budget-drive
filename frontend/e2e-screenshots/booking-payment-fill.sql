-- LOCAL FAKE DATA ONLY (booking-payment.spec.ts runs on it, in bdp_local_test).
-- One student for each thing the payment part can say. Made once; a second run
-- does nothing.
begin;
create temp table f(name, owed, paid, de, arranged) on commit drop as values
 ('Olga Older', 1, 0, false, false), ('Nora New', 0, 0, false, false), ('Dex Discount', 0, 50, true, false),
 ('Cora Covered', 1, 400, false, false), ('Ari Arranged', 0, 0, false, true),
 ('Maximiliana-Alexandra Featherstonehaugh-Montgomery', 1, 0, false, false);
delete from f using students s where s.tenant_id=:'tenant' and s.full_name=f.name;
create temp table d on commit drop as select (now() at time zone timezone)::date today, de_discount_amount from tenant_settings where tenant_id=:'tenant';
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', 'Pia Past', 'pia.past@example.com', '555-0178', 'inactive', 'w2_employee', current_date - 400
 where not exists (select 1 from instructors where tenant_id=:'tenant' and full_name='Pia Past');
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, address_line1, city, state, zip_code)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), lower(split_part(name,' ',1)) || '.pay@example.com', '(555) 010-0190', '1995-01-01', '1 Test St', 'Los Angeles', 'CA', '90001' from f;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date, payment_arrangement_set_at)
 select :'tenant', s.id, 'driver_training', 'active', 6, today - 30, case when arranged then now() end from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date, completed, completed_at)
 select :'tenant', s.id, 'driver_education', 'completed', 30, today - 60, true, now() from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name where de;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
 select :'tenant', i.id, e.id, today - 9, '10:00', '12:00', 120, 'behind_wheel', 150, 'completed', 1
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id and e.program_type='driver_training'
 join instructors i on i.tenant_id=:'tenant' and i.full_name='Pia Past' where owed = 1;
insert into payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status, confirmation_date)
 select :'tenant', e.id, today - 9, paid, 'cash', 'lesson_payment', 'confirmed', now()
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id and e.program_type='driver_training' where paid > 0;
commit;
