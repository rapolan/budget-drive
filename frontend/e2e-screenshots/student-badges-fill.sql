-- LOCAL FAKE DATA ONLY (student-badges.spec.ts runs on it, in bdp_local_test).
-- An instructor with a login of their own (Marcus Webb's password) and students with
-- some, all or none of their badges. Every run puts them back as they were.
begin;
update tenant_settings set onboarding_completed_at=coalesce(onboarding_completed_at, now()) where tenant_id=:'tenant';
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', 'Tina Wells', 'tina.badges@example.com', '555-0191', 'active', 'w2_employee', current_date - 400
 where not exists (select 1 from instructors where tenant_id=:'tenant' and email='tina.badges@example.com');
insert into users (email, password_hash, full_name, email_verified)
 select 'tina.badges@example.com', password_hash, 'Tina Wells', true from users u
 where u.email='marcus.webb@example.com' and not exists (select 1 from users where email='tina.badges@example.com');
insert into user_tenant_memberships (user_id, tenant_id, role, status, accepted_at, instructor_id)
 select u.id, :'tenant', 'instructor', 'active', now(), i.id from users u join instructors i on i.email=u.email and i.tenant_id=:'tenant'
 where u.email='tina.badges@example.com' and not exists (select 1 from user_tenant_memberships m where m.user_id=u.id);

create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
-- Name, years old, the guardian, and lessons: days from today, minutes, how it stands.
create temp table p(name, age, guardian) on commit drop as values ('Ava Badges', 16, 'Laura'), ('Ben Badges', 30, null), ('Cleo Badges', 16, 'Omar'), ('Dev Badges', 30, null), ('Zoë D''Badges', 16, 'Íñigo');
create temp table f(name, day, minutes, status) on commit drop as values
 ('Ava Badges', -21, 120, 'completed'), ('Ava Badges', -12, 120, 'completed'), ('Ava Badges', -1, 120, 'scheduled'),
 ('Ben Badges', -20, 120, 'completed'), ('Ben Badges', -2, 120, 'scheduled'),
 ('Cleo Badges', -3, 180, 'scheduled'),
 ('Dev Badges', -30, 120, 'completed'), ('Dev Badges', -25, 120, 'completed'),
 ('Zoë D''Badges', -4, 120, 'scheduled');
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, learner_permit_expiration)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), md5(name) || '.badges@example.com', '(555) 010-04' || lpad((row_number() over (order by name))::text, 2, '0'), today - age * 366, today + 200
 from p, d where not exists (select 1 from students s where s.tenant_id=:'tenant' and s.email=md5(name) || '.badges@example.com');
create temp table s on commit drop as select id, full_name from students where tenant_id=:'tenant' and email like '%.badges@example.com';
insert into guardians (tenant_id, first_name, last_name, phone, email)
 select :'tenant', guardian, 'Badges', '(555) 010-0499', md5(name) || '.guardian.badges@example.com' from p
 where guardian is not null and not exists (select 1 from guardians g where g.tenant_id=:'tenant' and g.email=md5(name) || '.guardian.badges@example.com');
insert into student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary)
 select :'tenant', s.id, g.id, 'mother', true from s join guardians g on g.tenant_id=:'tenant' and g.email=md5(s.full_name) || '.guardian.badges@example.com'
 where not exists (select 1 from student_guardians x where x.student_id=s.id);
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', id, 'driver_training', 'active', 6, today - 40 from s, d where not exists (select 1 from enrollments e where e.student_id=s.id);
-- Back to the start, on every run.
update enrollments e set status='active', completed=false, completed_at=null, completion_reason=null, assigned_instructor_id=i.id from s, instructors i where e.student_id=s.id and i.tenant_id=:'tenant' and i.email='tina.badges@example.com';
delete from fee_flags using s where student_id=s.id;
delete from lessons l using enrollments e, s where l.enrollment_id=e.id and e.student_id=s.id;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status)
 select :'tenant', i.id, e.id, today + f.day, time '09:00', time '09:00' + make_interval(mins => f.minutes), f.minutes, 'behind_wheel', 0, f.status
 from f cross join d join s on s.full_name=f.name join enrollments e on e.student_id=s.id join instructors i on i.tenant_id=:'tenant' and i.email='tina.badges@example.com';
commit;
