-- Extract bracketed nicknames from name/first_name/middle_name into the
-- dedicated persons.nickname column.
--
-- The Haza CSV frequently records informal nicknames inline — e.g.
--   NAAM    = "Pieter (Piet) de Groot"
--   NAAM_F  = "Pieter"
--   NAAM_L  = "de Groot"
--   ROEPNAAM= ""            (the official nickname column, often empty)
-- Canonical form splits these: nickname = "Piet", name = "Pieter de Groot".
-- The UI (components/tree/PersonDrawer.tsx) already renders the nickname
-- column separately; data just needs to be moved.
--
-- The matcher is DELIBERATELY STRICT. Not every parenthetical in the
-- source is a nickname — the real .hzb contains things like
-- "(Academisch Ziekenhuis)", "(Amsterdam)", "(Adventskerk)" in other
-- columns. Because a false promotion corrupts data in a way the user
-- cares deeply about, we accept only unambiguous candidates:
--   - parenthesized single word (regex forbids whitespace inside ())
--   - starts with ASCII uppercase, rest letters / hyphen / apostrophe
--   - length 2-31 characters
--   - no digits
--   - not in the denylist of known non-name nouns
--   - not equal (case-insensitive) to the person's first_name/middle_name
-- Rows where the only parenthetical fails these filters are left alone.
-- This migration relies only on ASCII — non-ASCII nicknames (e.g. "René")
-- get handled by the companion hzb-parser change on re-import. If any
-- slip through they can be moved by hand in the UI.
--
-- Safety: pre-migration snapshot in persons_name_backup_0022.
-- Rollback:
--   update persons p
--     set name = b.name_before,
--         first_name = b.first_name_before,
--         middle_name = b.middle_name_before,
--         nickname = b.nickname_before
--     from persons_name_backup_0022 b where p.id = b.id;

begin;

create table if not exists persons_name_backup_0022 (
  id uuid primary key,
  name_before text not null,
  first_name_before text not null,
  middle_name_before text not null,
  nickname_before text not null,
  captured_at timestamptz not null default now()
);

-- Lock the backup down: it holds person PII and exists only for rollback
-- via service_role. RLS with no policies denies every anon/authenticated
-- client by default; service_role bypasses RLS.
alter table persons_name_backup_0022 enable row level security;

create temp table _nick_accepted (
  id uuid primary key,
  extracted text not null
) on commit drop;

-- Gather candidates. `coalesce` preferences name → first_name → middle_name
-- (first match wins), matching the parser's behavior.
insert into _nick_accepted (id, extracted)
select
  p.id,
  coalesce(
    (regexp_match(p.name,        '\(([A-Z][A-Za-z''\-]{1,30})\)'))[1],
    (regexp_match(p.first_name,  '\(([A-Z][A-Za-z''\-]{1,30})\)'))[1],
    (regexp_match(p.middle_name, '\(([A-Z][A-Za-z''\-]{1,30})\)'))[1]
  )
from persons p
where p.nickname = ''
  and (   p.name        ~ '\([A-Z][A-Za-z''\-]{1,30}\)'
       or p.first_name  ~ '\([A-Z][A-Za-z''\-]{1,30}\)'
       or p.middle_name ~ '\([A-Z][A-Za-z''\-]{1,30}\)');

-- Filter: drop the null extractions (shouldn't happen given the WHERE,
-- but defensive), digit-containing, denylisted, and redundant cases.
delete from _nick_accepted a
using persons p
where a.id = p.id
  and (
    a.extracted is null
    or a.extracted ~ '[0-9]'
    or lower(a.extracted) in (
      'amsterdam', 'kerk', 'begraafplaats', 'ziekenhuis', 'unie', 'bureau',
      'aannemerij', 'school', 'hof', 'straat', 'laan', 'plein', 'huis',
      'ambon', 'ameland'
    )
    or lower(a.extracted) = lower(p.first_name)
    or lower(a.extracted) = lower(p.middle_name)
  );

-- Snapshot pre-change state for accepted rows only.
insert into persons_name_backup_0022 (id, name_before, first_name_before, middle_name_before, nickname_before)
select p.id, p.name, p.first_name, p.middle_name, p.nickname
from persons p
join _nick_accepted a on a.id = p.id
on conflict (id) do nothing;

-- Apply: populate nickname, strip the captured token from all three name
-- columns (no regex metacharacters can appear in `extracted` — the
-- capturing regex already restricts to letters/apostrophe/hyphen, none of
-- which are POSIX regex metacharacters outside character classes).
update persons p
set
  nickname    = a.extracted,
  name        = btrim(regexp_replace(
                  regexp_replace(p.name,        '\s*\(' || a.extracted || '\)\s*', ' ', 'g'),
                  '\s+', ' ', 'g')),
  first_name  = btrim(regexp_replace(
                  regexp_replace(p.first_name,  '\s*\(' || a.extracted || '\)\s*', ' ', 'g'),
                  '\s+', ' ', 'g')),
  middle_name = btrim(regexp_replace(
                  regexp_replace(p.middle_name, '\s*\(' || a.extracted || '\)\s*', ' ', 'g'),
                  '\s+', ' ', 'g'))
from _nick_accepted a
where p.id = a.id;

commit;
