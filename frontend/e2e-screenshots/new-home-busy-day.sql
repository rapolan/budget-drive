-- LOCAL FAKE DATA ONLY (new-home.spec.ts runs it on bdp_local_test, after
-- new-lessons-busy-week.sql: 5 instructors, 18 lessons today, one at 7 PM). Adds
-- what Needs you warns about in the Home pictures, and the warnings it had are
-- taken away: an expired license, two requests, a permit.
begin;
create temp table d on commit drop as select (now() at time zone timezone)::date as today from tenant_settings where tenant_id=:'tenant';
update instructors set instructor_license_expiration=(select today+400 from d) where tenant_id=:'tenant';
update instructors set instructor_license_expiration=(select today-3 from d) where tenant_id=:'tenant' and full_name='Devon Ashby';
update students set learner_permit_expiration=null where tenant_id=:'tenant';
update students set learner_permit_expiration=(select today+12 from d) where tenant_id=:'tenant' and full_name='Eli Foster';
insert into approval_requests (tenant_id,request_type,subject_type,subject_id,amount,snapshot,snapshot_hash,requested_by)
 select :'tenant','payment_refund','payment',gen_random_uuid(),50,'{}','x',u.user_id from user_tenant_memberships u where u.tenant_id=:'tenant' and u.role in ('staff','owner') and not exists (select 1 from approval_requests where tenant_id=:'tenant');
commit;
