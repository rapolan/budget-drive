-- LOCAL FAKE DATA ONLY (collect-for-colleague.spec.ts runs on it, in bdp_local_test).
-- Two instructors with a login of their own (Marcus Webb's password), one who left, and
-- students with unpaid fees. Every run puts them back as they were.
begin;
-- The fake school's owner is past the setup wizard, or Home sends them there.
update tenant_settings set onboarding_completed_at=coalesce(onboarding_completed_at, now()) where tenant_id=:'tenant';
insert into instructors (tenant_id, full_name, email, phone, status, termination_date, employment_type, hire_date)
 select :'tenant', name, email, phone, status, case status when 'terminated' then current_date - 3 end, 'w2_employee', current_date - 400
 from (values ('Maria Lopez', 'maria.collect@example.com', '555-0181', 'active'), ('Tom Webb', 'tom.collect@example.com', '555-0182', 'active'),
  ('Dana Kim', 'dana.collect@example.com', '555-0183', 'terminated')) i(name, email, phone, status)
 where not exists (select 1 from instructors where tenant_id=:'tenant' and instructors.email=i.email);
insert into users (email, password_hash, full_name, email_verified)
 select i.email, u.password_hash, i.full_name, true from instructors i, users u
 where i.tenant_id=:'tenant' and i.email like '%.collect@example.com' and i.status='active' and u.email='marcus.webb@example.com' and not exists (select 1 from users x where x.email=i.email);
insert into user_tenant_memberships (user_id, tenant_id, role, status, accepted_at, instructor_id)
 select u.id, i.tenant_id, 'instructor', 'active', now(), i.id from instructors i join users u on u.email=i.email
 where i.tenant_id=:'tenant' and i.email like '%.collect@example.com' and not exists (select 1 from user_tenant_memberships m where m.user_id=u.id);

-- Lessons: who teaches, days from today, start (24 hours), how it ended; then the fee: amount, reason, who it is owed to.
create temp table f(name, address, teacher, day, at, status, amount, reason, payee) on commit drop as values
 ('Ava Mitchell', '342 Test Ave, National City, CA 91950', 'Maria Lopez', -9, 9, 'no_show', 50, 'No-show', 'instructor'),
 ('Ava Mitchell', '', 'Tom Webb', 0, 21, 'scheduled', null, null, null),
 ('Ben Ito', '18 Sample Rd, San Diego, CA 92101', 'Tom Webb', -14, 9, 'cancelled', 40, 'Late cancellation', 'instructor'),
 ('Ben Ito', '', 'Maria Lopez', -9, 11, 'no_show', 50, 'No-show', 'instructor'),
 ('Ben Ito', '', 'Tom Webb', 0, 22, 'scheduled', null, null, null),
 ('Ben Ito', '', 'Maria Lopez', 1, 9, 'scheduled', null, null, null),
 ('Cora Dean', '7 Example St, Chula Vista, CA 91910', 'Maria Lopez', -6, 9, 'cancelled', 50, 'Late cancellation (dropped: moved away)', 'instructor'),
 ('Cora Dean', '', 'Dana Kim', -20, 9, 'no_show', 35.50, 'No-show', 'instructor'),
 ('Cora Dean', '', 'Tom Webb', 0, 6, 'completed', null, null, null),
 -- Owed to the school: never on an instructor's page.
 ('Eli Rana', '90 Mock Blvd, San Diego, CA 92102', 'Maria Lopez', -5, 14, 'no_show', 50, 'No-show', 'school'),
 ('Eli Rana', '', 'Tom Webb', 0, 23, 'scheduled', null, null, null);
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, learner_permit_expiration)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), lower(split_part(name,' ',1)) || '.collect@example.com', '(555) 010-03' || lpad((row_number() over (order by name))::text, 2, '0'), date '1996-03-03', today + 200
 from (select distinct name from f) n, d where not exists (select 1 from students s where s.tenant_id=:'tenant' and s.email=lower(split_part(name,' ',1)) || '.collect@example.com');
create temp table s on commit drop as select id, full_name from students where tenant_id=:'tenant' and email like '%.collect@example.com';
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', id, 'driver_training', 'active', 6, today - 40 from s, d where not exists (select 1 from enrollments e where e.student_id=s.id);
-- Back to the start, on every run.
delete from fee_flags using s where student_id=s.id;
delete from lessons l using enrollments e, s where l.enrollment_id=e.id and e.student_id=s.id;
with made as (
 insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, pickup_address, cancel_reason)
 select :'tenant', i.id, e.id, today + f.day, make_time(f.at, 0, 0), make_time(f.at, 45, 0), 45, 'behind_wheel', 0, f.status, (select address from f a where a.name=f.name and address<>''),
  case f.status when 'cancelled' then 'student_requested' end
 from f cross join d join s on s.full_name=f.name join enrollments e on e.student_id=s.id join instructors i on i.tenant_id=:'tenant' and i.full_name=f.teacher and i.email like '%.collect@example.com'
 returning id, enrollment_id, date, start_time)
insert into fee_flags (tenant_id, student_id, lesson_id, amount, reason, enrollment_id, payee)
 select :'tenant', s.id, m.id, f.amount, f.reason, m.enrollment_id, f.payee
 from made m join enrollments e on e.id=m.enrollment_id join s on s.id=e.student_id cross join d
 join f on f.name=s.full_name and m.date=today + f.day and m.start_time=make_time(f.at, 0, 0) where f.amount is not null;
commit;
