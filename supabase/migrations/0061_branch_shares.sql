-- Branch shares — a read-only link to ONE line of a family tree.
--
-- The problem this exists for: a shared tree holds several families, and
-- the cousins on one side want to see their side. Today the only way to
-- show them anything is a full membership, which shows them everything,
-- or a PDF, which is out of date the moment anyone adds a person.
--
-- Model: capability link, the same shape as tree_invites (0005). An
-- owner or admin mints a row with a 32-byte random `code`; whoever opens
-- `/share/{code}` gets that branch rendered server-side from live data.
-- Unlike an invite, the code is never exchanged for anything: there is
-- no account, no membership, no write path, and the visitor never
-- receives the tree payload — only finished HTML for the branch.
--
-- Notes
-- ─────
-- * NO anon policy, deliberately. The public route reads this table with
--   the service role after matching the code, so `code` is never
--   reachable through PostgREST and the table cannot be enumerated.
--
-- * RLS is written per command, never `for all`: a `for all` policy's
--   USING clause also applies to SELECT, so one write policy would
--   silently become the read policy too (0042's lesson, restated in
--   0047, 0058 and 0059).
--
-- * Revoking sets `revoked_at` rather than deleting the row. Who was
--   given a link, and when it was withdrawn, is exactly the sort of
--   thing a family will want to be able to answer later.
--
-- * `root_person_id` cascades: if the person the branch is about is
--   deleted, the link dies with them rather than resolving to nothing.
--
-- Purely additive. Apply before deploying the code.

begin;

-- Handing a branch to people outside the tree is a membership-shaped
-- event and belongs in the same log as the rest of them. Adding enum
-- values inside a transaction is allowed as long as nothing uses them
-- before it commits (PG12+), which nothing here does.
alter type membership_event add value if not exists 'branch_share_created';
alter type membership_event add value if not exists 'branch_share_revoked';

create table branch_shares (
  id             uuid primary key default uuid_generate_v4(),
  tree_id        uuid not null references trees(id) on delete cascade,
  root_person_id uuid not null references persons(id) on delete cascade,
  code           text not null unique,             -- 32-byte random hex
  gens_down      int not null default 6 check (gens_down between 1 and 6),
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  revoked_at     timestamptz
);

create index branch_shares_tree_idx
  on branch_shares (tree_id, created_at desc)
  where revoked_at is null;

alter table branch_shares enable row level security;

-- Read: owners and admins see the links their tree has out in the world.
create policy branch_shares_select on branch_shares for select
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin')
    )
  );

-- Insert: same two roles. Giving a stranger a view of the family is a
-- membership-shaped decision, so it takes membership-shaped rights.
create policy branch_shares_insert on branch_shares for insert
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin')
    )
    and created_by = (select auth.uid())
  );

-- Update: revocation. The row itself is never rewritten to point
-- somewhere else — a link that quietly changes what it shows is worse
-- than one that stops working.
create policy branch_shares_update on branch_shares for update
  using (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin')
    )
  )
  with check (
    tree_id in (
      select tree_id from memberships
      where user_id = (select auth.uid()) and role in ('owner', 'admin')
    )
  );

commit;
