-- SQL-language scalar functions materialize their result in a tuplestore.
-- A large graph spills once in the payload function and again in its snapshot
-- wrapper. Return the same scalar expressions directly from PL/pgSQL instead.
-- Keep STABLE/invoker execution: version and payload share the caller's MVCC
-- snapshot. No projection, visibility, grants, revision or timeout changes.
begin;
do $migration$
declare
  expected record;
  prior pg_proc;
  current_function pg_proc;
  definition text;
  wrapped_body text;
begin
  for expected in select * from (values
    ('public.get_tree_payload_slim(uuid,boolean)', 'bef8d52bac25b3763181e7c769e5dd82'),
    ('public.get_tree_payload_snapshot(uuid,boolean)', '8c32470980ab49589378d8a45a1b64b6')
  ) as functions(signature, body_hash) loop
    select * into strict prior from pg_proc where oid=expected.signature::regprocedure;
    if md5(prior.prosrc) <> expected.body_hash
      or prior.prolang <> (select oid from pg_language where lanname='sql')
      or prior.provolatile <> 's' or prior.prosecdef
      or prior.proconfig is distinct from array['search_path=public']::text[] then
      raise exception 'Unexpected scalar tree function: %', expected.signature;
    end if;

    definition := pg_get_functiondef(prior.oid);
    wrapped_body := 'BEGIN RETURN (' || regexp_replace(prior.prosrc, ';[[:space:]]*$', '') || '); END;';
    definition := replace(definition, E'LANGUAGE sql\n', E'LANGUAGE plpgsql\n');
    definition := replace(definition,
      'AS $function$' || prior.prosrc || '$function$',
      'AS $function$' || wrapped_body || '$function$');
    execute definition;

    select * into strict current_function from pg_proc where oid=prior.oid;
    if current_function.prosrc <> wrapped_body
      or current_function.prolang <> (select oid from pg_language where lanname='plpgsql')
      or (current_function.proowner, current_function.proacl,
          current_function.provolatile, current_function.prosecdef,
          current_function.proconfig, current_function.proargnames,
          pg_get_expr(current_function.proargdefaults, 0), current_function.prorettype,
          current_function.proisstrict, current_function.proparallel)
        is distinct from
         (prior.proowner, prior.proacl, prior.provolatile, prior.prosecdef,
          prior.proconfig, prior.proargnames, pg_get_expr(prior.proargdefaults, 0),
          prior.prorettype, prior.proisstrict, prior.proparallel) then
      raise exception 'Scalar tree function contract changed: %', expected.signature;
    end if;
  end loop;
end;
$migration$;
notify pgrst, 'reload schema';
commit;
