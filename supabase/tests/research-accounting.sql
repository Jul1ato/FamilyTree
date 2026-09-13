\set ON_ERROR_STOP on
begin;
create function pg_temp.assert(ok boolean,msg text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',msg;end if;end$$;
insert into auth.users(id) values('11111111-2222-4333-8444-555555555555');
insert into trees(id,name,owner_id) values('aaaaaaaa-2222-4333-8444-555555555555','Accounting fixture','11111111-2222-4333-8444-555555555555');
insert into memberships(tree_id,user_id,role) select 'aaaaaaaa-2222-4333-8444-555555555555','11111111-2222-4333-8444-555555555555','owner' where not exists(select 1 from memberships where tree_id='aaaaaaaa-2222-4333-8444-555555555555');
insert into persons(id,tree_id,alive,hidden) values('bbbbbbbb-2222-4333-8444-555555555555','aaaaaaaa-2222-4333-8444-555555555555',false,false);
insert into research_investigations(id,tree_id,created_by,person_id,title,context_ids) values('cccccccc-2222-4333-8444-555555555555','aaaaaaaa-2222-4333-8444-555555555555','11111111-2222-4333-8444-555555555555','bbbbbbbb-2222-4333-8444-555555555555','Accounting fixture',array['bbbbbbbb-2222-4333-8444-555555555555'::uuid]);
select research_start_v2('cccccccc-2222-4333-8444-555555555555',1,'dddddddd-2222-4333-8444-555555555555','11111111-2222-4333-8444-555555555555','standard',50,'en','{}');
select * from research_claim_job('dddddddd-2222-4333-8444-555555555555','eeeeeeee-2222-4333-8444-555555555555',0);
select pg_temp.assert(research_attempt_reserve('dddddddd-2222-4333-8444-555555555555','eeeeeeee-2222-4333-8444-555555555555','ffffffff-2222-4333-8444-555555555555','openai','gpt-5.1-2025-11-13','fixture',410000000)='ok','reserve $0.41');
select pg_temp.assert(research_attempt_reserve('dddddddd-2222-4333-8444-555555555555','eeeeeeee-2222-4333-8444-555555555555','ffffffff-2222-4333-8444-555555555555','openai','gpt-5.1-2025-11-13','fixture',410000000)='already_reserved','duplicate request must not authorize another charge');
select pg_temp.assert(research_attempt_reserve('dddddddd-2222-4333-8444-555555555555','eeeeeeee-2222-4333-8444-555555555555','ffffffff-2222-4333-8444-666666666666','openai','gpt-5.1-2025-11-13','fixture',100000000)='budget_reached','pending reservations enforce cap');
select research_attempt_settle('ffffffff-2222-4333-8444-555555555555',null,'unknown',null,null);
select pg_temp.assert((select pending_nanos=410000000 and cost_nanos=0 from research_jobs where id='dddddddd-2222-4333-8444-555555555555'),'unknown timeout retains hold');
update research_jobs set lease_until=now()-interval '1 minute' where id='dddddddd-2222-4333-8444-555555555555';
select pg_temp.assert(research_attempt_reserve('dddddddd-2222-4333-8444-555555555555','eeeeeeee-2222-4333-8444-555555555555',gen_random_uuid(),'openai','gpt-5.1-2025-11-13','fixture',10000000)='lease_lost','expired lease cannot reserve');
select research_cancel('cccccccc-2222-4333-8444-555555555555');
select research_attempt_settle('ffffffff-2222-4333-8444-555555555555',50000000,'succeeded','{"input":40000,"output":0,"cacheRead":0,"cacheWrite":0}','request-fixture');
select research_attempt_settle('ffffffff-2222-4333-8444-555555555555',50000000,'succeeded','{"input":40000,"output":0,"cacheRead":0,"cacheWrite":0}','request-fixture');
select pg_temp.assert((select pending_nanos=0 and cost_nanos=50000000 from research_jobs where id='dddddddd-2222-4333-8444-555555555555'),'settle $0.05 once after cancellation');
select pg_temp.assert((select nanos=50000000 from research_usage_days where day=current_date and scope='aaaaaaaa-2222-4333-8444-555555555555'),'daily balance releases unused hold');
select pg_temp.assert(research_attempt_reserve('dddddddd-2222-4333-8444-555555555555','eeeeeeee-2222-4333-8444-555555555555','ffffffff-2222-4333-8444-666666666666','openai','gpt-5.1-2025-11-13','fixture',100000000)='lease_lost','cancelled worker cannot spend');
do $$begin
 begin perform research_start_v2('cccccccc-2222-4333-8444-555555555555',3,gen_random_uuid(),'11111111-2222-4333-8444-555555555555','standard',9,'en','{}');raise exception 'accepted invalid budget';exception when others then if sqlerrm<>'invalid_run_settings' then raise;end if;end;
 begin perform research_attempt_settle('ffffffff-2222-4333-8444-555555555555',60000000,'succeeded','{}',null);raise exception 'accepted inconsistent settlement';exception when others then if sqlerrm<>'settlement_conflict' then raise;end if;end;
end$$;
-- A continuation is explicitly budgeted and retains its predecessor.
select research_start_v2('cccccccc-2222-4333-8444-555555555555',3,'dddddddd-2222-4333-8444-666666666666','11111111-2222-4333-8444-555555555555','standard',200,'en','{}','dddddddd-2222-4333-8444-555555555555');
select pg_temp.assert((select budget_cents=200 and previous_job_id='dddddddd-2222-4333-8444-555555555555'::uuid from research_jobs where id='dddddddd-2222-4333-8444-666666666666'),'continuation settings missing');
select * from research_claim_job('dddddddd-2222-4333-8444-666666666666','eeeeeeee-2222-4333-8444-666666666666',0);
update research_usage_days set nanos=9999999999 where scope='aaaaaaaa-2222-4333-8444-555555555555';
select pg_temp.assert(research_attempt_reserve('dddddddd-2222-4333-8444-666666666666','eeeeeeee-2222-4333-8444-666666666666',gen_random_uuid(),'openai','gpt-5.1-2025-11-13','fixture',100000000)='tree_daily_budget_reached','tree limit enforced');
update research_usage_days set nanos=50000000 where scope='aaaaaaaa-2222-4333-8444-555555555555';
update research_usage_days set nanos=49999999999 where scope='global';
select pg_temp.assert(research_attempt_reserve('dddddddd-2222-4333-8444-666666666666','eeeeeeee-2222-4333-8444-666666666666',gen_random_uuid(),'openai','gpt-5.1-2025-11-13','fixture',100000000)='global_daily_budget_reached','global limit enforced');
select pg_temp.assert(not has_function_privilege('authenticated','research_attempt_settle(uuid,bigint,text,jsonb,text)','execute'),'clients can alter accounting');
select pg_temp.assert(not has_table_privilege('authenticated','research_attempts','select'),'clients can read provider ledger');
rollback;
