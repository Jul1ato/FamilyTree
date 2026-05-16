-- Normalize Dutch / French / German surname particles in persons.surname
-- (and the matching `persons.name` full-name column) to their canonical
-- leading-particle form.
--
-- The Haza CSV stores multi-word surnames with the particle inverted after
-- a comma — "Groot, de", "Berg, van der", "Hart, 't". The importer up to
-- this point stored those verbatim. Canonical form is particle-first and
-- lowercase: "de Groot", "van der Berg", "'t Hart".
--
-- Particle list (21 tokens observed in the real data), longest-first so
-- "van der" wins over "van": van der, van den, van 't, van de, in 't,
-- in de, bij de, de la, 't, den, der, ten, ter, van, de, du, le, von.
--
-- Safety: pre-migration snapshot lives in persons_name_backup_0021 — any
-- row can be individually reverted via:
--   update persons p set name = b.name_before, surname = b.surname_before
--     from persons_name_backup_0021 b where p.id = b.id;
--
-- The `name` rewrite tries two rules in order:
--   1. Raw inverted surname is a substring of `name` (full name ends with
--      ", de") — splice the canonical form in place.
--   2. `name` already has the particle in canonical position but with
--      non-canonical capitalization ("Jan Du Boy" vs canonical "du Boy") —
--      case-insensitive replace to lowercase the particle in place.
-- Otherwise `name` is left untouched (surname column still gets fixed).

begin;

create table if not exists persons_name_backup_0021 (
  id uuid primary key,
  name_before text not null,
  surname_before text not null,
  captured_at timestamptz not null default now()
);

-- Lock the backup down: it holds person PII and exists only for rollback
-- via service_role. RLS with no policies denies every anon/authenticated
-- client by default; service_role bypasses RLS.
alter table persons_name_backup_0021 enable row level security;

-- Single CTE computes the canonical new_surname once per row: extract the
-- particle (group 2) and lowercase it, extract the base (group 1), concat
-- with a space.
with to_fix as (
  select
    p.id,
    p.name as name_before,
    p.surname as surname_before,
    lower(regexp_replace(
      p.surname,
      '^(.+),\s*(van der|van den|van ''t|van de|in ''t|in de|bij de|de la|''t|den|der|ten|ter|van|de|du|le|von)$',
      '\2',
      'i'
    ))
    || ' ' ||
    regexp_replace(
      p.surname,
      '^(.+),\s*(van der|van den|van ''t|van de|in ''t|in de|bij de|de la|''t|den|der|ten|ter|van|de|du|le|von)$',
      '\1',
      'i'
    ) as new_surname
  from persons p
  where p.surname ~*
    '^.+,\s*(van der|van den|van ''t|van de|in ''t|in de|bij de|de la|''t|den|der|ten|ter|van|de|du|le|von)$'
),
backup_ins as (
  insert into persons_name_backup_0021 (id, name_before, surname_before)
  select id, name_before, surname_before from to_fix
  on conflict (id) do nothing
  returning 1
)
update persons p
set
  name = case
    when position(t.surname_before in p.name) > 0 then
      overlay(
        p.name placing t.new_surname
        from position(t.surname_before in p.name)
        for char_length(t.surname_before)
      )
    when p.name ~* t.new_surname then
      regexp_replace(p.name, t.new_surname, t.new_surname, 'i')
    else p.name
  end,
  surname = t.new_surname
from to_fix t
where p.id = t.id
  and (select count(*) from backup_ins) >= 0;

commit;
