-- Run against a scratch database with migrations applied; rolls back all fixtures.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222'),
 ('33333333-3333-4333-8333-333333333333');
insert into trees(id, name, owner_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '__presence_test__', '11111111-1111-4111-8111-111111111111');
insert into memberships(tree_id, user_id, role) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'viewer');

set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select touch_member_presence();
select touch_member_presence();
do $$ begin
 if (select count(*) from list_tree_member_presence('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')) <> 2 then raise exception 'missing members'; end if;
 if (select count(*) from list_tree_member_presence('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') where last_seen_at is not null) <> 1 then raise exception 'wrong heartbeat identity'; end if;
 begin
  update member_presence set last_seen_at=now()+interval '1 year';
  raise exception 'forged timestamp accepted';
 exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
do $$ begin
 begin
  perform * from list_tree_member_presence('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  raise exception 'outsider can read presence';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
delete from memberships where user_id='22222222-2222-4222-8222-222222222222';
set role authenticated;
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
do $$ begin
 begin
  perform * from list_tree_member_presence('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  raise exception 'revoked member can read presence';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
set role anon;
do $$ begin
 begin
  perform touch_member_presence();
  raise exception 'anonymous heartbeat accepted';
 exception when insufficient_privilege then null; end;
end $$;

reset role;
rollback;
