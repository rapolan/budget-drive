-- LOCAL FAKE DATA ONLY (booking-phone.spec.ts runs on it, in bdp_local_test).
-- Students who are ready to book. Made once; a second run does nothing.
begin;
create temp table f(name, hours, paid, adult, owed) on commit drop as values
 ('Mia Anders', 6, 0, false, 0), ('Noah Landry', 4, 0, false, 0), ('Olga Sanders', 2, 0, false, 0), ('Leo Grant', 6, 450, false, 0),
 ('Ivy Delgado', 0, 0, true, 0), ('Uma Four', 6, 0, false, 1), ('Hannah Lane', 6, 0, false, 0),
 ('Maximiliana-Alexandra Featherstonehaugh-Phone', 6, 0, false, 0);
insert into f select 'Dan Waiting' || lpad(n::text, 2, '0'), 6, 0, false, 0 from generate_series(1, 18) n;
delete from f using students s where s.tenant_id=:'tenant' and s.full_name=f.name;
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
-- Home without the setup of a new school over it.
update tenant_settings set onboarding_completed_at = now() where tenant_id=:'tenant' and onboarding_completed_at is null;
-- Where the instructors live, so that the server can say who is closer.
update instructors set zip_code = z.zip from (values ('Marcus Webb', '91950'), ('Renee Okafor', '92101'), ('Devon Ashby', '90020')) z(name, zip)
 where tenant_id=:'tenant' and full_name=z.name and zip_code is null;
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', 'Pia Earlier', 'pia.earlier@example.com', '555-0179', 'inactive', 'w2_employee', current_date - 400
 where not exists (select 1 from instructors where tenant_id=:'tenant' and full_name='Pia Earlier');
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, address_line1, city, state, zip_code)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), lower(replace(name,' ','.')) || '@example.com', '(555) 010-0193',
  today - case when adult then interval '30 years' else interval '16 years 5 months' end, '342 Test Ave', 'National City', 'CA', '91950' from f cross join d;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', s.id, 'driver_training', 'active', nullif(hours, 0), today - 5 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name;
insert into payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status, confirmation_date)
 select :'tenant', e.id, today - 5, paid, 'cash', 'lesson_payment', 'confirmed', now()
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id where paid > 0;
-- An earlier lesson that isn't paid yet: four amounts to choose from.
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
 select :'tenant', i.id, e.id, today - 4, '10:00', '12:00', 120, 'behind_wheel', 150, 'completed', 1
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id
 join instructors i on i.tenant_id=:'tenant' and i.full_name='Pia Earlier' where owed = 1;
commit;
