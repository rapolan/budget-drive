-- LOCAL FAKE DATA ONLY (fees-part-2.spec.ts runs on it, in bdp_local_test).
-- Two instructors with a login of their own (Marcus Webb's password) and students with
-- unpaid fees. A confirmed payment is locked and never deleted, here too: every run makes
-- new students, and the ones of the run before get another name and address.
begin;
update students set email='earlier-' || id || '@example.com', full_name='Earlier Run', first_name='Earlier', last_name='Run'
 where tenant_id=:'tenant' and email like '%.fees2@example.com';

update tenant_settings set onboarding_completed_at=coalesce(onboarding_completed_at, now()) where tenant_id=:'tenant';
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', name, email, phone, 'active', 'w2_employee', current_date - 400
 from (values ('Maria Lopez', 'maria.fees2@example.com', '555-0191'), ('Tom Webb', 'tom.fees2@example.com', '555-0192')) i(name, email, phone)
 where not exists (select 1 from instructors where tenant_id=:'tenant' and instructors.email=i.email);
insert into users (email, password_hash, full_name, email_verified)
 select i.email, u.password_hash, i.full_name, true from instructors i, users u
 where i.tenant_id=:'tenant' and i.email like '%.fees2@example.com' and u.email='marcus.webb@example.com' and not exists (select 1 from users x where x.email=i.email);
insert into user_tenant_memberships (user_id, tenant_id, role, status, accepted_at, instructor_id)
 select u.id, i.tenant_id, 'instructor', 'active', now(), i.id from instructors i join users u on u.email=i.email
 where i.tenant_id=:'tenant' and i.email like '%.fees2@example.com' and not exists (select 1 from user_tenant_memberships m where m.user_id=u.id);

-- Lessons: who teaches, days from today, start, how it ended and its price; then the fee: amount, reason, who it is owed to.
create temp table f(name, teacher, day, at, status, cost, amount, reason, payee) on commit drop as values
 ('Ava Mitchell', 'Maria Lopez', -10, 9, 'no_show', 0, 50, 'No-show', 'instructor'),
 ('Ava Mitchell', 'Tom Webb', -5, 9, 'cancelled', 0, 50, 'Late cancellation', 'instructor'),
 -- $270 of credit: one lesson of $90, $360 paid.
 ('Ben Ito', 'Maria Lopez', -20, 11, 'completed', 90, null, null, null),
 ('Ben Ito', 'Maria Lopez', -10, 11, 'no_show', 0, 50, 'No-show', 'school'),
 ('Cora Dean', 'Tom Webb', -9, 13, 'cancelled', 0, 40, 'Late cancellation (dropped: moved away)', 'instructor'),
 ('Cora Dean', 'Maria Lopez', -8, 13, 'no_show', 0, 50, 'No-show', 'school'),
 -- Owes $90, and paid a fee to the school before this change.
 ('Eli Rana', 'Tom Webb', -20, 15, 'completed', 90, null, null, null),
 ('Eli Rana', 'Tom Webb', -18, 15, 'completed', 90, null, null, null),
 ('Eli Rana', 'Maria Lopez', -9, 15, 'no_show', 0, 50, 'No-show', 'school');
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, learner_permit_expiration)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), lower(split_part(name,' ',1)) || '.fees2@example.com', '(555) 010-04' || lpad((row_number() over (order by name))::text, 2, '0'), date '1996-03-03', today + 200
 from (select distinct name from f) n, d where not exists (select 1 from students s where s.tenant_id=:'tenant' and s.email=lower(split_part(name,' ',1)) || '.fees2@example.com');
create temp table s on commit drop as select id, full_name from students where tenant_id=:'tenant' and email like '%.fees2@example.com';
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', id, 'driver_training', 'active', 6, today - 40 from s, d where not exists (select 1 from enrollments e where e.student_id=s.id);
with made as (
 insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, pickup_address, cancel_reason)
 select :'tenant', i.id, e.id, today + f.day, make_time(f.at, 0, 0), make_time(f.at + 1, 0, 0), 60, 'behind_wheel', f.cost, f.status, '18 Sample Rd, San Diego, CA 92101',
  case f.status when 'cancelled' then 'student_requested' end
 from f cross join d join s on s.full_name=f.name join enrollments e on e.student_id=s.id join instructors i on i.tenant_id=:'tenant' and i.full_name=f.teacher and i.email like '%.fees2@example.com'
 returning id, enrollment_id, date, start_time)
insert into fee_flags (tenant_id, student_id, lesson_id, amount, reason, enrollment_id, payee, created_at)
 select :'tenant', s.id, m.id, f.amount, f.reason, m.enrollment_id, f.payee, m.date + time '20:00'
 from made m join enrollments e on e.id=m.enrollment_id join s on s.id=e.student_id cross join d
 join f on f.name=s.full_name and m.date=today + f.day and m.start_time=make_time(f.at, 0, 0) where f.amount is not null;
insert into payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status, confirmation_date)
 select :'tenant', e.id, today + p.day, p.amount, p.method, p.type, 'confirmed', now()
 from (values ('Ben Ito', -21, 360, 'zelle', 'lesson_payment'), ('Eli Rana', -21, 90, 'check', 'lesson_payment'), ('Eli Rana', -8, 50, 'cash', 'cancellation_fee')) p(name, day, amount, method, type)
 cross join d join s on s.full_name=p.name join enrollments e on e.student_id=s.id;
update fee_flags f set status='paid', paid_at=now(), paid_payment_id=p.id from payments p join enrollments e on e.id=p.enrollment_id join s on s.id=e.student_id
 where s.full_name='Eli Rana' and f.student_id=s.id and p.payment_type='cancellation_fee';
commit;
