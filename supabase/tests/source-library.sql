begin;
do $$ begin
 if not coalesce((select 'jit=off'=any(proconfig) from pg_proc where oid='get_tree_source_library(uuid,text,text,integer,uuid,integer)'::regprocedure),false) then raise exception 'Expected bounded source read to avoid per-request JIT compilation'; end if;
end $$;
insert into auth.users(id) values('77777777-1111-4111-8111-111111111111'),('88888888-1111-4111-8111-111111111111'),('99999999-1111-4111-8111-111111111111');
insert into trees(id,name,owner_id) values('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Library tree','77777777-1111-4111-8111-111111111111'),('bbbbbbbb-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Other library','99999999-1111-4111-8111-111111111111');
insert into memberships(tree_id,user_id,role) values('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','88888888-1111-4111-8111-111111111111','viewer');
insert into persons(id,tree_id,name,hidden) select ('aaaaaaaa-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa',case when i=2 then 'Hidden name' else 'Visible relative '||i end,i=2 from generate_series(1,14) i;
insert into sources(id,tree_id,title,citation,url) values
 ('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Shared original','Evidence','https://example.com/original.pdf'),
 ('bbbbbbbb-0000-4000-8000-000000000002','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Secret source','Private evidence',''),
 ('bbbbbbbb-0000-4000-8000-000000000003','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Unlinked archive','Archive','https://example.com/archive'),
 ('bbbbbbbb-0000-4000-8000-000000000004','bbbbbbbb-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Other tree source','Other',''),
 ('bbbbbbbb-0000-4000-8000-000000000005','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Old reference','Bibliography','javascript:alert(1)');
insert into person_sources(person_id,source_id,note) select id,'bbbbbbbb-0000-4000-8000-000000000001','Page 8' from persons where tree_id='aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa';
insert into person_sources values('aaaaaaaa-0000-4000-8000-000000000002','bbbbbbbb-0000-4000-8000-000000000002','Hidden citation');
insert into persons(id,tree_id,name) values('cccccccc-0000-4000-8000-000000000001','bbbbbbbb-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Foreign relative');
insert into person_sources values('cccccccc-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000003','Foreign citation');
insert into record_scans(tree_id,uploaded_by,storage_path,mime_type,source_id,applied_at) values('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','77777777-1111-4111-8111-111111111111','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa/original.pdf','application/pdf','bbbbbbbb-0000-4000-8000-000000000001',now());
set local role authenticated;
set local request.jwt.claim.sub='88888888-1111-4111-8111-111111111111';
do $$ declare r jsonb; begin
 perform set_config('jit','on',true);
 r:=get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa');
 if current_setting('jit')<>'on' then raise exception 'Source function changed the caller JIT setting'; end if;
 if (r->>'total')::int<>3 or jsonb_array_length(r->'items')<>3 then raise exception 'Sources duplicated or hidden source visible: %',r; end if;
 if r::text like '%Hidden name%' or r::text like '%Secret source%' or r::text like '%Other tree source%' then raise exception 'Hidden or cross-tree details leaked'; end if;
 r:=get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','','documents',1,'bbbbbbbb-0000-4000-8000-000000000001',2);
 if (r#>>'{items,0,peopleCount}')::int<>13 or jsonb_array_length(r#>'{items,0,people}')<>1 then raise exception 'Linked relatives pagination failed'; end if;
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Hidden name')->>'total')::int<>0 then raise exception 'Search exposed hidden person'; end if;
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Visible relative 1')->>'total')::int<>1 then raise exception 'Person search failed'; end if;
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Foreign relative')->>'total')::int<>0 then raise exception 'Person search crossed tree boundary'; end if;
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','%')->>'total')::int<>0 then raise exception 'Person search treated literal punctuation as a wildcard'; end if;
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','','links')->>'total')::int<>1 then raise exception 'Link filter failed'; end if;
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','','references')->>'total')::int<>1 then raise exception 'Reference filter failed'; end if;
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','','all',1,'bbbbbbbb-0000-4000-8000-000000000002')->>'total')::int<>0 then raise exception 'Hidden source detail disclosed'; end if;
 begin
 perform get_tree_source_library('bbbbbbbb-bbbb-4bbb-8bbb-aaaaaaaaaaaa');
 raise exception 'Cross-tree request accepted';
 exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub='77777777-1111-4111-8111-111111111111';
do $$ begin
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa')->>'total')::int<>4 then raise exception 'Owner cannot read hidden source'; end if;
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Hidden name')->>'total')::int<>2 then raise exception 'Owner cannot search hidden relative'; end if;
 if (get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Foreign relative')->>'total')::int<>0 then raise exception 'Owner person search crossed tree boundary'; end if;
end $$;
reset role;
insert into auth.mfa_factors(id,user_id,status) values('77777777-0000-4000-8000-000000000001','77777777-1111-4111-8111-111111111111','verified');
set local role authenticated;
do $$ begin
 begin perform get_tree_source_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa');raise exception 'Source library bypassed MFA';
 exception when insufficient_privilege then null;end;
end $$;
rollback;
