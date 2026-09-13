-- Preserve the exact JSONB array text/hash while avoiding construction of a
-- second large JSONB document. The Nano instance timed out building that copy.
-- Row serialization, ordering, full-row coverage and conflict safeguards stay
-- identical. Existing proposals retain their valid revision hashes.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $migration$
declare
 fn regprocedure := 'public.branch_tree_revision(uuid)'::regprocedure;
 original record;
 replacement text := $body$
 select md5('[[' ||
  (select coalesce(string_agg(to_jsonb(p)::text, ', ' order by p.id),'') from persons p where tree_id=p_tree)
  || '], [' ||
  (select coalesce(string_agg(to_jsonb(r)::text, ', ' order by r.id),'') from relations r where tree_id=p_tree)
  || ']]');
$body$;
begin
 select prosrc,proacl,proowner,proconfig,pg_get_functiondef(oid) definition
 into original from pg_proc where oid=fn;
 if original.prosrc=replacement then return;end if;
 if md5(original.prosrc)<>'df5e5077ea139e3c2e3dbe37a7dbff2a' then
  raise exception 'Unexpected deployed branch_tree_revision definition';
 end if;
 execute replace(original.definition, '$function$' || original.prosrc || '$function$',
   '$function$' || replacement || '$function$');
 if exists(select 1 from pg_proc where oid=fn and
  (proacl is distinct from original.proacl or proowner<>original.proowner
   or proconfig is distinct from original.proconfig)) then
  raise exception 'Branch revision function privileges/settings changed';
 end if;
end $migration$;
commit;
