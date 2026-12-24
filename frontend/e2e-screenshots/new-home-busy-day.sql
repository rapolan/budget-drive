-- LOCAL FAKE DATA ONLY (new-home.spec.ts runs it on bdp_local_test). Makes the
-- busy day of the Home pictures: 5 instructors, 18 lessons, one at 7 PM, one
-- unmarked from the day before. It moves the fake school to the time zone where
-- it is 1 PM now, so the server and the page both see the same afternoon.
begin;
update tenant_settings set timezone = case when h < 0 then 'Etc/GMT+' || -h else 'Etc/GMT-' || h end
 from (select 13 - extract(hour from now() at time zone 'UTC')::int as h) offsets where tenant_id=:'tenant';
create temp table d on commit drop as select (now() at time zone timezone)::date as today from tenant_settings where tenant_id=:'tenant';
-- 5 instructors
insert into instructors (tenant_id,full_name,email,phone,hire_date)
 select :'tenant', 'Extra '||g, 'extra'||g||'@example.test','555-010'||g,'2024-01-01' from generate_series(1,2) g where (select count(*) from instructors where tenant_id=:'tenant') < 5;
create temp table i on commit drop as select id, row_number() over (order by created_at, id) n from instructors where tenant_id=:'tenant';
update instructors x set full_name=(array['Marcus Webb','Devon Ashby','Renee Cole','Luis Ortega','Dana Kim'])[i.n] from i where i.id=x.id;
create temp table s on commit drop as select s.id, e.id eid, row_number() over (order by s.created_at, s.id) n from students s
 join lateral (select id from enrollments where student_id=s.id order by created_at desc limit 1) e on true where s.tenant_id=:'tenant' and s.archived_at is null;
create temp table plan(n int, name text, ins int, st time, en time, status text) on commit drop;
insert into plan values
(1,'Ava Mitchell',1,'8:00','10:00','completed'),(2,'Marcus Lee',1,'10:15','12:15','completed'),(3,'Mia Torres',1,'12:30','14:30','scheduled'),(4,'Jordan Vance',1,'14:45','16:45','scheduled'),
(5,'Layla Cook',2,'8:00','10:00','completed'),(6,'Priya Shah',2,'10:15','12:15','scheduled'),(7,'Ethan Brooks',2,'12:30','14:30','scheduled'),(8,'Chloe Park',2,'14:45','16:45','scheduled'),
(9,'Samuel Ward',3,'8:00','10:00','completed'),(10,'Noah Kim',3,'10:15','12:15','completed'),(11,'Isla Moreno',3,'12:30','14:30','scheduled'),(12,'Leo Grant',3,'14:45','16:45','scheduled'),
(13,'Zoe Adams',4,'8:00','10:00','scheduled'),(14,'Owen Diaz',4,'10:15','12:15','completed'),(15,'Ruby Chen',4,'19:00','20:00','scheduled'),
(16,'Eli Foster',5,'8:00','10:00','completed'),(17,'Nora Hayes',5,'10:15','12:15','scheduled'),(18,'Omar Reed',5,'12:30','14:30','scheduled');
update students x set full_name=p.name||' tmp' from plan p, students y where x.full_name=p.name and x.tenant_id=:'tenant' and y.id=x.id;
update students x set full_name=p.name, first_name=split_part(p.name,' ',1), last_name=split_part(p.name,' ',2) from s join plan p on p.n=s.n where x.id=s.id;
update students set full_name=replace(full_name,' tmp','') || ' B', last_name=last_name||' B' where full_name like '% tmp' and tenant_id=:'tenant';
update lessons set status='completed' where tenant_id=:'tenant' and status='scheduled' and date<=(select today from d);
delete from lessons where notes='busy-day' and tenant_id=:'tenant';
insert into lessons (tenant_id,instructor_id,enrollment_id,date,start_time,end_time,duration,status,lesson_type,cost,notes)
 select :'tenant',i.id,s.eid,d.today,p.st,p.en,extract(epoch from p.en-p.st)/60,p.status,'behind_wheel',100,'busy-day' from plan p join s on s.n=p.n join i on i.n=p.ins, d;
insert into lessons (tenant_id,instructor_id,enrollment_id,date,start_time,end_time,duration,status,lesson_type,cost,notes)
 select :'tenant',i.id,s.eid,d.today-1,'15:00','17:00',120,'scheduled','behind_wheel',100,'busy-day' from s,i,d where s.n=12 and i.n=3;
insert into lessons (tenant_id,instructor_id,enrollment_id,date,start_time,end_time,duration,status,lesson_type,cost,notes)
 select :'tenant',i.id,s.eid,d.today+g,'09:00','11:00',120,'scheduled','behind_wheel',100,'busy-day' from generate_series(1,3) g join s on s.n=19+g join i on i.n=g, d;
update students set learner_permit_expiration=null where tenant_id=:'tenant';
update students set learner_permit_expiration=(select today+12 from d) where full_name='Eli Foster';
insert into approval_requests (tenant_id,request_type,subject_type,subject_id,amount,snapshot,snapshot_hash,requested_by)
 select :'tenant','payment_refund','payment',gen_random_uuid(),50,'{}','x',u.user_id from user_tenant_memberships u where u.tenant_id=:'tenant' and u.role in ('staff','owner') and not exists (select 1 from approval_requests where tenant_id=:'tenant');
commit;
