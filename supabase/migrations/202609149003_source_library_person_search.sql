-- Resolve matching relatives once, rather than searching each source's links.
-- Both materialized relations retain caller-owned RLS and hidden-person checks.
begin;
do $$
declare definition text;
 old_search text := 'or exists(select 1 from person_sources ps join persons p on p.id=ps.person_id
       where ps.source_id=s.id and p.tree_id=p_tree and (not p.hidden or (select can_manage_privacy(p_tree))) and strpos(lower(p.name),query_text)>0)';
 prefix text := ' with candidates as materialized (';
 new_prefix text := ' with matching_people as materialized (
  select p.id from persons p where query_text<>'''' and p.tree_id=p_tree
   and (not p.hidden or (select can_manage_privacy(p_tree)))
   and strpos(lower(p.name),query_text)>0
 ), matching_sources as materialized (
  select distinct ps.source_id from matching_people p
  join person_sources ps on ps.person_id=p.id
 ), candidates as materialized (';
begin
 if not exists(select 1 from pg_proc where oid='public.get_tree_source_library(uuid,text,text,integer,uuid,integer)'::regprocedure and not prosecdef and provolatile='s') then raise exception 'Unexpected source-library security';end if;
 definition:=pg_get_functiondef('public.get_tree_source_library(uuid,text,text,integer,uuid,integer)'::regprocedure);
 if length(definition)-length(replace(definition,old_search,''))<>length(old_search)
  or length(definition)-length(replace(definition,prefix,''))<>length(prefix) then
  raise exception 'Source-library search changed; review the optimization';
 end if;
 execute replace(replace(definition,prefix,new_prefix),old_search,'or s.id in (select source_id from matching_sources)');
end $$;
-- This bounded read's RLS-expanded search plan spends hundreds of milliseconds
-- compiling expressions for roughly 10 ms of execution. Scope the setting to
-- this function; PostgreSQL restores the caller's JIT setting on return.
alter function get_tree_source_library(uuid,text,text,integer,uuid,integer) set jit=off;
notify pgrst, 'reload schema';
commit;
