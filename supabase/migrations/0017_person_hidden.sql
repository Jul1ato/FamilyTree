-- Adds a non-destructive "hide this person" flag on persons.
--
-- Hidden persons vanish from the tree view, search, and all listings
-- for everyone except owners and admins who explicitly opt in via a
-- "Show hidden" toggle. The data itself stays put — the flag is fully
-- reversible from the drawer or the new /settings/privacy page.
--
-- Admins (new in 0016) and owners are the only roles allowed to change
-- the flag. Editors keep their write access to every other field.
--
-- NOTE: References to 'admin' must live in a migration that runs AFTER
-- 0016_admin_role.sql has committed. Postgres won't let a transaction
-- use an enum value it created.

begin;

-- ─── The flag itself ──────────────────────────────────────────────────

alter table persons
  add column if not exists hidden boolean not null default false;

-- Partial index for the hot path: the payload RPC filters "where not
-- hidden" on every tree load, so we index the visible rows only.
create index if not exists persons_tree_visible_idx
  on persons (tree_id) where hidden = false;

-- ─── Role helpers ─────────────────────────────────────────────────────

-- Editors + admins + owners can write non-privacy fields.
create or replace function can_write_tree(t uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select tree_role_for(t) in ('owner', 'admin', 'editor');
$$;

-- Only admins + owners can flip the privacy bit or view hidden persons.
create or replace function can_manage_privacy(t uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select tree_role_for(t) in ('owner', 'admin');
$$;

-- ─── Privacy gate for person updates ──────────────────────────────────
--
-- RLS policies work at row granularity, not column granularity — we
-- can't block "UPDATE persons SET hidden=true" while allowing everything
-- else through the same policy. A trigger fills the gap: it fires BEFORE
-- UPDATE, and raises if the hidden column is being changed by a caller
-- who isn't owner/admin.
--
-- Defense in depth only; the server action also strips `hidden` from
-- editor updates before hitting the DB.

create or replace function enforce_person_hidden_privacy()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.hidden is distinct from old.hidden then
    if not can_manage_privacy(new.tree_id) then
      raise exception 'only owners and admins can change person visibility'
        using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists persons_enforce_hidden_privacy on persons;
create trigger persons_enforce_hidden_privacy
  before update on persons
  for each row execute function enforce_person_hidden_privacy();

-- ─── Updated tree payload RPC ─────────────────────────────────────────
--
-- Accepts an optional p_include_hidden flag. Only the API route passes
-- true, and only after it has verified the caller is owner/admin via
-- can_manage_privacy(). The RPC itself defends against a forged flag:
-- we explicitly short-circuit to the filtered path when the caller
-- lacks privacy permission, so a malicious direct call can't exfiltrate
-- hidden rows.
--
-- When include_hidden is false (the default), we drop:
--   * persons where hidden = true
--   * relations where either endpoint is hidden
-- So from the viewer's perspective, hidden persons and their edges
-- simply don't exist.
--
-- When include_hidden is true, the payload additionally carries the
-- `hidden` flag per person so the client can render a "Hidden" badge
-- on those cards.

create or replace function get_tree_payload_slim(
  p_tree_id uuid,
  p_include_hidden boolean default false
)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with effective as (
    select p_include_hidden and can_manage_privacy(p_tree_id) as include_hidden
  )
  select json_build_object(
    'persons',
    coalesce(
      (
        select json_agg(row_to_json(p))
        from (
          select
            id, name, gender, nickname,
            first_name, middle_name, surname,
            birth_date, death_date,
            alive, is_placeholder, avatar_path, updated_at,
            hidden
          from persons, effective
          where tree_id = p_tree_id
            and (effective.include_hidden or not hidden)
          order by source_id asc nulls last
        ) p
      ),
      '[]'::json
    ),
    'relations',
    coalesce(
      (
        select json_agg(json_build_array(person1_id, person2_id, kind::text))
        from relations r, effective
        where r.tree_id = p_tree_id
          and r.kind in ('partner', 'parent_child', 'lives_with')
          and (
            effective.include_hidden
            or (
              not exists (
                select 1 from persons p1
                where p1.id = r.person1_id and p1.hidden = true
              )
              and not exists (
                select 1 from persons p2
                where p2.id = r.person2_id and p2.hidden = true
              )
            )
          )
      ),
      '[]'::json
    )
  );
$$;

-- The old 1-arg signature is dropped by create-or-replace only if the
-- signature matches. Add an explicit DROP for the previous single-arg
-- version so we don't end up with both coexisting and ambiguous.
drop function if exists get_tree_payload_slim(uuid);

-- ─── Keep the access-request trigger in sync ─────────────────────────
--
-- The trigger from 0015_access_requests.sql auto-closes a viewer's
-- pending "Request edit access" row when the owner promotes them.
-- The original only recognized editor/owner as a promotion — update it
-- so promoting a viewer directly to admin also closes the request.

create or replace function close_access_requests_on_promote()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.role in ('editor','admin','owner') and old.role = 'viewer' then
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

-- ─── list_tree_members bump ───────────────────────────────────────────
--
-- The existing list_tree_members RPC (from 0006) returns `role text`.
-- Admin rows flow through unchanged because it's just a text cast, but
-- confirm no downstream function hard-codes the old enum shape. None
-- found in this repo.

commit;
