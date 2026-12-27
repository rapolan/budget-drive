-- LOCAL FAKE DATA ONLY (hours-elsewhere.spec.ts runs on it, in bdp_local_test).
-- Students who came with hours from another school, with an instructor of their
-- own so that nothing overlaps. Made once; a second run does nothing.
begin;
create temp table f(n, name, age, minutes, elsewhere, completed) on commit drop as values
 (0, 'Rosa Lind', 16, array[120]::int[], '[["Golden State Driving School",120,"transcript"]]'::jsonb, false),
 (1, 'Theo Vance', 17, array[120,120], '[["Golden State Driving School",105,"letter"],["Bay Drive",15,"other"]]', false),
 (2, 'Omar Allen', 17, array[]::int[], '[["Golden State Driving School",360,"transcript"]]', false),
 (3, 'Nina Fresh', 16, array[120], '[]', false),
 (4, 'Wes Doan', 17, array[120,120], '[["Golden State Driving School",120,"transcript"]]', true),
 (5, 'Una Twoschools', 17, array[120], '[["Golden State Driving School",120,"transcript"],["Bay Drive",120,"letter"]]', true);
delete from f using students s where s.tenant_id=:'tenant' and s.full_name=f.name;
insert into instructors (tenant_id, full_name, email, phone, status, employment_type, hire_date)
 select :'tenant', 'Elle Where', 'elle.where@example.com', '555-0167', 'active', 'w2_employee', current_date - 400
 where not exists (select 1 from instructors where tenant_id=:'tenant' and full_name='Elle Where');
create temp table d on commit drop as select (now() at time zone timezone)::date today from tenant_settings where tenant_id=:'tenant';
insert into students (tenant_id, full_name, first_name, last_name, email, phone, date_of_birth, address_line1, city, state, zip_code)
 select :'tenant', name, split_part(name,' ',1), split_part(name,' ',2), 'elsewhere' || n || '@example.com', '555-016' || n, (today - make_interval(years => age, days => 40))::date, '1 Test St', 'Los Angeles', 'CA', '90001' from f, d;
insert into guardians (tenant_id, first_name, last_name, phone) select :'tenant', 'Gil', 'Elsewhere' || n, '555-015' || n from f;
insert into student_guardians (tenant_id, student_id, guardian_id, is_primary)
 select :'tenant', s.id, g.id, true from f join students s on s.tenant_id=:'tenant' and s.full_name=name join guardians g on g.tenant_id=:'tenant' and g.last_name='Elsewhere' || n;
insert into enrollments (tenant_id, student_id, program_type, status, hours_required, enrollment_date, completed, completed_at)
 select :'tenant', s.id, 'driver_training', case when completed then 'completed' else 'active' end, 6, today - 30, completed, case when completed then now() end
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name;
insert into lessons (tenant_id, instructor_id, enrollment_id, date, start_time, end_time, duration, lesson_type, cost, status, lesson_number)
 select :'tenant', i.id, e.id, today - (cardinality(minutes) + 1 - g)::int, time '06:00' + n * interval '2 hours', time '08:00' + n * interval '2 hours', minutes[g], 'behind_wheel', 0, 'completed', g
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id
 join instructors i on i.tenant_id=:'tenant' and i.full_name='Elle Where' cross join lateral generate_subscripts(minutes, 1) g;
insert into other_school_hours (tenant_id, enrollment_id, school_name, minutes, proof_date, proof_kind, added_by, added_at)
 select :'tenant', e.id, h->>0, (h->>1)::int, today - 40, h->>2, (select user_id from user_tenant_memberships where tenant_id=:'tenant' and role='owner' limit 1), now() - interval '1 minute' + nr * interval '1 second' -- one after the other, or their order is random
 from f cross join d join students s on s.tenant_id=:'tenant' and s.full_name=name join enrollments e on e.student_id=s.id cross join lateral jsonb_array_elements(elsewhere) with ordinality x(h, nr);
commit;
