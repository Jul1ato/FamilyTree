-- Synthetic source library: enough cards and linked relatives for pagination.
insert into sources(id,tree_id,title,citation,url,created_at)
select perf_fixture_uuid('source-'||i),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Synthetic source '||i,
 repeat('Synthetic archive citation. ',30),case when i%3=0 then '' else 'https://example.invalid/source/'||i end,
 timestamptz '2026-01-01 00:00:00+00'+i*interval '1 second'
from generate_series(1,500) i;
insert into person_sources(source_id,person_id,note)
select perf_fixture_uuid('source-'||i),perf_fixture_uuid('person-'||(1+(i*20+j)%13307)),repeat('Synthetic linked-person evidence. ',40)
from generate_series(1,500) i cross join generate_series(1,20) j;
insert into record_scans(tree_id,uploaded_by,storage_path,mime_type,source_id,applied_at)
select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111',
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/source-'||i||case when i%2=0 then '.jpg' else '.pdf' end,
 case when i%2=0 then 'image/jpeg' else 'application/pdf' end,perf_fixture_uuid('source-'||i),now()
from generate_series(1,64) i;
update sources s set url='http://127.0.0.1:3000/api/record-scans/'||rs.storage_path
from record_scans rs where rs.source_id=s.id and rs.tree_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
analyze;
