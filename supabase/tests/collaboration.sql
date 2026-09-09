-- Scratch database only. Every fixture is rolled back.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert(ok boolean,msg text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',msg; end if; end$$;
insert into auth.users(id,email) values
 ('11111111-1111-4111-8111-111111111111','owner@example.test'),
 ('22222222-2222-4222-8222-222222222222','editor@example.test'),
 ('33333333-3333-4333-8333-333333333333','viewer@example.test'),
 ('44444444-4444-4444-8444-444444444444','outside@example.test');
insert into trees(id,name,owner_id) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Collaboration fixture','11111111-1111-4111-8111-111111111111');
insert into memberships(tree_id,user_id,role) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222','editor'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333','viewer');
insert into collaboration_settings values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
insert into persons(id,tree_id,name) values
 ('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','First person'),
 ('aaaaaaaa-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Second person');
set role authenticated;
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','follow','{"personId":"aaaaaaaa-0000-4000-8000-000000000001","following":true}');
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-0000-4000-8000-000000000001','person.update',
 jsonb_build_object('id','aaaaaaaa-0000-4000-8000-000000000001','expectedUpdatedAt',(select updated_at from persons where id='aaaaaaaa-0000-4000-8000-000000000001'),'patch','{"name":"Corrected person"}'::jsonb),'{"body":"Birth record confirms the spelling","sourceUrl":"https://example.test/record"}');
select pg_temp.assert((collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001"}')->'posts'->0->>'body')='Birth record confirms the spelling','explanation missing');
-- Retry the exact request, even though the person's version has advanced.
reset role;
select input as op_input from collaboration_operations where id='bbbbbbbb-0000-4000-8000-000000000001' \gset
select result as op_result from collaboration_operations where id='bbbbbbbb-0000-4000-8000-000000000001' \gset
set role authenticated;
-- A viewer can join a discussion and mention the editor, but cannot edit tree data.
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','post','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001","requestId":"cccccccc-0000-4000-8000-000000000001","body":"Thanks, does this record include the parents?","mentions":["22222222-2222-4222-8222-222222222222"]}');
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','post','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001","requestId":"cccccccc-0000-4000-8000-000000000001","body":"Thanks, does this record include the parents?","mentions":["22222222-2222-4222-8222-222222222222"]}');
select pg_temp.assert(jsonb_array_length(collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001"}')->'posts')=2,'duplicate reply');
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','editPost','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001","postId":"cccccccc-0000-4000-8000-000000000001","requestId":"cccccccc-0000-4000-8000-000000000002","body":"Does it list both parents?"}');
select pg_temp.assert((collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001"}')->'posts'->1->>'edited_at') is not null,'edit marker missing');
do $$begin
 begin perform collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','eeeeeeee-0000-4000-8000-000000000001','person.delete','{"id":"aaaaaaaa-0000-4000-8000-000000000001"}');raise exception 'viewer could delete';exception when insufficient_privilege then null;end;
 begin perform collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','explain','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001","requestId":"eeeeeeee-0000-4000-8000-000000000002","body":"Forged reason"}');raise exception 'viewer forged explanation';exception when insufficient_privilege then null;end;
end$$;
reset role;
select collaboration_deliver(1000);
select collaboration_deliver(1000);
select pg_temp.assert((select count(*) from collaboration_notifications where event_id='cccccccc-0000-4000-8000-000000000001' and user_id='22222222-2222-4222-8222-222222222222')=1,'duplicate or missing mention notification');
select pg_temp.assert(not exists(select 1 from collaboration_notifications where event_id='cccccccc-0000-4000-8000-000000000001' and user_id='33333333-3333-4333-8333-333333333333'),'self notification');
-- New deletion explanations survive the underlying person; retry is a no-op.
set role authenticated;
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-0000-4000-8000-000000000002','person.delete','{"id":"aaaaaaaa-0000-4000-8000-000000000001"}','{"body":"Duplicate person"}');
select collaboration_mutate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-0000-4000-8000-000000000002','person.delete','{"id":"aaaaaaaa-0000-4000-8000-000000000001"}','{"body":"Duplicate person"}');
select pg_temp.assert((collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000002"}')->'changes'->0->>'personName')='Corrected person','deleted name lost');
reset role;
select pg_temp.assert((select count(*) from collaboration_posts where discussion_id='bbbbbbbb-0000-4000-8000-000000000002')=1,'duplicate deletion explanation');
select jsonb_agg(change_id) as group_ids from collaboration_changes where discussion_id in ('bbbbbbbb-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000002') \gset
set role authenticated;
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','group',jsonb_build_object('changeIds',:'group_ids'::jsonb,'requestId','dddddddd-0000-4000-8000-000000000001','body','Reviewed this duplicate together'));
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','group',jsonb_build_object('changeIds',:'group_ids'::jsonb,'requestId','dddddddd-0000-4000-8000-000000000001','body','Reviewed this duplicate together'));
select pg_temp.assert(jsonb_array_length(collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"bbbbbbbb-0000-4000-8000-000000000001"}')->'posts')=4,'group lost posts or old link');
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','resolve','{"discussionId":"dddddddd-0000-4000-8000-000000000001","requestId":"dddddddd-0000-4000-8000-000000000002","resolved":true}');
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','post','{"discussionId":"dddddddd-0000-4000-8000-000000000001","requestId":"cccccccc-0000-4000-8000-000000000003","body":"One more question"}');
select pg_temp.assert((collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"dddddddd-0000-4000-8000-000000000001"}')->>'resolved')='false','reply did not reopen');
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','removePost','{"discussionId":"dddddddd-0000-4000-8000-000000000001","postId":"cccccccc-0000-4000-8000-000000000003","requestId":"cccccccc-0000-4000-8000-000000000004"}');
-- Existing discussions become inaccessible if a constituent is hidden.
reset role;
update change_log set person_hidden=true where id in (select change_id from collaboration_changes where discussion_id='dddddddd-0000-4000-8000-000000000001');
set role authenticated;
do $$begin
 begin perform collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion','{"discussionId":"dddddddd-0000-4000-8000-000000000001"}');raise exception 'hidden group exposed';exception when insufficient_privilege then null;end;
end$$;
select pg_temp.assert((collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','inbox')->>'unread')::integer=0,'hidden notifications counted');
set request.jwt.claim.sub='44444444-4444-4444-8444-444444444444';
do $$begin
 begin perform collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','members');raise exception 'outsider listed members';exception when insufficient_privilege then null;end;
 begin perform * from collaboration_posts;raise exception 'direct table access';exception when insufficient_privilege then null;end;
end$$;
reset role;
delete from memberships where tree_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and user_id='33333333-3333-4333-8333-333333333333';
set role authenticated;
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
do $$begin
 begin perform collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','inbox');raise exception 'revoked member accessed inbox';exception when insufficient_privilege then null;end;
end$$;
reset role;
rollback;
