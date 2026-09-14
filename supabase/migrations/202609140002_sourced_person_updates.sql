-- A source, its person citation, note and History explanation commit together.
begin;
alter table record_scans
  add column original_file_name text check (char_length(original_file_name) <= 200),
  add column size_bytes bigint check (size_bytes > 0 and size_bytes <= 10485760),
  add column sha256 text check (sha256 ~ '^[a-f0-9]{64}$');

create function attach_person_source(
  p_tree uuid, p_person uuid, p_operation uuid, p_title text,
  p_citation text, p_url text, p_locator text, p_assessment text,
  p_explanation text, p_scan uuid default null
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare old_result jsonb; source_uuid uuid; source_note text; addition text;
  person_row persons; scan_row record_scans; explanation jsonb; result jsonb;
begin
  if not can_write_tree(p_tree) or not medical_person_visible(p_person) then raise insufficient_privilege; end if;
  if not exists(select 1 from persons where id=p_person and tree_id=p_tree) then raise insufficient_privilege; end if;
  if p_operation is null or length(btrim(coalesce(p_title,''))) not between 1 and 300
    or length(btrim(coalesce(p_citation,''))) not between 1 and 2000
    or length(btrim(coalesce(p_locator,''))) not between 1 and 500
    or length(btrim(coalesce(p_explanation,''))) not between 1 and 1500
    or coalesce(p_assessment,'') not in ('original','research','family','uncertain')
    or coalesce(p_url,'') !~ '^https?://[^[:space:]<>]+$' or length(p_url)>2048
  then raise exception 'A source, location, evidence type, explanation and accessible link are required' using errcode='22023'; end if;
  source_note := 'Vindplaats: ' || btrim(p_locator) || E'\nBewijskracht: ' ||
    case p_assessment when 'original' then 'Origineel document'
      when 'research' then 'Onderzoek of transcriptie'
      when 'family' then 'Familiegetuigenis' else 'Onzeker / nader te onderzoeken' end;
  explanation := jsonb_build_object('body', 'Bron toegevoegd: ' || btrim(p_title) || E'\n\n' ||
    btrim(p_explanation) || E'\n\n' || source_note ||
    E'\nDe bronverwijzing is aan de persoonsnotities gekoppeld. Dit verandert op zichzelf geen datums, relaties of medische diagnoses.',
    'sourceUrl',p_url);
  old_result := collaboration_begin(p_tree,p_operation,jsonb_build_object(
    'kind','person.update','personId',p_person,'title',p_title,'citation',p_citation,
    'url',p_url,'locator',p_locator,'assessment',p_assessment,'scanId',p_scan,'explanation',explanation));
  if old_result is not null then return old_result; end if;
  select * into person_row from persons where id=p_person and tree_id=p_tree for update;
  if p_scan is not null then
    select * into scan_row from record_scans where id=p_scan and tree_id=p_tree for update;
    if not found or scan_row.uploaded_by is distinct from auth.uid() or scan_row.source_id is not null
      or scan_row.sha256 is null or scan_row.size_bytes is null
      or split_part(p_url,'#',1) not like '%/api/record-scans/' || scan_row.storage_path
      or not exists(select 1 from storage.objects where bucket_id='record-scans' and name=scan_row.storage_path)
    then raise exception 'Uploaded source is missing, already attached or not verified' using errcode='22023'; end if;
  end if;
  -- Reuse the canonical source when another relative cites the same permalink
  -- (possibly a different PDF page), or uploads the same original bytes.
  perform pg_advisory_xact_lock(hashtextextended(p_tree::text,17));
  select s.id into source_uuid from sources s where s.tree_id=p_tree and (
    split_part(s.url,'#',1)=split_part(p_url,'#',1)
    or (p_scan is not null and exists(select 1 from record_scans rs
      where rs.source_id=s.id and rs.tree_id=p_tree and rs.sha256=scan_row.sha256))
  ) order by s.created_at,s.id limit 1;
  if source_uuid is null then
    insert into sources(tree_id,title,citation,url) values(p_tree,btrim(p_title),btrim(p_citation),p_url)
      returning id into source_uuid;
  end if;
  insert into person_sources(person_id,source_id,note) values(p_person,source_uuid,source_note)
    on conflict(person_id,source_id) do update set note=case
      when person_sources.note=excluded.note then person_sources.note
      when person_sources.note='' then excluded.note
      else person_sources.note || E'\n\n' || excluded.note end;
  addition := E'\n\nBron: ' || btrim(p_title) || E'\n' || source_note || E'\n' || btrim(p_explanation) || E'\n' || p_url;
  if char_length(person_row.notes || addition)>10000 then raise exception 'Person notes are full; shorten them before attaching a source' using errcode='22023'; end if;
  update persons set notes=notes || addition where id=p_person;
  if p_scan is not null then
    update record_scans set source_id=source_uuid,applied_at=now() where id=p_scan;
  end if;
  result := collaboration_finish(p_operation,jsonb_build_object('sourceId',source_uuid,'personId',p_person));
  return result;
end $$;
revoke all on function attach_person_source(uuid,uuid,uuid,text,text,text,text,text,text,uuid) from public,anon;
grant execute on function attach_person_source(uuid,uuid,uuid,text,text,text,text,text,text,uuid) to authenticated;

-- A cited original cannot be overwritten or removed via the ordinary client.
create policy record_sources_preserve_update on storage.objects
  as restrictive for update to authenticated
  using (bucket_id <> 'record-scans' or not exists(
    select 1 from public.record_scans s where s.storage_path=name and s.source_id is not null))
  with check (bucket_id <> 'record-scans' or not exists(
    select 1 from public.record_scans s where s.storage_path=name and s.source_id is not null));
create policy record_sources_preserve_delete on storage.objects
  as restrictive for delete to authenticated
  using (bucket_id <> 'record-scans' or not exists(
    select 1 from public.record_scans s where s.storage_path=name and s.source_id is not null));
commit;
