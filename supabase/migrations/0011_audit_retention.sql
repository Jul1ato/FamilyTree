-- Retention policy for deletion_audit rows to prevent unbounded growth.
-- Each row stores a full JSONB snapshot of a person + their relations,
-- which can be several KB. Without cleanup this table grows indefinitely.
--
-- Schedule via pg_cron:
--   Supabase Dashboard → Database → Cron → new job
--   Name:     purge_old_audit_rows
--   Schedule: 0 3 * * *   (3am UTC daily)
--   Command:  select purge_old_audit_rows();

create or replace function purge_old_audit_rows()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Purge rows that have been restored and are older than 90 days.
  -- (They are no longer actionable; the person is back in the tree.)
  delete from deletion_audit
  where restored_at is not null
    and restored_at < now() - interval '90 days';

  -- Per-tree safety cap: keep only the 500 most recent unrestored rows.
  -- Normal use produces far fewer rows; this guards against runaway scripts.
  delete from deletion_audit
  where id in (
    select id
    from (
      select id,
             row_number() over (partition by tree_id order by deleted_at desc) as rn
      from deletion_audit
      where restored_at is null
    ) ranked
    where rn > 500
  );
end;
$$;
