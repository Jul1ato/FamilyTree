-- Polish is an additive language option. Existing nl/en preferences stay unchanged.
begin;
alter table public.profiles drop constraint if exists profiles_locale_check;
alter table public.profiles add constraint profiles_locale_check check (locale in ('nl','en','pl'));
alter table public.record_hints drop constraint if exists record_hints_explanation_locale_check;
alter table public.record_hints add constraint record_hints_explanation_locale_check check (explanation_locale in ('nl','en','pl'));
alter table public.research_jobs drop constraint if exists research_jobs_locale_check;
alter table public.research_jobs add constraint research_jobs_locale_check check (locale in ('nl','en','pl'));

-- Auth hooks may run before the profile is visible. Store the same validated
-- signup preference as the hook uses; never copy arbitrary metadata into locale.
create or replace function public.ensure_profile_for_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, locale)
  values (new.id, case when new.raw_user_meta_data->>'locale' in ('nl','en','pl')
    then new.raw_user_meta_data->>'locale' else 'nl' end)
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function research_start_v2(p_id uuid,p_revision integer,p_job uuid,p_user uuid,p_tier text,p_budget integer,p_locale text,p_scope jsonb,p_previous uuid default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb; j research_jobs; t uuid;
begin
 if p_budget is null or p_budget not between 10 and 1000 or p_locale is null or p_locale not in ('en','nl','pl') or jsonb_typeof(p_scope) is distinct from 'object' then raise exception 'invalid_run_settings';end if;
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

commit;
