-- LOCAL FAKE DATA ONLY (contacted.spec.ts runs on it, in bdp_local_test).
-- Students to call, one per reason, with an instructor of their own so that
-- nothing overlaps. Every run puts them back as they were: nobody contacted,
-- and the same open no-show alerts.
begin;
-- The fake school's owner is past the setup wizard, or Home sends them there.
update tenant_settings set onboarding_completed_at=coalesce(onboarding_completed_at, now()) where tenant_id=:'tenant';
create temp table f(n, name, permit, enrolled, fee, alerts, lessons) on commit drop as values
 (0, 'Chloe Dunn',  200, 40, 0,  1, '[[-9,"completed"],[0,"no_show"]]'::jsonb),
 (1, 'Theo Marsh',  200, 40, 0,  0, '[[-9,"completed"],[-3,"no_show"]]'),
 (2, 'Gina Rowe',   200, 40, 0,  2, '[[-20,"no_show"],[-13,"no_show"]]'),
 (3, 'Ruth Fenn',   -18, 40, 0,  0, '[[-5,"completed"]]'),
 (4, 'Ivan Cole',   -18, 40, 0,  1, '[[-1,"no_show"]]'),
 (5, 'Pia Lund',    200, 40, 50, 1, '[[-2,"no_show"]]'),
 (6, 'Carl Voss',   200, 40, 0,  0, '[[-4,"cancelled"]]'),
 (7, 'Nell Frost',  200, 20, 0,  0, '[]'),
 (8, 'Gus Hale',    200, 60, 0,  0, '[[-20,"completed"]]'),
 (9, 'Bea Quill',   200, 40, 0,  1, '[[-6,"no_show"],[2,"scheduled"]]');
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
create temp table fresh on commit drop as
 select f.* from f where not exists (select 1 from students s where s.tenant_id=:'tenant' and s.full_name=f.name);
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', 'Cal Contact', 'cal.contact@example.com', '555-0178', 'active', 'w2_employee', current_date - 400
 where not exists (select 1 from instructors where tenant_id=:'tenant' and full_name='Cal Contact');
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, learner_permit_expiration)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), lower(split_part(name,' ',1)) || '.contacted@example.com', '(555) 010-02' || n || '0', date '1996-03-03', today + permit from fresh, d;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date)
 select :'tenant', s.id, 'driver_training', 'active', 6, today - enrolled from fresh cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
 select :'tenant', i.id, e.id, today + (l->>0)::int, time '06:00' + n * interval '1 hour', time '07:00' + n * interval '1 hour', 60, 'behind_wheel', 0, l->>1, nr
 from fresh cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id
 join instructors i on i.tenant_id=:'tenant' and i.full_name='Cal Contact' cross join lateral jsonb_array_elements(lessons) with ordinality x(l, nr);
insert into fee_flags (tenant_id, student_id, lesson_id, amount, reason, enrollment_id, payee)
 select :'tenant', s.id, l.id, fee, 'No-show', l.enrollment_id, 'school'
 from fresh join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id
 join lessons l on l.enrollment_id=e.id and l.status='no_show' where fee > 0;
-- Back to the start, on every run.
update students s set last_contacted_at = null, updated_by = null from f where s.tenant_id=:'tenant' and s.full_name=f.name;
delete from notifications t using students s, f where t.tenant_id=:'tenant' and t.type='follow_up_due' and t.related_entity_id=s.id and s.tenant_id=t.tenant_id and s.full_name=f.name;
insert into notifications (tenant_id, user_id, type, title, message, related_entity_type, related_entity_id)
 select :'tenant', (select user_id from user_tenant_memberships where tenant_id=:'tenant' and role='owner' limit 1), 'follow_up_due', 'No-show follow-up needed', name || ' missed a scheduled lesson', 'student', s.id
 from f join students s on s.tenant_id=:'tenant' and s.full_name=name cross join lateral generate_series(1, alerts);
commit;
