-- Synthetic, deterministic benchmark identities and genealogy. No real archive.
insert into auth.users(id,email,raw_user_meta_data) values
 ('11111111-1111-4111-8111-111111111111','owner@perf.invalid','{"display_name":"Performance Owner"}'),
 ('22222222-2222-4222-8222-222222222222','editor@perf.invalid','{"display_name":"Performance Editor"}'),
 ('33333333-3333-4333-8333-333333333333','viewer@perf.invalid','{"display_name":"Performance Viewer"}');
insert into trees(id,name,owner_id) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Synthetic 13,307-person benchmark','11111111-1111-4111-8111-111111111111');
insert into memberships(tree_id,user_id,role) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','22222222-2222-4222-8222-222222222222','editor'),
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','33333333-3333-4333-8333-333333333333','viewer');
insert into places(id,tree_id,name)
 select md5('place-'||i)::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Synthetic place '||i from generate_series(1,30) i;
insert into persons(id,tree_id,source_id,name,first_name,surname,gender,birth_date,death_date,birth_place_id,alive,is_placeholder,hidden)
 select md5('person-'||i)::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',i,
 'Synthetic Person '||i,'Synthetic','Family '||(i%100),case when i%2=0 then 'M'::gender else 'V'::gender end,
 (1700+i%250)::text,(1770+i%250)::text,md5('place-'||(1+i%30))::uuid,false,i%211=0,i%307=0
 from generate_series(1,13307) i;
insert into relations(tree_id,person1_id,person2_id,kind)
 select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',md5('person-'||i)::uuid,md5('person-'||(i/2))::uuid,'parent_child'
 from generate_series(2,13307) i;
update trees set home_person_id=md5('person-13307')::uuid where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
analyze;
