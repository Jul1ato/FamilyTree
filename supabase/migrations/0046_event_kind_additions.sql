-- Four new event kinds, so data that already exists in the .hzb stops
-- being flattened into the wrong bucket.
--
--   church_wedding     Haza SOORT 27 "huwelijk kerk" — 108 rows in the
--                      real backup, 55 of them naming the denomination.
--                      The parser mapped them to `marriage_banns`
--                      (SOORT 24/25 "ondertrouw"), which is a different
--                      event entirely: banns are the announcement, the
--                      church wedding is the ceremony.
--   marriage_witness   SOORT 31 "huwelijksgetuige" — 29 rows, every one
--                      of them naming the witness. Landed in `other`.
--   stillborn          SOORT 11 "doodgeboren" — 4 rows, dropped outright.
--   death_circumstance SOORT 13-23 (verongelukt, gesneuveld, vermoord,
--                      verdronken, vermist, zelfmoord, terechtgesteld,
--                      jong overleden, ongehuwd overleden, aangifte
--                      overlijden, doodverklaard) — 78 rows, dropped
--                      outright. The specific manner is preserved in
--                      life_events.specification. This information
--                      exists nowhere else in the model.
--
-- `alter type ... add value` runs outside an explicit transaction block
-- and in its own migration: Postgres refuses to *use* an enum value in
-- the transaction that created it, and the parser/importer changes that
-- write these kinds ship separately. `if not exists` keeps a re-run
-- (or a partially-applied migration) harmless.
--
-- Deploy order is safe in both directions: a web client that predates
-- this migration renders an unknown kind with the generic "Event" label
-- rather than crashing (see eventKindLabel's default branch).

alter type event_kind add value if not exists 'church_wedding';
alter type event_kind add value if not exists 'marriage_witness';
alter type event_kind add value if not exists 'stillborn';
alter type event_kind add value if not exists 'death_circumstance';
