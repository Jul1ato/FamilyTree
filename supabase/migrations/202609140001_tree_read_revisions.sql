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
declare source text; affected text; item record; graph boolean; insights boolean; access_change boolean;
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
 -- Lock/update once per affected tree per statement, in deterministic order.
 -- Joining trees avoids resurrecting revision rows during cascading deletion.
 for item in execute 'select distinct t.id from trees t join ('||affected||') a on a.tree_id=t.id order by t.id'
 loop
   insert into tree_read_revisions(tree_id) values(item.id)
   on conflict(tree_id) do update set
     graph_revision=tree_read_revisions.graph_revision+graph::int,
     insights_revision=tree_read_revisions.insights_revision+insights::int,
     access_revision=tree_read_revisions.access_revision+access_change::int;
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
