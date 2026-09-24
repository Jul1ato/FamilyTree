begin;
-- One row per photograph, irrespective of how many relatives are tagged.
-- Search, counting and pagination share the caller's RLS snapshot.
create function get_tree_photo_library(p_tree uuid, p_query text default '', p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path=public set jit=off as $$
declare result jsonb; term text := '%' || replace(replace(replace(left(trim(coalesce(p_query,'')),100),'\','\\'),'%','\%'),'_','\_') || '%';
begin
 if not is_tree_member(p_tree) or not mfa_satisfied() then raise insufficient_privilege; end if;
 with candidates as materialized (
   select ph.id, 'person'::text kind, ph.created_at, ph.person_id, null::uuid album_id
   from person_photos ph join persons p on p.id=ph.person_id and p.tree_id=ph.tree_id
   where ph.tree_id=p_tree and not p.hidden and p.name ilike term
   union all
   select ph.id, 'album'::text, a.created_at, null::uuid, a.id
   from album_photos ph join family_albums a on a.id=ph.album_id and a.tree_id=ph.tree_id
   where ph.tree_id=p_tree and (trim(coalesce(p_query,''))='' or exists(
     select 1 from album_photo_people pp join persons p on p.id=pp.person_id and p.tree_id=pp.tree_id
     where pp.photo_id=ph.id and p.name ilike term
   ))
 ), page as (
   select * from candidates order by created_at desc,kind,id
   limit 48 offset (greatest(1,least(100000,p_page))-1)*48
 ), items as (
   select c.created_at,c.kind,c.id,jsonb_build_object(
     'id',c.id,'personId',c.person_id,
     'name',case when c.kind='album' then a.title else p.name end,
     'src',case when c.kind='album' then '/api/album-photos/'||c.id else '/api/photos/'||ph.storage_path end,
     'preview',case when c.kind='album' then '/api/album-photos/'||c.id else '/api/photos/'||ph.storage_path end,
     'caption',coalesce(ap.caption,ph.caption,''),'date',case when c.kind='album' then a.date_label else coalesce(ph.date_taken::text,'') end,
     'album',case when a.id is not null then jsonb_build_object('id',a.id,'title',a.title) else null end,
     'original',case when c.kind='album' then '/api/record-scans/'||rs.storage_path else '/api/photos/'||ph.storage_path end,
     'people',case when c.kind='album' then (select coalesce(jsonb_agg(jsonb_build_object('id',p2.id,'name',p2.name) order by p2.name),'[]'::jsonb)
       from album_photo_people pp join persons p2 on p2.id=pp.person_id and p2.tree_id=pp.tree_id where pp.photo_id=c.id)
       else jsonb_build_array(jsonb_build_object('id',p.id,'name',p.name)) end
   ) item
   from page c
   left join person_photos ph on c.kind='person' and ph.id=c.id
   left join persons p on p.id=c.person_id
   left join album_photos ap on c.kind='album' and ap.id=c.id
   left join family_albums a on a.id=c.album_id
   left join record_scans rs on rs.id=ap.scan_id and rs.tree_id=ap.tree_id
 )
 select jsonb_build_object('items',coalesce((select jsonb_agg(item order by created_at desc,kind,id) from items),'[]'::jsonb),'total',(select count(*) from candidates)) into result;
 return result;
end $$;
revoke all on function get_tree_photo_library(uuid,text,integer) from public;
grant execute on function get_tree_photo_library(uuid,text,integer) to authenticated;

-- An event belongs to its subjects, not everyone photographed at it.
create table family_album_subjects (
 album_id uuid not null, person_id uuid not null, tree_id uuid not null,
 primary key(album_id,person_id),
 foreign key(album_id,tree_id) references family_albums(id,tree_id) on delete cascade,
 foreign key(person_id,tree_id) references persons(id,tree_id) on delete cascade
);
create index family_album_subjects_person on family_album_subjects(person_id,album_id);
alter table family_album_subjects enable row level security;
create policy album_subjects_read on family_album_subjects for select to authenticated using(can_read_family_album(album_id));
grant select on family_album_subjects to authenticated;
create or replace function can_read_family_album(a uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from family_albums f where f.id=a and is_tree_member(f.tree_id) and mfa_satisfied()
 and not exists(select 1 from album_photos ph join album_photo_people pp on pp.photo_id=ph.id join persons p on p.id=pp.person_id where ph.album_id=f.id and p.hidden)
 and not exists(select 1 from family_album_subjects s join persons p on p.id=s.person_id where s.album_id=f.id and p.hidden))
$$;
-- Patch just the person-filter predicate, preserving the established projection.
do $$ declare body text; begin
 select pg_get_functiondef('get_family_albums(uuid,uuid,uuid,integer)'::regprocedure) into body;
 body := replace(body,'exists(select 1 from album_photos ph join album_photo_people pp on pp.photo_id=ph.id where ph.album_id=f.id and pp.person_id=p_person)',
 'exists(select 1 from family_album_subjects s where s.album_id=f.id and s.person_id=p_person)');
 if body not like '%family_album_subjects s%' then raise exception 'Album filter definition changed'; end if;
 execute body;
end $$;
commit;
