-- Collapse the dual partner representation.
--
-- kind='lives_with' was the HZB RELATIE=9 mapping (import/seed.ts). Since
-- 0043/0044 the same fact is expressed as kind='partner' with
-- relationship_type='living_together' — but the drawer and every partner
-- server action only ever looked at kind='partner', so a lives_with row
-- was permanently read-only: it could never be edited into a marriage.
-- Every lives_with row already carries relationship_type='living_together'
-- (written by the CLI importer), so this is a pure kind flip.
--
-- Deliberately kept: the enum value 'lives_with' itself (dropping a PG enum
-- value is a rewrite dance) and every TS union that names it — old GEDCOM
-- exports and stale client caches can still hand back that string, and the
-- decode paths for those must keep working.
--
-- Triggers fired by this UPDATE: relations_updated_at bumps updated_at,
-- which is exactly what we want — it busts get_tree_version's payload
-- fingerprint so clients holding cached kind=9 tuples refetch. The
-- marriage-date sync trigger no-ops (no *_raw column changes). The
-- change-log trigger returns early because auth.uid() is null under the
-- service role connection this migration runs as — no digest/story noise.

begin;

update relations lw
set kind = 'partner',
    relationship_type = coalesce(lw.relationship_type, 'living_together')
where lw.kind = 'lives_with'
  and not exists (
    select 1 from relations p
    where p.tree_id = lw.tree_id
      and p.person1_id = lw.person1_id
      and p.person2_id = lw.person2_id
      and p.kind = 'partner'
  );

do $$
declare
  n int;
begin
  select count(*) into n from relations where kind = 'lives_with';
  if n > 0 then
    raise warning 'lives_with rows left after 0069 (blocked by an existing partner row for the same couple — resolve by hand): %', n;
  end if;
end $$;

commit;
