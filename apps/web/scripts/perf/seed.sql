-- Synthetic, deterministic benchmark identities and genealogy. No real archive.
create function public.perf_fixture_uuid(value text) returns uuid language sql immutable as $$
 select (substr(md5(value),1,12)||'4'||substr(md5(value),14,3)||'8'||substr(md5(value),18,15))::uuid;
$$;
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
 select perf_fixture_uuid('place-'||i),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Synthetic place '||i from generate_series(1,30) i;
insert into persons(id,tree_id,source_id,name,first_name,surname,gender,birth_date,death_date,birth_place_id,alive,is_placeholder,hidden)
 select perf_fixture_uuid('person-'||i),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',i,
 'Synthetic Person '||i,'Synthetic','Family '||(i%100),case when i%2=0 then 'M'::gender else 'V'::gender end,
 (1700+i%250)::text,(1770+i%250)::text,perf_fixture_uuid('place-'||(1+i%30)),false,i%211=0,i%307=0
 from generate_series(1,13307) i;
insert into relations(tree_id,person1_id,person2_id,kind)
 select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',perf_fixture_uuid('person-'||i),perf_fixture_uuid('person-'||(i/2)),'parent_child'
 from generate_series(2,13307) i;
update trees set home_person_id=perf_fixture_uuid('person-13307') where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
insert into person_photos(tree_id,person_id,storage_path,mime_type,caption)
 select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',perf_fixture_uuid('person-'||i),
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/'||(perf_fixture_uuid('person-'||i))::text||'/fixture.jpg','image/jpeg','Synthetic photo '||i
 from generate_series(1,64) i;
analyze;
