-- Per-link controls for view-links: expiry, an optional password, and
-- two extra privacy toggles beyond the existing notes/photos switches.
--
-- The problem this exists for: a view-link works forever once minted,
-- with no way to time-box it or gate it if the URL leaks somewhere
-- public. This also gives link creators a coarser privacy dial than
-- notes/photos alone — hiding living people's identifying details, or
-- reducing every date shown to a bare year.
--
-- Notes
-- ─────
-- * All four columns are additive and default to "off" — old rows and
--   old deployed code both keep working unchanged; this is what makes
--   it safe to apply before the code that reads these columns ships.
--
-- * `password_hash` stores `scryptSync` output as `saltHex:hashHex`,
--   never the plaintext password. It is owner/admin-readable via the
--   existing RLS select policy on branch_shares (0061) — acceptable,
--   since it is a salted hash set by those same managers, and the app
--   layer never serializes it to a share visitor.
--
-- * `expires_at` is nullable — null means "never expires", matching
--   every share minted before this migration.
--
-- * No RLS changes: policies are per-command already (0061), so they
--   cover the new columns without modification.
--
-- Purely additive. Apply before deploying the code.

begin;

alter table branch_shares
  add column expires_at timestamptz,
  add column password_hash text,
  add column hide_living boolean not null default false,
  add column year_only_dates boolean not null default false;

commit;
