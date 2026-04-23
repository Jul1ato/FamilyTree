-- Access requests.
--
-- Model: a viewer on a tree asks the owner for edit rights. Clicking the
-- "Request edit access" button inserts a row here; the server action
-- also fires a Resend email to the owner as a side-effect. The DB row
-- is the source of truth for button state.
--
-- V1 is notify-only: the owner still promotes the viewer through the
-- existing Members UI. The trigger at the bottom closes any pending row
-- automatically when that promotion happens, so the viewer's button
-- flips back and can't be clicked twice in a row.

begin;

create type access_request_status as enum ('pending','approved','rejected','cancelled');

create table access_requests (
  id            uuid primary key default uuid_generate_v4(),
  tree_id       uuid not null references trees(id) on delete cascade,
  requester_id  uuid not null references auth.users(id) on delete cascade,
  status        access_request_status not null default 'pending',
  message       text,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    uuid references auth.users(id) on delete set null
);

-- Only one *pending* request per (tree, viewer). Rejected/cancelled rows
-- don't block a fresh pending row, so re-requesting after a denial works.
create unique index access_requests_one_pending
  on access_requests (tree_id, requester_id)
  where status = 'pending';

create index access_requests_tree_pending_idx
  on access_requests (tree_id, created_at desc)
  where status = 'pending';

alter table access_requests enable row level security;

-- Viewer can insert their own pending row, only while actually a viewer.
create policy access_requests_insert on access_requests for insert
  with check (
    requester_id = (select auth.uid())
    and tree_role_for(tree_id) = 'viewer'
    and status = 'pending'
  );

-- Requester reads their own rows (drives button state).
create policy access_requests_select_self on access_requests for select
  using (requester_id = (select auth.uid()));

-- Owner reads every request for their own trees.
create policy access_requests_select_owner on access_requests for select
  using (tree_role_for(tree_id) = 'owner');

-- Owner updates status (approve / reject / cancel).
create policy access_requests_update_owner on access_requests for update
  using (tree_role_for(tree_id) = 'owner')
  with check (tree_role_for(tree_id) = 'owner');

-- Auto-close the pending request when the owner bumps the viewer's role
-- through the existing Members UI. Without this, the viewer's button
-- would stay stuck on "Access requested" even though they can now edit.
-- Handles 'editor', 'admin', and 'owner' — any non-viewer role.
create or replace function close_access_requests_on_promote()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.role != 'viewer' and old.role = 'viewer' then
    update access_requests
       set status = 'approved',
           decided_at = now(),
           decided_by = new.user_id
     where tree_id = new.tree_id
       and requester_id = new.user_id
       and status = 'pending';
  end if;
  return new;
end;
$$;

create trigger memberships_close_access_requests
  after update on memberships
  for each row execute function close_access_requests_on_promote();

commit;
