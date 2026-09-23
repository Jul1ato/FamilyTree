begin;
insert into auth.users(id) values('77777777-1111-4111-8111-111111111111'),('88888888-1111-4111-8111-111111111111');
insert into trees(id,name,owner_id) values('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Album fixture','77777777-1111-4111-8111-111111111111');
insert into memberships(tree_id,user_id,role) values('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','88888888-1111-4111-8111-111111111111','viewer');
insert into persons(id,tree_id,name) values('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Visible person');
insert into family_albums(id,tree_id,title) values('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Shared occasion');
insert into record_scans(id,tree_id,uploaded_by,storage_path,mime_type) values('cccccccc-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','77777777-1111-4111-8111-111111111111','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa/original.jpg','image/jpeg');
insert into album_photos(id,album_id,tree_id,scan_id,preview_path) values('dddddddd-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa/preview.jpg');
insert into album_photo_people values('dddddddd-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa');
insert into family_album_subjects values('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa');
set local role authenticated;
set local request.jwt.claim.sub='88888888-1111-4111-8111-111111111111';
do $$ begin
 if jsonb_array_length(get_family_albums('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa')->'items')<>1 then raise exception 'Member list failed';end if;
 if jsonb_array_length(get_family_albums('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','bbbbbbbb-0000-4000-8000-000000000001')->'items'->0->'photos')<>1 then raise exception 'Detail failed';end if;
 if jsonb_array_length(get_family_albums('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa',null,'aaaaaaaa-0000-4000-8000-000000000001')->'items')<>1 then raise exception 'Person link failed';end if;
 begin perform get_family_albums('eeeeeeee-bbbb-4bbb-8bbb-aaaaaaaaaaaa');raise exception 'Cross tree allowed';exception when insufficient_privilege then null;end;
 begin insert into family_albums(tree_id,title) values('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Unauthorized');raise exception 'Viewer write allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
set local request.jwt.claim.sub='77777777-1111-4111-8111-111111111111';
update persons set hidden=true where id='aaaaaaaa-0000-4000-8000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub='88888888-1111-4111-8111-111111111111';
do $$ begin
 if jsonb_array_length(get_family_albums('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa')->'items')<>0 then raise exception 'Hidden narrative leaked';end if;
 if exists(select 1 from album_photos) then raise exception 'Hidden image leaked';end if;
end $$;
reset role;
insert into auth.mfa_factors(id,user_id,status) values('77777777-0000-4000-8000-000000000001','88888888-1111-4111-8111-111111111111','verified');
set local role authenticated;
do $$ begin
 begin perform get_family_albums('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa');raise exception 'MFA bypass';exception when insufficient_privilege then null;end;
end $$;
rollback;
