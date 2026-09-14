-- A paginated library of saved sources, scoped to the caller's visible tree.
begin;
create index if not exists source_library_person_links on person_sources(source_id,person_id);
create index if not exists source_library_scans on record_scans(source_id,created_at) where source_id is not null;
create index if not exists source_library_tree_order on sources(tree_id,created_at desc,id desc);

create function get_tree_source_library(
 p_tree uuid,p_query text default '',p_kind text default 'all',p_page integer default 1,
 p_source uuid default null,p_people_page integer default 1
) returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb; page_number integer:=greatest(1,least(coalesce(p_page,1),100000));
 people_page integer:=greatest(1,least(coalesce(p_people_page,1),100000));
 query_text text:=lower(left(btrim(coalesce(p_query,'')),100));
begin
 if not is_tree_member(p_tree) or not mfa_satisfied() then raise insufficient_privilege; end if;
 if p_kind not in ('all','documents','links','references') then raise exception 'Invalid source filter' using errcode='22023'; end if;
 with candidates as materialized (
  select s.id,s.title,s.citation,s.url,s.created_at,scan.storage_path,scan.mime_type,
    case when scan.id is not null then 'documents'
      when s.url ~ '^https?://[^[:space:]<>]+$' then 'links' else 'references' end as kind
  from sources s
  left join lateral (select rs.id,rs.storage_path,rs.mime_type from record_scans rs
    where rs.source_id=s.id and rs.tree_id=p_tree and rs.applied_at is not null
    order by rs.created_at,rs.id limit 1) scan on true
  where s.tree_id=p_tree and (p_source is null or s.id=p_source)
   -- An unlinked source belongs to the tree. A source linked only to hidden
   -- people is omitted; mixed sources expose only visible person links below.
   and (not exists(select 1 from person_sources ps where ps.source_id=s.id)
     or exists(select 1 from person_sources ps join persons p on p.id=ps.person_id
       where ps.source_id=s.id and p.tree_id=p_tree and medical_person_visible(p.id)))
   and (query_text='' or strpos(lower(coalesce(s.title,'') || ' ' || coalesce(s.citation,'')),query_text)>0
     or exists(select 1 from person_sources ps join persons p on p.id=ps.person_id
       where ps.source_id=s.id and p.tree_id=p_tree and medical_person_visible(p.id) and strpos(lower(p.name),query_text)>0))
 ), filtered as materialized (select * from candidates where p_kind='all' or kind=p_kind),
 paged as (select * from filtered order by created_at desc,id desc limit 36 offset (page_number-1)*36)
 select jsonb_build_object('total',(select count(*) from filtered),'page',page_number,'pageSize',36,
   'peoplePage',people_page,'peoplePageSize',12,
   'items',coalesce((select jsonb_agg(item order by created_at desc,id desc) from (
    select s.id,s.created_at,jsonb_build_object('id',s.id,'title',s.title,
      'citation',case when p_source is null then left(s.citation,400) else s.citation end,
      'url',s.url,'kind',s.kind,'storagePath',s.storage_path,'mime',s.mime_type,
      'peopleCount',(select count(*) from person_sources ps join persons p on p.id=ps.person_id
        where ps.source_id=s.id and p.tree_id=p_tree and medical_person_visible(p.id)),
      'people',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'citation',p.note) order by p.name,p.id)
        from (select p.id,p.name,ps.note from person_sources ps join persons p on p.id=ps.person_id
          where ps.source_id=s.id and p.tree_id=p_tree and medical_person_visible(p.id)
          order by p.name,p.id limit 12 offset (people_page-1)*12) p),'[]'::jsonb)) as item
    from paged s) rows),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function get_tree_source_library(uuid,text,text,integer,uuid,integer) from public,anon;
grant execute on function get_tree_source_library(uuid,text,text,integer,uuid,integer) to authenticated;
commit;
