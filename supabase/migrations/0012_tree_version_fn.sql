-- Cheap version fingerprint for a tree — used by the client's IndexedDB
-- cache to decide whether the in-browser copy of the tree payload is
-- still fresh without shipping 13k persons across the wire.
--
-- The fingerprint combines:
--   1. count(persons)                — catches deletes (max(updated_at)
--      alone would miss them, since a deleted row has no updated_at).
--   2. max(persons.updated_at)       — catches inserts + updates.
--   3. count(relations) + max(relations.updated_at) — same for edges.
--
-- Both aggregates run against indexed `where tree_id = ?` clauses
-- (persons_tree_idx, relations_tree_idx from 0001_init), so the whole
-- call is sub-10ms even on multi-10k-row trees.
--
-- security invoker so the caller's RLS applies — non-members get a
-- fingerprint computed over zero rows (a stable placeholder), which is
-- harmless because they can't read the payload either.

create or replace function get_tree_version(p_tree_id uuid)
returns text
language sql
stable
security invoker
set search_path = public
as $$
  select md5(concat_ws(
    '|',
    coalesce((select count(*)::text from persons where tree_id = p_tree_id), '0'),
    coalesce((select max(updated_at)::text from persons where tree_id = p_tree_id), ''),
    coalesce((select count(*)::text from relations where tree_id = p_tree_id), '0'),
    coalesce((select max(updated_at)::text from relations where tree_id = p_tree_id), '')
  ));
$$;
