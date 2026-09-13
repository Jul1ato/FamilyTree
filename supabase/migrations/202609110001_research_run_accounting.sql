-- Additive rollout: existing jobs and scheduled jobs remain on ledger version 1.
alter table research_jobs
 add column accounting_version integer not null default 1 check(accounting_version in (1,2)),
 add column budget_cents integer check (budget_cents between 10 and 1000),
 add column locale text check (locale in ('en','nl')),
 add column research_scope jsonb,
 add column previous_job_id uuid references research_jobs(id),
 add column cost_nanos bigint not null default 0,
 add column pending_nanos bigint not null default 0,
 add constraint research_job_ledger_valid check(cost_nanos>=0 and pending_nanos>=0 and (accounting_version=1 or budget_cents is not null));

create table research_attempts (
 id uuid primary key,
 job_id uuid not null references research_jobs(id),
 day date not null default current_date,
 provider text not null check(provider in ('anthropic','openai')),
 model text not null, pricing_version text not null,
 reserved_nanos bigint not null check(reserved_nanos >= 0),
 cost_nanos bigint check(cost_nanos >= 0),
 outcome text not null default 'pending' check(outcome in ('pending','unknown','succeeded','refused','rejected')),
 usage jsonb, request_id text,
 created_at timestamptz not null default now(), settled_at timestamptz
);
create index research_attempts_job on research_attempts(job_id);
alter table research_attempts enable row level security;
revoke all on research_attempts from public,anon,authenticated;
grant select,insert,update on research_attempts to service_role;
create table research_usage_days(day date not null, scope text not null, nanos bigint not null default 0 check(nanos>=0), primary key(day,scope));
alter table research_usage_days enable row level security;
revoke all on research_usage_days from public,anon,authenticated;
grant all on research_usage_days to service_role;

create function research_start_v2(p_id uuid,p_revision integer,p_job uuid,p_user uuid,p_tier text,p_budget integer,p_locale text,p_scope jsonb,p_previous uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb; j research_jobs; t uuid;
begin
 if p_budget is null or p_budget not between 10 and 1000 or p_locale is null or p_locale not in ('en','nl') or jsonb_typeof(p_scope) is distinct from 'object' then raise exception 'invalid_run_settings';end if;
 -- research_start owns the investigation lock and checks membership, revision and idempotency.
 result:=research_start(p_id,p_revision,p_job,p_user,p_tier);
 select * into j from research_jobs where id=p_job for update;
 if j.accounting_version=2 then
  if j.budget_cents<>p_budget or j.locale<>p_locale or j.research_scope<>p_scope or j.previous_job_id is distinct from p_previous then raise exception 'idempotency_conflict';end if;
  return result;
 end if;
 if j.models>0 or j.searches>0 or j.status<>'queued' then raise exception 'legacy_job_in_progress';end if;
 if p_previous is not null and not exists(select 1 from research_jobs where id=p_previous and investigation_id=p_id and status not in ('queued','running')) then raise exception 'invalid_previous_job';end if;
 select tree_id into t from research_investigations where id=p_id;
 perform pg_advisory_xact_lock(771923);
 if coalesce((select nanos from research_usage_days where day=current_date and scope=t::text),0)+coalesce((select cents::bigint*10000000 from research_spend where day=current_date and scope=t::text),0)+p_budget::bigint*10000000>10000000000 then raise exception 'tree_daily_budget_reached';end if;
 if coalesce((select nanos from research_usage_days where day=current_date and scope='global'),0)+coalesce((select cents::bigint*10000000 from research_spend where day=current_date and scope='global'),0)+p_budget::bigint*10000000>50000000000 then raise exception 'global_daily_budget_reached';end if;
 update research_jobs set accounting_version=2,budget_cents=p_budget,locale=p_locale,research_scope=p_scope,previous_job_id=p_previous where id=p_job;
 return result;
end$$;

create function research_attempt_reserve(p_job uuid,p_token uuid,p_attempt uuid,p_provider text,p_model text,p_pricing text,p_reserved bigint)
returns text language plpgsql security definer set search_path=public as $$
declare j research_jobs;t uuid;a research_attempts;
begin
 select * into j from research_jobs where id=p_job for update;
 if not found or j.accounting_version<>2 or j.status<>'running' or j.lease_token is distinct from p_token or p_token is null or j.lease_until is null or j.lease_until<=now() then return 'lease_lost';end if;
 if not exists(select 1 from research_investigations i join memberships m on m.tree_id=i.tree_id and m.user_id=j.created_by where i.id=j.investigation_id and m.role in ('owner','admin','editor') and not exists(select 1 from unnest(i.context_ids) x where not exists(select 1 from persons p where p.id=x and p.tree_id=i.tree_id and not p.hidden and p.alive=false))) then return 'context_no_longer_visible';end if;
 if p_reserved is null or p_reserved<0 or p_reserved>3000000000 then return 'invalid_reservation';end if;
 select * into a from research_attempts where id=p_attempt;
 if found then
  if a.job_id<>p_job or a.provider<>p_provider or a.model<>p_model or a.reserved_nanos<>p_reserved or a.pricing_version<>p_pricing then return 'idempotency_conflict';end if;
  return 'already_reserved'; -- never authorize a second provider request for the same attempt
 end if;
 if j.cost_nanos+j.pending_nanos+p_reserved>j.budget_cents::bigint*10000000 then return 'budget_reached';end if;
 select tree_id into t from research_investigations where id=j.investigation_id;
 perform pg_advisory_xact_lock(771923);
 insert into research_usage_days(day,scope) values(current_date,'global'),(current_date,t::text) on conflict do nothing;
 if (select nanos from research_usage_days where day=current_date and scope=t::text)+coalesce((select cents::bigint*10000000 from research_spend where day=current_date and scope=t::text),0)+p_reserved>10000000000 then return 'tree_daily_budget_reached';end if;
 if (select nanos from research_usage_days where day=current_date and scope='global')+coalesce((select cents::bigint*10000000 from research_spend where day=current_date and scope='global'),0)+p_reserved>50000000000 then return 'global_daily_budget_reached';end if;
 insert into research_attempts(id,job_id,provider,model,pricing_version,reserved_nanos) values(p_attempt,p_job,p_provider,p_model,p_pricing,p_reserved);
 update research_jobs set pending_nanos=pending_nanos+p_reserved where id=p_job;
 update research_usage_days set nanos=nanos+p_reserved where day=current_date and scope in ('global',t::text);
 return 'ok';
end$$;

create function research_attempt_settle(p_attempt uuid,p_cost bigint,p_outcome text,p_usage jsonb,p_request text)
returns void language plpgsql security definer set search_path=public as $$
declare a research_attempts;t uuid;j uuid;
begin
 select job_id into j from research_attempts where id=p_attempt;
 if not found then raise exception 'attempt_missing';end if;
 -- Same lock order as reserve; settlement remains valid after cancellation/lease expiry.
 perform 1 from research_jobs where id=j for update;
 perform pg_advisory_xact_lock(771923);
 select * into a from research_attempts where id=p_attempt for update;
 if a.cost_nanos is not null then
  if a.cost_nanos is distinct from p_cost or a.outcome<>p_outcome then raise exception 'settlement_conflict';end if;
  return;
 end if;
 if p_cost is null then
  update research_attempts set outcome='unknown',usage=p_usage,request_id=p_request where id=p_attempt;
  return;
 end if;
 if p_cost<0 or p_outcome not in ('succeeded','refused','rejected') then raise exception 'invalid_settlement';end if;
 select i.tree_id into t from research_jobs j join research_investigations i on i.id=j.investigation_id where j.id=a.job_id;
 update research_attempts set cost_nanos=p_cost,outcome=p_outcome,usage=p_usage,request_id=p_request,settled_at=now() where id=p_attempt;
 update research_jobs set cost_nanos=cost_nanos+p_cost,pending_nanos=pending_nanos-a.reserved_nanos where id=a.job_id;
 update research_usage_days set nanos=nanos+p_cost-a.reserved_nanos where day=a.day and scope in ('global',t::text);
end$$;

-- Preserve old reservations and count limits, but include both ledgers in daily enforcement.
alter function research_reserve(uuid,uuid,text,integer) rename to research_reserve_legacy;
create function research_reserve(p_job uuid,p_token uuid,p_kind text,p_cents integer) returns boolean language plpgsql security definer set search_path=public as $$
declare j research_jobs;t uuid;limits integer[];
begin
 select * into j from research_jobs where id=p_job for update;
 if not found then return false;end if;
 perform pg_advisory_xact_lock(771923);
 select tree_id into t from research_investigations where id=j.investigation_id;
 if coalesce((select nanos from research_usage_days where day=current_date and scope=t::text),0)+coalesce((select cents::bigint*10000000 from research_spend where day=current_date and scope=t::text),0)+p_cents::bigint*10000000>10000000000 or coalesce((select nanos from research_usage_days where day=current_date and scope='global'),0)+coalesce((select cents::bigint*10000000 from research_spend where day=current_date and scope='global'),0)+p_cents::bigint*10000000>50000000000 then raise exception 'daily_budget_reached';end if;
 if j.accounting_version=1 then return research_reserve_legacy(p_job,p_token,p_kind,p_cents);end if;
 if p_cents<>0 then raise exception 'attempt_reservation_required';end if;
 limits:=case j.tier when 'deep' then array[30,50,24] else array[6,10,8] end;
 if (p_kind='search' and j.searches>=limits[1]) or (p_kind='hydrate' and j.hydrations>=limits[2]) or (p_kind='model' and j.models>=limits[3]) then raise exception 'step_limit_reached';end if;
 return research_reserve_legacy(p_job,p_token,p_kind,0);
end$$;
revoke all on function research_start_v2(uuid,integer,uuid,uuid,text,integer,text,jsonb,uuid),research_attempt_reserve(uuid,uuid,uuid,text,text,text,bigint),research_attempt_settle(uuid,bigint,text,jsonb,text),research_reserve(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function research_start_v2(uuid,integer,uuid,uuid,text,integer,text,jsonb,uuid),research_attempt_reserve(uuid,uuid,uuid,text,text,text,bigint),research_attempt_settle(uuid,bigint,text,jsonb,text),research_reserve(uuid,uuid,text,integer) to service_role;

revoke all on function research_reserve_legacy(uuid,uuid,text,integer) from public,anon,authenticated,service_role;
