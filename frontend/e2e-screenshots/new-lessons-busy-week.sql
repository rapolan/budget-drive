-- LOCAL FAKE DATA ONLY (new-lessons.spec.ts runs it on bdp_local_test). Makes
-- the busy week of the Lessons pictures: 5 instructors, 99 lessons Sunday to
-- Saturday, saved hours (two instructors also work Sunday), one time off (Marcus
-- Webb, Saturday 12:30 to 2:30) and one 7 PM lesson. It moves the fake school to the time zone where it is 1 PM
-- now. The pictures' Thursday is always today: its lessons change places with
-- those of the weekday it is.
begin;
update tenant_settings set timezone = case when h < 0 then 'Etc/GMT+' || -h else 'Etc/GMT-' || h end
 from (select 13 - extract(hour from now() at time zone 'UTC')::int as h) offsets where tenant_id=:'tenant';
create temp table d on commit drop as
 select today, today - extract(dow from today)::int as sunday, extract(dow from today)::int as dow
 from (select (now() at time zone timezone)::date as today from tenant_settings where tenant_id=:'tenant') t;

insert into instructors (tenant_id,full_name,email,phone,hire_date)
 select :'tenant', 'Extra '||g, 'extra'||g||'@example.test','555-010'||g,'2024-01-01' from generate_series(1,2) g where (select count(*) from instructors where tenant_id=:'tenant') < 5;
create temp table i on commit drop as select id, row_number() over (order by created_at, id) n from instructors where tenant_id=:'tenant';
update instructors x set full_name=(array['Marcus Webb','Devon Ashby','Renee Cole','Luis Ortega','Dana Kim'])[i.n] from i where i.id=x.id;

create temp table s on commit drop as select s.id, e.id eid, row_number() over (order by s.created_at, s.id) n from students s
 join lateral (select id from enrollments where student_id=s.id order by created_at desc limit 1) e on true where s.tenant_id=:'tenant' and s.archived_at is null;
create temp table names(n int, name text, street text, city text) on commit drop;
insert into names select ord, split_part(x,'|',1), split_part(x,'|',2), split_part(x,'|',3) from unnest(array[
'Ava Mitchell|18 Orange Ave|National City','Marcus Lee|240 Kettner Blvd|San Diego','Mia Torres|77 Bay Blvd|Chula Vista','Jordan Vance|905 Highland Ave|National City',
'Layla Cook|31 Plaza Blvd|National City','Priya Shah|512 Third Ave|Chula Vista','Ethan Brooks|64 Market St|San Diego','Chloe Park|12 Central Ave|Bonita',
'Samuel Ward|9 Bonita Rd|Bonita','Noah Kim|300 E St|Chula Vista','Isla Moreno|45 Park Blvd|San Diego','Leo Grant|870 Imperial Ave|San Diego',
'Zoe Adams|21 Euclid Ave|San Diego','Owen Diaz|66 Palm Ave|National City','Ruby Chen|15 Broadway|Chula Vista','Eli Foster|430 F St|Chula Vista',
'Nora Hayes|8 Allen School Rd|Bonita','Omar Reed|99 Beech St|San Diego','Lena Cruz|3 H St|Chula Vista','Max Hall|50 Ash St|San Diego','Eva Ruiz|7 L St|Chula Vista',
'Cole Tran|81 Date St|San Diego','Kai Ross|28 J St|Chula Vista','Joy Lane|62 Elm St|San Diego','Ivy Nash|14 Civic Dr|National City','Theo Price|37 Fir St|San Diego','Sam Doyle|5 K St|Chula Vista'
]) with ordinality u(x, ord);
update students x set full_name=x.full_name||' B', last_name=x.last_name||' B' from names p where x.full_name=p.name and x.tenant_id=:'tenant' and not exists (select 1 from s where s.id=x.id and s.n=p.n);
update students x set full_name=p.name, first_name=split_part(p.name,' ',1), last_name=split_part(p.name,' ',2) from s join names p on p.n=s.n where x.id=s.id;
-- The student the test books for must have lessons to book.
update enrollments set program_type='driver_training', status='active', completed=false, completed_at=null, withdrawn_at=null, hours_required=30 where id=(select s.eid from s join names p on p.n=s.n and p.name='Joy Lane');
update students set phone='(555) 607-1144' where full_name='Priya Shah' and tenant_id=:'tenant';

-- "=": already marked completed. Days before today are all completed.
create temp table plan(ins int, dow int, line text) on commit drop;
insert into plan values
(4,0,'9:00 Ruby Chen,11:15 Max Hall'),(1,0,'9:00 Joy Lane,11:15 Theo Price'),
(5,1,'10:15 Eli Foster,12:30 Nora Hayes,14:45 Omar Reed'),(5,2,'8:00 Layla Cook,10:15 Priya Shah,12:30 Ethan Brooks,14:45 Chloe Park'),(5,3,'8:00 Zoe Adams,10:15 Owen Diaz,12:30 Ruby Chen'),
(5,4,'8:00 Eli Foster=,10:15 Nora Hayes,12:30 Omar Reed'),(5,5,'8:00 Ava Mitchell,10:15 Marcus Lee,12:30 Mia Torres,14:45 Jordan Vance'),(5,6,'8:00 Samuel Ward,10:15 Noah Kim'),
(2,1,'8:00 Isla Moreno,10:15 Leo Grant,12:30 Ivy Nash,14:45 Theo Price'),(2,2,'8:00 Lena Cruz,10:15 Max Hall,14:45 Eva Ruiz'),(2,3,'10:15 Cole Tran,12:30 Kai Ross,14:45 Joy Lane'),
(2,4,'8:00 Layla Cook=,10:15 Priya Shah,12:30 Ethan Brooks,14:45 Chloe Park'),(2,5,'8:00 Eli Foster,10:15 Nora Hayes,12:30 Omar Reed'),(2,6,'8:00 Layla Cook'),
(4,1,'8:00 Sam Doyle,12:30 Ethan Brooks,14:45 Chloe Park'),(4,2,'8:00 Zoe Adams,10:15 Owen Diaz,12:30 Ruby Chen,14:45 Ava Mitchell'),(4,3,'8:00 Marcus Lee,10:15 Mia Torres,12:30 Jordan Vance,14:45 Samuel Ward'),
(4,4,'8:00 Zoe Adams,10:15 Owen Diaz=,19:00 Ruby Chen'),(4,5,'10:15 Noah Kim,12:30 Isla Moreno,14:45 Leo Grant'),(4,6,'8:00 Ivy Nash,10:15 Theo Price'),
(1,1,'8:00 Lena Cruz,10:15 Max Hall,12:30 Eva Ruiz,14:45 Cole Tran'),(1,2,'8:00 Kai Ross,10:15 Joy Lane,12:30 Eli Foster'),(1,3,'8:00 Nora Hayes,12:30 Omar Reed,14:45 Layla Cook'),
(1,4,'8:00 Ava Mitchell=,10:15 Marcus Lee=,12:30 Mia Torres,14:45 Jordan Vance'),(1,5,'8:00 Priya Shah,10:15 Ethan Brooks,12:30 Chloe Park,14:45 Zoe Adams'),(1,6,'8:00 Owen Diaz,10:15 Ruby Chen'),
(3,1,'8:00 Ava Mitchell,10:15 Marcus Lee,14:45 Mia Torres'),(3,2,'10:15 Jordan Vance,12:30 Samuel Ward,14:45 Noah Kim'),(3,3,'8:00 Isla Moreno,10:15 Leo Grant,12:30 Ivy Nash,14:45 Theo Price'),
(3,4,'8:00 Samuel Ward=,10:15 Noah Kim=,12:30 Isla Moreno,14:45 Leo Grant'),(3,5,'8:00 Lena Cruz,12:30 Max Hall,14:45 Eva Ruiz'),(3,6,'8:00 Cole Tran,10:15 Kai Ross');

delete from lessons using d where tenant_id=:'tenant' and (notes in ('busy-week','month-fill') or date between sunday-7 and sunday+20);
update lessons set status='completed' where tenant_id=:'tenant' and status='scheduled' and date<(select today from d);
delete from lessons where enrollment_id=(select s.eid from s where s.n=6);
insert into lessons (tenant_id,instructor_id,enrollment_id,date,start_time,end_time,duration,status,lesson_type,cost,notes,created_by,pickup_address)
 select :'tenant', i.id, s.eid, x.date, x.st, x.st + case when x.st='19:00' then interval '1 hour 55 minutes' else interval '2 hours' end, case when x.st='19:00' then 115 else 120 end,
  case when x.date<d.today or x.word like '%=' then 'completed' else 'scheduled' end, 'behind_wheel', 100, 'busy-week', (select user_id from user_tenant_memberships where tenant_id=:'tenant' and role='owner' limit 1), p.street||', '||p.city||', CA 91910'
 from d, lateral (
   select plan.ins, split_part(w,' ',1)::time st, substr(w, strpos(w,' ')+1) word, w,
     sunday + case when plan.dow=4 then d.dow when plan.dow=d.dow then 4 else plan.dow end as date
   from plan, unnest(string_to_array(plan.line, ',')) w) x
 join i on i.n=x.ins join names p on p.name=rtrim(x.word,'=') join s on s.n=p.n;

-- Priya Shah as pictured: lesson 2 of 3, $150 to pay, a note from the first.
update enrollments set hours_required=6, manual_completed_hours=null, total_cost=150+coalesce((select sum(amount) from payments where enrollment_id=enrollments.id and status in ('confirmed','completed')),0) where id=(select s.eid from s where s.n=6);
update lessons set lesson_number=z.r from (select l.id, row_number() over (order by date,start_time) r from lessons l where enrollment_id=(select s.eid from s where s.n=6)) z where z.id=lessons.id;
update lessons set notes=null, instructor_note='smooth stops. Practice left turns and lane changes.' where enrollment_id=(select s.eid from s where s.n=6) and (lesson_number=1 or date<(select today from d));
update lessons set notes=null where notes='busy-week';

delete from instructor_time_off where tenant_id=:'tenant';
insert into instructor_time_off (tenant_id,instructor_id,start_date,end_date,start_time,end_time,reason,is_approved)
 select :'tenant', i.id, sunday+6, sunday+6, '12:30','14:30','personal',true from i, d where i.n=1;
delete from instructor_availability where tenant_id=:'tenant';
insert into instructor_availability (tenant_id,instructor_id,day_of_week,start_time,end_time,is_active,max_students)
 select :'tenant', i.id, g, '08:00', case when g<6 then '17:00' when i.n=2 then '12:15' else '14:30' end::time, true, 4 from i, generate_series(1,6) g;
insert into instructor_availability (tenant_id,instructor_id,day_of_week,start_time,end_time,is_active,max_students)
 select :'tenant', i.id, 0, '09:00', '13:30', true, 4 from i where i.n in (1,4);
update scheduling_settings set default_max_students_per_day=4 where tenant_id=:'tenant';
commit;
