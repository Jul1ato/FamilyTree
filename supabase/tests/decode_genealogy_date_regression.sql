-- Regression fixtures for decode_genealogy_date (migration 0053).
--
-- This file is NEVER auto-applied. `supabase db push` only runs
-- migrations/; this directory is run by hand, against a scratch database,
-- as part of the verification drill:
--
--   psql "$SCRATCH_DB" -f supabase/tests/decode_genealogy_date_regression.sql
--
-- It answers two questions:
--
--   1. Does the new decoder still return exactly what the old one did for
--      every legacy input? (The legacy block below. Any row returned is a
--      regression — a date column somewhere in production would change
--      value on the next write.)
--   2. Does it decode the GEDCOM grammar correctly? (The GEDCOM block.)
--
-- Run it BEFORE applying 0053 as well: the legacy block should pass
-- against decode_haza_date alone, which proves the fixtures themselves are
-- right rather than merely self-consistent.

\set ON_ERROR_STOP on

begin;

create temporary table date_fixtures (
  raw           text,
  expected      text,
  legacy_shape  boolean,   -- true when decode_haza_date must agree too
  note          text
) on commit drop;

insert into date_fixtures (raw, expected, legacy_shape, note) values
  -- ── legacy: Haza packed integers (real values from the sample backup) ──
  ('32922434',  '2009-06-26', true,  'Julian, born 2009-06-26'),
  ('32889378',  '2007-06-17', true,  'Hugo, born 2007-06-17'),
  ('33004130',  '2014-06-19', true,  'Maya, born 2014-06-19'),
  ('23769442',  '1450-12-11', true,  '15th-century ancestor, day precision'),
  ('23740432',  '1449',       true,  'year-only, approximate flag set (flag & 16)'),
  ('0',         null,         true,  'zero is not a date'),
  ('-1',        null,         true,  'negative is not a date'),

  -- ── legacy: plain forms the edit form and CSV produce ──
  ('1890',       '1890',       true, 'bare year'),
  ('2009-06-26', '2009-06-26', true, 'ISO full'),
  ('1890-01',    '1890-01',    true, 'ISO year-month'),
  ('26-06-2009', '2009-06-26', true, 'DD-MM-YYYY'),
  ('',           null,         true, 'empty string'),
  (null,         null,         true, 'null in, null out'),
  ('   ',        null,         true, 'whitespace only'),

  -- ── GEDCOM: exact dates ──
  ('12 JAN 1890', '1890-01-12', false, 'D MON YYYY'),
  ('3 SEP 1712',  '1712-09-03', false, 'single-digit day'),
  ('12 jan 1890', '1890-01-12', false, 'lowercase month'),
  ('12 JAN. 1890','1890-01-12', false, 'month with a trailing dot'),
  ('JAN 1890',    '1890-01',    false, 'MON YYYY'),
  ('DEC 1999',    '1999-12',    false, 'December, the array-bounds month'),

  -- ── GEDCOM: qualifiers ──
  ('ABT 1750',        '1750',       false, 'about'),
  ('CAL 1750',        '1750',       false, 'calculated'),
  ('EST 1750',        '1750',       false, 'estimated'),
  ('BEF 12 JAN 1890', '1890-01-12', false, 'before'),
  ('AFT 1890',        '1890',       false, 'after'),
  ('TO 1900',         '1900',       false, 'period end only'),

  -- ── GEDCOM: ranges and periods anchor on the first date ──
  ('BET 1712 AND 1715',              '1712',       false, 'between'),
  ('BET 12 JAN 1890 AND 3 MAR 1891', '1890-01-12', false, 'between, full dates'),
  ('FROM 1900 TO 1910',              '1900',       false, 'period'),
  ('FROM 1 JAN 1900 TO 31 DEC 1910', '1900-01-01', false, 'period, full dates'),
  ('FROM 1900',                      '1900',       false, 'open-ended period'),

  -- ── GEDCOM: dual years ──
  ('1749/50',        '1749',       false, 'dual year'),
  ('12 FEB 1749/50', '1749-02-12', false, 'dual year with a full date'),

  -- ── GEDCOM: interpreted and phrase ──
  ('INT 1900 (about the time of the move)', '1900', false, 'interpreted'),
  ('(sometime before the war)',             null,   false, 'bare phrase decodes to null'),

  -- ── GEDCOM: calendar escapes ──
  ('@#DJULIAN@ 12 JAN 1700',    null,         false, 'Julian needs a conversion we do not do'),
  ('@#DHEBREW@ 1 TSH 5700',     null,         false, 'Hebrew calendar'),
  ('@#DGREGORIAN@ 12 JAN 1890', '1890-01-12', false, 'explicit Gregorian decodes'),

  -- ── junk: must decode to null, never to a guess ──
  ('sometime in the spring', null, false, 'free text'),
  ('12 XXX 1890',            null, false, 'invalid month name'),
  ('32 JAN 1890',            null, false, 'invalid day'),
  ('12 JAN 9999',            null, false, 'year out of range'),
  ('12 JAN 0',               null, false, 'year zero'),
  ('!!!',                    null, false, 'punctuation');

-- ── 1. legacy compatibility ──────────────────────────────────────────
--
-- Any row here is a regression: a value that used to decode one way and
-- now decodes another, which would change a date column in production on
-- the row's next write.

\echo ''
\echo '── legacy compatibility (expect zero rows) ──'
select
  raw,
  decode_haza_date(raw)       as old_value,
  decode_genealogy_date(raw)  as new_value,
  note
from date_fixtures
where legacy_shape
  and decode_haza_date(raw) is distinct from decode_genealogy_date(raw);

-- ── 2. correctness ───────────────────────────────────────────────────

\echo ''
\echo '── decoding failures (expect zero rows) ──'
select
  raw,
  expected,
  decode_genealogy_date(raw) as actual,
  note
from date_fixtures
where decode_genealogy_date(raw) is distinct from expected;

-- ── 3. the fixtures actually ran ─────────────────────────────────────

\echo ''
\echo '── coverage ──'
select
  count(*)                                as fixtures,
  count(*) filter (where legacy_shape)    as legacy_fixtures,
  count(*) filter (where expected is null) as expect_null
from date_fixtures;

-- ── 4. real production data, when this runs against a copy ───────────
--
-- The fixtures above are hand-picked; this is the whole corpus. Against a
-- restored production snapshot it proves the claim that matters: no
-- existing row changes value. Skipped silently on an empty scratch DB.

\echo ''
\echo '── production corpus drift (expect zero rows) ──'
select
  'persons.birth_date' as column_name, birth_date_raw as raw,
  decode_haza_date(birth_date_raw) as old_value,
  decode_genealogy_date(birth_date_raw) as new_value
from persons
where birth_date_raw is not null
  and decode_haza_date(birth_date_raw)
      is distinct from decode_genealogy_date(birth_date_raw)
union all
select
  'persons.death_date', death_date_raw,
  decode_haza_date(death_date_raw),
  decode_genealogy_date(death_date_raw)
from persons
where death_date_raw is not null
  and decode_haza_date(death_date_raw)
      is distinct from decode_genealogy_date(death_date_raw)
union all
select
  'relations.marriage_date', marriage_date_raw,
  decode_haza_date(marriage_date_raw),
  decode_genealogy_date(marriage_date_raw)
from relations
where marriage_date_raw is not null
  and decode_haza_date(marriage_date_raw)
      is distinct from decode_genealogy_date(marriage_date_raw)
union all
select
  'relations.end_date', end_date_raw,
  decode_haza_date(end_date_raw),
  decode_genealogy_date(end_date_raw)
from relations
where end_date_raw is not null
  and decode_haza_date(end_date_raw)
      is distinct from decode_genealogy_date(end_date_raw)
union all
select
  'life_events.event_date', event_date_raw,
  decode_haza_date(event_date_raw),
  decode_genealogy_date(event_date_raw)
from life_events
where event_date_raw is not null
  and decode_haza_date(event_date_raw)
      is distinct from decode_genealogy_date(event_date_raw)
limit 100;

rollback;
