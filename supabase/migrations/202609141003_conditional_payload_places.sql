-- Relation place lookups are needed only for partners (and ended partners).
-- Avoid joining every parent/child edge against both place tables. Unique
-- scalar lookups retain caller-owned RLS, null/fallback semantics and tuple shape.
-- Matched authenticated fixture: p95 ~116ms -> ~63ms, exact output equivalence.
begin;
do $$
declare definition text; item record;
begin
  if not exists(select 1 from pg_proc where oid='public.get_tree_payload_slim(uuid,boolean)'::regprocedure
    and not prosecdef and provolatile='s') then
    raise exception 'Unexpected payload RPC security or volatility';
  end if;
  definition := pg_get_functiondef('public.get_tree_payload_slim(uuid,boolean)'::regprocedure);
  for item in select * from (values
    ('then mp.name else null end', 'then (select mp.name from places mp where mp.id = r.marriage_place_id) else null end'),
    ('coalesce(ep.name, r.end_place_text)', 'coalesce((select ep.name from places ep where ep.id = r.end_place_id), r.end_place_text)'),
    (E'        left join places mp on mp.id = r.marriage_place_id\n', ''),
    (E'        left join places ep on ep.id = r.end_place_id\n', '')
  ) as changes(old_text,new_text) loop
    if length(definition)-length(replace(definition,item.old_text,'')) <> length(item.old_text) then
      raise exception 'Unexpected payload RPC definition';
    end if;
    definition := replace(definition,item.old_text,item.new_text);
  end loop;
  -- CREATE OR REPLACE retains the existing owner and grants. No policies,
  -- indexes, timeout settings, write paths or recovery functions are changed.
  execute definition;
end $$;
notify pgrst, 'reload schema';
commit;
