-- Death date ⇒ deceased status, and fix ISO date decoding.
--
-- 1. Edit form writes YYYY[-MM[-DD]] into *_raw. decode_haza_date only
--    understood Haza packed ints / bare years / DD-MM-YYYY, so saving a
--    form date nullified birth_date / death_date. Pass ISO through.
-- 2. Any non-empty death date forces persons.alive = false.

begin;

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

  -- ISO from the edit form (YYYY-MM-DD / YYYY-MM).
  if trimmed ~ '^\d{4}-\d{2}-\d{2}$' then
    return trimmed;
  end if;
  if trimmed ~ '^\d{4}-\d{2}$' then
    return trimmed;
  end if;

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

  -- Haza-packed integer — the common import case.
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

  return null;
end;
$$;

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

  -- Any non-empty death date (raw or decoded) implies deceased.
  if (new.death_date_raw is not null and btrim(new.death_date_raw) <> '')
     or new.death_date is not null then
    new.alive := false;
  end if;

  return new;
end;
$$;

-- Re-decode rows whose raw value is already ISO but decoded column was
-- wiped by the old decoder (form saves before this migration).
update persons
set birth_date_raw = birth_date_raw
where birth_date_raw is not null
  and birth_date_raw ~ '^\d{4}(-\d{2})?(-\d{2})?$'
  and birth_date is distinct from decode_haza_date(birth_date_raw);

update persons
set death_date_raw = death_date_raw
where death_date_raw is not null
  and death_date_raw ~ '^\d{4}(-\d{2})?(-\d{2})?$'
  and death_date is distinct from decode_haza_date(death_date_raw);

-- Backfill: anyone with a death date who is not already marked deceased.
update persons
set alive = false
where alive is distinct from false
  and (
    (death_date_raw is not null and btrim(death_date_raw) <> '')
    or death_date is not null
  );

commit;
