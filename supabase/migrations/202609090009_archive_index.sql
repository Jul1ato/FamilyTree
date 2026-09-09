begin;
alter table research_evidence add column superseded boolean not null default false;
create or replace function branch_evidence_revision(p_id uuid) returns text language sql security definer set search_path=public as $$
 select md5(coalesce(jsonb_agg(jsonb_build_array(id,source_key,version,superseded) order by id),'[]')::text) from research_evidence where investigation_id=p_id;
$$;
-- Public metadata only. No tree identifiers, user conclusions or private uploads.
create table archive_index_collections (
 id text primary key, set_spec text not null, archive_code text not null, enabled boolean not null default false,
 rights_url text not null, license text not null check(license='CC0'), verified_at date not null,
 unresolved_cases integer not null default 0 check(unresolved_cases>=0), estimated_records bigint not null check(estimated_records>0),
 participant_fields boolean not null default false, relationship_fields boolean not null default false,
 revision integer not null default 1, cursor text, watermark date, run_until date, completed_at timestamptz
);
create table archive_index_records (
 collection_id text not null references archive_index_collections(id), external_id text not null,
 changed_at date not null, deleted boolean not null default false, data jsonb,
 names text not null default '', event_year integer, event_type text not null default '', place text not null default '',
 search_vector tsvector generated always as(to_tsvector('simple',names)) stored,
 primary key(collection_id,external_id), check(octet_length(data::text)<500000)
);
create index archive_index_search on archive_index_records using gin(search_vector);
create index archive_index_year on archive_index_records(collection_id,event_year) where not deleted;
alter table archive_index_collections enable row level security;
alter table archive_index_records enable row level security;
revoke all on archive_index_collections,archive_index_records from public,anon,authenticated;
grant all on archive_index_collections,archive_index_records to service_role;

create function archive_index_page(p_collection text,p_revision integer,p_rows jsonb,p_cursor text,p_until date) returns integer language plpgsql security definer set search_path=public as $$
declare c archive_index_collections;r jsonb;
begin
 select * into c from archive_index_collections where id=p_collection for update;
 if not found or not c.enabled or c.revision<>p_revision or not c.participant_fields or not c.relationship_fields then raise exception 'collection_disabled_or_stale';end if;
 if jsonb_array_length(p_rows)>1000 or octet_length(p_rows::text)>15000000 or p_until>current_date then raise exception 'invalid_page';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if (r->>'external_id') not like c.archive_code||':%' or (r->>'changed_at')::date>p_until then raise exception 'invalid_record';end if;
  -- Superseded metadata invalidates derived private drafts, never accepted tree facts.
  if (r->>'deleted')::boolean or exists(select 1 from archive_index_records a where a.collection_id=c.id and a.external_id=r->>'external_id' and a.changed_at<=(r->>'changed_at')::date and (a.data is distinct from r->'data' or a.deleted is distinct from (r->>'deleted')::boolean)) then
   update research_evidence set superseded=true where source_key='openarch:'||(r->>'external_id');
   update branch_proposals b set status='stale',version=version+1 where b.status in ('review','deferred') and exists(
    select 1 from research_evidence e where e.investigation_id=b.investigation_id and e.source_key='openarch:'||(r->>'external_id'));
   update research_review_drafts d set status='stale' from research_evidence e where d.evidence_id=e.id and e.source_key='openarch:'||(r->>'external_id') and d.status in ('review','deferred');
  end if;
  insert into archive_index_records(collection_id,external_id,changed_at,deleted,data,names,event_year,event_type,place)
   values(c.id,r->>'external_id',(r->>'changed_at')::date,(r->>'deleted')::boolean,r->'data',coalesce(r->>'names',''),(r->>'event_year')::integer,coalesce(r->>'event_type',''),coalesce(r->>'place',''))
   on conflict(collection_id,external_id) do update set changed_at=excluded.changed_at,deleted=excluded.deleted,data=excluded.data,names=excluded.names,event_year=excluded.event_year,event_type=excluded.event_type,place=excluded.place
   where archive_index_records.changed_at<=excluded.changed_at;
 end loop;
 update archive_index_collections set revision=revision+1,cursor=p_cursor,run_until=case when p_cursor is null then null else p_until end,
  watermark=case when p_cursor is null then p_until else watermark end,completed_at=case when p_cursor is null then now() else completed_at end where id=c.id;
 return c.revision+1;
end$$;
create function archive_index_search(p_text text,p_from integer,p_to integer,p_place text,p_limit integer default 20) returns setof archive_index_records language sql stable security definer set search_path=public as $$
 select r.* from archive_index_records r join archive_index_collections c on c.id=r.collection_id
 where c.enabled and not r.deleted and r.search_vector @@ plainto_tsquery('simple',left(p_text,300))
  and (p_from is null or r.event_year>=p_from) and (p_to is null or r.event_year<=p_to)
  and (p_place='' or lower(r.place)=lower(p_place))
 order by r.external_id limit greatest(1,least(p_limit,50));
$$;
revoke all on function archive_index_page(text,integer,jsonb,text,date),archive_index_search(text,integer,integer,text,integer) from public,anon,authenticated,service_role;
grant execute on function archive_index_page(text,integer,jsonb,text,date),archive_index_search(text,integer,integer,text,integer) to service_role;
commit;
