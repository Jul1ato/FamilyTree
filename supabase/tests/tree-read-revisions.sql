begin;
insert into auth.users(id) values('10101010-1010-4010-8010-101010101010'),('20202020-2020-4020-8020-202020202020');
insert into trees(id,name,owner_id) values
 ('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Revision A','10101010-1010-4010-8010-101010101010'),
 ('20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Revision B','10101010-1010-4010-8010-101010101010');
create temporary table revision_before as select * from tree_read_revisions;
insert into persons(id,tree_id,name) select md5('revision-person-'||n)::uuid,'10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Fixture' from generate_series(1,500) n;
do $$begin
 if (select r.graph_revision-b.graph_revision from tree_read_revisions r join revision_before b using(tree_id) where tree_id='10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>1 then raise exception 'Bulk statement must increment once';end if;
end$$;
update persons set tree_id='20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa' where id=md5('revision-person-1')::uuid;
do $$begin
 if (select r.graph_revision-b.graph_revision from tree_read_revisions r join revision_before b using(tree_id) where tree_id='10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>2
 or (select r.graph_revision-b.graph_revision from tree_read_revisions r join revision_before b using(tree_id) where tree_id='20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>1 then raise exception 'Move must invalidate both trees';end if;
end$$;
truncate revision_before;insert into revision_before select * from tree_read_revisions;
savepoint rolled_back_edit;
update persons set name='Rolled back' where id=md5('revision-person-2')::uuid;
rollback to rolled_back_edit;
do $$begin
 if exists(select * from tree_read_revisions except select * from revision_before) then raise exception 'Rollback changed revision';end if;
end$$;
-- Places can be referenced by people in a different tree.
insert into places(id,tree_id,name) values('30303030-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Cross-tree place');
update persons set birth_place_id='30303030-aaaa-4aaa-8aaa-aaaaaaaaaaaa' where id=md5('revision-person-1')::uuid;
truncate revision_before;insert into revision_before select * from tree_read_revisions;
update places set name='Renamed' where id='30303030-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
do $$begin
 if exists(select 1 from tree_read_revisions r join revision_before b using(tree_id) where tree_id in ('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa','20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa') and r.graph_revision<>b.graph_revision+1) then raise exception 'Cross-tree place dependency missed';end if;
end$$;
truncate revision_before;insert into revision_before select * from tree_read_revisions;
update persons set hidden=true where id=md5('revision-person-2')::uuid;
insert into life_events(tree_id,person_id,kind,event_date) values('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',md5('revision-person-2')::uuid,'divorce','1990');
do $$begin
 if exists(select 1 from tree_read_revisions r join revision_before b using(tree_id) where tree_id='10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and (r.access_revision<>b.access_revision+1 or r.insights_revision<>b.insights_revision+2)) then raise exception 'Visibility or event dependency missed';end if;
end$$;
insert into memberships(tree_id,user_id,role) values('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa','20202020-2020-4020-8020-202020202020','viewer');
set local role authenticated;
set local request.jwt.claim.sub='20202020-2020-4020-8020-202020202020';
do $$declare v text;s json;begin
 v:=get_tree_version('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
 if v not like 'v2:%' then raise exception 'Unnamespaced version';end if;
 s:=get_tree_payload_snapshot('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
 if s->>'version'<>v or (s->'payload')::jsonb<>get_tree_payload_slim('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false)::jsonb then raise exception 'Atomic payload mismatch';end if;
 begin perform get_tree_version('20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa');raise exception 'Outsider got revision';exception when sqlstate 'PT403' then null;end;
 begin update tree_read_revisions set graph_revision=999;raise exception 'Client modified counters';exception when insufficient_privilege then null;end;
 if (select count(*) from tree_read_revisions)<>1 then raise exception 'Revision RLS leak';end if;
end$$;
reset role;
delete from memberships where tree_id='10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and user_id='20202020-2020-4020-8020-202020202020';
set local role authenticated;
do $$begin
 begin perform get_tree_payload_snapshot('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);raise exception 'Revoked member got snapshot';exception when sqlstate 'PT403' then null;end;
end$$;
reset role;
-- Exercise every statement-trigger dependency, including relation/event place
-- references across tree boundaries and deletes rather than only edits.
create function pg_temp.assert_revision(command text, target uuid, g int, i int, a int) returns void language plpgsql as $$
declare before tree_read_revisions; after tree_read_revisions;
begin
 select * into before from tree_read_revisions where tree_id=target;
 execute command;
 select * into after from tree_read_revisions where tree_id=target;
 if (after.graph_revision-before.graph_revision,after.insights_revision-before.insights_revision,after.access_revision-before.access_revision) is distinct from (g::bigint,i::bigint,a::bigint) then raise exception 'Revision dependency failed: %',command;end if;
end$$;
select pg_temp.assert_revision($q$insert into relations(id,tree_id,person1_id,person2_id,kind,marriage_place_id) values('40404040-aaaa-4aaa-8aaa-aaaaaaaaaaaa','20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa',md5('revision-person-1')::uuid,md5('revision-person-3')::uuid,'partner','30303030-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,1,0);
select pg_temp.assert_revision($q$update places set name='Relation place changed' where id='30303030-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$,'20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,1,0);
select pg_temp.assert_revision($q$update persons set hidden=true where id=md5('revision-person-3')::uuid$q$,'20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,1,1);
select pg_temp.assert_revision($q$update relations set marriage_date='1980' where id='40404040-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$,'20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,1,0);
select pg_temp.assert_revision($q$delete from relations where id='40404040-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$,'20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,1,0);
select pg_temp.assert_revision($q$update life_events set event_date='1991' where person_id=md5('revision-person-2')::uuid$q$,'10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,1,0);
select pg_temp.assert_revision($q$delete from life_events where person_id=md5('revision-person-2')::uuid$q$,'10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,1,0);
select pg_temp.assert_revision($q$insert into memberships(tree_id,user_id,role) values('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa','20202020-2020-4020-8020-202020202020','viewer')$q$,'10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,0,1);
select pg_temp.assert_revision($q$update memberships set role='editor' where tree_id='10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and user_id='20202020-2020-4020-8020-202020202020'$q$,'10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,0,1);
select pg_temp.assert_revision($q$delete from memberships where tree_id='10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and user_id='20202020-2020-4020-8020-202020202020'$q$,'10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,0,1);
select pg_temp.assert_revision($q$delete from persons where id=md5('revision-person-4')::uuid$q$,'10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,1,0);
delete from tree_read_revisions where tree_id='10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
set local request.jwt.claim.sub='10101010-1010-4010-8010-101010101010';
do $$begin
 begin perform get_tree_version('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa');raise exception 'Missing revision accepted';exception when sqlstate 'PT503' then null;end;
end$$;
delete from trees where id in ('10101010-aaaa-4aaa-8aaa-aaaaaaaaaaaa','20202020-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
rollback;
