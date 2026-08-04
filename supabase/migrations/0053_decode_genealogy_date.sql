-- Teach the date decoder the GEDCOM date grammar.
--
-- Every decoded date column in this database (persons.birth_date /
-- death_date, relations.marriage_date / end_date, life_events.event_date /
-- event_date_end) is derived by a BEFORE INSERT/UPDATE trigger from its
-- `*_raw` sibling, via decode_haza_date(). That function understands four
-- things: ISO, DD-MM-YYYY, a bare year, and the Haza packed integer. A
-- GEDCOM import writes raws like `12 JAN 1890`, `ABT 1750` and
-- `BET 1712 AND 1715`, all of which decode to null today — so a GEDCOM
-- tree would land with every date column blank and every screen showing
-- an empty birthday.
--
-- The new decode_genealogy_date() calls decode_haza_date() FIRST and only
-- tries the GEDCOM grammar when that returns null. Legacy compatibility is
-- therefore true by construction rather than by inspection: any raw the
-- old decoder understood decodes identically, because it is the same
-- function running first. The GEDCOM-only forms all contain letters,
-- slashes or parentheses, so they could never have hit the numeric paths
-- anyway, and a bare year takes the same branch either way.
--
-- Consequence: zero rows are rewritten. This migration deliberately does
-- NOT re-run the sync triggers over existing data — there is nothing to
-- fix, and a 13k-row rewrite would bump every updated_at and force a
-- cache miss on every connected client for no benefit.
--
-- The three trigger function bodies below are copied VERBATIM from their
-- current definitions (0036 for persons, 0037 for relations, 0024 for
-- life_events) with exactly one change each: the decode call. In
-- particular sync_person_decoded_dates keeps its `alive := false` block —
-- dropping it here would silently resurrect every deceased person on
-- their next edit.

begin;

-- ─── GEDCOM date grammar ──────────────────────────────────────────────
--
-- Returns the ISO anchor date (the first date of a range or period), or
-- null when the value is not a Gregorian date we can reduce without
-- guessing. Null is a correct answer: the raw column still holds the
-- original, and the app renders that.

create or replace function decode_genealogy_date(raw text)
returns text
language plpgsql
immutable
as $$
declare
  legacy   text;
  s        text;
  m        text[];
  months   text[] := array['JAN','FEB','MAR','APR','MAY','JUN',
                           'JUL','AUG','SEP','OCT','NOV','DEC'];
  mon_idx  int;
  y        int;
  d        int;
begin
  if raw is null then return null; end if;

  -- Everything the old decoder understood, decoded exactly as before.
  legacy := decode_haza_date(raw);
  if legacy is not null then return legacy; end if;

  s := upper(btrim(raw));
  if s = '' then return null; end if;

  -- A non-Gregorian calendar escape (@#DJULIAN@, @#DHEBREW@, …) needs a
  -- calendar conversion we do not have. Decline rather than pretend.
  if s ~ '@#D' and s !~ '@#DGREGORIAN@' then return null; end if;
  s := btrim(regexp_replace(s, '@#D[^@]*@', ' ', 'g'));

  -- A bare date phrase carries no machine-readable date at all.
  if s ~ '^\(.*\)$' then return null; end if;

  -- INT <date> (<phrase>) — the date part is authoritative.
  if s ~ '^INT\s' then
    s := btrim(regexp_replace(regexp_replace(s, '^INT\s+', ''), '\s*\([^)]*\)\s*$', ''));
  end if;

  -- Ranges and periods anchor on their first date, matching what the
  -- TypeScript parser stores and what the timeline sorts by.
  if s ~ '^BET\s+.+\s+AND\s+' then
    s := btrim((regexp_match(s, '^BET\s+(.+?)\s+AND\s+.+$'))[1]);
  elsif s ~ '^FROM\s' then
    s := btrim((regexp_match(s, '^FROM\s+(.+?)(?:\s+TO\s+.+)?$'))[1]);
  end if;

  -- Approximation and boundary qualifiers do not change the anchor date;
  -- the qualifier itself lives on in the raw column.
  s := btrim(regexp_replace(s, '^(ABT|CAL|EST|BEF|AFT|TO)\s+', ''));

  -- Dual year (1749/50) — the first year is the one every other system
  -- stores. Applied before the shapes below so they see a plain year.
  s := regexp_replace(s, '(\d{3,4})/\d{1,4}', '\1', 'g');

  -- D MON YYYY
  m := regexp_match(s, '^(\d{1,2})\s+([A-Z]{3})[.,]?\s+(\d{1,4})$');
  if m is not null then
    mon_idx := array_position(months, m[2]);
    y := m[3]::int;
    d := m[1]::int;
    if mon_idx is not null and y between 1 and 2100 and d between 1 and 31 then
      return to_char(y, 'FM0000') || '-' || to_char(mon_idx, 'FM00')
             || '-' || to_char(d, 'FM00');
    end if;
    return null;
  end if;

  -- MON YYYY
  m := regexp_match(s, '^([A-Z]{3})[.,]?\s+(\d{1,4})$');
  if m is not null then
    mon_idx := array_position(months, m[1]);
    y := m[2]::int;
    if mon_idx is not null and y between 1 and 2100 then
      return to_char(y, 'FM0000') || '-' || to_char(mon_idx, 'FM00');
    end if;
    return null;
  end if;

  -- A bare year that reached us with a qualifier stripped ("ABT 1750").
  if s ~ '^\d{1,4}$' then
    y := s::int;
    if y between 1 and 2100 then return to_char(y, 'FM0000'); end if;
  end if;

  return null;
end;
$$;

-- ─── Trigger bodies, decode call swapped ──────────────────────────────

-- Verbatim from 0036, including the alive block (0036:81-85).
create or replace function sync_person_decoded_dates()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT'
     or new.birth_date_raw is distinct from old.birth_date_raw then
    new.birth_date := decode_genealogy_date(new.birth_date_raw);
  end if;
  if tg_op = 'INSERT'
     or new.death_date_raw is distinct from old.death_date_raw then
    new.death_date := decode_genealogy_date(new.death_date_raw);
  end if;

  -- Any non-empty death date (raw or decoded) implies deceased.
  if (new.death_date_raw is not null and btrim(new.death_date_raw) <> '')
     or new.death_date is not null then
    new.alive := false;
  end if;

  return new;
end;
$$;

-- Verbatim from 0037.
create or replace function sync_relation_decoded_date()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT'
     or new.marriage_date_raw is distinct from old.marriage_date_raw then
    new.marriage_date := decode_genealogy_date(new.marriage_date_raw);
  end if;
  if tg_op = 'INSERT'
     or new.end_date_raw is distinct from old.end_date_raw then
    new.end_date := decode_genealogy_date(new.end_date_raw);
  end if;
  return new;
end;
$$;

-- Verbatim from 0024.
create or replace function sync_life_event_decoded_date()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT'
     or new.event_date_raw is distinct from old.event_date_raw then
    new.event_date := decode_genealogy_date(new.event_date_raw);
  end if;
  if tg_op = 'INSERT'
     or new.event_date_end_raw is distinct from old.event_date_end_raw then
    new.event_date_end := decode_genealogy_date(new.event_date_end_raw);
  end if;
  return new;
end;
$$;

-- The triggers themselves are unchanged: `create or replace function`
-- swaps the body under the existing trigger definitions.

commit;
