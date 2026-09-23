begin;
insert into family_albums(id,tree_id,title,description,date_label) values('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Family anniversary','Family photographs taken the day after the anniversary celebration.','17 April 2011');
insert into record_scans(id,tree_id,uploaded_by,storage_path,mime_type)
select md5('album-scan-'||i)::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/album-'||i||'.jpg','image/jpeg' from generate_series(1,7) i;
insert into album_photos(id,album_id,tree_id,scan_id,preview_path,caption,sort_order)
select md5('album-photo-'||i)::uuid,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',md5('album-scan-'||i)::uuid,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/album-'||i||'.jpg','Family photograph '||i,i from generate_series(1,7) i;
insert into album_photo_people select a.id,p.id,a.tree_id from album_photos a cross join lateral (select id from persons where tree_id=a.tree_id and not hidden order by id limit 2) p;
insert into family_album_subjects select 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',id,tree_id from persons where tree_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and not hidden order by id limit 1;
commit;
