-- Supabase installs uuid-ossp in extensions, outside the locked public
-- search_path of collaboration_api. Use PostgreSQL’s built-in UUID generator
-- so opening a discussion on an older change works in both environments.
begin;
create or replace function collaboration_api(p_tree uuid,p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); d uuid; c uuid; pid uuid; ids uuid[]; selected uuid[]; role_name text; v_body text; src text; v_mentions uuid[]; post collaboration_posts; output jsonb; op uuid; old_input jsonb; old_result jsonb; before_time timestamptz; before_id uuid;
begin
 if p_action='enabled' then return to_jsonb(collaboration_enabled(p_tree)); end if;
 perform collaboration_assert(p_tree);
 select role::text into role_name from memberships where tree_id=p_tree and user_id=u;
 if octet_length(p_data::text)>40000 then raise exception 'Request too large' using errcode='22023'; end if;
 if p_action not in ('enabled','summaries','members','following','inbox','person','discussion','receipt') then perform pg_advisory_xact_lock(hashtextextended(p_tree::text,2)); end if;
 d:=nullif(p_data->>'discussionId','')::uuid;
 c:=nullif(p_data->>'changeId','')::uuid;
 before_time:=nullif(p_data->>'beforeTime','')::timestamptz;
 before_id:=nullif(p_data->>'beforeId','')::uuid;
 if p_action='receipt' then return collaboration_receipt(p_tree,(p_data->>'operationId')::uuid); end if;
 if p_action='summaries' then
  select coalesce(jsonb_agg(jsonb_build_object('changeId',cc.change_id,'discussionId',cc.discussion_id,'resolved',dd.resolved,
   'changeIds',(select jsonb_agg(change_id) from collaboration_changes where discussion_id=dd.id),
   'sourceUrl',(select source_url from collaboration_posts where discussion_id=dd.id and kind='explanation' and removed_at is null order by created_at desc,id desc limit 1),
   'replyCount',(select count(*) from collaboration_posts where discussion_id=dd.id and kind='reply'),
   'explanation',(select body from collaboration_posts where discussion_id=dd.id and kind='explanation' and removed_at is null order by created_at desc,id desc limit 1))), '[]') into output
  from collaboration_changes cc join collaboration_discussions dd on dd.id=cc.discussion_id where dd.tree_id=p_tree
  and cc.change_id in (select value::uuid from jsonb_array_elements_text(p_data->'changeIds')) and collaboration_can_read(dd.id,u);
  return output;
 end if;
 if p_action='members' then
  if d is not null and (not exists(select 1 from collaboration_discussions where id=d and tree_id=p_tree) or not collaboration_can_read(d,u)) then raise insufficient_privilege; end if;
  -- Membership names are already visible in the tree's member roster. Do not expose email addresses.
  return coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',coalesce(p.display_name,'Member'))) from memberships m left join profiles p on p.id=m.user_id where m.tree_id=p_tree and (d is null or collaboration_can_read(d,m.user_id,true))),'[]');
 end if;
 if p_action in ('follow','following') then
  pid:=(p_data->>'personId')::uuid;
  if not exists(select 1 from persons p where p.tree_id=p_tree and p.id=pid and (not p.hidden or role_name in ('owner','admin')))
   and not exists(select 1 from change_log cl where cl.tree_id=p_tree and cl.person_id=pid and collaboration_can_read_change(cl.id,u)) then raise insufficient_privilege; end if;
  if p_action='follow' then
   if (p_data->>'following')::boolean then insert into collaboration_follows values(p_tree,pid,u) on conflict do nothing;
   else delete from collaboration_follows where tree_id=p_tree and person_id=pid and user_id=u; end if;
  end if;
  return to_jsonb(exists(select 1 from collaboration_follows where tree_id=p_tree and person_id=pid and user_id=u));
 end if;
 if p_action in ('inbox','read','readAll') then
  if p_action in ('read','readAll') then
   update collaboration_notifications n set read_at=coalesce(read_at,clock_timestamp()) from collaboration_events e join collaboration_discussions dd on dd.id=e.discussion_id
   where n.event_id=e.id and n.user_id=u and dd.tree_id=p_tree and collaboration_can_read(dd.id,u)
    and (p_action='readAll' or e.id=(p_data->>'eventId')::uuid)
    and (p_action<>'readAll' or e.created_at<=(p_data->>'through')::timestamptz);
  end if;
  select jsonb_build_object('asOf',clock_timestamp(),'unread',(select count(*) from collaboration_notifications n join collaboration_events e on e.id=n.event_id join collaboration_discussions dd on dd.id=e.discussion_id where n.user_id=u and dd.tree_id=p_tree and n.read_at is null and collaboration_can_read(dd.id,u)),
   'items',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc) from (
    select e.id,e.discussion_id,e.kind,e.created_at,n.read_at,dd.resolved,
     (select display_name from profiles where id=e.actor_id) as actor_name,
     (select cl.person_name from collaboration_changes cc join change_log cl on cl.id=cc.change_id where cc.discussion_id=dd.id order by cl.created_at,cl.id limit 1) as person_name,
     (select left(body,200) from collaboration_posts where id=e.id and removed_at is null) as excerpt
    from collaboration_notifications n join collaboration_events e on e.id=n.event_id join collaboration_discussions dd on dd.id=e.discussion_id
    where n.user_id=u and dd.tree_id=p_tree and collaboration_can_read(dd.id,u)
    and (before_time is null or (e.created_at,e.id)<(before_time,before_id)) order by e.created_at desc,e.id desc limit 50) x),'[]')) into output;
  return output;
 end if;
 if p_action='person' then
  return coalesce((select jsonb_agg(to_jsonb(x)) from (select distinct dd.id,dd.resolved,dd.created_at from collaboration_discussions dd join collaboration_changes cc on cc.discussion_id=dd.id join change_log cl on cl.id=cc.change_id
   where dd.tree_id=p_tree and ((cl.person_id=(p_data->>'personId')::uuid) or (cl.related_person_id=(p_data->>'personId')::uuid)) and collaboration_can_read(dd.id,u)
   and (exists(select 1 from collaboration_posts where discussion_id=dd.id))
   and (before_time is null or (dd.created_at,dd.id)<(before_time,before_id)) order by dd.created_at desc,dd.id desc limit 50) x),'[]');
 end if;

 if p_action in ('post','explain','group','editPost','removePost','resolve') then
  op:=(p_data->>'requestId')::uuid;
  if op is null then raise exception 'Request ID required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(op::text,3));
  select input,result into old_input,old_result from collaboration_operations where id=op and actor_id=u and tree_id=p_tree;
  if found then
   if old_input<>jsonb_build_object('action',p_action,'data',p_data) then raise exception 'Request key reused' using errcode='22023'; end if;
   if old_result is not null then
    if not collaboration_can_read((old_result->>'id')::uuid,u) then raise insufficient_privilege; end if;
    return old_result;
   end if;
  else insert into collaboration_operations(id,tree_id,actor_id,input) values(op,p_tree,u,jsonb_build_object('action',p_action,'data',p_data)); end if;
 end if;
 if c is not null then
  if not exists(select 1 from change_log where id=c and tree_id=p_tree) or not collaboration_can_read_change(c,u) then raise insufficient_privilege; end if;
  select discussion_id into d from collaboration_changes where change_id=c;
  if d is null then
   -- Lazy attachment to historical changes. No historical notification event.
   perform pg_advisory_xact_lock(hashtextextended(c::text,1));
   select discussion_id into d from collaboration_changes where change_id=c;
   if d is null then
    d:=pg_catalog.gen_random_uuid(); insert into collaboration_discussions(id,tree_id,starter_id) values(d,p_tree,u);
    insert into collaboration_changes values(c,d);
   end if;
  end if;
 end if;
 if p_action='group' then
  select array_agg(distinct value::uuid) into ids from jsonb_array_elements_text(p_data->'changeIds');
  if coalesce(cardinality(ids),0)<2 or cardinality(ids)>100 then raise exception 'Select 2 to 100 changes' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_tree::text,2));
  if exists(select 1 from unnest(ids) id where not exists(select 1 from change_log cl where cl.id=id and cl.tree_id=p_tree and cl.actor_id=u and collaboration_can_read_change(cl.id,u))) then raise insufficient_privilege; end if;
  select array_agg(distinct discussion_id) into selected from collaboration_changes where change_id=any(ids);
  if exists(select 1 from collaboration_changes where discussion_id=any(selected) and not change_id=any(ids)) then raise exception 'Select complete groups' using errcode='22023'; end if;
  perform id from collaboration_discussions where id=any(selected) order by id for update;
  d:=op;
  insert into collaboration_discussions(id,tree_id,starter_id) values(d,p_tree,u);
  insert into collaboration_changes select unnest(ids),d on conflict(change_id) do update set discussion_id=excluded.discussion_id;
  update collaboration_posts set discussion_id=d where discussion_id=any(selected);
  update collaboration_events set discussion_id=d where discussion_id=any(selected);
  insert into collaboration_subscriptions(discussion_id,user_id,muted,created_at)
   select d,user_id,bool_or(muted),min(created_at) from collaboration_subscriptions where discussion_id=any(selected) group by user_id;
  delete from collaboration_subscriptions where discussion_id=any(selected);
  update collaboration_discussions set merged_into=d where id=any(selected) or merged_into=any(selected);
 end if;
 if d is not null then select coalesce(merged_into,id) into d from collaboration_discussions where id=d; end if;
 if d is null or not exists(select 1 from collaboration_discussions where id=d and tree_id=p_tree) or not collaboration_can_read(d,u) then raise insufficient_privilege; end if;
 perform id from collaboration_discussions where id=d for update;
 if p_action in ('post','explain','group') then
  v_body:=btrim(coalesce(p_data->>'body','')); src:=nullif(p_data->>'sourceUrl','');
  if (v_body='' and src is null) or char_length(v_body)>4000 or char_length(coalesce(src,''))>2000 or (src is not null and src !~ '^https?://[^[:space:]]+$') then raise exception 'Invalid message' using errcode='22023'; end if;
  if p_action in ('explain','group') and exists(select 1 from collaboration_changes cc join change_log cl on cl.id=cc.change_id where cc.discussion_id=d and cl.actor_id is distinct from u) then raise insufficient_privilege; end if;
  select coalesce(array_agg(distinct value::uuid),'{}') into v_mentions from jsonb_array_elements_text(coalesce(p_data->'mentions','[]'));
  if cardinality(v_mentions)>20 or exists(select 1 from unnest(v_mentions) m where not collaboration_can_read(d,m,true)) then raise exception 'Mention unavailable' using errcode='22023'; end if;
  insert into collaboration_posts(id,discussion_id,author_id,author_name,kind,body,source_url,mentions)
   select op,d,u,display_name,case when p_action='post' then 'reply' else 'explanation' end,v_body,src,v_mentions from profiles where id=u;
  if not found then raise exception 'Profile unavailable'; end if;
  insert into collaboration_subscriptions values(d,u,false) on conflict do nothing;
  update collaboration_discussions set resolved=false where id=d;
  insert into collaboration_events(id,discussion_id,actor_id,kind,mentions) values(op,d,u,case when p_action='post' then 'reply' else 'explanation' end,v_mentions);
 elsif p_action in ('editPost','removePost') then
  select * into post from collaboration_posts where id=(p_data->>'postId')::uuid and discussion_id=d for update;
  if not found or post.kind<>'reply' or (post.author_id is distinct from u and not(p_action='removePost' and role_name in ('owner','admin'))) then raise insufficient_privilege; end if;
  if p_action='removePost' then update collaboration_posts set body='',source_url=null,mentions='{}',removed_at=clock_timestamp() where id=post.id;
  else
   v_body:=btrim(coalesce(p_data->>'body',''));
   if (v_body='' and coalesce(p_data->>'sourceUrl',post.source_url,'')='') or char_length(v_body)>4000 or post.removed_at is not null then raise exception 'Invalid message' using errcode='22023'; end if;
   src:=case when p_data ? 'sourceUrl' then nullif(p_data->>'sourceUrl','') else post.source_url end;
   if char_length(coalesce(src,''))>2000 or (src is not null and src !~ '^https?://[^[:space:]]+$') then raise exception 'Invalid source' using errcode='22023'; end if;
   update collaboration_posts set body=v_body,source_url=src,edited_at=clock_timestamp() where id=post.id;
  end if;
 elsif p_action='resolve' then
  if role_name not in ('owner','admin') and not exists(select 1 from collaboration_discussions where id=d and starter_id=u)
   and not exists(select 1 from collaboration_changes cc join change_log cl on cl.id=cc.change_id where cc.discussion_id=d and cl.actor_id=u) then raise insufficient_privilege; end if;
  update collaboration_discussions set resolved=(p_data->>'resolved')::boolean where id=d;
 elsif p_action='subscribe' then
  insert into collaboration_subscriptions values(d,u,(p_data->>'muted')::boolean) on conflict(discussion_id,user_id) do update set muted=excluded.muted;
 elsif p_action not in ('discussion','open','post','explain','group') then raise exception 'Unknown action' using errcode='22023'; end if;
 select jsonb_build_object('id',dd.id,'resolved',dd.resolved,'starterId',dd.starter_id,'userId',u,'canModerate',role_name in ('owner','admin'),
 'canExplain',not exists(select 1 from collaboration_changes cc join change_log cl on cl.id=cc.change_id where cc.discussion_id=d and cl.actor_id is distinct from u),
 'canResolve',role_name in ('owner','admin') or dd.starter_id=u or exists(select 1 from collaboration_changes cc join change_log cl on cl.id=cc.change_id where cc.discussion_id=d and cl.actor_id=u),
 'muted',coalesce((select muted from collaboration_subscriptions where discussion_id=d and user_id=u),false),
 'changes',(select jsonb_agg(jsonb_build_object('id',cl.id,'personId',cl.person_id,'personName',cl.person_name,'relatedPersonName',cl.related_person_name,'action',cl.action,'entityType',cl.entity_type,'actorName',cl.actor_name,'createdAt',cl.created_at,'recoveryState',case when cl.entity_type='person' and cl.action='delete' then case when exists(select 1 from persons where id=cl.person_id and tree_id=p_tree) then 'restored' when exists(select 1 from deletion_audit where original_person_id=cl.person_id and tree_id=p_tree and restored_at is null) then 'trash' else 'gone' end else null end)) from collaboration_changes cc join change_log cl on cl.id=cc.change_id where cc.discussion_id=d),
 'posts',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at,x.id) from (select * from collaboration_posts where discussion_id=d and (before_time is null or (created_at,id)>(before_time,before_id)) order by created_at,id limit 50) x),'[]')) into output from collaboration_discussions dd where dd.id=d;
 if op is not null then update collaboration_operations set result=jsonb_build_object('id',d) where id=op and actor_id=u; end if;
 return output;
end $$;

commit;
