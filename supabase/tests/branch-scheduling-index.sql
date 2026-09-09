begin;
create or replace function pg_temp.assert(ok boolean,message text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',message;end if;end$$;
insert into auth.users(id) values('11111111-1111-4111-8111-111111111111');
insert into trees(id,name,owner_id) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Automatic fixture','11111111-1111-4111-8111-111111111111');
insert into persons(id,tree_id,name,alive,birth_date_raw) select ('aaaaaaaa-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Ancestor '||n,false,'1850' from generate_series(1,6)n;
set role service_role;
select pg_temp.assert(branch_schedule('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001',null) is null,'discovery ran without opt-in');
set role authenticated;
set request.jwt.claim.sub='11111111-1111-4111-8111-111111111111';
select branch_discovery_toggle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
set role service_role;
select branch_schedule('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001',null) as initial_job \gset
select pg_temp.assert(:'initial_job'::uuid is not null,'initial discovery missing');
select pg_temp.assert(branch_schedule('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000001',null) is null,'same ancestor scheduled twice');
update research_jobs set status='complete';
update research_investigations set status='complete';
select branch_schedule('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000002',null) as weekly_job \gset
select pg_temp.assert(:'weekly_job'::uuid is not null,'first weekly discovery missing');
update research_jobs set status='complete';
update research_investigations set status='complete';
select branch_schedule('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000003',null) as third_job \gset
select pg_temp.assert(:'third_job'::uuid is not null,'second weekly discovery missing');
select pg_temp.assert(branch_schedule('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000004',null) is null,'weekly limit exceeded');
select pg_temp.assert((select count(*) from research_jobs where automatic)=3,'wrong automatic job count');
insert into research_spend(day,scope,cents) values(current_date,'automatic:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',490);
select research_claim_job(:'third_job','dddddddd-0000-4000-8000-000000000001',0);
select pg_temp.assert(not research_reserve(:'third_job','dddddddd-0000-4000-8000-000000000001','model',20),'monthly budget exceeded');
select pg_temp.assert(research_reserve(:'third_job','dddddddd-0000-4000-8000-000000000001','model',10),'remaining budget unavailable');
select pg_temp.assert(not research_reserve(:'third_job','dddddddd-0000-4000-8000-000000000001','model',1),'monthly cap off by one');
set role authenticated;
select branch_discovery_toggle('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
set role service_role;
select pg_temp.assert(not research_reserve(:'third_job','dddddddd-0000-4000-8000-000000000001','search',0),'disabled discovery kept searching');
select pg_temp.assert((select status from research_jobs where id=:'third_job')='cancelled','disable did not cancel job');
-- Incremental metadata update/deletion and CAS, with no user data in the index.
insert into archive_index_collections(id,set_spec,archive_code,enabled,rights_url,license,verified_at,estimated_records,participant_fields,relationship_fields)
 values('fixture','fixture','abc',true,'https://www.openarchieven.nl/api/docs/oai-pmh/','CC0',current_date,100,true,true);
select archive_index_page('fixture',1,'[{"external_id":"abc:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","changed_at":"2026-01-01","deleted":false,"data":{"test":"original"},"names":"Jan Example","event_year":1850,"event_type":"birth","place":"Delft"}]',null,current_date);
select pg_temp.assert((select count(*) from archive_index_search('Jan Example',1800,1899,'Delft',20))=1,'local index search missed record');
select pg_temp.assert((select count(*) from archive_index_search('Jan Example',1900,1999,'Delft',20))=0,'local index ignored period');
do $$begin begin perform archive_index_page('fixture',1,'[]',null,current_date);raise exception 'stale ingestion checkpoint accepted';exception when others then if SQLERRM<>'collection_disabled_or_stale' then raise;end if;end;end$$;
insert into research_evidence(id,investigation_id,source_key,data) select 'eeeeeeee-0000-4000-8000-000000000003',investigation_id,'openarch:abc:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','{"original":"preserve"}' from research_jobs where id=:'initial_job';
insert into branch_proposals(id,investigation_id,tree_id,tree_revision,evidence_revision,proposal,selections)
 select 'dddddddd-0000-4000-8000-000000000003',investigation_id,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','fixture','fixture','{}','{}' from research_jobs where id=:'initial_job';
select archive_index_page('fixture',2,'[{"external_id":"abc:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","changed_at":"2026-01-02","deleted":true,"data":null}]',null,current_date);
select pg_temp.assert((select count(*) from archive_index_search('Jan Example',null,null,'',20))=0,'deleted metadata still searchable');
select pg_temp.assert((select deleted from archive_index_records limit 1),'deletion tombstone lost');
select pg_temp.assert((select superseded from research_evidence where id='eeeeeeee-0000-4000-8000-000000000003'),'deleted source did not invalidate evidence');
select pg_temp.assert((select data->>'original' from research_evidence where id='eeeeeeee-0000-4000-8000-000000000003')='preserve','source update overwrote historical reading');
select pg_temp.assert((select status from branch_proposals where id='dddddddd-0000-4000-8000-000000000003')='stale','deleted source left branch approvable');
reset role;
rollback;
