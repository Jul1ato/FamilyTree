\set ON_ERROR_STOP on
begin;
create function pg_temp.assert(ok boolean,msg text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',msg;end if;end$$;
-- Reproduce hosted Supabase's direct default EXECUTE grants, not just PUBLIC.
select pg_temp.assert(not exists(
 select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and (p.proname like 'research_%' or p.proname in ('records_commit','records_place','records_assert_draft','records_finish_draft','records_log_hint_approval'))
 and has_function_privilege('anon',p.oid,'EXECUTE')
),'anonymous role can invoke Records functions');
select pg_temp.assert(not exists(
 select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in ('research_claim_job','research_reserve','research_checkpoint','research_start','research_cancel','research_schedule_watch')
 and has_function_privilege('authenticated',p.oid,'EXECUTE')
),'browser role can invoke private worker functions');
set role anon;
do $$begin begin perform research_cancel('bbbbbbbb-0000-4000-8000-000000000001');raise exception 'anonymous cancellation was allowed';exception when insufficient_privilege then null;end;end$$;
reset role;
insert into auth.users(id,email) values('11111111-1111-4111-8111-111111111111','owner@records.test'),('22222222-2222-4222-8222-222222222222','viewer@records.test'),('33333333-3333-4333-8333-333333333333','outside@records.test');
insert into trees(id,name,owner_id) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Records test','11111111-1111-4111-8111-111111111111');
insert into memberships(tree_id,user_id,role) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222','viewer');
insert into persons(id,tree_id,name,alive) values('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Jan Example',false);
insert into research_investigations(id,tree_id,created_by,person_id,title,context_ids)
values('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000001','Find parents',array['aaaaaaaa-0000-4000-8000-000000000001'::uuid]);
set role authenticated;
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select pg_temp.assert((select count(*) from research_investigations)=0,'outsider read research');
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select pg_temp.assert((select count(*) from research_investigations)=1,'member cannot read research');
do $$begin begin perform records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','viewer','{}');raise exception 'viewer wrote tree';exception when insufficient_privilege then null;end;end$$;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$begin begin perform research_cancel('bbbbbbbb-0000-4000-8000-000000000001');raise exception 'browser cancellation bypassed route';exception when insufficient_privilege then null;end;end$$;
select jsonb_build_object('persons',jsonb_build_array(jsonb_build_object('ref','p1','kind','match','id','aaaaaaaa-0000-4000-8000-000000000001','expectedUpdatedAt',(select updated_at from persons where id='aaaaaaaa-0000-4000-8000-000000000001'),'fields','{"name":"Jan Example","birthPlace":"Delft"}'::jsonb,'overwrite','[]'::jsonb)),
 'relations','[]'::jsonb,'events','[]'::jsonb,'source','{"title":"Birth certificate","citation":"Archive, register 1, folio 2","url":"https://example.test/1"}'::jsonb) as payload \gset
select records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','same-request',:'payload'::jsonb) as result \gset
select pg_temp.assert(records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','same-request',:'payload'::jsonb)=:'result'::jsonb,'retry did not return same result');
select pg_temp.assert((select count(*) from sources)=1,'duplicate source on retry');
select pg_temp.assert((select count(*) from person_sources)=1,'citation missing');
reset role;
select pg_temp.assert((select count(*) from change_log where entity_type='person' and action='update')>=1,'missing history');
set role authenticated;
-- Stale current-value check, no overwrite or second citation.
select set_config('records.test_payload',jsonb_set(:'payload'::jsonb,'{persons,0,expectedUpdatedAt}','"2000-01-01T00:00:00Z"')::text,true);
do $$begin begin perform records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','stale',current_setting('records.test_payload')::jsonb);raise exception 'stale review applied';exception when serialization_failure then null;end;end$$;
-- A failing dependency rolls back the newly created person AND citation.
do $$declare n integer;begin select count(*) into n from persons;
 begin perform records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','broken','{"persons":[{"ref":"p2","kind":"create","fields":{"name":"Must roll back"}}],"relations":[{"kind":"parent_child","person1Ref":"p2","person2Ref":"missing"}],"source":{"title":"Test"}}');raise exception 'broken dependency accepted';
 exception when raise_exception then if sqlerrm<>'invalid_dependency' then raise;end if;end;
 perform pg_temp.assert((select count(*) from persons)=n,'partial person survived');
end$$;
-- Hint acceptance, its citation, and history share the same transaction.
reset role;
insert into record_hints(id,tree_id,person_id,provider,external_id,score)
 values('ffffffff-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001','openarch','fixture:1',60);
set role authenticated;
select jsonb_set(:'payload'::jsonb,'{persons,0,expectedUpdatedAt}',to_jsonb((select updated_at from persons where id='aaaaaaaa-0000-4000-8000-000000000001')))
 || '{"hintId":"ffffffff-0000-4000-8000-000000000001","sourceExternalId":"fixture:1"}'::jsonb as hint_payload \gset
select records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','hint',:'hint_payload'::jsonb);
select pg_temp.assert((select status='accepted' and source_id is not null and decided_by=auth.uid() from record_hints where id='ffffffff-0000-4000-8000-000000000001'),'hint was not accepted with its citation');
reset role;
select pg_temp.assert((select count(*) from change_log where entity_type='record_hint')=1,'hint history missing or duplicated');
set role authenticated;
select set_config('records.test_hint_payload',:'hint_payload',true);
do $$declare n integer;begin select count(*) into n from sources;
 begin perform records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','hint-other-key',current_setting('records.test_hint_payload')::jsonb);raise exception 'accepted hint applied twice';exception when serialization_failure then null;end;
 perform pg_temp.assert((select count(*) from sources)=n,'failed hint left a citation');
end$$;
update persons set hidden=true where id='aaaaaaaa-0000-4000-8000-000000000001';
select pg_temp.assert((select count(*) from research_investigations)=0,'hidden context exposed to owner without opt-in');
update persons set hidden=false where id='aaaaaaaa-0000-4000-8000-000000000001';
reset role;
insert into research_jobs(id,investigation_id,created_by,tier) values('cccccccc-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','standard');
set role service_role;
select pg_temp.assert((select count(*) from research_claim_job('cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001',0))=1,'job not claimed');
select pg_temp.assert((select count(*) from research_claim_job('cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000002',0))=0,'duplicate delivery claimed');
select pg_temp.assert(research_reserve('cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001','model',30),'budget reservation failed');
select pg_temp.assert(not research_reserve('cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001','model',30),'exceeded run budget');
select research_checkpoint('bbbbbbbb-0000-4000-8000-000000000001',1,
 '{"assessments":[{"evidenceId":"eeeeeeee-0000-4000-8000-000000000001","mentionRef":"p1","candidateId":"aaaaaaaa-0000-4000-8000-000000000001","status":"possible","evidenceIds":["fixture-name"]}]}',
 array['aaaaaaaa-0000-4000-8000-000000000001'::uuid],'{"key":"first-step","kind":"assess","data":{}}',
 '{"id":"eeeeeeee-0000-4000-8000-000000000001","version":1,"hit":{"key":"archive:record"},"plan":{"record":{"persons":[{"ref":"p1","name":"Jan"}]}},"claims":[{"id":"fixture-name","ref":"p1","field":"name","original":"Jan","uncertainty":"high"}]}',
 'cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001','queued');
select pg_temp.assert((select count(*) from research_dependencies)=1,'evidence dependency not saved');
select pg_temp.assert((select count(*) from research_review_drafts)=1,'persistent draft missing');
select pg_temp.assert((select count(*) from research_claim_job('cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000002',0))=0,'old delivery advanced a new step');
select pg_temp.assert((select count(*) from research_claim_job('cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000002',1))=1,'next generation did not resume');
do $$begin
 begin perform research_checkpoint('bbbbbbbb-0000-4000-8000-000000000001',1,'{}','{}','{"key":"stale","kind":"test","data":{}}');raise exception 'stale checkpoint committed';exception when serialization_failure then null;end;
end$$;
update research_jobs set status='cancelled',lease_token=null where id='cccccccc-0000-4000-8000-000000000001';
select pg_temp.assert(not research_reserve('cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001','search',0),'cancelled job made another request');
-- Revoked leases cannot spend and a recovered lease can resume only its own generation.
update research_jobs set status='running',lease_token='dddddddd-0000-4000-8000-000000000001',lease_until=now()-interval '1 minute'
 where id='cccccccc-0000-4000-8000-000000000001';
select pg_temp.assert(not research_reserve('cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001','search',0),'expired worker spent budget');
select pg_temp.assert((select count(*) from research_claim_job('cccccccc-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000003',1))=1,'expired lease did not recover');
select research_cancel('bbbbbbbb-0000-4000-8000-000000000001');
select pg_temp.assert((select status='cancelled' from research_jobs where id='cccccccc-0000-4000-8000-000000000001'),'cancellation did not reach job');
insert into research_watches(id,investigation_id,created_by,next_run_at) values('ffffffff-0000-4000-8000-000000000002','bbbbbbbb-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111',now()-interval '1 minute');
insert into branch_discovery_settings(tree_id,enabled,enabled_by) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true,'11111111-1111-4111-8111-111111111111');
select pg_temp.assert(research_schedule_watch('ffffffff-0000-4000-8000-000000000002') is not null,'due watch not scheduled');
select pg_temp.assert(research_schedule_watch('ffffffff-0000-4000-8000-000000000002') is null,'watch scheduled twice');
select pg_temp.assert((select count(*) from research_jobs where watch_run)=1,'duplicate watch job');
-- Draft approval and its status transition are atomic; stale selections fail first.
select id as draft_id, plan as draft_plan from research_review_drafts where investigation_id='bbbbbbbb-0000-4000-8000-000000000001' limit 1 \gset
update research_review_drafts set selections='{"fixture":"current"}' where id=:'draft_id';
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select jsonb_set(:'payload'::jsonb,'{persons,0,expectedUpdatedAt}',to_jsonb((select updated_at from persons where id='aaaaaaaa-0000-4000-8000-000000000001')))
 || jsonb_build_object('draftId',:'draft_id','draftPlan',:'draft_plan'::jsonb,'draftSelections','{"fixture":"outdated"}'::jsonb) as draft_payload \gset
select set_config('records.test_draft_payload',:'draft_payload',true);
select set_config('records.test_draft_id',:'draft_id',true);
do $$begin begin perform records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',current_setting('records.test_draft_id'),current_setting('records.test_draft_payload')::jsonb);raise exception 'concurrent draft edit was ignored';exception when serialization_failure then null;end;end$$;
select records_commit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',:'draft_id',jsonb_set(:'draft_payload'::jsonb,'{draftSelections}','{"fixture":"current"}'::jsonb));
select pg_temp.assert((select status='approved' and result is not null from research_review_drafts where id=:'draft_id'),'approval projection was not transactional');
reset role;
rollback;
