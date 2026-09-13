begin;
create function pg_temp.assert(ok boolean,message text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',message;end if;end$$;
insert into auth.users(id) values('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');
insert into trees(id,name,owner_id) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Branch fixture','11111111-1111-4111-8111-111111111111');
insert into persons(id,tree_id,name,alive) values('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Jan',false);
-- Existing proposals must keep exactly the same revision hash, including JSON
-- escaping, nulls, ordering and empty trees, after the memory optimization.
select pg_temp.assert(branch_tree_revision(t.id)=md5(jsonb_build_array(
 (select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]') from persons p where p.tree_id=t.id),
 (select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]') from relations r where r.tree_id=t.id)
)::text),'branch revision hash changed') from trees t;
select pg_temp.assert(branch_tree_revision('00000000-0000-4000-8000-000000000000')=md5('[[], []]'),'empty branch revision changed');
insert into research_investigations(id,tree_id,created_by,person_id,title,context_ids) values('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','aaaaaaaa-0000-4000-8000-000000000001','Family branch',array['aaaaaaaa-0000-4000-8000-000000000001'::uuid]);
insert into research_evidence(id,investigation_id,source_key,data) values
 ('eeeeeeee-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','record1','{}'),
 ('eeeeeeee-0000-4000-8000-000000000002','bbbbbbbb-0000-4000-8000-000000000001','record2','{}');
select pg_temp.assert(not has_function_privilege('anon','branch_commit(uuid,integer)','execute'),'anon can approve');
select pg_temp.assert(not has_function_privilege('authenticated','branch_save(uuid,uuid,integer,text,text,jsonb,jsonb,jsonb)','execute'),'browser can invent proposal');
select pg_temp.assert(not has_function_privilege('authenticated','branch_undo_conflicts(uuid)','execute'),'private journal oracle exposed');
select pg_temp.assert(not has_function_privilege('service_role','research_reserve_base(uuid,uuid,text,integer)','execute'),'automatic spending bypass exposed');
select jsonb_build_array(
 jsonb_build_object('evidenceId','eeeeeeee-0000-4000-8000-000000000001','version',1,'input',jsonb_build_object(
  'persons',jsonb_build_array(jsonb_build_object('ref','anchor','kind','match','id','aaaaaaaa-0000-4000-8000-000000000001','expectedUpdatedAt',(select updated_at from persons limit 1),'fields',jsonb_build_object('surname','Example')),
    jsonb_build_object('ref','parent','kind','create','fields',jsonb_build_object('name','Maria','alive',false))),
  'relations','[{"kind":"parent_child","person1Ref":"anchor","person2Ref":"parent"}]'::jsonb,'source',jsonb_build_object('title','Birth register')),
  'relationClaims','[{"kind":"parent_child","person1Ref":"anchor","person2Ref":"parent","claimIds":["birth:parent"]}]'::jsonb),
 jsonb_build_object('evidenceId','eeeeeeee-0000-4000-8000-000000000002','version',1,'input',jsonb_build_object(
  'persons','[{"ref":"parent","kind":"create","fields":{"name":"Maria","alive":false,"birthDateRaw":"1840"}},{"ref":"grandparent","kind":"create","fields":{"name":"Pieter","alive":false}}]'::jsonb,
  'relations','[{"kind":"parent_child","person1Ref":"parent","person2Ref":"grandparent"}]'::jsonb,'source',jsonb_build_object('title','Marriage register')),
  'relationClaims','[{"kind":"parent_child","person1Ref":"parent","person2Ref":"grandparent","claimIds":["marriage:parent"]}]'::jsonb)
) as operations \gset
set role service_role;
select branch_save('dddddddd-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001',0,branch_tree_revision('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),branch_evidence_revision('bbbbbbbb-0000-4000-8000-000000000001'),'{}','{}',:'operations');
set role authenticated;
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
select pg_temp.assert((select count(*) from branch_proposals)=0,'another user sees proposal');
do $$begin begin perform branch_commit('dddddddd-0000-4000-8000-000000000001',1);raise exception 'outsider approved';exception when insufficient_privilege then null;end;end$$;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select branch_commit('dddddddd-0000-4000-8000-000000000001',1);
select branch_commit('dddddddd-0000-4000-8000-000000000001',1);
select pg_temp.assert((select count(*) from persons)=3,'cross-source identity duplicated');
select pg_temp.assert((select count(*) from sources)=2,'sources duplicated on retry');
select pg_temp.assert((select count(*) from branch_relation_sources)=2,'relationship evidence missing');
select pg_temp.assert((select surname from persons where name='Jan')='Example','existing field not filled');
select pg_temp.assert((branch_undo('dddddddd-0000-4000-8000-000000000001',false)->'conflicts')='[]'::jsonb,'unchanged branch cannot undo');
-- A later edit is protected, and preview cannot mutate anything.
update persons set notes='Later collaborator note' where name='Maria';
select pg_temp.assert(jsonb_array_length(branch_undo('dddddddd-0000-4000-8000-000000000001',true)->'conflicts')>0,'undo erased later edit');
select pg_temp.assert((select count(*) from persons)=3,'conflicting undo partly applied');
reset role;
-- Restore the exact journal snapshot solely to test independent dependency protection.
update persons set notes='',updated_at=(select (after_row->>'updated_at')::timestamptz from branch_journal where table_name='persons' and after_row->>'name'='Maria') where name='Maria';
-- The standard timestamp trigger changes updated_at, so refresh only this fixture journal.
update branch_journal set after_row=(select to_jsonb(p) from persons p where p.id=(row_key->>'id')::uuid) where table_name='persons' and after_row->>'name'='Maria';
insert into persons(tree_id,name,alive) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Later child',false);
insert into relations(tree_id,person1_id,person2_id,kind) select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',a.id,b.id,'parent_child' from persons a,persons b where a.name='Later child' and b.name='Maria';
set role authenticated;
select pg_temp.assert(jsonb_array_length(branch_undo('dddddddd-0000-4000-8000-000000000001',true)->'conflicts')>0,'undo removed new dependency');
reset role;
delete from persons where name='Later child';
set role authenticated;
select pg_temp.assert((branch_undo('dddddddd-0000-4000-8000-000000000001',true)->>'undone')::boolean,'undo failed');
select pg_temp.assert((select count(*) from persons)=1,'undo left new people');
select pg_temp.assert((select surname from persons where name='Jan')='','undo did not restore old fact');
select pg_temp.assert((select count(*) from sources)=0,'undo left sources');
select pg_temp.assert((select count(*) from research_evidence)=2,'undo destroyed research');
select pg_temp.assert((branch_undo('dddddddd-0000-4000-8000-000000000001',true)->>'undone')::boolean,'undo retry failed');
-- The same evidence cannot be applied again after undo by retrying the old commit.
do $$begin begin perform branch_commit('dddddddd-0000-4000-8000-000000000001',1);raise exception 'undone proposal reapplied';exception when sqlstate 'PT409' then null;end;end$$;
reset role;
-- Atomic rollback when the second record fails.
insert into branch_proposals(id,investigation_id,tree_id,tree_revision,evidence_revision,proposal,selections,operations)
 values('dddddddd-0000-4000-8000-000000000002','bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',branch_tree_revision('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),branch_evidence_revision('bbbbbbbb-0000-4000-8000-000000000001'),'{}','{}',jsonb_set(jsonb_set(:'operations'::jsonb,'{0,input,persons,0,expectedUpdatedAt}',to_jsonb((select updated_at from persons limit 1))),'{1,input,source,title}','""'));
set role authenticated;
do $$begin begin perform branch_commit('dddddddd-0000-4000-8000-000000000002',1);raise exception 'invalid citation accepted';exception when others then if SQLERRM<>'citation_required' then raise;end if;end;end$$;
select pg_temp.assert((select count(*) from persons)=1,'failed branch left partial people');
select pg_temp.assert((select count(*) from sources)=0,'failed branch left partial citations');
reset role;
update branch_proposals set operations=jsonb_set(:'operations'::jsonb,'{0,input,persons,0,expectedUpdatedAt}',to_jsonb((select updated_at from persons limit 1))),tree_revision=branch_tree_revision('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') where id='dddddddd-0000-4000-8000-000000000002';
set role authenticated;
select branch_commit('dddddddd-0000-4000-8000-000000000002',1);
update persons set notes='Keep this later note' where name='Maria';
select pg_temp.assert((branch_undo('dddddddd-0000-4000-8000-000000000002',false)->>'reversibleRows')::integer>0,'safe partial reversal not offered');
select pg_temp.assert((branch_undo('dddddddd-0000-4000-8000-000000000002',true,true)->>'partial')::boolean,'reviewed partial undo failed');
select pg_temp.assert((select notes from persons where name='Maria')='Keep this later note','partial undo erased later edit');
select pg_temp.assert((select count(*) from person_sources)>0,'retained people lost their citations');
select pg_temp.assert((select count(*) from relations)=0,'safe relationship reversals not applied');
select pg_temp.assert((select status from branch_proposals where id='dddddddd-0000-4000-8000-000000000002')='partially_undone','partial reversal status lost');
reset role;
rollback;
