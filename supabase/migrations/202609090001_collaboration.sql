-- Durable discussions over the existing audit log. Rollout is opt-in per tree.
begin;
create table collaboration_settings (
 tree_id uuid primary key references trees(id) on delete cascade,
 enabled boolean not null default false
);
create table collaboration_discussions (
 id uuid primary key default uuid_generate_v4(),
 tree_id uuid not null references trees(id) on delete cascade,
 starter_id uuid references auth.users(id) on delete set null,
 resolved boolean not null default false,
 merged_into uuid references collaboration_discussions(id),
 created_at timestamptz not null default clock_timestamp()
);
create table collaboration_changes (
 change_id uuid primary key references change_log(id) on delete cascade,
 discussion_id uuid not null references collaboration_discussions(id) on delete cascade
);
create index collaboration_changes_discussion on collaboration_changes(discussion_id);
create table collaboration_posts (
 id uuid primary key,
 discussion_id uuid not null references collaboration_discussions(id) on delete cascade,
 author_id uuid references auth.users(id) on delete set null,
 author_name text,
 kind text not null check(kind in ('explanation','reply')),
 body text not null check(char_length(body) between 0 and 4000),
 source_url text check(source_url is null or (char_length(source_url)<=2000 and source_url ~ '^https?://[^[:space:]]+$')),
 mentions uuid[] not null default '{}',
 edited_at timestamptz,
 removed_at timestamptz,
 created_at timestamptz not null default clock_timestamp()
);
create index collaboration_posts_page on collaboration_posts(discussion_id,created_at,id);
create table collaboration_subscriptions (
 discussion_id uuid not null references collaboration_discussions(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 muted boolean not null default false,
 created_at timestamptz not null default clock_timestamp(),
 primary key(discussion_id,user_id)
);
create table collaboration_follows (
 tree_id uuid not null references trees(id) on delete cascade,
 person_id uuid not null, -- survives deletion; visibility is checked through history
 user_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default clock_timestamp(),
 primary key(tree_id,person_id,user_id)
);
create table collaboration_events (
 id uuid primary key default uuid_generate_v4(),
 discussion_id uuid not null references collaboration_discussions(id) on delete cascade,
 actor_id uuid references auth.users(id) on delete set null,
 kind text not null,
 mentions uuid[] not null default '{}',
 created_at timestamptz not null default clock_timestamp(),
 delivered_at timestamptz
);
create index collaboration_events_pending on collaboration_events(created_at) where delivered_at is null;
create table collaboration_notifications (
 event_id uuid not null references collaboration_events(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 read_at timestamptz,
 primary key(event_id,user_id)
);
create index collaboration_notifications_user on collaboration_notifications(user_id,event_id);
create table collaboration_operations (
 id uuid primary key,
 tree_id uuid not null references trees(id) on delete cascade,
 actor_id uuid not null references auth.users(id) on delete cascade,
 input jsonb not null,
 result jsonb,
 created_at timestamptz not null default clock_timestamp()
);
-- Tables are private. Only explicitly granted RPCs expose validated operations.
do $$ declare n text; begin
 foreach n in array array['settings','discussions','changes','posts','subscriptions','follows','events','notifications','operations'] loop
 execute format('alter table collaboration_%I enable row level security',n);
 execute format('revoke all on collaboration_%I from anon, authenticated',n);
 execute format('grant all on collaboration_%I to service_role',n);
 end loop;
end $$;

create function collaboration_enabled(t uuid) returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from collaboration_settings where tree_id=t and enabled)
 and exists(select 1 from memberships where tree_id=t and user_id=auth.uid());
$$;
-- Shared visibility predicate. Background delivery may check a recipient, but
-- medical content requires that recipient's active MFA session at read time.
create function collaboration_can_read_change(c uuid,u uuid,p_background boolean default false)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from change_log cl
 join memberships m on m.tree_id=cl.tree_id and m.user_id=u
 join collaboration_settings s on s.tree_id=cl.tree_id and s.enabled
 left join persons p on p.id=cl.person_id
 left join persons p2 on p2.id=cl.related_person_id
 where cl.id=c
 and (not coalesce(p.hidden,cl.person_hidden) or m.role in ('owner','admin'))
 and (not coalesce(p2.hidden,cl.related_person_hidden) or m.role in ('owner','admin'))
 and (cl.entity_type not in ('medical_condition','medical_document') or
 (m.role in ('owner','admin') and (p_background or (u=auth.uid() and public.mfa_satisfied())))));
$$;
create function collaboration_can_read(d uuid,u uuid,p_background boolean default false)
returns boolean language sql stable security definer set search_path=public as $$
 select exists(select 1 from collaboration_changes where discussion_id=(select coalesce(merged_into,id) from collaboration_discussions where id=d))
 and not exists(select 1 from collaboration_changes where discussion_id=(select coalesce(merged_into,id) from collaboration_discussions where id=d) and not collaboration_can_read_change(change_id,u,p_background));
$$;
create function collaboration_assert(t uuid) returns void language plpgsql security definer set search_path=public as $$
begin
 if not collaboration_enabled(t) or not public.mfa_satisfied() then raise insufficient_privilege using message='Collaboration unavailable'; end if;
end $$;

-- One operation holds the transaction advisory lock through the invoker's write.
create function collaboration_begin(t uuid,op uuid,p_input jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare r collaboration_operations;
begin
 perform collaboration_assert(t);
 if not exists(select 1 from memberships where tree_id=t and user_id=auth.uid() and role in ('owner','admin','editor')) then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended(op::text,0));
 select * into r from collaboration_operations where id=op;
 if found then
  if r.actor_id<>auth.uid() or r.tree_id<>t or r.input<>p_input then raise exception 'Operation key already used' using errcode='22023'; end if;
  if r.result is not null then
   if r.result->>'discussionId' is not null and not collaboration_can_read((r.result->>'discussionId')::uuid,auth.uid()) then raise insufficient_privilege; end if;
   return r.result;
  end if;
 else
  insert into collaboration_operations(id,tree_id,actor_id,input) values(op,t,auth.uid(),p_input);
 end if;
 perform set_config('app.collaboration_operation',op::text,true);
 return null;
end $$;
create function collaboration_finish(op uuid,p_result jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
begin
 if current_setting('app.collaboration_operation',true) is distinct from op::text then raise insufficient_privilege; end if;
 p_result:=p_result || jsonb_build_object('discussionId',(select id from collaboration_discussions where id=op));
 update collaboration_operations set result=p_result where id=op and actor_id=auth.uid() and result is null;
 perform set_config('app.collaboration_operation','',true);
 return p_result;
end $$;

create function collaboration_capture_change() returns trigger language plpgsql security definer set search_path=public as $$
declare op collaboration_operations; d uuid; ex jsonb; body text;
begin
 if new.actor_id is null or not exists(select 1 from collaboration_settings where tree_id=new.tree_id and enabled) then return new; end if;
 select * into op from collaboration_operations where id=nullif(current_setting('app.collaboration_operation',true),'')::uuid
 and actor_id=new.actor_id and tree_id=new.tree_id and result is null;
 -- Cascaded medical/relationship rows keep their own discussion and privacy
 -- gates. Only the primary edit gets the supplied explanation.
 if op.id is not null and not (
  (op.input->>'kind' like 'person.%' and new.entity_type='person') or
  (op.input->>'kind' like 'relation.%' and new.entity_type='relation') or
  (op.input->>'kind' like 'event.%' and new.entity_type='life_event') or
  (op.input->>'kind'='person.createLinked' and new.entity_type='relation')
 ) then op:=null; end if;
 d:=coalesce(op.id,new.id);
 insert into collaboration_discussions(id,tree_id,starter_id) values(d,new.tree_id,new.actor_id) on conflict do nothing;
 insert into collaboration_changes values(new.id,d);
 if op.id is not null then
  ex:=op.input->'explanation'; body:=btrim(coalesce(ex->>'body',''));
  if body<>'' or nullif(ex->>'sourceUrl','') is not null then
   insert into collaboration_posts(id,discussion_id,author_id,author_name,kind,body,source_url)
   values(op.id,d,new.actor_id,new.actor_name,'explanation',body,nullif(ex->>'sourceUrl','')) on conflict do nothing;
  end if;
 end if;
 -- One event per logical operation, including cascaded audit rows.
 insert into collaboration_events(id,discussion_id,actor_id,kind) values(d,d,new.actor_id,'change') on conflict do nothing;
 return new;
end $$;
create trigger collaboration_capture after insert on change_log for each row execute function collaboration_capture_change();

-- Invoker rights are essential: existing RLS and all existing validation
-- triggers still govern the actual genealogy writes. No arbitrary table/column.
create function collaboration_mutate(p_tree uuid,p_operation uuid,p_kind text,p_payload jsonb,p_explanation jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path=public as $$
declare cached jsonb; result jsonb; rows jsonb; tbl text; patch jsonb; cols text; permitted text[]; new_id uuid; anchor uuid; p1 uuid; p2 uuid;
begin
 if p_operation is null then raise exception 'Operation required' using errcode='22023'; end if;
 if char_length(coalesce(p_explanation->>'body',''))>4000 or char_length(coalesce(p_explanation->>'sourceUrl',''))>2000
 or (coalesce(p_explanation->>'sourceUrl','')<>'' and (p_explanation->>'sourceUrl') !~ '^https?://[^[:space:]]+$') then raise exception 'Invalid explanation' using errcode='22023'; end if;
 cached:=collaboration_begin(p_tree,p_operation,jsonb_build_object('kind',p_kind,'payloadHash',encode(sha256(convert_to(p_payload::text,'UTF8')),'hex'),'explanation',p_explanation));
 if cached is not null then return cached; end if;
 if p_kind like 'relation.%' and (not exists(select 1 from persons where tree_id=p_tree and id=(p_payload->>'person1_id')::uuid) or not exists(select 1 from persons where tree_id=p_tree and id=(p_payload->>'person2_id')::uuid)) then raise insufficient_privilege; end if;
 if exists(select 1 from jsonb_each(coalesce(p_payload->'patch','{}')) f where f.key in ('birth_place_id','death_place_id','marriage_place_id','end_place_id','place_id') and f.value<>'null'::jsonb and not exists(select 1 from places where tree_id=p_tree and id=(f.value#>>'{}')::uuid)) then raise insufficient_privilege; end if;
 if p_kind='person.createLinked' then
  anchor:=(p_payload->>'anchorId')::uuid;
  if not exists(select 1 from persons where id=anchor and tree_id=p_tree) then raise insufficient_privilege; end if;
  if coalesce(p_payload->>'role','') not in ('parent','child','partner') then raise exception 'Invalid role' using errcode='22023'; end if;
  insert into persons(tree_id,name,first_name,middle_name,surname,gender)
   select p_tree,r.name,r.first_name,r.middle_name,r.surname,r.gender from jsonb_populate_record(null::persons,p_payload->'person') r returning id into new_id;
  p1:=case when p_payload->>'role'='child' then new_id else anchor end;
  p2:=case when p_payload->>'role'='child' then anchor else new_id end;
  if p_payload->>'role'='partner' then
   insert into relations(tree_id,person1_id,person2_id,kind,marriage_flag) values(p_tree,least(p1,p2),greatest(p1,p2),'partner',false);
  else insert into relations(tree_id,person1_id,person2_id,kind,marriage_flag) values(p_tree,p1,p2,'parent_child',false); end if;
  select jsonb_build_array(jsonb_build_object('id',id,'name',name,'first_name',first_name,'surname',surname,'gender',gender,'updated_at',updated_at)) into rows from persons where id=new_id;
 elsif p_kind in ('event.insert','event.update','event.delete') then
  patch:=p_payload->'patch';
  permitted:=array['kind','event_date_raw','event_date_end_raw','place_id','place_text','profession','residence','area','house_number','specification','age_at_event','is_primary','info'];
  if p_kind<>'event.delete' and (patch is null or jsonb_typeof(patch)<>'object' or patch='{}'::jsonb or exists(select 1 from jsonb_object_keys(patch) k where not k=any(permitted))) then raise exception 'Invalid event' using errcode='22023'; end if;
  if p_kind='event.delete' then
   with changed as (delete from life_events where tree_id=p_tree and id=(p_payload->>'id')::uuid returning id)
    select coalesce(jsonb_agg(to_jsonb(changed)),'[]') into rows from changed;
  elsif p_kind='event.insert' then
   if not exists(select 1 from persons where tree_id=p_tree and id=(p_payload->>'personId')::uuid) then raise insufficient_privilege; end if;
   with changed as (insert into life_events(tree_id,person_id,kind,event_date_raw,event_date_end_raw,place_id,place_text,profession,residence,area,house_number,specification,age_at_event,is_primary,info)
    select p_tree,(p_payload->>'personId')::uuid,r.kind,r.event_date_raw,r.event_date_end_raw,r.place_id,r.place_text,r.profession,r.residence,r.area,r.house_number,r.specification,r.age_at_event,r.is_primary,r.info from jsonb_populate_record(null::life_events,patch) r returning id)
    select jsonb_agg(to_jsonb(changed)) into rows from changed;
  else
   select string_agg(format('%I = r.%I',k,k),',') into cols from jsonb_object_keys(patch) k;
   execute format('with changed as (update life_events p set %s from jsonb_populate_record(null::life_events,$1) r where p.tree_id=$2 and p.id=$3 and p.updated_at=$4 returning p.id) select coalesce(jsonb_agg(to_jsonb(changed)),''[]'') from changed',cols)
    into rows using patch,p_tree,(p_payload->>'id')::uuid,(p_payload->>'expectedUpdatedAt')::timestamptz;
  end if;
 elsif p_kind='person.delete' then
  with deleted as (delete from persons where tree_id=p_tree and id=(p_payload->>'id')::uuid returning id)
  select coalesce(jsonb_agg(to_jsonb(deleted)),'[]') into rows from deleted;
 elsif p_kind='relation.delete' then
  with deleted as (delete from relations where tree_id=p_tree and person1_id=(p_payload->>'person1_id')::uuid and person2_id=(p_payload->>'person2_id')::uuid and kind::text=p_payload->>'kind' returning id)
  select coalesce(jsonb_agg(to_jsonb(deleted)),'[]') into rows from deleted;
 elsif p_kind='relation.insert' then
  if p_payload->>'kind'='parent_child' and would_create_parent_child_cycle(p_tree,(p_payload->>'person1_id')::uuid,(p_payload->>'person2_id')::uuid) then raise exception 'Relationship cycle' using errcode='22023'; end if;
  with inserted as (insert into relations(tree_id,person1_id,person2_id,kind,marriage_flag)
   select p_tree,(p_payload->>'person1_id')::uuid,(p_payload->>'person2_id')::uuid,r.kind,false from jsonb_populate_record(null::relations,p_payload) r returning id)
  select jsonb_agg(to_jsonb(inserted)) into rows from inserted;
 elsif p_kind in ('person.update','relation.update') then
  tbl:=case when p_kind='person.update' then 'persons' else 'relations' end;
  permitted:=case when tbl='persons' then array['name','first_name','middle_name','surname','nickname','gender','birth_date_raw','death_date_raw','birth_place_id','death_place_id','alive','notes','is_placeholder','hidden']
   else array['relationship_type','marriage_flag','marriage_date_raw','marriage_place_id','is_ended','end_date_raw','end_place_id','end_place_text'] end;
  patch:=p_payload->'patch';
  if patch is null or jsonb_typeof(patch)<>'object' or patch='{}'::jsonb or exists(select 1 from jsonb_object_keys(patch) k where not k=any(permitted)) then raise exception 'Invalid patch' using errcode='22023'; end if;
  select string_agg(format('%I = r.%I',k,k),',') into cols from jsonb_object_keys(patch) k;
  if tbl='persons' then
   execute format('with changed as (update persons p set %s from jsonb_populate_record(null::persons,$1) r where p.tree_id=$2 and p.id=$3 and p.updated_at=$4 returning p.id,p.updated_at) select coalesce(jsonb_agg(to_jsonb(changed)),''[]'') from changed',cols)
    into rows using patch,p_tree,(p_payload->>'id')::uuid,(p_payload->>'expectedUpdatedAt')::timestamptz;
  else
   execute format('with changed as (update relations p set %s from jsonb_populate_record(null::relations,$1) r where p.tree_id=$2 and p.person1_id=$3 and p.person2_id=$4 and p.kind::text=$5 returning p.id) select coalesce(jsonb_agg(to_jsonb(changed)),''[]'') from changed',cols)
    into rows using patch,p_tree,(p_payload->>'person1_id')::uuid,(p_payload->>'person2_id')::uuid,p_payload->>'kind';
  end if;
 else raise exception 'Unknown mutation' using errcode='22023'; end if;
 result:=jsonb_build_object('rows',rows);
 return collaboration_finish(p_operation,result);
end $$;

-- Retry a committed deletion before trying to take a second snapshot.
create function collaboration_receipt(t uuid,op uuid) returns jsonb language plpgsql security definer set search_path=public as $$
begin
 perform collaboration_assert(t);
 return (select result from collaboration_operations where id=op and tree_id=t and actor_id=auth.uid()
  and input->>'kind'='person.delete'
  and (result->>'discussionId' is null or collaboration_can_read((result->>'discussionId')::uuid,auth.uid())));
end $$;

-- Notification fan-out is retryable and transactionally marks each event done.
create function collaboration_deliver(p_limit integer default 200,p_tree uuid default null) returns integer
language plpgsql security definer set search_path=public as $$
declare e collaboration_events; n integer:=0;
begin
 for e in select * from collaboration_events where delivered_at is null and (p_tree is null or discussion_id in (select id from collaboration_discussions where tree_id=p_tree)) order by created_at,id for update skip locked limit least(greatest(p_limit,1),1000) loop
  insert into collaboration_notifications(event_id,user_id)
  select distinct e.id,m.user_id from collaboration_discussions d join memberships m on m.tree_id=d.tree_id
  where d.id=e.discussion_id and m.user_id is distinct from e.actor_id
  and collaboration_can_read(d.id,m.user_id,true)
  and (m.user_id=any(e.mentions) or (
   not exists(select 1 from collaboration_subscriptions s where s.discussion_id=d.id and s.user_id=m.user_id and s.muted)
   and (exists(select 1 from collaboration_subscriptions s where s.discussion_id=d.id and s.user_id=m.user_id and not s.muted and s.created_at<=e.created_at)
    or (e.kind<>'change' and exists(select 1 from collaboration_changes cc join change_log cl on cl.id=cc.change_id where cc.discussion_id=d.id and cl.actor_id=m.user_id))
    or exists(select 1 from collaboration_follows f join collaboration_changes cc on cc.discussion_id=d.id join change_log cl on cl.id=cc.change_id
     where f.tree_id=d.tree_id and f.user_id=m.user_id and f.created_at<=e.created_at and (f.person_id=cl.person_id or f.person_id=cl.related_person_id)))))
  on conflict do nothing;
  update collaboration_events set delivered_at=clock_timestamp() where id=e.id;
  n:=n+1;
 end loop;
 return n;
end $$;

-- All RPC data is checked against the caller, never client-supplied user IDs.
create function collaboration_api(p_tree uuid,p_action text,p_data jsonb default '{}') returns jsonb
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
    d:=uuid_generate_v4(); insert into collaboration_discussions(id,tree_id,starter_id) values(d,p_tree,u);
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

-- Service-only digest metadata. No free text, names, hidden-person or medical
-- excerpts leave the authenticated discussion surface.
create function collaboration_digest(p_tree uuid,p_since timestamptz,p_until timestamptz)
returns table(user_id uuid,updates bigint) language sql stable security definer set search_path=public as $$
 select n.user_id,count(*) from collaboration_notifications n join collaboration_events e on e.id=n.event_id
 join collaboration_discussions d on d.id=e.discussion_id
 where d.tree_id=p_tree and e.created_at>=p_since and e.created_at<p_until and collaboration_can_read(d.id,n.user_id,true)
 and not exists(select 1 from collaboration_changes cc join change_log cl on cl.id=cc.change_id where cc.discussion_id=d.id and (cl.is_sensitive or cl.entity_type in ('medical_condition','medical_document')))
 group by n.user_id;
$$;
-- Revoke default PUBLIC execution, including private helpers.
do $$ declare f record; begin
 for f in select oid::regprocedure sig from pg_proc where pronamespace='public'::regnamespace and proname like 'collaboration_%' loop
 execute format('revoke all on function %s from public,anon,authenticated',f.sig);
 end loop;
end $$;
grant execute on function collaboration_enabled(uuid),collaboration_api(uuid,text,jsonb),collaboration_mutate(uuid,uuid,text,jsonb,jsonb),collaboration_begin(uuid,uuid,jsonb),collaboration_finish(uuid,jsonb) to authenticated;
grant execute on function collaboration_deliver(integer,uuid),collaboration_digest(uuid,timestamptz,timestamptz) to service_role;
commit;
