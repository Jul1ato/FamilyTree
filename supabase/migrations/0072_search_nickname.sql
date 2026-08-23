-- Let the cross-tree net catch a roepnaam.
--
-- The ranking half of search (lib/search) has always scored nicknames:
-- "Edek Nowakowski" finds Edward in the in-tree box because the payload
-- carries `nickname` and the scorer indexes it. But the cross-tree box
-- on /trees only ranks what the SQL net (0060) hands it, and that net
-- matched name and surname alone. A person findable only by roepnaam —
-- "Edek", "Kuba", "Gośka" — was never in the candidate set, so the two
-- boxes disagreed about who exists, which is precisely what sharing one
-- scorer was meant to prevent.
--
-- The fix is the net, not the scorer: nickname joins name and surname in
-- the candidate predicate and in the crude pre-ranking. Unlike surname,
-- a nickname is not a substring of `name`, so it needs its own ilike arm
-- as well as the trigram one.

begin;

create index if not exists persons_nickname_trgm
  on persons using gin (nickname gin_trgm_ops);

-- Load pg_trgm before CREATE FUNCTION: the SET clause below names a
-- pg_trgm parameter, and an unloaded extension makes that a 42501 on any
-- rerun where the index above already exists (see 0060 for the long
-- version of this story).
select show_trgm('warm the extension');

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
set search_path = public, extensions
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
  hits as (
    select
      p.id as person_id,
      count(distinct terms.term) as term_hits,
      max(
        case
          when p.name ilike '%' || terms.term || '%' then 1.0
          when coalesce(p.surname, '') ilike '%' || terms.term || '%' then 1.0
          when coalesce(p.nickname, '') ilike '%' || terms.term || '%' then 1.0
          else greatest(
            word_similarity(terms.term, p.name),
            word_similarity(terms.term, coalesce(p.surname, '')),
            word_similarity(terms.term, coalesce(p.nickname, ''))
          )
        end
      ) as best
    from terms
    join persons p
      on p.name ilike '%' || terms.term || '%'
      or p.nickname ilike '%' || terms.term || '%'
      or p.name %> terms.term
      or p.surname %> terms.term
      or p.nickname %> terms.term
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
    and (not exists (select 1 from terms) or hits.person_id is not null)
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
    and (exists (select 1 from terms) or p_year_lo is not null)
  order by
    coalesce(hits.term_hits, 0) desc,
    coalesce(hits.best, 0) desc,
    p.name asc,
    p.id asc
  limit greatest(1, least(coalesce(p_limit, 300), 1000));
$$;

commit;
