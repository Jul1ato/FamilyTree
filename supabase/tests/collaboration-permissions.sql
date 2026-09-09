\set ON_ERROR_STOP on
begin;
create function pg_temp.assert(ok boolean,msg text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',msg; end if; end$$;
insert into auth.users(id,email) values
 ('11111111-1111-4111-8111-111111111111','owner@example.test'),
 ('22222222-2222-4222-8222-222222222222','editor@example.test'),
 ('33333333-3333-4333-8333-333333333333','viewer@example.test');
insert into trees(id,name,owner_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Enabled','11111111-1111-4111-8111-111111111111'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab','Other tree','11111111-1111-4111-8111-111111111111');
insert into memberships(tree_id,user_id,role) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222','editor'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333','viewer');
insert into persons(id,tree_id,name) values
 ('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Public'),
 ('aaaaaaaa-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Will become hidden'),
 ('aaaaaaaa-0000-4000-8000-000000000003','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab','Other tree');
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
update persons set name='Historical name' where id='aaaaaaaa-0000-4000-8000-000000000001';
reset role;
select id as historical from change_log where person_id='aaaaaaaa-0000-4000-8000-000000000001' order by created_at desc limit 1 \gset
insert into collaboration_settings values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
set role authenticated;
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','open',jsonb_build_object('changeId',:'historical')) as opened \gset
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','explain',jsonb_build_object('discussionId',(:'opened'::jsonb->>'id'),'requestId','cccccccc-0000-4000-8000-000000000001','body','Explanation added later'));
select collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-0000-4000-8000-000000000001','relation.insert','{"person1_id":"aaaaaaaa-0000-4000-8000-000000000001","person2_id":"aaaaaaaa-0000-4000-8000-000000000002","kind":"partner"}','{"body":"Marriage record"}');
-- New relatives are created and linked in the same transaction, with one explanation.
select collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-0000-4000-8000-000000000004','person.createLinked','{"anchorId":"aaaaaaaa-0000-4000-8000-000000000001","role":"child","person":{"name":"New relative","first_name":"New","middle_name":"","surname":"relative","gender":"M"}}','{"body":"Birth certificate"}') as created_relative \gset
select pg_temp.assert(jsonb_array_length(collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000004"}')->'changes')=2,'new relative and link not captured together');
select collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-0000-4000-8000-000000000005','event.insert','{"personId":"aaaaaaaa-0000-4000-8000-000000000001","patch":{"kind":"burial","event_date_raw":"2020-01-01","event_date_end_raw":null,"place_id":null,"place_text":"","profession":"","residence":"","area":"","house_number":"","specification":"","age_at_event":null,"is_primary":false,"info":""}}','{"body":"Burial register"}') as burial \gset
select pg_temp.assert((collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000005"}')->'posts'->0->>'body')='Burial register','burial explanation missing');
-- Relation wrapper rejects a valid foreign-tree person even for an owner of both trees.
do $$begin
 begin perform collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','eeeeeeee-0000-4000-8000-000000000001','relation.insert','{"person1_id":"aaaaaaaa-0000-4000-8000-000000000001","person2_id":"aaaaaaaa-0000-4000-8000-000000000003","kind":"partner"}');raise exception 'cross-tree relation accepted';exception when insufficient_privilege then null;end;
 begin perform collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-0000-4000-8000-000000000001','person.delete','{"id":"aaaaaaaa-0000-4000-8000-000000000001"}');raise exception 'idempotency key reuse accepted';exception when invalid_parameter_value then null;end;
 begin perform collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','eeeeeeee-0000-4000-8000-000000000002','person.update','{"id":"aaaaaaaa-0000-4000-8000-000000000001","patch":{"tree_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab"}}');raise exception 'arbitrary column accepted';exception when invalid_parameter_value then null;end;
end$$;
-- Follow begins now: it must not backfill old notifications.
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','follow','{"personId":"aaaaaaaa-0000-4000-8000-000000000001","following":true}');
reset role;
select collaboration_deliver(1000);
select pg_temp.assert(not exists(select 1 from collaboration_notifications where user_id='33333333-3333-4333-8333-333333333333'),'following backfilled history');
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','post','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001","requestId":"cccccccc-0000-4000-8000-000000000002","body":"Question"}');
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','subscribe','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001","muted":true}');
reset role;
select collaboration_deliver(1000);
select pg_temp.assert(not exists(select 1 from collaboration_notifications where user_id='33333333-3333-4333-8333-333333333333'),'muted update delivered');
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','post','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001","requestId":"cccccccc-0000-4000-8000-000000000003","body":"Direct question","mentions":["33333333-3333-4333-8333-333333333333"]}');
reset role;
select collaboration_deliver(1000);
select pg_temp.assert((select count(*) from collaboration_notifications where user_id='33333333-3333-4333-8333-333333333333')=1,'mention should override mute');
select pg_temp.assert((select updates from collaboration_digest('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',now()-interval '1 day',clock_timestamp()+interval '1 hour') where user_id='33333333-3333-4333-8333-333333333333')=1,'discussion-only digest lost update');
-- Both relationship endpoints are checked dynamically.
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
update persons set hidden=true where id='aaaaaaaa-0000-4000-8000-000000000002';
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
do $$begin
 begin perform collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001"}');raise exception 'hidden endpoint exposed';exception when insufficient_privilege then null;end;
end$$;
select pg_temp.assert((collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','inbox')->>'unread')::int=0,'hidden endpoint count leaked');
-- Invalid source URL rolls back the post and notification event.
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$begin
 begin perform collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','post','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001","requestId":"eeeeeeee-0000-4000-8000-000000000003","body":"Unsafe source","sourceUrl":"javascript:alert(1)"}');raise exception 'unsafe source accepted';exception when invalid_parameter_value then null;end;
end$$;
reset role;
select pg_temp.assert(not exists(select 1 from collaboration_operations where id::text like 'eeeeeeee%'),'failed operation was committed');
-- Medical discussions require the owner's MFA session and never enter a digest.
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
insert into medical_conditions(tree_id,person_id,category,condition_name) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001','other','Test');
reset role;
select cc.discussion_id as medical from collaboration_changes cc join change_log cl on cl.id=cc.change_id where cl.entity_type='medical_condition' order by cl.created_at desc limit 1 \gset
set role authenticated;
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion',jsonb_build_object('discussionId',:'medical'));
reset role;
insert into auth.mfa_factors(id,user_id,status) values('ffffffff-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','verified');
set role authenticated;
do $$begin
 begin perform collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','inbox');raise exception 'MFA bypass';exception when insufficient_privilege then null;end;
end$$;
set request.jwt.claims='{"aal":"aal2"}';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion',jsonb_build_object('discussionId',:'medical'));
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
-- Editors cannot see medical discussions, even with an AAL2 session.
select pg_temp.assert(collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','summaries',jsonb_build_object('changeIds',jsonb_build_array(:'medical')))='[]'::jsonb,'medical summary leaked');
reset role;
-- Pagination orders tied timestamps by UUID, without duplication.
insert into collaboration_posts(id,discussion_id,author_id,author_name,kind,body,created_at)
 select ('12345678-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,:'medical','11111111-1111-4111-8111-111111111111','Owner','reply','Reply '||i,'2026-01-01T00:00:00Z'::timestamptz from generate_series(1,105)i;
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion',jsonb_build_object('discussionId',:'medical')) as page1 \gset
select pg_temp.assert(jsonb_array_length(:'page1'::jsonb->'posts')=50,'page one size');
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion',jsonb_build_object('discussionId',:'medical','beforeTime',:'page1'::jsonb->'posts'->49->>'created_at','beforeId',:'page1'::jsonb->'posts'->49->>'id')) as page2 \gset
select pg_temp.assert(jsonb_array_length(:'page2'::jsonb->'posts')=50,'page two size');
select pg_temp.assert((:'page2'::jsonb->'posts'->0->>'body')='Reply 51','cursor repeated/skipped posts');
-- A person deletion keeps cascaded medical logs separate: ordinary builders
-- can understand the deletion without seeing restricted medical discussions.
select collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-0000-4000-8000-000000000009','person.delete','{"id":"aaaaaaaa-0000-4000-8000-000000000001"}','{"body":"Duplicate profile"}');
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select pg_temp.assert(jsonb_array_length(collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000009"}')->'changes')=1,'cascaded medical log absorbed into public discussion');
reset role;
set role anon;
do $$begin
 begin perform collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','enabled');raise exception 'anonymous rpc execution';exception when insufficient_privilege then null;end;
 begin perform collaboration_deliver();raise exception 'anonymous delivery';exception when insufficient_privilege then null;end;
end$$;
reset role;
rollback;
