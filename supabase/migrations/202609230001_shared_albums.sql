begin;
create table family_albums (
 id uuid primary key default gen_random_uuid(), tree_id uuid not null references trees(id) on delete cascade,
 title text not null check(length(title) between 1 and 300), description text not null default '',
 source_url text check(source_url is null or source_url ~ '^https?://'), date_label text not null default '', created_at timestamptz not null default now(), unique(id,tree_id)
);
alter table record_scans add constraint record_scans_album_tree_key unique(id,tree_id);
create table album_photos (
 id uuid primary key default gen_random_uuid(), album_id uuid not null, tree_id uuid not null,
 scan_id uuid not null,
 foreign key(scan_id,tree_id) references record_scans(id,tree_id), preview_path text not null unique,
 caption text not null default '', sort_order integer not null default 0,
 foreign key(album_id,tree_id) references family_albums(id,tree_id) on delete cascade,
 unique(id,tree_id), check(preview_path like tree_id::text || '/%')
);
create table album_photo_people (
 photo_id uuid not null, person_id uuid not null, tree_id uuid not null,
 primary key(photo_id,person_id),
 foreign key(photo_id,tree_id) references album_photos(id,tree_id) on delete cascade,
 foreign key(person_id,tree_id) references persons(id,tree_id) on delete cascade
);
create index album_photos_order on album_photos(album_id,sort_order,id);
create index album_people_person on album_photo_people(person_id,photo_id);
create index family_albums_tree on family_albums(tree_id,created_at desc,id);
-- Conservative visibility: if any tagged person is hidden, omit the whole
-- album (including its narrative). Never cache hidden-inclusive family content.
create function can_read_family_album(a uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from family_albums f where f.id=a and is_tree_member(f.tree_id) and mfa_satisfied()
 and not exists(select 1 from album_photos ph join album_photo_people pp on pp.photo_id=ph.id join persons p on p.id=pp.person_id where ph.album_id=f.id and p.hidden))
$$;
revoke all on function can_read_family_album(uuid) from public;
grant execute on function can_read_family_album(uuid) to authenticated;
alter table family_albums enable row level security;
alter table album_photos enable row level security;
alter table album_photo_people enable row level security;
create policy albums_read on family_albums for select to authenticated using(can_read_family_album(id));
create policy album_photos_read on album_photos for select to authenticated using(can_read_family_album(album_id));
create policy album_people_read on album_photo_people for select to authenticated using(exists(select 1 from album_photos p where p.id=photo_id));
-- Writes are administrative for now; no unaudited browser mutation surface.
grant select on family_albums,album_photos,album_photo_people to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('album-photos','album-photos',false,5242880,array['image/jpeg','image/png','image/webp']);
create function get_family_albums(p_tree uuid,p_album uuid default null,p_person uuid default null,p_page integer default 1) returns jsonb language plpgsql stable security invoker set search_path=public set jit=off as $$
declare result jsonb;
begin
 if not is_tree_member(p_tree) or not mfa_satisfied() then raise insufficient_privilege; end if;
 if p_person is not null and not exists(select 1 from persons where id=p_person and tree_id=p_tree and not hidden) then raise insufficient_privilege; end if;
 select jsonb_build_object('items',coalesce(jsonb_agg(x),'[]'::jsonb)) into result from (
 select f.id,f.title,f.description,f.date_label,f.source_url,
 (select count(*) from album_photos where album_id=f.id) as photo_count,
 (select id from album_photos where album_id=f.id order by sort_order,id limit 1) as cover_id,
 case when p_album is not null then (select coalesce(jsonb_agg(y),'[]'::jsonb) from (
 select ph.id,ph.caption,ph.sort_order,rs.storage_path as original_path,
 (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.name),'[]'::jsonb) from album_photo_people pp join persons p on p.id=pp.person_id where pp.photo_id=ph.id) as people
 from album_photos ph join record_scans rs on rs.id=ph.scan_id and rs.tree_id=ph.tree_id where ph.album_id=f.id order by ph.sort_order,ph.id limit 100) y) else null end as photos
 from family_albums f where f.tree_id=p_tree and (p_album is null or f.id=p_album)
 and (p_person is null or exists(select 1 from album_photos ph join album_photo_people pp on pp.photo_id=ph.id where ph.album_id=f.id and pp.person_id=p_person))
 order by f.created_at desc,f.id limit 24 offset (greatest(1,least(10000,p_page))-1)*24) x;
 return result;
end $$;
revoke all on function get_family_albums(uuid,uuid,uuid,integer) from public;
grant execute on function get_family_albums(uuid,uuid,uuid,integer) to authenticated;
commit;
