-- Branch shares gain scope: which of the viewer's filter modes a link
-- shows, how many generations up, and whether notes/photos come along.
--
-- The problem this exists for: today every share is hard-wired to
-- "descendants only, 6 generations down" (`mode='branch'`). A root
-- person with no descendants — the common case for the youngest person
-- in a tree — produces a link that shows exactly one person, which
-- reads as a bug even though the code is doing what it was told.
--
-- Notes
-- ─────
-- * All four columns are additive with defaults that reproduce today's
--   behavior exactly (`mode='branch'`, `gens_up=6` — unused by `branch`
--   mode but consistent with the viewer's default — `show_notes=false`,
--   `show_photos=true`). Old rows and old deployed code both keep
--   working unchanged; this is what makes it safe to apply before the
--   code that reads these columns ships.
--
-- * `mode` mirrors the viewer's five FilterModes verbatim
--   (production/extended/strict-lineage/branch/everyone) — no new set
--   semantics, just letting the share creator pick one that already
--   exists.
--
-- * No RLS changes: policies are per-command already (0061), so they
--   cover the new columns without modification, and anon access still
--   only ever goes through the service role.
--
-- Purely additive. Apply before deploying the code.

begin;

alter table branch_shares
  add column mode text not null default 'branch'
    check (mode in ('everyone', 'extended', 'strict-lineage', 'production', 'branch')),
  add column gens_up int not null default 6
    check (gens_up between 1 and 19),
  add column show_notes boolean not null default false,
  add column show_photos boolean not null default true;

commit;
