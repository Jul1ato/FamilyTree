-- Additive, transactional read revisions. Existing research hashes are untouched.
begin;
create table public.tree_read_revisions (
 tree_id uuid primary key references public.trees(id) on delete cascade,
 graph_revision bigint not null default 1 check(graph_revision>0),
 insights_revision bigint not null default 1 check(insights_revision>0),
 access_revision bigint not null default 1 check(access_revision>0)
);
alter table public.tree_read_revisions enable row level security;
revoke all on public.tree_read_revisions from public,anon,authenticated;
grant select on public.tree_read_revisions to authenticated;
create policy revision_read on public.tree_read_revisions for select to authenticated
 using(public.is_tree_member(tree_id));

create function public.bump_tree_read_revisions() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare source text; affected text; tree_ids uuid[]; target uuid; graph boolean; insights boolean; access_change boolean;
begin
 source:=case TG_OP when 'INSERT' then 'select * from new_rows'
   when 'DELETE' then 'select * from old_rows'
   else 'select * from old_rows union all select * from new_rows' end;
 graph:=TG_TABLE_NAME in ('persons','relations','places');
 insights:=graph or TG_TABLE_NAME='life_events';
 access_change:=TG_TABLE_NAME in ('memberships','trees');
 if TG_TABLE_NAME='trees' then
   affected:='select id tree_id from ('||source||') changed';
 elsif TG_TABLE_NAME='places' then
   -- FKs permit references across tree boundaries. Invalidate every dependent
   -- tree, not just the place's own tree; FK SET NULL handles deleted references.
   affected:='with changed as materialized ('||source||')
    select tree_id from changed union
    select p.tree_id from persons p join changed c on c.id=p.birth_place_id or c.id=p.death_place_id union
    select r.tree_id from relations r join changed c on c.id=r.marriage_place_id or c.id=r.end_place_id union
    select e.tree_id from life_events e join changed c on c.id=e.place_id';
 elsif TG_TABLE_NAME='persons' then
   affected:='with changed as materialized ('||source||') select tree_id from changed union
    select r.tree_id from relations r join changed c on c.id=r.person1_id or c.id=r.person2_id union
    select e.tree_id from life_events e join changed c on c.id=e.person_id';
 else affected:='select tree_id from ('||source||') changed';
 end if;
 if TG_TABLE_NAME='persons' and TG_OP='UPDATE' then
   -- Privacy changes also select a new access-sensitive cache namespace.
   select exists(select 1 from old_rows o full join new_rows n using(id)
     where (o.hidden,o.privacy,o.tree_id) is distinct from (n.hidden,n.privacy,n.tree_id)) into access_change;
 end if;
 if TG_TABLE_NAME='persons' and not access_change then
   -- Ordinary edits cannot change the visibility of a foreign-tree endpoint.
   -- Cascading relation/event deletes have their own statement triggers.
   affected:='select tree_id from ('||source||') changed';
 end if;
 -- Lock/update once per affected tree per statement, in deterministic order.
 -- Joining trees avoids resurrecting revision rows during cascading deletion.
 if TG_TABLE_NAME in ('persons','relations','life_events','memberships') and not (TG_TABLE_NAME='persons' and access_change) then
   -- Prepared static plans avoid reparsing the common edit/import path. Each
   -- transition table is reduced to tree IDs before touching revision rows.
   if TG_OP='INSERT' then
     select array_agg(t.id order by t.id) into tree_ids from trees t join (select distinct tree_id from new_rows) c on c.tree_id=t.id;
   elsif TG_OP='DELETE' then
     select array_agg(t.id order by t.id) into tree_ids from trees t join (select distinct tree_id from old_rows) c on c.tree_id=t.id;
   else
     select array_agg(t.id order by t.id) into tree_ids from trees t join (select tree_id from old_rows union select tree_id from new_rows) c on c.tree_id=t.id;
   end if;
 else
   execute 'select array_agg(id order by id) from (select distinct t.id from trees t join ('||affected||') a on a.tree_id=t.id) ids' into tree_ids;
 end if;
 foreach target in array coalesce(tree_ids,'{}'::uuid[])
 loop
   update tree_read_revisions set
     graph_revision=graph_revision+graph::int,
     insights_revision=insights_revision+insights::int,
     access_revision=access_revision+access_change::int
   where tree_id=target;
   if not found then
     -- New tree/membership triggers may provision the row before the tree's
     -- statement trigger. Concurrent provisioning still uses conflict handling.
     insert into tree_read_revisions(tree_id) values(target)
     on conflict(tree_id) do update set
       graph_revision=tree_read_revisions.graph_revision+graph::int,
       insights_revision=tree_read_revisions.insights_revision+insights::int,
       access_revision=tree_read_revisions.access_revision+access_change::int;
   end if;
 end loop;
 return null;
end $$;
revoke all on function public.bump_tree_read_revisions() from public,anon,authenticated;

do $$declare tbl text;begin
 foreach tbl in array array['trees','persons','relations','places','life_events','memberships'] loop
  execute format('create trigger read_revision_insert after insert on public.%I referencing new table as new_rows for each statement execute function public.bump_tree_read_revisions()',tbl);
  execute format('create trigger read_revision_update after update on public.%I referencing old table as old_rows new table as new_rows for each statement execute function public.bump_tree_read_revisions()',tbl);
  execute format('create trigger read_revision_delete after delete on public.%I referencing old table as old_rows for each statement execute function public.bump_tree_read_revisions()',tbl);
 end loop;
end $$;
-- The trigger DDL locks dependency tables through commit. Backfill shares this
-- transaction, so a concurrent import cannot fall between setup and provisioning.
insert into tree_read_revisions(tree_id) select id from trees order by id on conflict do nothing;

create function public.get_tree_read_revision(p_tree_id uuid) returns json
language plpgsql stable security definer set search_path=public as $$
declare r tree_read_revisions; member_role text;
begin
 select m.role::text into member_role from memberships m where m.tree_id=p_tree_id and m.user_id=auth.uid();
 if member_role is null then raise sqlstate 'PT403' using message='forbidden';end if;
 select * into r from tree_read_revisions where tree_id=p_tree_id;
 if not found then raise sqlstate 'PT503' using message='revision_unavailable';end if;
 return json_build_object('graph',r.graph_revision::text,'insights',r.insights_revision::text,
  'access',r.access_revision::text,'scope',member_role||':'||r.access_revision::text);
end $$;
revoke all on function public.get_tree_read_revision(uuid) from public,anon;
grant execute on function public.get_tree_read_revision(uuid) to authenticated,service_role;

create or replace function public.get_tree_version(p_tree_id uuid) returns text
language plpgsql stable set search_path=public as $$
declare r json;begin
 r:=public.get_tree_read_revision(p_tree_id);
 return 'v2:'||(r->>'graph')||':'||(r->>'access');
end $$;

-- Both calls are STABLE expressions in one SQL statement: same MVCC snapshot.
create function public.get_tree_payload_snapshot(p_tree_id uuid,p_include_hidden boolean default false) returns json
language sql stable set search_path=public as $$
 select json_build_object('version',public.get_tree_version(p_tree_id),
  'payload',public.get_tree_payload_slim(p_tree_id,p_include_hidden));
$$;
revoke all on function public.get_tree_payload_snapshot(uuid,boolean) from public,anon;
grant execute on function public.get_tree_payload_snapshot(uuid,boolean) to authenticated,service_role;
commit;
