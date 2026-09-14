-- A stale research-note edit is an application conflict, not a retryable
-- serialization failure. Preserve the recovery contract on this new write path.
begin;
do $$
declare definition text;
begin
  definition := pg_get_functiondef('public.save_person_research(uuid,uuid,uuid,timestamptz,text,text)'::regprocedure);
  if length(definition)-length(replace(definition, 'errcode=''40001''', '')) <> length('errcode=''40001''') then
    raise exception 'Unexpected research-note conflict definition';
  end if;
  execute replace(definition, 'errcode=''40001''', 'errcode=''PT409''');
end $$;
notify pgrst, 'reload schema';
commit;
