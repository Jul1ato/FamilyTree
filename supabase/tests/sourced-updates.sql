begin;
insert into auth.users(id) values('44444444-1111-4111-8111-111111111111'),('55555555-1111-4111-8111-111111111111');
insert into trees(id,name,owner_id) values
 ('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Source fixture','44444444-1111-4111-8111-111111111111'),
 ('dddddddd-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Other source tree','55555555-1111-4111-8111-111111111111');
insert into collaboration_settings values('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
insert into persons(id,tree_id,name,notes,birth_date_raw) values
 ('cccccccc-0000-4000-8000-000000000001','cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Source person','Existing family story','1825-09-04'),
 ('cccccccc-0000-4000-8000-000000000002','cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Full notes','Untouched family story',null),
 ('cccccccc-0000-4000-8000-000000000003','cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Second relative','',null),
 ('dddddddd-0000-4000-8000-000000000001','dddddddd-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Other person','',null);
update persons set research_notes=repeat('x',49900) where id='cccccccc-0000-4000-8000-000000000002';
-- Stand-in Storage ACLs match the authenticated API; the test uses its RLS.
grant select,insert,update,delete on storage.objects to authenticated;
alter table storage.objects enable row level security;
insert into record_scans(id,tree_id,uploaded_by,storage_path,mime_type,original_file_name,size_bytes,sha256) values
 ('ffffffff-0000-4000-8000-000000000001','cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','44444444-1111-4111-8111-111111111111',
 'cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa/source-test.pdf','application/pdf','original.pdf',1000,repeat('f',64));
insert into storage.objects(id,bucket_id,name,owner) values
 ('ffffffff-0000-4000-8000-000000000002','record-scans','cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa/source-test.pdf','44444444-1111-4111-8111-111111111111');
set local role authenticated;
set local request.jwt.claim.sub='44444444-1111-4111-8111-111111111111';
do $$ declare r jsonb; again jsonb; n int; begin
 r:=attach_person_source('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000001',
 'Family assignment','Ruben, undated','https://example.com/original.pdf#page=8','pp. 8-9','research','Admission dates; birth date disputed.');
 again:=attach_person_source('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000001',
 'Family assignment','Ruben, undated','https://example.com/original.pdf#page=8','pp. 8-9','research','Admission dates; birth date disputed.');
 if r<>again or (select count(*) from sources where tree_id='cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>1 then raise exception 'Retry duplicated a citation'; end if;
 if not exists(select 1 from persons where id='cccccccc-0000-4000-8000-000000000001' and notes = 'Existing family story' and research_notes like '%https://example.com/original.pdf#page=8%' and birth_date='1825-09-04') then raise exception 'Existing facts or linked notes were lost'; end if;
 begin
  perform attach_person_source('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000002',
   'Bad link','Ruben','javascript:alert(1)','p.8','research','Reason');
  raise exception 'Executable URL accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform attach_person_source('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','dddddddd-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000003',
   'Wrong tree','Ruben','https://example.com','p.8','research','Reason');
  raise exception 'Cross-tree source accepted';
 exception when insufficient_privilege then null; end;
 begin
  perform attach_person_source('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000004',
   'Long note','Ruben','https://example.com','p.8','research',repeat('Reason ',100));
  raise exception 'Overfull notes accepted';
 exception when invalid_parameter_value then null; end;
 select count(*) into n from sources where tree_id='cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 if n<>1 then raise exception 'Failed update left a partial source'; end if;
 perform attach_person_source('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000003','eeeeeeee-0000-4000-8000-000000000005',
   'Family assignment','Ruben, undated','https://example.com/original.pdf#page=4','p.4','research','Names the parents.');
 if (select count(*) from sources where tree_id='cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>1
   or (select count(*) from person_sources where source_id=(r->>'sourceId')::uuid)<>2
 then raise exception 'Same document was not reused for another person'; end if;
 perform attach_person_source('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000006',
   'Original PDF','Archive original','https://example.com/api/record-scans/cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa/source-test.pdf','p.1','original','Supports a name.',
   'ffffffff-0000-4000-8000-000000000001');
 update storage.objects set name='cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa/overwritten.pdf' where id='ffffffff-0000-4000-8000-000000000002';
 get diagnostics n=row_count;
 if n<>0 then raise exception 'Cited original was overwritten'; end if;
 delete from storage.objects where id='ffffffff-0000-4000-8000-000000000002';
 get diagnostics n=row_count;
 if n<>0 then raise exception 'Cited original was deleted'; end if;
end $$;
-- Research edits preserve the story, are retry-safe, and reject stale writes.
do $$ declare stamp timestamptz; r jsonb; again jsonb; begin
 select updated_at into stamp from persons where id='cccccccc-0000-4000-8000-000000000003';
 r:=save_person_research('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000003','eeeeeeee-0000-4000-8000-000000000010',stamp,'Research secret, not a story','Clarified evidence.');
 again:=save_person_research('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000003','eeeeeeee-0000-4000-8000-000000000010',stamp,'Research secret, not a story','Clarified evidence.');
 if r<>again or (select notes from persons where id='cccccccc-0000-4000-8000-000000000003')<>'' then raise exception 'Research edit changed story or retry'; end if;
 begin
 perform save_person_research('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000003','eeeeeeee-0000-4000-8000-000000000011','2000-01-01','Stale overwrite','Reason');
 raise exception 'Stale research overwrite accepted';
 exception when serialization_failure then null; end;
 begin
 perform save_person_research('cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa','dddddddd-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000012',stamp,'Wrong tree','Reason');
 raise exception 'Cross-tree research write accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if exists(select 1 from change_log where tree_id='cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and changes::text like '%Research secret%') then raise exception 'Research text leaked into History diff'; end if;
 if not exists(select 1 from change_log where tree_id='cccccccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and changes->'research_notes'='{"changed":true}'::jsonb) then raise exception 'Research change not audited'; end if;

 if (select count(*) from collaboration_posts where discussion_id='eeeeeeee-0000-4000-8000-000000000001' and kind='explanation' and source_url='https://example.com/original.pdf#page=8')<>1 then raise exception 'Missing source explanation'; end if;
 if (select count(*) from collaboration_changes where discussion_id='eeeeeeee-0000-4000-8000-000000000001')<>1 then raise exception 'Missing or duplicate history'; end if;
end $$;
rollback;
