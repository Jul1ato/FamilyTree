-- Scratch database only. Check real RLS, hidden endpoints, and connector facts.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222'),
 ('33333333-3333-4333-8333-333333333333');
insert into trees(id,name,owner_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Print test','11111111-1111-4111-8111-111111111111');
insert into memberships(tree_id,user_id,role) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222','viewer');
insert into persons(id,tree_id,name,gender,birth_date_raw,hidden) values
 ('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','One','M','1900',false),
 ('aaaaaaaa-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Two','V','1901',false),
 ('aaaaaaaa-0000-4000-8000-000000000003','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Hidden','X',null,true);
insert into relations(tree_id,person1_id,person2_id,kind,marriage_date_raw,is_ended,end_date_raw,relationship_type) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000002','partner','1920',true,'1930','married'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000003','aaaaaaaa-0000-4000-8000-000000000001','parent_child',null,false,null,null);
set local role authenticated;
set local request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
do $$ declare p jsonb; begin
 p := get_tree_print_payload('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::jsonb;
 if jsonb_array_length(p->'persons') <> 2 or jsonb_array_length(p->'relations') <> 1 then raise exception 'owner export includes hidden person/edge'; end if;
 if p->'relations'->0->>3 <> '1920' or p->'relations'->0->>5 <> '1930' or p->'relations'->0->>7 <> 'married' then raise exception 'lost connector facts: %', p->'relations'; end if;
 if p->'persons'->0 ? 'avatar_path' then raise exception 'viewer-only data leaked into print projection'; end if;
end $$;
set local request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
do $$ begin
 if json_array_length(get_tree_print_payload('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')->'persons') <> 2 then raise exception 'viewer cannot read print data'; end if;
end $$;
set local request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
do $$ declare p json; begin
 p := get_tree_print_payload('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
 if json_array_length(p->'persons') <> 0 or json_array_length(p->'relations') <> 0 then raise exception 'outsider can read print data'; end if;
end $$;
reset role;
set local role anon;
do $$ begin
 begin
 perform get_tree_print_payload('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
 raise exception 'anonymous execution allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
rollback;
