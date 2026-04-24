-- Actually backfill persons.birth_date / death_date from the raw
-- columns. Migration 0018 tried to do this by writing birth_date_raw
-- back to itself and relying on the sync_person_decoded_dates trigger,
-- but the trigger's `new.*_raw is distinct from old.*_raw` guard
-- correctly saw no change and skipped the decode — leaving every
-- decoded column null. Clients still re-fetched (set_updated_at bumps
-- unconditionally so tree_version shifted) but saw the same blanks.
--
-- This migration bypasses the trigger and writes decoded values
-- directly. The trigger itself stays in place for future writes where
-- the raw column actually changes (edit form, re-imports).

begin;

update persons
set birth_date = decode_haza_date(birth_date_raw),
    death_date = decode_haza_date(death_date_raw)
where birth_date_raw is not null
   or death_date_raw is not null;

commit;
