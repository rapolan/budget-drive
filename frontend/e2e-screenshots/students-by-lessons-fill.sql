-- LOCAL FAKE DATA ONLY (students-by-lessons.spec.ts runs on it, in bdp_local_test).
-- Two instructors with logins of their own (Marcus Webb's password), and students who are
-- theirs by the lessons they teach (docs/ARCHITECTURE.md §28), never by assigned_instructor_id.
-- Every run puts them back as they were.
begin;
update tenant_settings set onboarding_completed_at=coalesce(onboarding_completed_at, now()) where tenant_id=:'tenant';
create temp table t(email, name) on commit drop as values ('maria.lessons@example.com', 'Maria Lopez'), ('tom.lessons@example.com', 'Tom Webb');
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', name, email, '555-0192', 'active', 'w2_employee', current_date - 800 from t
 where not exists (select 1 from instructors i where i.tenant_id=:'tenant' and i.email=t.email);
insert into users (email, password_hash, full_name, email_verified)
 select t.email, u.password_hash, t.name, true from t, users u
 where u.email='marcus.webb@example.com' and not exists (select 1 from users x where x.email=t.email);
insert into user_tenant_memberships (user_id, tenant_id, role, status, accepted_at, instructor_id)
 select u.id, :'tenant', 'instructor', 'active', now(), i.id from t join users u on u.email=t.email join instructors i on i.email=t.email and i.tenant_id=:'tenant'
 where not exists (select 1 from user_tenant_memberships m where m.user_id=u.id);

create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
-- Name, years old, the guardian, how the program stands.
create temp table p(name, age, guardian, program) on commit drop as values
 ('Ava Mitchell', 16, 'Laura', 'active'), ('Ben Ortiz', 16, 'Rosa', 'active'), ('Gina Long', 30, null, 'active'), ('Ivy Lane', 30, null, 'active'), ('Lia Stone', 30, null, 'active'),
 ('Carla Reyes', 30, null, 'completed'), ('Dan Kim', 16, 'Min', 'completed'), ('Ella Shaw', 17, 'Ruth', 'completed'), ('Finn Doyle', 16, 'Nora', 'active'),
 ('Hugo Marsh', 30, null, 'completed'), ('Jon Park', 30, null, 'active'), ('Kim Assigned', 30, null, 'active');
-- Who taught, days from today, how it stands, the after-lesson note.
create temp table f(name, teacher, day, status, note) on commit drop as values
 ('Ava Mitchell', 'Maria Lopez', -10, 'completed', null), ('Ava Mitchell', 'Maria Lopez', -3, 'completed', 'Work on left turns'), ('Ava Mitchell', 'Maria Lopez', 3, 'scheduled', null),
 ('Ben Ortiz', 'Maria Lopez', -20, 'completed', null),
 ('Gina Long', 'Maria Lopez', -48, 'completed', null), ('Gina Long', 'Maria Lopez', -41, 'completed', null), ('Gina Long', 'Maria Lopez', -34, 'completed', null), ('Gina Long', 'Maria Lopez', -27, 'completed', null),
 ('Gina Long', 'Maria Lopez', -21, 'completed', null), ('Gina Long', 'Maria Lopez', -13, 'completed', null), ('Gina Long', 'Maria Lopez', -6, 'completed', null),
 ('Ivy Lane', 'Maria Lopez', -9, 'completed', 'Maria: slow down early'), ('Ivy Lane', 'Tom Webb', -2, 'completed', 'Tom: good parking'), ('Ivy Lane', 'Tom Webb', 5, 'scheduled', null),
 ('Lia Stone', 'Maria Lopez', -1, 'scheduled', null),
 ('Carla Reyes', 'Maria Lopez', -32, 'completed', null), ('Carla Reyes', 'Maria Lopez', -18, 'completed', null),
 ('Dan Kim', 'Maria Lopez', -54, 'completed', null), ('Dan Kim', 'Maria Lopez', -40, 'completed', 'Maria: calm at night'), ('Dan Kim', 'Tom Webb', -36, 'completed', 'Tom: ready for the test'),
 ('Ella Shaw', 'Maria Lopez', -148, 'completed', null), ('Ella Shaw', 'Maria Lopez', -134, 'completed', null), ('Ella Shaw', 'Maria Lopez', -120, 'completed', 'Ready for the test. Good freeway merge.'),
 ('Finn Doyle', 'Maria Lopez', -143, 'completed', null),
 ('Hugo Marsh', 'Maria Lopez', -380, 'completed', null), ('Hugo Marsh', 'Maria Lopez', -366, 'completed', 'Too long ago'),
 ('Jon Park', 'Maria Lopez', -7, 'no_show', null), ('Jon Park', 'Maria Lopez', 4, 'cancelled', null), ('Jon Park', 'Tom Webb', 6, 'scheduled', null);
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, learner_permit_number, learner_permit_expiration, address_line1, city, state, zip_code)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), md5(name) || '.lessons@example.com', '(555) 010-05' || lpad((row_number() over (order by name))::text, 2, '0'), today - age * 366, 'TESTPERMIT', today + 200,
        (100 + row_number() over (order by name)) || ' Fake Street', 'National City', 'CA', '91950'
 from p, d where not exists (select 1 from students s where s.tenant_id=:'tenant' and s.email=md5(name) || '.lessons@example.com');
create temp table s on commit drop as select id, full_name from students where tenant_id=:'tenant' and email like '%.lessons@example.com';
insert into guardians (tenant_id, first_name, last_name, phone, email)
 select :'tenant', guardian, split_part(name,' ',2), '(555) 010-0599', md5(name) || '.guardian.lessons@example.com' from p
 where guardian is not null and not exists (select 1 from guardians g where g.tenant_id=:'tenant' and g.email=md5(name) || '.guardian.lessons@example.com');
insert into student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary)
 select :'tenant', s.id, g.id, 'mother', true from s join guardians g on g.tenant_id=:'tenant' and g.email=md5(s.full_name) || '.guardian.lessons@example.com'
 where not exists (select 1 from student_guardians x where x.student_id=s.id);
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', id, 'driver_training', 'active', 6, today - 400 from s, d where not exists (select 1 from enrollments e where e.student_id=s.id);
-- Back to the start, on every run. Only Kim has assigned_instructor_id, and no lesson: she is on nobody's list.
update enrollments e set status=p.program, completed=p.program='completed', completed_at=case when p.program='completed' then now() - interval '15 days' end, completion_reason=null,
       assigned_instructor_id=case when p.name='Kim Assigned' then (select id from instructors where tenant_id=:'tenant' and email='maria.lessons@example.com') end
 from s join p on p.name=s.full_name where e.student_id=s.id;
delete from fee_flags using s where student_id=s.id;
delete from lessons l using enrollments e, s where l.enrollment_id=e.id and e.student_id=s.id;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, instructor_note, reviewed_at, pickup_address, notes)
 select :'tenant', i.id, e.id, today + f.day, time '09:00', time '11:00', 120, 'behind_wheel', 0, f.status, f.note, case when f.status <> 'scheduled' then (today + f.day)::timestamp + interval '20 hours' end, 'Pickup of ' || f.name, 'Office note about ' || f.name
 from f cross join d join s on s.full_name=f.name join enrollments e on e.student_id=s.id join t on t.name=f.teacher join instructors i on i.tenant_id=:'tenant' and i.email=t.email;
commit;
