begin;
insert into auth.users(id) values('90909090-1111-4111-8111-111111111111'),('90909090-2222-4222-8222-222222222222'),('90909090-3333-4333-8333-333333333333'),('90909090-4444-4444-8444-444444444444');
insert into trees(id,name,owner_id) values('90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Profile fixture','90909090-1111-4111-8111-111111111111');
insert into memberships(tree_id,user_id,role) values
('90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa','90909090-2222-4222-8222-222222222222','editor'),
('90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa','90909090-3333-4333-8333-333333333333','viewer');
insert into persons(id,tree_id,name,hidden,is_placeholder) select md5('profile-'||n)::uuid,'90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Profile '||n,n=3,n=4 from generate_series(1,100) n;
insert into relations(tree_id,person1_id,person2_id,kind) values
('90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa',md5('profile-1')::uuid,md5('profile-2')::uuid,'parent_child'),
('90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa',least(md5('profile-1')::uuid,md5('profile-3')::uuid),greatest(md5('profile-1')::uuid,md5('profile-3')::uuid),'partner'),
('90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa',md5('profile-4')::uuid,md5('profile-1')::uuid,'parent_child');
set local role authenticated;
do $$declare uid uuid; include_hidden boolean; full_data jsonb; compact jsonb; wanted_people jsonb; wanted_edges jsonb; target text:=md5('profile-1')::uuid::text; begin
 foreach uid in array array['90909090-1111-4111-8111-111111111111','90909090-2222-4222-8222-222222222222','90909090-3333-4333-8333-333333333333']::uuid[] loop
 perform set_config('request.jwt.claim.sub',uid::text,true);
 foreach include_hidden in array array[false,true] loop
 full_data:=get_tree_payload_slim('90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa',include_hidden)::jsonb;
 compact:=get_person_page_payload('90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa',target::uuid,include_hidden)::jsonb;
 select jsonb_agg(value order by value->>'id') into wanted_people from jsonb_array_elements(full_data->'persons') where value->>'id' in (select md5('profile-'||n)::uuid::text from generate_series(1,4) n);
 if (select jsonb_agg(value order by value->>'id') from jsonb_array_elements(compact->'persons')) is distinct from wanted_people then raise exception 'Profile person projection/visibility mismatch';end if;
 select jsonb_agg(value order by value::text) into wanted_edges from jsonb_array_elements(full_data->'relations') where value->>0=target or value->>1=target;
 if (select jsonb_agg(value order by value::text) from jsonb_array_elements(compact->'relations')) is distinct from wanted_edges then raise exception 'Profile relationship projection mismatch';end if;
 if jsonb_array_length(compact->'persons')>4 then raise exception 'Unbounded profile';end if;
 end loop;
 end loop;
 perform set_config('request.jwt.claim.sub','90909090-4444-4444-8444-444444444444',true);
 compact:=get_person_page_payload('90909090-aaaa-4aaa-8aaa-aaaaaaaaaaaa',target::uuid,true)::jsonb;
 if jsonb_array_length(compact->'persons')<>0 or jsonb_array_length(compact->'relations')<>0 then raise exception 'Nonmember profile data leak';end if;
end$$;
reset role;
rollback;
