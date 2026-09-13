-- Application revision conflicts are permanent for the submitted payload.
-- PostgREST 14 retries SQLSTATE 40001 indefinitely, even after HTTP timeout.
-- PT409 preserves HTTP conflict semantics without triggering those retries.
-- Rewrite only explicit raises in these signatures, retaining deployed bodies
-- (including accounting changes), ownership, grants, and function settings.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
do $migration$
declare
  signature text;
  fn regprocedure;
  definition text;
  original record;
  pattern constant text := 'errcode[[:space:]]*=[[:space:]]*''40001''';
begin
  foreach signature in array array[
    'public.records_assert_draft(uuid,uuid,jsonb,jsonb)',
    'public.records_commit(uuid,text,jsonb)',
    'public.research_checkpoint(uuid,integer,jsonb,uuid[],jsonb,jsonb,uuid,uuid,text)',
    'public.research_start(uuid,integer,uuid,uuid,text)',
    'public.branch_defer(uuid,integer)',
    'public.branch_save(uuid,uuid,integer,text,text,jsonb,jsonb,jsonb)',
    'public.branch_commit(uuid,integer)'
  ] loop
    fn := to_regprocedure(signature);
    if fn is null then raise exception 'Missing conflict function: %', signature; end if;
    select proowner, proacl, proconfig, prosecdef into original from pg_proc where oid=fn;
    definition := pg_get_functiondef(fn);
    if definition ~ pattern then
      execute regexp_replace(definition, pattern, 'errcode=''PT409''', 'g');
    elsif position('PT409' in definition)=0 then
      raise exception 'Unexpected conflict function definition: %', signature;
    end if;
    if exists(select 1 from pg_proc where oid=fn and
      (proowner is distinct from original.proowner or proacl is distinct from original.proacl
       or proconfig is distinct from original.proconfig or prosecdef is distinct from original.prosecdef)) then
      raise exception 'Function privileges or settings changed: %', signature;
    end if;
  end loop;
  if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prokind='f' and p.prosrc ~ pattern) then
    raise exception 'Unconverted application serialization error remains';
  end if;
end
$migration$;
commit;
