-- Reproduce Supabase's extension placement, rather than installing uuid-ossp
-- into public as a bare PostgreSQL database does. No fixtures persist.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert(ok boolean,msg text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',msg; end if; end$$;
insert into auth.users(id,email) values('11111111-1111-4111-8111-111111111111','owner@example.test');
insert into trees(id,name,owner_id) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Hosted UUID regression','11111111-1111-4111-8111-111111111111');
insert into persons(id,tree_id,name) values('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Historical person');
insert into change_log(tree_id,actor_id,entity_type,person_id,person_name,action)
values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','person','aaaaaaaa-0000-4000-8000-000000000001','Historical person','update');
select id as change_id from change_log where tree_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and entity_type='person' limit 1 \gset
insert into collaboration_settings values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
alter extension "uuid-ossp" set schema extensions;
set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','open',jsonb_build_object('changeId',:'change_id')) as opened \gset
select pg_temp.assert((:'opened'::jsonb->>'id') is not null,'historical discussion did not open');
select pg_temp.assert((collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','open',jsonb_build_object('changeId',:'change_id'))->>'id')=(:'opened'::jsonb->>'id'),'opening twice created another discussion');
select pg_temp.assert(jsonb_array_length(collaboration_api('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discussion',jsonb_build_object('discussionId',:'opened'::jsonb->>'id'))->'changes')=1,'opened discussion is unreadable');
reset role;
select pg_temp.assert((select count(*) from collaboration_events)=0,'opening historical discussion notified members');
rollback;
