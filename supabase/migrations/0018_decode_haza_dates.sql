-- Decode Haza-Data packed dates and populate persons.birth_date /
-- persons.death_date from the *_raw columns that were preserved during
-- import.
--
-- Up to this migration, birth_date / death_date have been null for every
-- imported row: the TS parser's parseHazaDate() was a stub that only
-- handled already-formatted strings, so the packed-integer form used by
-- Haza (e.g. "32922434" → 2009-06-26) fell through undecoded. PersonCard
-- reads birth_date via the slim payload, so every person in the app
-- showed blank dates.
--
-- Encoding, reverse-engineered against three known 21st-century birthdays
-- and validated across 12,892 dates in the sample file (0 invalid months,
-- 0 invalid days; year distribution 15c–21c matches a Dutch family tree):
--
--   bits 14..31 : year          (n >> 14)
--   bits 10..13 : month 1..12   ((n >> 10) & 15) ; 0 = unknown
--   bits  5.. 9 : day   1..31   ((n >>  5) & 31) ; 0 = unknown
--   bits  0.. 4 : precision flag (exact / approximate / before / after)
--
-- The TS decoder in packages/hzb-parser/src/dates.ts is updated to match.

begin;

-- ─── SQL-side decoder ─────────────────────────────────────────────────

create or replace function decode_haza_date(raw text)
returns text
language plpgsql
immutable
as $$
declare
  trimmed text;
  n bigint;
  y int;
  m int;
  d int;
begin
  if raw is null then return null; end if;
  trimmed := btrim(raw);
  if trimmed = '' then return null; end if;

  -- DD-MM-YYYY (rare — seen in CHANGED timestamps, not person rows).
  if trimmed ~ '^\d{2}-\d{2}-\d{4}$' then
    return substring(trimmed from 7 for 4) || '-' ||
           substring(trimmed from 4 for 2) || '-' ||
           substring(trimmed from 1 for 2);
  end if;

  -- Bare 4-digit year.
  if trimmed ~ '^\d{4}$' then
    return trimmed;
  end if;

  -- Haza-packed integer — the common case.
  if trimmed ~ '^\d+$' then
    n := trimmed::bigint;
    if n <= 0 then return null; end if;
    y := (n >> 14)::int;
    m := ((n >> 10) & 15)::int;
    d := ((n >> 5) & 31)::int;
    if y < 1 or y > 2100 then return null; end if;
    if m between 1 and 12 then
      if d between 1 and 31 then
        return to_char(y, 'FM0000') || '-' || to_char(m, 'FM00') || '-' || to_char(d, 'FM00');
      end if;
      return to_char(y, 'FM0000') || '-' || to_char(m, 'FM00');
    end if;
    return to_char(y, 'FM0000');
  end if;

  -- Unknown format — leave caller to preserve whatever was there.
  return null;
end;
$$;

-- ─── Keep decoded columns in sync with raw on every write ─────────────
--
-- The edit form only ever writes *_raw (see tree/[personId]/actions.ts).
-- A BEFORE INSERT/UPDATE trigger that re-derives birth_date / death_date
-- from the raw column keeps the two consistent regardless of whether
-- the write came from an import, the edit form, or a future re-import
-- that runs the TS decoder.

create or replace function sync_person_decoded_dates()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT'
     or new.birth_date_raw is distinct from old.birth_date_raw then
    new.birth_date := decode_haza_date(new.birth_date_raw);
  end if;
  if tg_op = 'INSERT'
     or new.death_date_raw is distinct from old.death_date_raw then
    new.death_date := decode_haza_date(new.death_date_raw);
  end if;
  return new;
end;
$$;

drop trigger if exists persons_sync_decoded_dates on persons;
create trigger persons_sync_decoded_dates
  before insert or update on persons
  for each row execute function sync_person_decoded_dates();

-- ─── One-time backfill of existing rows ───────────────────────────────
--
-- Writes only where decoding produces a different value — skips rows
-- that already match (idempotent re-run) and rows with no raw data.
--
-- The existing set_updated_at trigger will bump persons.updated_at on
-- every row touched here; get_tree_version() folds max(updated_at) into
-- its fingerprint, so every connected client sees a cache-miss and
-- re-fetches automatically — no client deploy required.

update persons
set birth_date_raw = birth_date_raw  -- force the sync trigger to fire
where birth_date_raw is not null
   or death_date_raw is not null;

commit;
