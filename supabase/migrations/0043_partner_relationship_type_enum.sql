-- Partner relationship type — enum only.
--
-- Today a partner edge is a single undifferentiated "partner" row with a
-- boolean marriage_flag. Grandpa Tjeerd's feedback: that collapses a
-- civil marriage, a church-only marriage, a betrothal, an unmarried
-- partnership, cohabitation, a LAT relationship and an extramarital
-- relationship into one label. Haza-Data models all of these (the
-- SOORTRELATIE table in the .hzb source has 17 entries; 1 = "is gehuwd
-- met", 2 = "is partner van", 9 = "woont samen met", 10 = "heeft een
-- homofiele relatie met", 11 = "heeft een buitenechtelijke relatie met",
-- 12 = "heeft een LAT-relatie met") — the importer just dropped it.
--
-- Convention in this repo (see 0016_admin_role.sql / 0017): an enum is
-- created in its own migration and only *used* by a later one, because
-- Postgres refuses to use an enum value created in the same transaction.
--
-- The values are stable identifiers, not display strings — every label
-- lives in apps/web/lib/i18n/translations.ts, both locales.

begin;

do $$
begin
  if not exists (select 1 from pg_type where typname = 'partner_relationship_type') then
    create type partner_relationship_type as enum (
      'married',          -- civil marriage (Haza HUWELIJK='H', RELATIE=1)
      'church_married',   -- church marriage (HUWELIJK='K', VERMELDING soort 27)
      'betrothed',        -- banns / betrothal only (HUWELIJK='I', soort 24/25)
      'partnership',      -- registered or informal partnership (RELATIE=2/10)
      'living_together',  -- cohabiting (RELATIE=9)
      'lat',              -- living apart together (RELATIE=12)
      'extramarital',     -- extramarital relationship (RELATIE=11)
      'other'             -- explicit user choice: none of the above
    );
  end if;
end
$$;

commit;
