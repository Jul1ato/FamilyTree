begin;

create table research_investigations (
 id uuid primary key default gen_random_uuid(), tree_id uuid not null references trees(id) on delete cascade,
 created_by uuid not null references auth.users(id), person_id uuid references persons(id) on delete cascade,
 title text not null check(length(title) between 1 and 300),
 context_ids uuid[] not null default '{}', context_version text not null default '',
 status text not null default 'idle' check(status in ('idle','queued','running','partial','complete','cancelled','failed')),
 revision integer not null default 1, state jsonb not null default '{}' check(octet_length(state::text)<2000000),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index research_tree_updated on research_investigations(tree_id,updated_at desc);
create function research_visible(p_tree uuid,p_ids uuid[]) returns boolean language sql stable security definer set search_path=public as $$
 select is_tree_member(p_tree) and not exists(select 1 from unnest(p_ids) x where not exists(
  select 1 from persons p where p.id=x and p.tree_id=p_tree and not p.hidden and p.alive=false));
$$;
create function research_can_read(p_id uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from research_investigations i where i.id=p_id and research_visible(i.tree_id,i.context_ids));
$$;
alter table research_investigations enable row level security;
create policy research_read on research_investigations for select using(research_visible(tree_id,context_ids));

create table research_evidence (
 id uuid primary key default gen_random_uuid(), investigation_id uuid not null references research_investigations(id) on delete cascade,
 source_key text not null, version integer not null default 1,
 data jsonb not null check(octet_length(data::text)<500000),
 created_at timestamptz not null default now(), unique(investigation_id,source_key,version)
);
create table research_review_drafts (
 id uuid primary key default gen_random_uuid(), investigation_id uuid not null references research_investigations(id) on delete cascade,
 hint_id uuid references record_hints(id) on delete set null,
 evidence_id uuid not null references research_evidence(id), version integer not null default 1,
 plan jsonb not null check(octet_length(plan::text)<500000), selections jsonb,
 status text not null default 'review' check(status in ('review','deferred','approved','stale')),
 result jsonb, unique(evidence_id)
);
create table research_steps (
 id uuid primary key default gen_random_uuid(), investigation_id uuid not null references research_investigations(id) on delete cascade,
 actor_id uuid references auth.users(id) on delete set null,
 step_key text not null, kind text not null, data jsonb not null check(octet_length(data::text)<500000),
 created_at timestamptz not null default now(), unique(investigation_id,step_key)
);
create table research_mentions (
 investigation_id uuid not null references research_investigations(id) on delete cascade,
 evidence_id uuid not null references research_evidence(id) on delete cascade, ref text not null,
 data jsonb not null, primary key(evidence_id,ref)
);
create table research_claims (
 id text primary key, investigation_id uuid not null references research_investigations(id) on delete cascade,
 evidence_id uuid not null references research_evidence(id) on delete cascade, mention_ref text not null,
 field text not null, original text not null, uncertainty text not null,
 unique(id,investigation_id),
 foreign key(evidence_id,mention_ref) references research_mentions(evidence_id,ref) on delete cascade
);
create table research_assessments (
 id uuid primary key default gen_random_uuid(), investigation_id uuid not null references research_investigations(id) on delete cascade,
 evidence_id uuid not null references research_evidence(id) on delete cascade, mention_ref text not null,
 candidate_id uuid references persons(id) on delete set null,
 status text not null check(status in ('possible','conflicting','insufficient')),
 data jsonb not null, unique(evidence_id,mention_ref),
 foreign key(evidence_id,mention_ref) references research_mentions(evidence_id,ref) on delete cascade
);
create index research_assessment_candidate on research_assessments(investigation_id,candidate_id,status);
create table research_dependencies (
 investigation_id uuid not null references research_investigations(id) on delete cascade,
 assessment_id uuid not null references research_assessments(id) on delete cascade,
 claim_id text not null,primary key(assessment_id,claim_id),
 foreign key(claim_id,investigation_id) references research_claims(id,investigation_id)
);
create table research_family_hypotheses (
 id uuid primary key default gen_random_uuid(),investigation_id uuid not null references research_investigations(id) on delete cascade,
 step_key text not null,data jsonb not null check(octet_length(data::text)<500000),created_at timestamptz not null default now()
);
create table research_jobs (
 id uuid primary key default gen_random_uuid(), investigation_id uuid not null references research_investigations(id) on delete cascade,
 created_by uuid not null references auth.users(id), tier text not null check(tier in ('standard','deep')),
 status text not null default 'queued' check(status in ('queued','running','complete','partial','cancelled','failed')),
 generation integer not null default 0, watch_run boolean not null default false,
 searches integer not null default 0, hydrations integer not null default 0, models integer not null default 0,
 reserved_cents integer not null default 0, attempts integer not null default 0,
 lease_token uuid, lease_until timestamptz, dispatch_after timestamptz not null default now(),
 error text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index research_one_active on research_jobs(investigation_id) where status in ('queued','running');
create index research_dispatch on research_jobs(dispatch_after) where status in ('queued','running');
create table research_watches (
 id uuid primary key default gen_random_uuid(), investigation_id uuid not null unique references research_investigations(id) on delete cascade,
 created_by uuid not null references auth.users(id), enabled boolean not null default true,
 next_run_at timestamptz not null default now()+interval '7 days', created_at timestamptz not null default now()
);
-- Browser writes go through validated server routes. Workers never write genealogy tables.
do $$declare t text; begin foreach t in array array['research_evidence','research_review_drafts','research_steps','research_jobs','research_watches','research_mentions','research_claims','research_assessments','research_dependencies','research_family_hypotheses'] loop
 execute format('alter table %I enable row level security',t);
 execute format('create policy research_read on %I for select using(research_can_read(investigation_id))',t);
end loop;
foreach t in array array['research_investigations','research_evidence','research_review_drafts','research_steps','research_jobs','research_watches','research_mentions','research_claims','research_assessments','research_dependencies','research_family_hypotheses'] loop
 execute format('revoke all on %I from anon,authenticated',t);
 execute format('grant select on %I to authenticated',t);
 execute format('grant all on %I to service_role',t);
end loop; end$$;

-- The job row is also the transactional outbox. A crashed dispatcher leaves a due row.
create function research_claim_job(p_id uuid,p_token uuid,p_generation integer) returns setof research_jobs language sql security definer set search_path=public as $$
 update research_jobs set status='running',lease_token=p_token,lease_until=now()+interval '180 seconds',attempts=attempts+1,updated_at=now()
 where id=p_id and generation=p_generation and status in ('queued','running') and (lease_until is null or lease_until<now())
 returning *;
$$;
revoke all on function research_claim_job(uuid,uuid,integer) from public;
grant execute on function research_claim_job(uuid,uuid,integer) to service_role;

-- Transactional approval uses the authenticated caller, including existing change-log triggers.
create table records_approvals (
 tree_id uuid not null references trees(id) on delete cascade, key text not null,
 actor_id uuid not null references auth.users(id), input jsonb not null, result jsonb not null,
 created_at timestamptz not null default now(), primary key(tree_id,key)
);
alter table records_approvals enable row level security;
create policy approval_read on records_approvals for select using(can_write_tree(tree_id) and actor_id=auth.uid() and not exists(select 1 from jsonb_each_text(result->'resolved') x where not exists(select 1 from persons p where p.id=x.value::uuid and p.tree_id=records_approvals.tree_id and not p.hidden)));
create policy approval_insert on records_approvals for insert with check(can_write_tree(tree_id) and actor_id=auth.uid() and not exists(select 1 from jsonb_each_text(result->'resolved') x where not exists(select 1 from persons p where p.id=x.value::uuid and p.tree_id=records_approvals.tree_id and not p.hidden)));
revoke all on records_approvals from anon,authenticated;
grant select,insert on records_approvals to authenticated;
grant all on records_approvals to service_role;

create function records_place(p_tree uuid,p_name text) returns uuid language plpgsql security invoker set search_path=public as $$
declare result uuid; begin
 if not can_write_tree(p_tree) then raise insufficient_privilege; end if;
 if coalesce(trim(p_name),'')='' then return null; end if;
 select id into result from places where tree_id=p_tree and lower(name)=lower(trim(p_name)) order by id limit 1;
 if result is null then insert into places(tree_id,name) values(p_tree,trim(p_name)) returning id into result; end if;
 return result;
end$$;

-- Called by the invoker transaction before any tree changes; the lock survives
-- until commit, so evidence correction/other reviewers cannot race approval.
create function records_assert_draft(p_tree uuid,p_id uuid,p_plan jsonb,p_selections jsonb) returns void language plpgsql security definer set search_path=public as $$
declare d research_review_drafts; i research_investigations;
begin
 if auth.uid() is null or not can_write_tree(p_tree) then raise insufficient_privilege;end if;
 select * into d from research_review_drafts where id=p_id for update;
 if not found then raise exception 'stale_review' using errcode='40001';end if;
 select * into i from research_investigations where id=d.investigation_id;
 if i.tree_id<>p_tree or not research_visible(p_tree,i.context_ids) then raise insufficient_privilege;end if;
 if p_plan is null or p_selections is null or jsonb_typeof(p_plan)<>'object' or jsonb_typeof(p_selections)<>'object'
  or d.status not in ('review','deferred') or not(d.plan @> p_plan) or d.selections is distinct from p_selections then
  raise exception 'stale_review' using errcode='40001';
 end if;
end$$;
revoke all on function records_assert_draft(uuid,uuid,jsonb,jsonb) from public;
grant execute on function records_assert_draft(uuid,uuid,jsonb,jsonb) to authenticated;

create function records_commit(p_tree uuid,p_key text,p_input jsonb) returns jsonb language plpgsql security invoker set search_path=public as $$
declare prior records_approvals; op jsonb; fields jsonb; oldrow persons; merged jsonb;
 resolved jsonb:='{}'; results jsonb:='[]'; person uuid; p1 uuid; p2 uuid; source uuid; rel uuid;
 k text; col text; val jsonb; existing text; changed boolean:=false; result jsonb; scan uuid; hint uuid;
begin
 if not can_write_tree(p_tree) or auth.uid() is null then raise insufficient_privilege; end if;
 if length(p_key)>100 or octet_length(p_input::text)>500000 or jsonb_typeof(p_input->'persons')<>'array'
    or jsonb_array_length(p_input->'persons') not between 1 and 80 then raise exception 'invalid_approval'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_tree::text,42));
 select * into prior from records_approvals where tree_id=p_tree and key=p_key;
 if found then
  if prior.input<>p_input then raise exception 'idempotency_conflict'; end if;
  return prior.result;
 end if;
 if p_input ? 'draftId' then
  if p_key<>p_input->>'draftId' then raise exception 'invalid_draft_key';end if;
  perform records_assert_draft(p_tree,(p_input->>'draftId')::uuid,p_input->'draftPlan',p_input->'draftSelections');
 end if;
 if coalesce(trim(p_input->'source'->>'title'),'')='' then raise exception 'citation_required'; end if;
 if length(p_input->'source'->>'title')>500 or length(p_input->'source'->>'citation')>10000
  or (coalesce(p_input->'source'->>'url','')<>'' and p_input->'source'->>'url' !~* '^https?://')
  or jsonb_array_length(coalesce(p_input->'relations','[]'))>160 or jsonb_array_length(coalesce(p_input->'events','[]'))>160 then raise exception 'invalid_approval';end if;
 for op in select value from jsonb_array_elements(p_input->'persons') loop
  if coalesce(op->>'ref','')='' or resolved ? (op->>'ref') then raise exception 'invalid_ref'; end if;
  fields:=coalesce(op->'fields','{}');
  if op->>'kind'='match' then
   person:=(op->>'id')::uuid;
   select * into oldrow from persons where id=person and tree_id=p_tree and not hidden for update;
   if not found then raise insufficient_privilege; end if;
   if oldrow.updated_at is distinct from (op->>'expectedUpdatedAt')::timestamptz then raise exception 'stale_review' using errcode='40001'; end if;
  elsif op->>'kind'='create' then
   if coalesce(trim(fields->>'name'),'')='' then raise exception 'name_required'; end if;
   insert into persons(tree_id,name,gender) values(p_tree,fields->>'name','X') returning * into oldrow;
   person:=oldrow.id; changed:=true;
  else raise exception 'invalid_decision'; end if;
  merged:=to_jsonb(oldrow);
  for k,val in select * from jsonb_each(fields) loop
   col:=case k when 'name' then 'name' when 'firstName' then 'first_name' when 'surname' then 'surname'
    when 'middleName' then 'middle_name' when 'nickname' then 'nickname' when 'gender' then 'gender'
    when 'birthDateRaw' then 'birth_date_raw' when 'deathDateRaw' then 'death_date_raw'
    when 'birthPlace' then 'birth_place_id' when 'deathPlace' then 'death_place_id'
    when 'alive' then 'alive' when 'notes' then 'notes' else null end;
   if col is null then raise exception 'invalid_field'; end if;
   existing:=merged->>col;
   if val='null'::jsonb or val='""'::jsonb then continue; end if;
   if k='alive' and val<>'false'::jsonb then raise exception 'invalid_alive'; end if;
   if k='gender' and val='"X"'::jsonb then continue; end if;
   if existing is not null and existing<>'' and not(k='gender' and existing='X')
    and not coalesce(op->'overwrite','[]') ? k then continue; end if;
   if k in ('birthPlace','deathPlace') then val:=to_jsonb(records_place(p_tree,fields->>k)); end if;
   merged:=jsonb_set(merged,array[col],val);
  end loop;
  if merged<>to_jsonb(oldrow) then
   update persons set name=merged->>'name',first_name=merged->>'first_name',middle_name=merged->>'middle_name',
    surname=merged->>'surname',nickname=merged->>'nickname',gender=(merged->>'gender')::gender,
    birth_date_raw=merged->>'birth_date_raw',death_date_raw=merged->>'death_date_raw',
    birth_place_id=(merged->>'birth_place_id')::uuid,death_place_id=(merged->>'death_place_id')::uuid,
    alive=(merged->>'alive')::boolean,notes=merged->>'notes' where id=person;
   changed:=true;
  end if;
  resolved:=resolved||jsonb_build_object(op->>'ref',person);
  results:=results||jsonb_build_array(jsonb_build_object('kind',case when op->>'kind'='create' then 'person_create' else 'person_match' end,'name',fields->>'name','status','applied'));
 end loop;
 for op in select value from jsonb_array_elements(coalesce(p_input->'relations','[]')) loop
  p1:=(resolved->>(op->>'person1Ref'))::uuid; p2:=(resolved->>(op->>'person2Ref'))::uuid;
  if p1 is null or p2 is null or p1=p2 then raise exception 'invalid_dependency'; end if;
  if op->>'kind' not in ('parent_child','partner') then raise exception 'invalid_relation'; end if;
  if op->>'kind'='parent_child' and exists(
   with recursive ancestors(id,path) as (
    select p2,array[p2] union all
    select r.person2_id,path||r.person2_id from ancestors a join relations r on r.person1_id=a.id and r.tree_id=p_tree and r.kind='parent_child'
    where not r.person2_id=any(path)
   ) select 1 from ancestors where id=p1
  ) then raise exception 'ancestry_cycle'; end if;
  if op->>'kind'='partner' and p1>p2 then person:=p1;p1:=p2;p2:=person;end if;
  select id into rel from relations where tree_id=p_tree and person1_id=p1 and person2_id=p2 and kind=(op->>'kind')::relation_kind;
  if rel is null then
   insert into relations(tree_id,person1_id,person2_id,kind,notes,marriage_date_raw,marriage_place_id,marriage_flag)
   values(p_tree,p1,p2,(op->>'kind')::relation_kind,coalesce(op->>'note',''),nullif(op->>'marriageDateRaw',''),records_place(p_tree,op->>'marriagePlace'),
    op->>'kind'='partner' and coalesce(op->>'marriageDateRaw','')<>'') returning id into rel;
   changed:=true;
  elsif op->>'kind'='partner' then
   -- Concurrent changes to relationship details are preserved. Only fill blanks.
   update relations set
    marriage_date_raw=coalesce(nullif(marriage_date_raw,''),nullif(op->>'marriageDateRaw','')),
    marriage_place_id=coalesce(marriage_place_id,records_place(p_tree,op->>'marriagePlace')),
    marriage_flag=marriage_flag or coalesce(op->>'marriageDateRaw','')<>''
   where id=rel and ((coalesce(marriage_date_raw,'')='' and coalesce(op->>'marriageDateRaw','')<>'')
    or (marriage_place_id is null and coalesce(op->>'marriagePlace','')<>''));
   if found then changed:=true;end if;
  end if;
  results:=results||jsonb_build_array(jsonb_build_object('kind','relation','name',op->>'kind','status','applied'));
 end loop;
 for op in select value from jsonb_array_elements(coalesce(p_input->'events','[]')) loop
  person:=(resolved->>(op->>'personRef'))::uuid;
  if person is null then raise exception 'invalid_dependency'; end if;
  insert into life_events(tree_id,person_id,kind,event_date_raw,place_text,profession,residence,info)
  values(p_tree,person,(op->>'eventKind')::event_kind,op->>'eventDateRaw',coalesce(op->>'placeText',''),coalesce(op->>'profession',''),coalesce(op->>'residence',''),coalesce(op->>'info',''));
  results:=results||jsonb_build_array(jsonb_build_object('kind','event','name',op->>'eventKind','status','applied'));changed:=true;
 end loop;
 insert into sources(tree_id,title,citation,url) values(p_tree,p_input->'source'->>'title',coalesce(p_input->'source'->>'citation',''),coalesce(p_input->'source'->>'url','')) returning id into source;
 insert into person_sources(person_id,source_id) select distinct value::uuid,source from jsonb_each_text(resolved);
 scan:=nullif(p_input->>'scanId','')::uuid;
 if scan is not null then
  update record_scans set source_id=source,applied_at=now() where id=scan and tree_id=p_tree and source_id is null;
  if not found then raise exception 'scan_already_applied_or_unavailable'; end if;
 end if;
 hint:=nullif(p_input->>'hintId','')::uuid;
 if hint is not null then
  perform set_config('app.records_approval','true',true);
  update record_hints set status='accepted',decided_at=now(),decided_by=auth.uid(),source_id=source
  where id=hint and tree_id=p_tree and status='new' and external_id=p_input->>'sourceExternalId'
   and person_id in (select value::uuid from jsonb_each_text(resolved));
  if not found then raise exception 'hint_changed_or_subject_not_selected' using errcode='40001';end if;
 end if;
 results:=results||jsonb_build_array(jsonb_build_object('kind','source','name',p_input->'source'->>'title','status','applied'));
 result:=jsonb_build_object('results',results,'resolved',resolved,'applied',jsonb_array_length(results),'skipped',0,'failed',0,'treeChanged',changed,'sourceId',source,'hintId',hint);
 perform set_config('app.records_approval','true',true);
 insert into records_approvals(tree_id,key,actor_id,input,result) values(p_tree,p_key,auth.uid(),p_input,result);
 return result;
end$$;
revoke all on function records_commit(uuid,text,jsonb),records_place(uuid,text),research_visible(uuid,uuid[]),research_can_read(uuid) from public;
grant execute on function records_commit(uuid,text,jsonb),records_place(uuid,text),research_visible(uuid,uuid[]),research_can_read(uuid) to authenticated;
grant execute on function research_visible(uuid,uuid[]),research_can_read(uuid) to service_role;

create table research_spend(day date not null,scope text not null,cents integer not null default 0,primary key(day,scope));
alter table research_spend enable row level security;
revoke all on research_spend from public,anon,authenticated;
grant all on research_spend to service_role;
create function research_reserve(p_job uuid,p_token uuid,p_kind text,p_cents integer) returns boolean language plpgsql security definer set search_path=public as $$
declare j research_jobs; t uuid; limits integer[]; tree_spend integer; global_spend integer;
begin
 select * into j from research_jobs where id=p_job and lease_token=p_token and status='running' and lease_until>now() for update;
 if not found then return false; end if;
 if not exists(select 1 from research_investigations i join memberships m on m.tree_id=i.tree_id and m.user_id=j.created_by
  where i.id=j.investigation_id and m.role in ('owner','admin','editor') and not exists(
   select 1 from unnest(i.context_ids) x where not exists(select 1 from persons p where p.id=x and p.tree_id=i.tree_id and not p.hidden and p.alive=false))) then return false;end if;
 limits:=case j.tier when 'deep' then array[30,50,24,300] else array[6,10,8,50] end;
 if p_cents<0 or p_cents>300 or p_kind not in ('search','hydrate','model') then return false;end if;
 if (p_kind='search' and j.searches>=limits[1]) or (p_kind='hydrate' and j.hydrations>=limits[2]) or (p_kind='model' and j.models>=limits[3]) or j.reserved_cents+p_cents>limits[4] then return false;end if;
 select tree_id into t from research_investigations where id=j.investigation_id;
 perform pg_advisory_xact_lock(771923);
 insert into research_spend(day,scope) values(current_date,'global'),(current_date,t::text) on conflict do nothing;
 select cents into tree_spend from research_spend where day=current_date and scope=t::text;
 select cents into global_spend from research_spend where day=current_date and scope='global';
 if tree_spend+p_cents>1000 or global_spend+p_cents>5000 then return false;end if;
 update research_spend set cents=cents+p_cents where day=current_date and scope in ('global',t::text);
 update research_jobs set searches=searches+case when p_kind='search' then 1 else 0 end,
 hydrations=hydrations+case when p_kind='hydrate' then 1 else 0 end,models=models+case when p_kind='model' then 1 else 0 end,
 reserved_cents=reserved_cents+p_cents where id=p_job;
 return true;
end$$;
create function research_checkpoint(p_id uuid,p_revision integer,p_state jsonb,p_context uuid[],p_step jsonb,
 p_evidence jsonb default null,p_job uuid default null,p_token uuid default null,p_status text default 'idle') returns jsonb language plpgsql security definer set search_path=public as $$
declare i research_investigations; eid uuid; row jsonb; assessment uuid;
begin
 select * into i from research_investigations where id=p_id for update;
 if not found or i.revision<>p_revision then raise exception 'stale_investigation' using errcode='40001';end if;
 if p_job is not null then
  perform 1 from research_jobs where id=p_job and investigation_id=p_id and status='running' and lease_token=p_token and lease_until>now() for update;
  if not found then raise exception 'lease_lost';end if;
 end if;
 if exists(select 1 from unnest(p_context) x where not exists(select 1 from persons p where p.id=x and p.tree_id=i.tree_id and not p.hidden and p.alive=false)) then raise exception 'context_no_longer_visible';end if;
 if p_evidence is not null then
  eid:=(p_evidence->>'id')::uuid;
  insert into research_evidence(id,investigation_id,source_key,version,data) values(eid,p_id,p_evidence->'hit'->>'key',coalesce((p_evidence->>'version')::integer,1),p_evidence);
  if p_evidence ? 'derivedFrom' then update research_review_drafts set status='stale' where evidence_id=(p_evidence->>'derivedFrom')::uuid and investigation_id=p_id and status in ('review','deferred');end if;
  for row in select value from jsonb_array_elements(coalesce(p_evidence->'plan'->'record'->'persons','[]')) loop
   insert into research_mentions(investigation_id,evidence_id,ref,data) values(p_id,eid,row->>'ref',row);
  end loop;
  for row in select value from jsonb_array_elements(coalesce(p_evidence->'claims','[]')) loop
   insert into research_mentions(investigation_id,evidence_id,ref,data) values(p_id,eid,row->>'ref','{}') on conflict do nothing;
   insert into research_claims(id,investigation_id,evidence_id,mention_ref,field,original,uncertainty)
   values(row->>'id',p_id,eid,row->>'ref',row->>'field',row->>'original',row->>'uncertainty');
  end loop;
  if p_evidence->'plan'<>'null'::jsonb then insert into research_review_drafts(investigation_id,evidence_id,plan,hint_id) values(p_id,eid,p_evidence->'plan',(p_evidence->>'hintId')::uuid);end if;
 end if;
 delete from research_assessments where investigation_id=p_id;
 for row in select value from jsonb_array_elements(coalesce(p_state->'assessments','[]')) loop
  if not exists(select 1 from research_evidence where id=(row->>'evidenceId')::uuid and investigation_id=p_id) then raise exception 'unknown_evidence';end if;
  insert into research_assessments(investigation_id,evidence_id,mention_ref,candidate_id,status,data)
  values(p_id,(row->>'evidenceId')::uuid,row->>'mentionRef',(row->>'candidateId')::uuid,row->>'status',row) returning id into assessment;
  insert into research_dependencies(investigation_id,assessment_id,claim_id)
  select p_id,assessment,value from jsonb_array_elements_text(coalesce(row->'evidenceIds','[]'));
 end loop;
 if jsonb_array_length(coalesce(p_step->'data'->'families','[]'))>0 then
  insert into research_family_hypotheses(investigation_id,step_key,data) values(p_id,p_step->>'key',p_step->'data'->'families');
 end if;
 insert into research_steps(investigation_id,step_key,kind,data,actor_id) values(p_id,p_step->>'key',p_step->>'kind',p_step->'data',coalesce((p_step->>'actor')::uuid,(select created_by from research_jobs where id=p_job),i.created_by));
 update research_investigations set state=p_state,context_ids=p_context,revision=revision+1,status=p_status,updated_at=now() where id=p_id returning * into i;
 if p_job is not null then update research_jobs set status=case when p_status in ('complete','partial','cancelled','failed') then p_status else 'queued' end,
 lease_token=null,lease_until=null,generation=generation+1,dispatch_after=now(),updated_at=now() where id=p_job;end if;
 return to_jsonb(i);
end$$;
revoke all on function research_reserve(uuid,uuid,text,integer),research_checkpoint(uuid,integer,jsonb,uuid[],jsonb,jsonb,uuid,uuid,text) from public;
grant execute on function research_reserve(uuid,uuid,text,integer),research_checkpoint(uuid,integer,jsonb,uuid[],jsonb,jsonb,uuid,uuid,text) to service_role;

create function research_start(p_id uuid,p_revision integer,p_job uuid,p_user uuid,p_tier text) returns jsonb language plpgsql security definer set search_path=public as $$
declare i research_investigations;j research_jobs;
begin
 select * into i from research_investigations where id=p_id for update;
 if not found then raise exception 'not_found';end if;
 select * into j from research_jobs where id=p_job;
 if found then
  if j.investigation_id<>p_id or j.created_by<>p_user or j.tier<>p_tier then raise exception 'idempotency_conflict';end if;
  return to_jsonb(i);
 end if;
 if i.revision<>p_revision then raise exception 'stale_investigation' using errcode='40001';end if;
 if not exists(select 1 from memberships where tree_id=i.tree_id and user_id=p_user and role in ('owner','admin','editor')) then raise insufficient_privilege;end if;
 insert into research_jobs(id,investigation_id,created_by,tier) values(p_job,p_id,p_user,p_tier);
 update research_investigations set status='queued',revision=revision+1,updated_at=now() where id=p_id returning * into i;
 return to_jsonb(i);
end$$;
create function research_cancel(p_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare i research_investigations;begin
 select * into i from research_investigations where id=p_id for update;
 update research_jobs set status='cancelled',lease_token=null,lease_until=null where investigation_id=p_id and status in ('queued','running');
 update research_investigations set status='cancelled',revision=revision+1,updated_at=now() where id=p_id returning * into i;
 return to_jsonb(i);
end$$;
revoke all on function research_start(uuid,integer,uuid,uuid,text),research_cancel(uuid) from public;
grant execute on function research_start(uuid,integer,uuid,uuid,text),research_cancel(uuid) to service_role;

create function records_log_hint_approval() returns trigger language plpgsql security definer set search_path=public as $$
declare p persons;begin
 if current_setting('app.records_approval',true) is distinct from 'true' then return new;end if;
 if auth.uid() is null or not can_write_tree(new.tree_id) then raise insufficient_privilege;end if;
 select * into p from persons where id=new.person_id and tree_id=new.tree_id;
 insert into change_log(tree_id,actor_id,actor_name,entity_type,entity_id,person_id,person_name,person_hidden,entity_label,action,changes)
 values(new.tree_id,auth.uid(),(select display_name from profiles where id=auth.uid()),'record_hint',new.id,p.id,p.name,p.hidden,new.summary->>'eventtype','update',jsonb_build_object('decision','accepted','url',new.url));
 return new;
end$$;
create trigger records_hint_approval_log after update on record_hints for each row when(old.status is distinct from new.status) execute function records_log_hint_approval();
revoke all on function records_log_hint_approval() from public;
-- Atomic weekly scheduling: two recovery sweeps cannot schedule the same due watch.
create function research_schedule_watch(p_id uuid) returns uuid language plpgsql security definer set search_path=public as $$
declare w research_watches; i research_investigations; j uuid;
begin
 select * into w from research_watches where id=p_id for update;
 if not found or not w.enabled or w.next_run_at>now() then return null;end if;
 select * into i from research_investigations where id=w.investigation_id for update;
 if not exists(select 1 from memberships where tree_id=i.tree_id and user_id=w.created_by and role in ('owner','admin','editor'))
  or exists(select 1 from persons where id=any(i.context_ids) and (alive is distinct from false or hidden)) then
  update research_watches set enabled=false where id=p_id;return null;
 end if;
 if exists(select 1 from research_jobs where investigation_id=i.id and status in ('queued','running')) then return null;end if;
 insert into research_jobs(investigation_id,created_by,tier,watch_run) values(i.id,w.created_by,'standard',true) returning id into j;
 update research_watches set next_run_at=now()+interval '7 days' where id=p_id;
 update research_investigations set status='queued',revision=revision+1,updated_at=now() where id=i.id;
 return j;
end$$;
revoke all on function research_schedule_watch(uuid) from public;
grant execute on function research_schedule_watch(uuid) to service_role;

-- Projection and idempotency ledger are committed with the accepted source/tree.
create function records_finish_draft() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.input ? 'draftId' then
  if current_setting('app.records_approval',true) is distinct from 'true' or auth.uid() is distinct from new.actor_id then raise insufficient_privilege;end if;
  update research_review_drafts d set status='approved',result=new.result
   from research_investigations i where d.id=(new.input->>'draftId')::uuid and d.investigation_id=i.id and i.tree_id=new.tree_id;
  if not found then raise exception 'draft_not_found';end if;
 end if;
 return new;
end$$;
create trigger records_finish_draft after insert on records_approvals for each row execute function records_finish_draft();
revoke all on function records_finish_draft() from public;

commit;
