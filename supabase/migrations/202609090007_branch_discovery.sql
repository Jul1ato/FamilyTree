begin;
alter table research_investigations add column branch_prepared_at timestamptz;
create function branch_reset_preparation() returns trigger language plpgsql set search_path=public as $$
begin if new.revision<>old.revision then new.branch_prepared_at:=null;end if;return new;end$$;
create trigger branch_reset_preparation before update on research_investigations for each row execute function branch_reset_preparation();
revoke all on function branch_reset_preparation() from public,anon,authenticated,service_role;

create table branch_proposals (
 id uuid primary key default gen_random_uuid(), investigation_id uuid not null references research_investigations(id) on delete cascade,
 tree_id uuid not null references trees(id) on delete cascade, version integer not null default 1,
 tree_revision text not null, evidence_revision text not null, proposal jsonb not null check(octet_length(proposal::text)<2000000),
 selections jsonb not null, operations jsonb not null default '[]',
 status text not null default 'review' check(status in ('review','deferred','applying','approved','stale','undone','partially_undone')),
 actor_id uuid references auth.users(id), result jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index branch_one_review on branch_proposals(investigation_id) where status in ('review','deferred','stale');
create index branch_inbox on branch_proposals(tree_id,status);
create table branch_journal (
 proposal_id uuid not null references branch_proposals(id) on delete cascade,
 sequence bigint generated always as identity, table_name text not null, row_key jsonb not null,
 before_row jsonb, after_row jsonb, primary key(proposal_id,table_name,row_key)
);
create table branch_relation_sources (
 relation_id uuid not null references relations(id) on delete cascade,
 source_id uuid not null references sources(id) on delete cascade,
 evidence_id uuid not null references research_evidence(id), claim_ids text[] not null,
 primary key(relation_id,source_id)
);
alter table branch_proposals enable row level security;
alter table branch_journal enable row level security;
alter table branch_relation_sources enable row level security;
create policy branch_read on branch_proposals for select using(research_can_read(investigation_id));
create policy branch_relation_read on branch_relation_sources for select using(exists(select 1 from research_evidence e where e.id=evidence_id and research_can_read(e.investigation_id)));
revoke all on branch_proposals,branch_journal,branch_relation_sources from public,anon,authenticated;
grant select on branch_proposals,branch_relation_sources to authenticated;
grant all on branch_proposals,branch_journal,branch_relation_sources to service_role;
grant usage,select on sequence branch_journal_sequence_seq to service_role;

create function branch_tree_revision(p_tree uuid) returns text language sql security definer set search_path=public as $$
 select md5(jsonb_build_array(
  (select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]') from persons p where tree_id=p_tree),
  (select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]') from relations r where tree_id=p_tree)
 )::text);
$$;
create function branch_evidence_revision(p_id uuid) returns text language sql security definer set search_path=public as $$
 select md5(coalesce(jsonb_agg(jsonb_build_array(id,source_key,version) order by id),'[]')::text) from research_evidence where investigation_id=p_id;
$$;

-- Only the validated server builder can save proposal data/operations. CAS includes
-- investigation, tree and evidence versions, not just the browser draft version.
create function branch_save(p_id uuid,p_investigation uuid,p_version integer,p_tree_revision text,p_evidence_revision text,p_proposal jsonb,p_selections jsonb,p_operations jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare i research_investigations;b branch_proposals;
begin
 select * into i from research_investigations where id=p_investigation for update;
 if not found then raise exception 'not_found';end if;
 perform pg_advisory_xact_lock(hashtextextended(i.tree_id::text,42));
 if p_tree_revision<>branch_tree_revision(i.tree_id) or p_evidence_revision<>branch_evidence_revision(i.id)
  or exists(select 1 from research_jobs where investigation_id=i.id and status in ('queued','running')) then raise exception 'stale_review' using errcode='40001';end if;
 select * into b from branch_proposals where id=p_id for update;
 if found then
  if b.investigation_id<>i.id or b.version<>p_version or b.status not in ('review','deferred','stale') then raise exception 'stale_review' using errcode='40001';end if;
  update branch_proposals set version=version+1,proposal=p_proposal,selections=p_selections,operations=p_operations,
   tree_revision=p_tree_revision,evidence_revision=p_evidence_revision,status='review',updated_at=now() where id=p_id returning * into b;
 else
  if p_version<>0 then raise exception 'stale_review' using errcode='40001';end if;
  if (select count(*) from branch_proposals where tree_id=i.tree_id and status in ('review','stale'))>=3 then raise exception 'branch_inbox_full';end if;
  insert into branch_proposals(id,investigation_id,tree_id,tree_revision,evidence_revision,proposal,selections,operations)
   values(p_id,i.id,i.tree_id,p_tree_revision,p_evidence_revision,p_proposal,p_selections,p_operations) returning * into b;
 end if;
 update research_investigations set context_ids=array(select distinct x from unnest(context_ids||array(
  select (c->>'personId')::uuid from jsonb_array_elements(p_proposal->'identities') ident cross join lateral jsonb_array_elements(ident->'candidates') c
 )) x) where id=i.id;
 if exists(select 1 from research_investigations inv cross join lateral unnest(inv.context_ids) x where inv.id=i.id and not exists(select 1 from persons where id=x and tree_id=i.tree_id and alive=false and not hidden)) then raise exception 'context_no_longer_visible';end if;
 return to_jsonb(b);
end$$;

create function branch_capture() returns trigger language plpgsql security definer set search_path=public as $$
declare bid uuid;before_data jsonb;after_data jsonb;k jsonb;row_data jsonb;
begin
 bid:=nullif(current_setting('app.branch_capture',true),'')::uuid;
 if bid is null or not exists(select 1 from branch_proposals where id=bid and status='applying' and actor_id=auth.uid()) then return null;end if;
 before_data:=case when TG_OP='INSERT' then null else to_jsonb(old) end;
 after_data:=case when TG_OP='DELETE' then null else to_jsonb(new) end;
 row_data:=coalesce(after_data,before_data);
 k:=case TG_TABLE_NAME when 'person_sources' then jsonb_build_object('person_id',row_data->'person_id','source_id',row_data->'source_id')
  when 'branch_relation_sources' then jsonb_build_object('relation_id',row_data->'relation_id','source_id',row_data->'source_id')
  else jsonb_build_object('id',row_data->'id') end;
 insert into branch_journal(proposal_id,table_name,row_key,before_row,after_row) values(bid,TG_TABLE_NAME,k,before_data,after_data)
 on conflict(proposal_id,table_name,row_key) do update set after_row=excluded.after_row;
 return null;
end$$;
do $$declare t text;begin foreach t in array array['persons','relations','life_events','places','sources','person_sources','record_scans','record_hints','branch_relation_sources'] loop
 execute format('create trigger branch_capture after insert or update or delete on %I for each row execute function branch_capture()',t);
end loop;end$$;

create function branch_commit(p_id uuid,p_version integer) returns jsonb language plpgsql security definer set search_path=public as $$
declare b branch_proposals;i research_investigations;op jsonb;input jsonb;person_op jsonb;ops jsonb;resolved jsonb:='{}';r jsonb;result jsonb;
 pid uuid;relation uuid;claim jsonb;n integer:=0;before_stamp timestamptz;
begin
 select * into b from branch_proposals where id=p_id;
 if not found or auth.uid() is null or not can_write_tree(b.tree_id) or not research_can_read(b.investigation_id) then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(b.tree_id::text,42));
 select * into b from branch_proposals where id=p_id for update;
 if b.status='approved' then return b.result;end if;
 if b.status<>'review' or b.version<>p_version or jsonb_array_length(b.operations)=0 then raise exception 'stale_review' using errcode='40001';end if;
 select * into i from research_investigations where id=b.investigation_id for update;
 -- Pilot table locks also prevent phantom inserts from ordinary editor routes.
 lock table persons,relations in share row exclusive mode;
 -- Lock tree rows so normal editors cannot race the fingerprint and writes.
 perform 1 from persons where tree_id=b.tree_id order by id for update;
 perform 1 from relations where tree_id=b.tree_id order by id for update;
 if b.tree_revision<>branch_tree_revision(b.tree_id) or b.evidence_revision<>branch_evidence_revision(i.id)
  or exists(select 1 from research_jobs where investigation_id=i.id and status in ('queued','running')) then raise exception 'stale_review' using errcode='40001';end if;
 update branch_proposals set status='applying',actor_id=auth.uid() where id=p_id;
 perform set_config('app.branch_capture',p_id::text,true);
 for op in select value from jsonb_array_elements(b.operations) loop
  if not exists(select 1 from research_evidence where id=(op->>'evidenceId')::uuid and investigation_id=i.id and version=(op->>'version')::integer) then raise exception 'stale_evidence';end if;
  input:=op->'input';ops:='[]';
  for person_op in select value from jsonb_array_elements(input->'persons') loop
   pid:=nullif(resolved->>(person_op->>'ref'),'')::uuid;
   if pid is not null then
    select updated_at into before_stamp from persons where id=pid and tree_id=b.tree_id and not hidden;
    if not found then raise insufficient_privilege;end if;
    person_op:=person_op||jsonb_build_object('kind','match','id',pid,'expectedUpdatedAt',before_stamp);
   elsif person_op->>'kind'='match' then
    if not exists(select 1 from persons where id=(person_op->>'id')::uuid and tree_id=b.tree_id and alive=false and not hidden) then raise insufficient_privilege;end if;
   end if;
   ops:=ops||jsonb_build_array(person_op);
  end loop;
  input:=jsonb_set(input,'{persons}',ops);
  result:=records_commit(b.tree_id,'branch:'||p_id||':'||n,input);
  resolved:=resolved||(result->'resolved');
  for claim in select value from jsonb_array_elements(op->'relationClaims') loop
   select id into relation from relations where tree_id=b.tree_id and kind=(claim->>'kind')::relation_kind and (
    (person1_id=(resolved->>(claim->>'person1Ref'))::uuid and person2_id=(resolved->>(claim->>'person2Ref'))::uuid)
    or (kind='partner' and person2_id=(resolved->>(claim->>'person1Ref'))::uuid and person1_id=(resolved->>(claim->>'person2Ref'))::uuid));
   if relation is null then raise exception 'missing_relationship';end if;
   insert into branch_relation_sources(relation_id,source_id,evidence_id,claim_ids)
    values(relation,(result->>'sourceId')::uuid,(op->>'evidenceId')::uuid,array(select jsonb_array_elements_text(claim->'claimIds')))
    on conflict do nothing;
  end loop;
  n:=n+1;
 end loop;
 r:=jsonb_build_object('resolved',resolved,'sourceCount',n,'proposalId',p_id);
 update branch_proposals set status='approved',result=r,updated_at=now() where id=p_id;
 update research_investigations set context_ids=array(select distinct x from unnest(context_ids||array(select value::uuid from jsonb_each_text(resolved))) x) where id=i.id;
 -- Avoid reapplying the same single-source drafts after a branch approval.
 update research_review_drafts set status='approved',result=r where investigation_id=i.id and evidence_id in
  (select (value->>'evidenceId')::uuid from jsonb_array_elements(b.operations)) and status in ('review','deferred');
 perform set_config('app.branch_capture','',true);
 return r;
end$$;

-- Find both changed rows and new foreign-key dependents before reversing additions.
-- Values are never returned: conflict reports cannot expose a hidden person's details.
create function branch_undo_conflicts(p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare j branch_journal;v jsonb;problems jsonb:='[]';fk record;dep jsonb;column_name text;
begin
 for j in select * from branch_journal where proposal_id=p_id order by sequence loop
  execute format('select to_jsonb(t) from %I t where to_jsonb(t) @> $1',j.table_name) into v using j.row_key;
  if v is distinct from j.after_row then problems:=problems||jsonb_build_array(jsonb_build_object('table',j.table_name,'reason','changed_or_removed'));end if;
  if j.before_row is null and j.after_row is not null and j.row_key ? 'id' then
   for fk in select c.conrelid::regclass::text as tbl,a.attname as col from pg_constraint c
    join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
    where c.contype='f' and c.confrelid=('public.'||j.table_name)::regclass and array_length(c.conkey,1)=1 loop
    for dep in execute format('select to_jsonb(t) from %s t where %I=$1',fk.tbl,fk.col) using (j.row_key->>'id')::uuid loop
     if not exists(select 1 from branch_journal other where other.proposal_id=p_id and other.table_name=replace(fk.tbl,'public.','') and dep @> other.row_key) then
      problems:=problems||jsonb_build_array(jsonb_build_object('table',j.table_name,'reason','later_dependency'));exit;
     end if;
    end loop;
   end loop;
  end if;
 end loop;
 return problems;
end$$;
create function branch_undo(p_id uuid,p_commit boolean default false,p_preserve boolean default false) returns jsonb language plpgsql security definer set search_path=public as $$
declare b branch_proposals;j branch_journal;problems jsonb;cols text;table_list text;kept text[]:='{}';old_count integer;fk record;target_table text;reversible integer;
begin
 select * into b from branch_proposals where id=p_id;
 if not found or auth.uid() is null or not can_write_tree(b.tree_id) or not research_can_read(b.investigation_id) then raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(b.tree_id::text,42));
 select * into b from branch_proposals where id=p_id for update;
 if b.status in ('undone','partially_undone') then return jsonb_build_object('undone',true,'conflicts','[]'::jsonb);end if;
 if b.status<>'approved' then raise exception 'not_approved';end if;
 if p_commit then
  -- Conservative pilot lock includes referencing tables: a new photo/relation cannot
  -- slip between dependency inspection and deletion. Held only for this short RPC.
  select string_agg(format('%I.%I',n.nspname,c.relname),',' order by c.oid) into table_list from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relkind='r' and (c.relname in(select table_name from branch_journal where proposal_id=p_id)
    or c.oid in(select conrelid from pg_constraint where contype='f' and confrelid in(select ('public.'||table_name)::regclass from branch_journal where proposal_id=p_id)));
  if table_list is not null then execute 'lock table '||table_list||' in share row exclusive mode';end if;
 end if;
 problems:=branch_undo_conflicts(p_id);
 select coalesce(array_agg(distinct value->>'table'),'{}') into kept from jsonb_array_elements(problems);
 -- Preserve whole affected entity tables in this pilot. Propagate references from
 -- retained rows to retained additions, and keep citations for retained conclusions.
 loop
  old_count:=cardinality(kept);
  if 'persons'=any(kept) and not 'person_sources'=any(kept) then kept:=kept||'person_sources'::text;end if;
  if 'relations'=any(kept) and not 'branch_relation_sources'=any(kept) then kept:=kept||'branch_relation_sources'::text;end if;
  for j in select * from branch_journal where proposal_id=p_id and table_name=any(kept) loop
   for fk in select c.confrelid::regclass::text as target,a.attname as col from pg_constraint c
    join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
    where c.contype='f' and c.conrelid=('public.'||j.table_name)::regclass and array_length(c.conkey,1)=1 loop
    target_table:=replace(fk.target,'public.','');
    if not target_table=any(kept) and exists(select 1 from branch_journal other where other.proposal_id=p_id and other.table_name=target_table and other.before_row is null and other.row_key->>'id'=j.after_row->>fk.col) then kept:=kept||target_table;end if;
   end loop;
  end loop;
  exit when cardinality(kept)=old_count;
 end loop;
 select count(*) into reversible from branch_journal where proposal_id=p_id and not table_name=any(kept);
 if not p_commit or (jsonb_array_length(problems)>0 and not p_preserve) or reversible=0 then
  return jsonb_build_object('undone',false,'conflicts',problems,'preservedTables',kept,'reversibleRows',reversible);
 end if;
 update research_investigations set context_ids=array(select x from unnest(context_ids) x where x not in(select (row_key->>'id')::uuid from branch_journal where proposal_id=p_id and table_name='persons' and before_row is null and not table_name=any(kept))) where id=b.investigation_id;
 for j in select * from branch_journal where proposal_id=p_id and not table_name=any(kept) order by sequence desc loop
  if j.before_row is null then
   execute format('delete from %I t where to_jsonb(t) @> $1',j.table_name) using j.row_key;
  else
   select string_agg(format('%I=x.%I',column_name,column_name),',') into cols from information_schema.columns
    where table_schema='public' and table_name=j.table_name and is_generated='NEVER' and is_identity='NO' and column_name not in ('id','created_at','updated_at');
   execute format('update %I t set %s from jsonb_populate_record(null::%I,$1) x where to_jsonb(t) @> $2',j.table_name,cols,j.table_name) using j.before_row,j.row_key;
  end if;
 end loop;
 update branch_proposals set status=case when cardinality(kept)>0 then 'partially_undone' else 'undone' end,updated_at=now() where id=p_id;
 insert into research_steps(investigation_id,actor_id,step_key,kind,data) values(b.investigation_id,auth.uid(),'undo:'||p_id,'branch_undone',jsonb_build_object('proposalId',p_id,'preservedTables',kept));
 return jsonb_build_object('undone',true,'partial',cardinality(kept)>0,'preservedTables',kept,'conflicts','[]'::jsonb);
end$$;

create function branch_defer(p_id uuid,p_version integer) returns void language plpgsql security definer set search_path=public as $$
begin
 update branch_proposals set status='deferred',version=version+1,updated_at=now() where id=p_id and version=p_version and status='review' and can_write_tree(tree_id) and research_can_read(investigation_id);
 if not found then raise exception 'stale_review' using errcode='40001';end if;
end$$;
revoke all on function branch_defer(uuid,integer) from public,anon,authenticated,service_role;
grant execute on function branch_defer(uuid,integer) to authenticated;

-- Hosted environments grant new functions directly to API roles by default.
revoke all on function branch_tree_revision(uuid),branch_evidence_revision(uuid),branch_save(uuid,uuid,integer,text,text,jsonb,jsonb,jsonb),branch_capture(),branch_commit(uuid,integer),branch_undo_conflicts(uuid),branch_undo(uuid,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function branch_tree_revision(uuid),branch_evidence_revision(uuid),branch_save(uuid,uuid,integer,text,text,jsonb,jsonb,jsonb) to service_role;
grant execute on function branch_commit(uuid,integer),branch_undo(uuid,boolean,boolean) to authenticated;
commit;
