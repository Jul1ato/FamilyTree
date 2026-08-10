-- Backfill persons.birth_date / persons.death_date for rows edited during
-- a gap where the decoder trigger didn't understand ISO dates.
--
-- Between 2026-07-28 and 2026-08-03, sync_person_decoded_dates() called
-- decode_haza_date(), which only handled the packed Haza-integer and a
-- few legacy shapes — not the plain "YYYY-MM-DD" the app's edit form
-- writes into birth_date_raw/death_date_raw. Any person edited in that
-- window got a raw date saved correctly but an empty decoded date, so
-- the viewer (which reads the decoded column) showed no date at all.
--
-- Migration 0053 (2026-08-04) fixed the decoder (decode_genealogy_date),
-- but the trigger only re-decodes when the raw value itself changes, so
-- rows written during the gap never healed on their own. This is a
-- one-time repair for the rows still drifted from what the current
-- decoder would produce. The where-clause self-scopes to drifted rows
-- only (8 at time of writing), so unaffected rows' updated_at is left
-- untouched.

begin;

update persons
set birth_date = decode_genealogy_date(birth_date_raw),
    death_date = decode_genealogy_date(death_date_raw)
where birth_date is distinct from decode_genealogy_date(birth_date_raw)
   or death_date is distinct from decode_genealogy_date(death_date_raw);

commit;
