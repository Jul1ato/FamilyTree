-- Search every tree the caller belongs to, from one box.
--
-- Until now "search" meant a linear scan over the one payload the viewer
-- happened to have loaded. A member of four trees who could not remember
-- which one held their great-grandmother had to open each in turn and
-- search it separately. This is the server half of fixing that; the
-- ranking half stays in TypeScript (apps/web/lib/search), and the split
-- is deliberate:
--
--   * Postgres answers "which few hundred rows could possibly be
--     relevant", using the trigram indexes. It is a NET, cast wide.
--   * TypeScript answers "which of them, in what order", using exactly
--     the same scorer the in-tree search box uses.
--
-- Doing it the other way round — ranking in SQL — would give the trees
-- overview a different idea of relevance than the tree page, and two
-- search boxes in one product that disagree about which Jan Jansen comes
-- first is worse than either of them being wrong on its own.
--
-- ─── Privacy ─────────────────────────────────────────────────────────
--
-- This function is SECURITY DEFINER and therefore does not get RLS
-- applied for free. That is not an oversight, it is the reason it
-- exists: `persons_select` (0002) grants SELECT on every row of every
-- tree you are a member of, INCLUDING the ones flagged hidden — the
-- payload RPC is what filters those, not the policy. A cross-tree query
-- written against the table from the API route would therefore have
-- leaked hidden people into the overview, quietly, for every editor and
-- viewer.
--
-- So the two rules live here, together, next to each other:
--
--   1. Only trees where the caller holds a membership row. The join to
--      `mine` is the whole authorisation story; with auth.uid() null it
--      is empty and the function returns nothing.
--   2. Hidden people only for owners and admins, matching
--      get_tree_payload_slim exactly.

begin;

-- ─── Indexes for the cross-tree scan ─────────────────────────────────
--
-- 0001 indexed (tree_id, name) and (tree_id, surname) as composite GIN,
-- which serves the in-tree jump box: it always knows its tree. This
-- search does not — it spans every tree the caller is in — and the
-- leading tree_id column makes those indexes a poor fit for it. Two
-- plain trigram indexes cost little on a table this size and let the
-- planner drive the scan from the term instead of from the tree.
create index if not exists persons_name_trgm
  on persons using gin (name gin_trgm_ops);
create index if not exists persons_surname_trgm
  on persons using gin (surname gin_trgm_ops);

-- ─── Load pg_trgm before the function is defined ─────────────────────
--
-- Not decoration. The function below carries
-- `SET pg_trgm.word_similarity_threshold`, and Postgres will only accept
-- a SET clause for a custom parameter it recognises. A parameter belongs
-- to an extension's shared library, and that library is loaded lazily,
-- on first use, per backend — so in a connection that has not yet
-- touched pg_trgm the name is an unrecognised placeholder and
-- CREATE FUNCTION fails with 42501, "permission denied to set
-- parameter", because only a superuser may pin a placeholder.
--
-- The first run of this file got away with it by accident: the CREATE
-- INDEX statements above load the library as a side effect. On a rerun
-- those are `if not exists` no-ops, nothing loads pg_trgm, and the same
-- file fails against the same database — a migration that works once and
-- then does not, which is the worst kind.
--
-- One call to a pg_trgm function loads it and registers the parameter.
select show_trgm('warm the extension');

-- ─── The search ──────────────────────────────────────────────────────

create or replace function search_persons_across_trees(
  p_terms   text[],
  p_year_lo int default null,
  p_year_hi int default null,
  p_limit   int default 300
)
returns table (
  tree_id     uuid,
  tree_name   text,
  id          uuid,
  name        text,
  first_name  text,
  middle_name text,
  surname     text,
  nickname    text,
  birth_date  text,
  death_date  text
)
language sql
stable
security definer
-- `extensions` as well as public: `create extension pg_trgm` in 0001 put
-- the trigram operators wherever the search_path pointed at the time,
-- and that is public on a local stack but `extensions` on hosted
-- Supabase. Naming both means %> resolves on either, which matters
-- because a SECURITY DEFINER function pins its search_path and would
-- otherwise fail at runtime on exactly one of the two environments.
set search_path = public, extensions
-- 0.3 rather than the 0.6 default. The default is tuned for "did you
-- mean" over prose; the pairs this has to reach are Dutch spelling
-- variants, and "meijer" against "meyer" scores 0.43 — a real match that
-- the default threshold throws away. Over-fetching is free here because
-- the TypeScript scorer re-judges every row anyway; under-fetching is
-- not, because a row never returned can never be ranked.
set pg_trgm.word_similarity_threshold = 0.3
as $$
  with mine as (
    select
      m.tree_id,
      t.name as tree_name,
      m.role in ('owner', 'admin') as can_see_hidden
    from memberships m
    join trees t on t.id = m.tree_id
    where m.user_id = auth.uid()
  ),
  terms as (
    select t as term
    from unnest(coalesce(p_terms, array[]::text[])) as t
    where length(t) > 0
  ),
  -- One index scan per term, then counted and scored per person.
  --
  -- Both columns exist to make the LIMIT safe, and the limit needs the
  -- help: on the 13,000-person tree this was written against, "janszen"
  -- nets 1,312 rows and "jan" nets 1,998. Cutting that to a few hundred
  -- in the wrong order would throw away the person being searched for
  -- before TypeScript ever saw them — and the failure would look like
  -- the search simply not finding them.
  --
  --   term_hits — how many of the query's terms this person matched.
  --     "jan jansen" turns up far more people matching one term than
  --     both, and the people matching both are the answer.
  --   best — how good the strongest single match was. A substring hit
  --     scores a flat 1.0 so literal matches always survive the cut;
  --     everything else falls back to trigram similarity, which is a
  --     crude proxy for the real scorer but ranks a "Jansen" above a
  --     bare "Jan" for the query "janszen", which is all it has to do.
  --
  -- Computed over the candidates the index already found, not over the
  -- table. TypeScript still enforces the AND and still does the real
  -- ranking — this only decides who gets the chance to be judged.
  hits as (
    select
      p.id as person_id,
      count(distinct terms.term) as term_hits,
      max(
        case
          when p.name ilike '%' || terms.term || '%' then 1.0
          when coalesce(p.surname, '') ilike '%' || terms.term || '%' then 1.0
          else greatest(
            word_similarity(terms.term, p.name),
            word_similarity(terms.term, coalesce(p.surname, ''))
          )
        end
      ) as best
    from terms
    join persons p
      on p.name ilike '%' || terms.term || '%'
      or p.name %> terms.term
      or p.surname %> terms.term
    -- Scoped to the caller's trees here and not only in the outer query.
    -- The outer join to `mine` is what makes the RESULT safe; this is
    -- what stops the work from being proportional to every other
    -- tenant's data on a table with no tree filter in the index.
    where p.tree_id in (select tree_id from mine)
    group by p.id
  )
  select
    p.tree_id,
    mine.tree_name,
    p.id,
    p.name,
    p.first_name,
    p.middle_name,
    p.surname,
    p.nickname,
    p.birth_date,
    p.death_date
  from persons p
  join mine on mine.tree_id = p.tree_id
  left join hits on hits.person_id = p.id
  where (mine.can_see_hidden or not p.hidden)
    -- A query with no name terms at all is a question about dates, and
    -- is answered by the year clause below on its own.
    and (not exists (select 1 from terms) or hits.person_id is not null)
    -- Years, mirroring the TypeScript rule and no more precisely than
    -- that: a person whose dates were never recorded is not contradicted
    -- by a year and stays in, to be ranked below the confirmed ones.
    -- The caller has already widened the range by its own tolerance, so
    -- there is no second opinion about how close is close enough.
    and (
      p_year_lo is null
      or (
        substring(p.birth_date from '\d{4}') is null
        and substring(p.death_date from '\d{4}') is null
      )
      or substring(p.birth_date from '\d{4}')::int
           between p_year_lo and coalesce(p_year_hi, p_year_lo)
      or substring(p.death_date from '\d{4}')::int
           between p_year_lo and coalesce(p_year_hi, p_year_lo)
    )
    -- Nothing asked, nothing answered. Without this an empty call would
    -- page out every person in every tree the caller belongs to.
    and (exists (select 1 from terms) or p_year_lo is not null)
  order by
    coalesce(hits.term_hits, 0) desc,
    coalesce(hits.best, 0) desc,
    -- Name and id last, so the cut is reproducible: the same query run
    -- twice returns the same rows rather than whichever the scan
    -- happened to reach first.
    p.name asc,
    p.id asc
  limit greatest(1, least(coalesce(p_limit, 300), 1000));
$$;

-- Anonymous callers get nothing from this function anyway (auth.uid() is
-- null, so `mine` is empty), but a SECURITY DEFINER function that reads
-- persons should not be reachable by an unauthenticated role at all.
revoke all on function search_persons_across_trees(text[], int, int, int)
  from public;
revoke all on function search_persons_across_trees(text[], int, int, int)
  from anon;
grant execute on function search_persons_across_trees(text[], int, int, int)
  to authenticated;

commit;
