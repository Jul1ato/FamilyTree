begin;
insert into auth.users(id) values('77777777-1111-4111-8111-111111111111'),('88888888-1111-4111-8111-111111111111');
insert into trees(id,name,owner_id) values('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Photo fixture','77777777-1111-4111-8111-111111111111');
insert into memberships(tree_id,user_id,role) values('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','88888888-1111-4111-8111-111111111111','viewer');
insert into persons(id,tree_id,name) values
('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Grandparent'),
('aaaaaaaa-0000-4000-8000-000000000002','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Child 100%');
insert into family_albums(id,tree_id,title) values('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Anniversary');
insert into family_album_subjects values('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa');
insert into record_scans(id,tree_id,uploaded_by,storage_path,mime_type) values('cccccccc-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','77777777-1111-4111-8111-111111111111','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa/original.jpg','image/jpeg');
insert into album_photos(id,album_id,tree_id,scan_id,preview_path) values('dddddddd-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','cccccccc-0000-4000-8000-000000000001','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa/preview.jpg');
insert into album_photo_people select 'dddddddd-0000-4000-8000-000000000001',id,tree_id from persons where tree_id='aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa';
insert into person_photos(id,tree_id,person_id,storage_path,mime_type)
select md5('photo-'||i)::uuid,'aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','aaaaaaaa-0000-4000-8000-000000000002','aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa/aaaaaaaa-0000-4000-8000-000000000002/'||i||'.jpg','image/jpeg' from generate_series(1,50) i;
set local role authenticated;
set local request.jwt.claim.sub='88888888-1111-4111-8111-111111111111';
do $$ declare r jsonb; begin
 r:=get_tree_photo_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa');
 if (r->>'total')::int<>51 or jsonb_array_length(r->'items')<>48 then raise exception 'Deduplication / bounds failed';end if;
 if jsonb_array_length(get_tree_photo_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','',2)->'items')<>3 then raise exception 'Pagination failed';end if;
 if (get_tree_photo_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Grandparent')->>'total')::int<>1 then raise exception 'Album person search failed';end if;
 if (get_tree_photo_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','Child')->>'total')::int<>51 then raise exception 'Person and album search failed';end if;
 if (get_tree_photo_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','%')->>'total')::int<>51 then raise exception 'Literal percent search failed';end if;
 if (get_tree_photo_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa','_')->>'total')::int<>0 then raise exception 'Literal underscore search failed';end if;
 if jsonb_array_length(get_family_albums('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa',null,'aaaaaaaa-0000-4000-8000-000000000001')->'items')<>1 then raise exception 'Subject album missing';end if;
 if jsonb_array_length(get_family_albums('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa',null,'aaaaaaaa-0000-4000-8000-000000000002')->'items')<>0 then raise exception 'Tag promoted to life event';end if;
 begin perform get_tree_photo_library('eeeeeeee-bbbb-4bbb-8bbb-aaaaaaaaaaaa');raise exception 'Cross tree allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
set local request.jwt.claim.sub='77777777-1111-4111-8111-111111111111';
update persons set hidden=true where id='aaaaaaaa-0000-4000-8000-000000000002';
set local role authenticated;
do $$ begin
 if (get_tree_photo_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa')->>'total')::int<>0 then raise exception 'Owner hidden cache leaked';end if;
end $$;
set local request.jwt.claim.sub='88888888-1111-4111-8111-111111111111';
do $$ begin
 if (get_tree_photo_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa')->>'total')::int<>0 then raise exception 'Member hidden cache leaked';end if;
end $$;
reset role;
insert into auth.mfa_factors(id,user_id,status) values('77777777-0000-4000-8000-000000000001','88888888-1111-4111-8111-111111111111','verified');
set local role authenticated;
do $$ begin
 begin perform get_tree_photo_library('aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa');raise exception 'MFA bypass';exception when insufficient_privilege then null;end;
end $$;
rollback;
