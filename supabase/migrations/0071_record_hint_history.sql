-- Finds round 2: a decision on a Vondsten find must leave a trace.
--
-- Two gaps, both raised directly: clicking Review on a find gave no
-- durable record of what happened, and accepting or dismissing one never
-- appeared in the change history. This migration is the schema half of
-- closing both — the app-side write lives in decideHint/restoreHint
-- (records/actions.ts).
--
-- Same widening pattern as 0048/0049 (drop + re-add the check): a check
-- constraint has no IF NOT EXISTS / ADD VALUE shortcut like an enum
-- does, so the only way to add an allowed value is to replace the
-- constraint outright.
--
-- Purely additive. Apply before deploying the code.

begin;

alter table change_log drop constraint if exists change_log_entity_type_check;
alter table change_log add constraint change_log_entity_type_check check (
  entity_type in (
    'person','relation','life_event','medical_condition','tree','photo',
    'medical_document','record_hint'
  )
);

-- The "Previously decided" section reads by decided_at, not found_at —
-- record_hints_tree_found_idx (0067) covers the digest's found_at scan,
-- this covers the decided list. Partial on status <> 'new' keeps every
-- still-pending hint (the overwhelming majority of rows) out of it.
create index record_hints_tree_decided_idx
  on record_hints (tree_id, decided_at desc)
  where status <> 'new';

commit;
