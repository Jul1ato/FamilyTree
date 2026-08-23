-- Vondsten round 3: an AI-written "why this may fit" per find, generated
-- lazily the first time anyone views it and stored so it is never asked
-- for twice.
--
-- Same grant story as 0067/0071 without needing to touch a single grant:
-- authenticated already has table-level SELECT on record_hints and only
-- a column-scoped UPDATE (status, decided_at, decided_by, source_id);
-- these three columns fall outside that list, so they are member-
-- readable and service-role-writable with the schema exactly as it is.
-- The explain route (app/api/trees/[treeId]/hints/explain) is the only
-- writer, and it writes with the service role for the same reason
-- decideHint's history row does.
--
-- Purely additive. Apply before deploying the code.

begin;

alter table record_hints
  add column explanation        text check (char_length(explanation) <= 1200),
  add column explanation_locale text check (explanation_locale in ('nl', 'en')),
  add column explained_at       timestamptz;

comment on column record_hints.explanation is
  'AI-written, grounded in summary + the person''s own recorded facts. '
  'Generated lazily on first view, at most once per hint (first-writer- '
  'wins via explained_at is null). Display-only — never an input to '
  'score or status.';

commit;
