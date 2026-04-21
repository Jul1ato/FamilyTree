-- Deletion audit / "trash" for restoring deleted persons.
--
-- Design: rather than a generic append-only changelog (cheap to write,
-- expensive to query for "undo"), store a self-contained snapshot per
-- delete: the person's full row + all their edges at the moment of
-- deletion. Restore is then a single read + a few inserts.
--
-- We don't try to resurrect cascaded data beyond the person's direct
-- edges — restoring partner / parent / child edges is enough to get the
-- tree shape back. If one of the other endpoints was also deleted in
-- between, that specific edge is skipped with a warning; the person
-- themselves still comes back.
--
-- We DELIBERATELY do not extend this to UPDATEs yet — the UX value of
-- undoing a field edit is much lower than undoing a delete, and doing
-- it right requires more schema.

begin;

create table deletion_audit (
  id                  uuid primary key default uuid_generate_v4(),
  tree_id             uuid not null references trees(id) on delete cascade,
  original_person_id  uuid not null,               -- the uuid the person had
  person_name         text not null,               -- for the list UI, so we
                                                   -- don't need to parse JSON
  person_snapshot     jsonb not null,              -- full persons row
  relations_snapshot  jsonb not null,              -- array of relation rows
  deleted_by          uuid references auth.users(id) on delete set null,
  deleted_at          timestamptz not null default now(),
  restored_at         timestamptz                  -- set when a restore fires
);

create index deletion_audit_tree_idx
  on deletion_audit (tree_id, deleted_at desc)
  where restored_at is null;

alter table deletion_audit enable row level security;

-- Read: any member of the tree can see what's in the trash.
create policy deletion_audit_select on deletion_audit for select
  using (
    tree_id in (
      select tree_id from memberships where user_id = (select auth.uid())
    )
  );

-- Write: editors and owners can insert (via the server action) and
-- update (mark restored_at). Deletes of audit rows aren't exposed.
create policy deletion_audit_insert on deletion_audit for insert
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner','editor')
    )
  );
create policy deletion_audit_update on deletion_audit for update
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner','editor')
    )
  )
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner','editor')
    )
  );

commit;
