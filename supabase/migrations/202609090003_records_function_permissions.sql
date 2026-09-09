begin;

-- Hosted Supabase grants EXECUTE directly to anon/authenticated/service_role
-- on new functions. Revoking PUBLIC alone does not remove those grants.
revoke all on function
 research_claim_job(uuid,uuid,integer),
 research_reserve(uuid,uuid,text,integer),
 research_checkpoint(uuid,integer,jsonb,uuid[],jsonb,jsonb,uuid,uuid,text),
 research_start(uuid,integer,uuid,uuid,text),
 research_cancel(uuid),
 research_schedule_watch(uuid),
 records_commit(uuid,text,jsonb),
 records_place(uuid,text),
 records_assert_draft(uuid,uuid,jsonb,jsonb),
 research_visible(uuid,uuid[]),
 research_can_read(uuid),
 records_log_hint_approval(),
 records_finish_draft()
from public, anon, authenticated, service_role;

grant execute on function
 research_claim_job(uuid,uuid,integer),
 research_reserve(uuid,uuid,text,integer),
 research_checkpoint(uuid,integer,jsonb,uuid[],jsonb,jsonb,uuid,uuid,text),
 research_start(uuid,integer,uuid,uuid,text),
 research_cancel(uuid),
 research_schedule_watch(uuid)
to service_role;

grant execute on function
 records_commit(uuid,text,jsonb),
 records_place(uuid,text),
 records_assert_draft(uuid,uuid,jsonb,jsonb)
to authenticated;

grant execute on function research_visible(uuid,uuid[]), research_can_read(uuid)
to authenticated, service_role;

-- Trigger functions are invoked by their triggers, not through the public RPC API.
commit;
