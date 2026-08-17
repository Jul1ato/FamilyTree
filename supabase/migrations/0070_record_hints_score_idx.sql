-- Vondsten inbox: cover the score-ordered read.
--
-- The tree-wide inbox (and its person-scoped/drawer variant) reads
-- record_hints filtered on (tree_id, status='new') and ordered by score
-- desc — but 0067's indexes only cover an order by found_at. Every read
-- of the inbox was sorting the tree's full 'new' set in memory.
--
-- Partial on status='new': that is the only status the inbox, the drawer
-- section and the canvas badge counts ever read (0067's existing
-- found_at-ordered index already serves the digest, which scans every
-- status), and a partial index keeps every accepted/dismissed row a tree
-- accumulates over time out of it.

begin;

create index record_hints_tree_new_score_idx
  on record_hints (tree_id, score desc, found_at desc)
  where status = 'new';

commit;
