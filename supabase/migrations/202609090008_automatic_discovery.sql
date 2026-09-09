begin;
create table branch_discovery_settings (
 tree_id uuid primary key references trees(id) on delete cascade, enabled boolean not null default false,
 enabled_by uuid not null references auth.users(id), initial_at timestamptz, next_scan_at timestamptz not null default now()
);
alter table research_jobs add column automatic boolean not null default false;
alter table research_jobs add column initial_discovery boolean not null default false;
alter table branch_discovery_settings enable row level security;
create policy discovery_settings_read on branch_discovery_settings for select using(is_tree_member(tree_id));
revoke all on branch_discovery_settings from public,anon,authenticated;
grant select on branch_discovery_settings to authenticated;
grant all on branch_discovery_settings to service_role;
create function branch_discovery_toggle(p_tree uuid,p_enabled boolean) returns void language plpgsql security definer set search_path=public as $$
begin
 if auth.uid() is null or not exists(select 1 from memberships where tree_id=p_tree and user_id=auth.uid() and role in ('owner','admin')) then raise insufficient_privilege;end if;
 insert into branch_discovery_settings(tree_id,enabled,enabled_by) values(p_tree,p_enabled,auth.uid())
 on conflict(tree_id) do update set enabled=p_enabled,enabled_by=auth.uid(),next_scan_at=now();
 -- Disabling preserves evidence, and cancellation prevents the next external action.
 if not p_enabled then
  update research_jobs j set status='cancelled',lease_token=null,lease_until=null from research_investigations i
   where j.investigation_id=i.id and i.tree_id=p_tree and j.automatic and j.status in ('queued','running');
  update research_investigations i set status='cancelled',revision=revision+1 where i.tree_id=p_tree and i.status in ('queued','running')
   and not exists(select 1 from research_jobs j where j.investigation_id=i.id and j.status in ('queued','running'));
 end if;
end$$;

create function branch_schedule(p_tree uuid,p_person uuid default null,p_watch uuid default null) returns uuid language plpgsql security definer set search_path=public as $$
declare s branch_discovery_settings;i research_investigations;w research_watches;j uuid;person persons;is_initial boolean;budget integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_tree::text,42));
 select * into s from branch_discovery_settings where tree_id=p_tree for update;
 if not found or not s.enabled then return null;end if;
 if not exists(select 1 from memberships where tree_id=p_tree and user_id=s.enabled_by and role in ('owner','admin','editor')) then return null;end if;
 if exists(select 1 from tree_ai_settings where tree_id=p_tree and (not hints_enabled or not ('openarch'=any(enabled_providers)))) then return null;end if;
 is_initial:=s.initial_at is null and p_watch is null;
 if not is_initial and (select count(*) from research_jobs jobrow join research_investigations inv on inv.id=jobrow.investigation_id
   where inv.tree_id=p_tree and (jobrow.automatic or jobrow.watch_run) and not jobrow.initial_discovery and jobrow.created_at>now()-interval '7 days')>=2 then return null;end if;
 if (select count(*) from branch_proposals where tree_id=p_tree and status in ('review','stale'))+
    (select count(*) from research_jobs jobrow join research_investigations inv on inv.id=jobrow.investigation_id where inv.tree_id=p_tree and jobrow.automatic and jobrow.status in ('queued','running'))>=3 then return null;end if;
 select coalesce(sum(cents),0) into budget from research_spend where scope='automatic:'||p_tree and day>=date_trunc('month',current_date)::date;
 if budget>=500 then return null;end if;
 if p_watch is not null then
  select * into w from research_watches where id=p_watch and enabled and next_run_at<=now() for update;
  if not found then return null;end if;
  select * into i from research_investigations where id=w.investigation_id and tree_id=p_tree for update;
  if not found or exists(select 1 from research_jobs where investigation_id=i.id and status in ('queued','running')) then return null;end if;
 else
  select * into person from persons where id=p_person and tree_id=p_tree and alive=false and not hidden;
  if not found or exists(select 1 from research_investigations where tree_id=p_tree and person_id=p_person) then return null;end if;
  insert into research_investigations(tree_id,created_by,person_id,title,context_ids,state)
   values(p_tree,s.enabled_by,p_person,'Onderzoek de ontbrekende familietak van '||left(person.name,240),array[p_person],
   jsonb_build_object('hits','[]'::jsonb,'searches','[]'::jsonb,'assessments','[]'::jsonb,'messages','[]'::jsonb,'notes','','outcome','')) returning * into i;
 end if;
 if exists(select 1 from unnest(i.context_ids) x where not exists(select 1 from persons where id=x and tree_id=p_tree and alive=false and not hidden)) then return null;end if;
 insert into research_jobs(investigation_id,created_by,tier,watch_run,automatic,initial_discovery)
  values(i.id,s.enabled_by,'standard',p_watch is not null,true,is_initial) returning id into j;
 update research_investigations set status='queued',revision=revision+1,updated_at=now() where id=i.id;
 update branch_discovery_settings set initial_at=coalesce(initial_at,now()),next_scan_at=now()+interval '1 day' where tree_id=p_tree;
 if p_watch is not null then update research_watches set next_run_at=now()+interval '7 days' where id=p_watch;end if;
 return j;
end$$;
create or replace function research_schedule_watch(p_id uuid) returns uuid language plpgsql security definer set search_path=public as $$
declare t uuid;begin
 select i.tree_id into t from research_watches w join research_investigations i on i.id=w.investigation_id where w.id=p_id;
 if t is null then return null;end if;
 return branch_schedule(t,null,p_id);
end$$;

-- Keep the existing per-call, per-job, daily-tree and global accounting intact.
alter function research_reserve(uuid,uuid,text,integer) rename to research_reserve_base;
create function research_reserve(p_job uuid,p_token uuid,p_kind text,p_cents integer) returns boolean language plpgsql security definer set search_path=public as $$
declare j research_jobs;t uuid;spent integer;ok boolean;
begin
 select * into j from research_jobs where id=p_job for update;
 if not found then return false;end if;
 if j.automatic or j.watch_run then
  select tree_id into t from research_investigations where id=j.investigation_id;
  if not exists(select 1 from branch_discovery_settings where tree_id=t and enabled) then return false;end if;
  if exists(select 1 from tree_ai_settings where tree_id=t and not hints_enabled) then return false;end if;
  if (select count(*) from branch_proposals where tree_id=t and status in ('review','stale'))>=3 then return false;end if;
  perform pg_advisory_xact_lock(771923);
  select coalesce(sum(cents),0) into spent from research_spend where scope='automatic:'||t and day>=date_trunc('month',current_date)::date;
  if p_cents<0 or spent>=500 or spent+p_cents>500 then return false;end if;
 end if;
 ok:=research_reserve_base(p_job,p_token,p_kind,p_cents);
 if ok and (j.automatic or j.watch_run) then
  insert into research_spend(day,scope,cents) values(current_date,'automatic:'||t,p_cents)
   on conflict(day,scope) do update set cents=research_spend.cents+excluded.cents;
 end if;
 return ok;
end$$;
revoke all on function branch_discovery_toggle(uuid,boolean),branch_schedule(uuid,uuid,uuid),research_schedule_watch(uuid),research_reserve_base(uuid,uuid,text,integer),research_reserve(uuid,uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function branch_discovery_toggle(uuid,boolean) to authenticated;
grant execute on function branch_schedule(uuid,uuid,uuid),research_schedule_watch(uuid),research_reserve(uuid,uuid,text,integer) to service_role;
commit;
