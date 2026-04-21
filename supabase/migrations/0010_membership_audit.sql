-- Append-only audit log for membership mutations (invite lifecycle,
-- role changes, member removal). Owners can read their tree's log.
-- No UPDATE or DELETE — this table is forensic evidence.

begin;

create type membership_event as enum (
  'invite_created',
  'invite_revoked',
  'invite_accepted',
  'member_removed',
  'role_changed'
);

create table membership_audit (
  id          uuid primary key default uuid_generate_v4(),
  tree_id     uuid not null references trees(id) on delete cascade,
  actor_id    uuid references auth.users(id) on delete set null,
  target_id   uuid references auth.users(id) on delete set null,
  invite_id   uuid references tree_invites(id) on delete set null,
  event       membership_event not null,
  old_role    tree_role,
  new_role    tree_role,
  metadata    jsonb,
  created_at  timestamptz not null default now()
);

create index membership_audit_tree_idx  on membership_audit (tree_id, created_at desc);
create index membership_audit_actor_idx on membership_audit (actor_id, created_at desc);

alter table membership_audit enable row level security;

create policy membership_audit_select on membership_audit for select
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role = 'owner'
    )
  );

create policy membership_audit_insert on membership_audit for insert
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'editor')
    )
  );

commit;
