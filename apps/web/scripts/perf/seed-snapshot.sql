-- Synthetic expansion for scalar-snapshot SQL profiling only. The ordinary
-- browser fixture remains frozen so historical browser comparisons retain
-- their stated dataset. This mix includes partner/end-place lookups rather
-- than measuring only parent/child relations and thirty places.
insert into places(id,tree_id,name)
 select perf_fixture_uuid('place-'||i),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 'Synthetic place '||i from generate_series(31,1381) i;
insert into relations(tree_id,person1_id,person2_id,kind,marriage_place_id,is_ended,end_date,end_place_id)
 select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 least(perf_fixture_uuid('person-'||i),perf_fixture_uuid('person-'||(i+4600))),
 greatest(perf_fixture_uuid('person-'||i),perf_fixture_uuid('person-'||(i+4600))),
 'partner',perf_fixture_uuid('place-'||(1+i%1381)),true,'1900',
 perf_fixture_uuid('place-'||(1+i%1381)) from generate_series(1,4600) i;
insert into relations(tree_id,person1_id,person2_id,kind)
 select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',perf_fixture_uuid('person-'||i),
 perf_fixture_uuid('person-'||(i/2+1)),'parent_child' from generate_series(4000,8186) i;
update persons set death_place_id=birth_place_id;
analyze;
