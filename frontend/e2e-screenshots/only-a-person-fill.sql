-- LOCAL FAKE DATA ONLY (only-a-person.spec.ts runs on it, in bdp_local_test), after booking-phone-fill.sql.
-- Students of the spec's own, each with one lesson that took place: 90 minutes, at a school, with Marcus Webb.
-- Made once; a second run does nothing.
begin;
create temp table f on commit drop as
 select 'Tia ' || role || width || ' ' || what as name from (values ('owner'), ('staff')) r(role) cross join (values ('390'), ('1366')) w(width)
  cross join (values ('Single'), ('Three'), ('Taken'), ('Second'), ('Moved')) x(what);
delete from f using students s where s.tenant_id=:'tenant' and s.full_name=f.name;
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, address_line1, city, state, zip_code)
 select :'tenant', name, 'Tia', substr(name, 5), lower(replace(name,' ','.')) || '@example.com', '(555) 010-0194', today - interval '30 years', '342 Test Ave', 'National City', 'CA', '91950' from f cross join d;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', s.id, 'driver_training', 'active', 12, today - 9 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number, pickup_address)
 select :'tenant', i.id, e.id, today - 4, '10:00', '11:30', 90, 'behind_wheel', 150, 'completed', 1, '9 School Rd, National City, CA 91950'
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id
 join instructors i on i.tenant_id=:'tenant' and i.full_name='Marcus Webb';
commit;
