-- Medical data requires a second factor — enforced by the database.
--
-- Until now, "you must have verified your 2FA to open a diagnosis" lived
-- entirely in application code: requireMfaStepUp() in the server actions
-- and in /api/medical-docs. That is the right place for the UX, and the
-- wrong place to be the only copy. Anything that reaches PostgREST with
-- a valid AAL1 token — a stolen session cookie replayed against
-- /rest/v1/medical_conditions, a future route that forgets the gate —
-- reads the rows without ever passing through that code.
--
-- Supabase puts the assurance level in the JWT (`aal`), so the rule can
-- be stated where the data is. The policies here are RESTRICTIVE: they
-- AND with the existing permissive ones rather than OR, so they can only
-- ever take permission away. Nothing is newly granted.
--
-- The file does two more things than its title suggests, both of which
-- REPLACE live functions rather than adding policies — read them before
-- applying:
--
--   * list_tree_changes (0047, redefined 0049) — its medical guard tested
--     a role, not an assurance level, and never covered conditions at all.
--   * list_tree_changes_for_digest (0050) — same too-narrow entity list,
--     in the copy that goes out by email.
--
-- Both are copied verbatim from their current definitions with only the
-- guard changed; the diff is stated at each one.
--
-- The rule, in words: **if you have enrolled a second factor, you must
-- have used it in this session.**
--
--   no verified factor  → allowed at aal1 (and aal2)
--   verified factor(s)  → aal2 only
--
-- Conditional on purpose. Two-factor is optional in this app because
-- most of the people in it are relatives who will not manage a security
-- key, and [[feedback_data_preservation_absolute]] cuts both ways: a
-- blanket aal2 requirement would lock a grandmother out of her own
-- family's health notes. So the gate binds exactly the accounts that
-- opted in.
--
-- Which, as this ships, is none of them: neither privileged account has
-- a factor yet (docs/security/manual-checklist.md §4b). The migration is
-- deliberately inert until they enrol — applying it first is what makes
-- enrolling safe rather than a flag day.
--
-- Who is unaffected:
--   * service_role — BYPASSRLS. The decrypt proxy in
--     /api/medical-docs/[docId] downloads with the service key AFTER its
--     own aal2 check, so this doesn't break document opening.
--   * anyone with no factor — the subquery returns {aal1,aal2}.
--   * normal enrolled sessions — the tree layout already forces
--     /login/mfa, so they are aal2 anyway. What this actually bites is a
--     downgraded or recovery session, which is the entire point.
--
-- Per-command, never `for all`: a FOR ALL policy's USING clause also
-- applies to SELECT, which is how 0038's write rule silently handed
-- editors read access until 0042 split it. That mistake is not repeated
-- here even for a restrictive policy, where the failure mode would be
-- the opposite (an over-broad read denial) but just as invisible.

begin;

-- One place to state it, so the rule can't drift between eight policies.
--
-- Cost, stated honestly: Postgres does NOT cache STABLE results, and
-- SECURITY DEFINER blocks SQL-function inlining, so this is a real call
-- per row per policy. auth.mfa_factors is tiny and indexed on user_id,
-- and these tables hold hundreds of rows, not millions — but do not read
-- this as a free abstraction.
--
-- SECURITY DEFINER so the policies never depend on whether the
-- `authenticated` role happens to hold SELECT on auth.mfa_factors.
-- Supabase's published MFA-RLS example reads that table straight from the
-- policy, so today it presumably does — but if that grant is ever
-- tightened, an invoker-rights version would raise 42501 on every row
-- instead of evaluating, i.e. deny all medical access project-wide. The
-- definer form behaves identically either way.
--
-- Definer hygiene: search_path is pinned to '' and every reference is
-- schema-qualified, so nothing here can be redirected by a caller-set
-- search_path. The function discloses nothing — it answers only about
-- auth.uid(), the caller themselves.
create or replace function public.mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
    or not exists (
      select 1
      from auth.mfa_factors
      where user_id = auth.uid()
        and status = 'verified'
    );
$$;

comment on function public.mfa_satisfied() is
  'True when the caller either has no verified MFA factor, or has one and this session is aal2. Used by the restrictive medical-data policies (0051).';

-- `revoke ... from public, anon` explicitly (0047's convention): the
-- project's default privileges hand EXECUTE on every new public function
-- to anon as well, and a definer function that reads the auth schema
-- should not be callable by an unauthenticated request — even though its
-- answer for anon is a harmless `true` (auth.uid() is null, so no factor
-- matches) and the policies below are scoped `to authenticated` anyway.
revoke all on function public.mfa_satisfied() from public, anon;
grant execute on function public.mfa_satisfied() to authenticated;

-- ─── medical_conditions (0038, per-command since 0042) ────────────────

drop policy if exists medical_conditions_aal2_select on medical_conditions;
create policy medical_conditions_aal2_select on medical_conditions
  as restrictive for select to authenticated
  using (public.mfa_satisfied());

drop policy if exists medical_conditions_aal2_insert on medical_conditions;
create policy medical_conditions_aal2_insert on medical_conditions
  as restrictive for insert to authenticated
  with check (public.mfa_satisfied());

drop policy if exists medical_conditions_aal2_update on medical_conditions;
create policy medical_conditions_aal2_update on medical_conditions
  as restrictive for update to authenticated
  using (public.mfa_satisfied())
  with check (public.mfa_satisfied());

drop policy if exists medical_conditions_aal2_delete on medical_conditions;
create policy medical_conditions_aal2_delete on medical_conditions
  as restrictive for delete to authenticated
  using (public.mfa_satisfied());

-- ─── medical_documents (0049) ─────────────────────────────────────────

drop policy if exists medical_documents_aal2_select on medical_documents;
create policy medical_documents_aal2_select on medical_documents
  as restrictive for select to authenticated
  using (public.mfa_satisfied());

drop policy if exists medical_documents_aal2_insert on medical_documents;
create policy medical_documents_aal2_insert on medical_documents
  as restrictive for insert to authenticated
  with check (public.mfa_satisfied());

drop policy if exists medical_documents_aal2_update on medical_documents;
create policy medical_documents_aal2_update on medical_documents
  as restrictive for update to authenticated
  using (public.mfa_satisfied())
  with check (public.mfa_satisfied());

drop policy if exists medical_documents_aal2_delete on medical_documents;
create policy medical_documents_aal2_delete on medical_documents
  as restrictive for delete to authenticated
  using (public.mfa_satisfied());

-- ─── The two admin-only side tables (0049) ────────────────────────────
--
-- Both are select-only for authenticated; writes are service-role. They
-- carry snapshots of the same medical data (a deleted person's
-- conditions, an orphaned document's storage path), so the same rule
-- applies to reading them.

drop policy if exists medical_document_orphans_aal2_select on medical_document_orphans;
create policy medical_document_orphans_aal2_select on medical_document_orphans
  as restrictive for select to authenticated
  using (public.mfa_satisfied());

drop policy if exists deletion_audit_medical_aal2_select on deletion_audit_medical;
create policy deletion_audit_medical_aal2_select on deletion_audit_medical
  as restrictive for select to authenticated
  using (public.mfa_satisfied());

-- ─── The bucket itself (0049) ─────────────────────────────────────────
--
-- Covering only the tables would leave the object store open: 0049 does
-- create policies on storage.objects for `medical-docs`, so an
-- owner/admin at aal1 could still list
-- /storage/v1/object/list/medical-docs directly. The bytes are
-- AES-256-GCM and the key never leaves the app, so contents stay safe —
-- but object names are `<treeId>/<personId>/<file>` with sizes and
-- timestamps, i.e. "which relatives have medical documents, how many,
-- and when". That is exactly the metadata 0049 was written to protect.
--
-- Scoped by bucket, so no other bucket's policies change: person-avatars
-- and the photo galleries are unaffected whatever the caller's aal.

drop policy if exists "medical_docs_aal2_read" on storage.objects;
create policy "medical_docs_aal2_read" on storage.objects
  as restrictive for select to authenticated
  using (bucket_id <> 'medical-docs' or public.mfa_satisfied());

drop policy if exists "medical_docs_aal2_insert" on storage.objects;
create policy "medical_docs_aal2_insert" on storage.objects
  as restrictive for insert to authenticated
  with check (bucket_id <> 'medical-docs' or public.mfa_satisfied());

drop policy if exists "medical_docs_aal2_update" on storage.objects;
create policy "medical_docs_aal2_update" on storage.objects
  as restrictive for update to authenticated
  using (bucket_id <> 'medical-docs' or public.mfa_satisfied())
  with check (bucket_id <> 'medical-docs' or public.mfa_satisfied());

drop policy if exists "medical_docs_aal2_delete" on storage.objects;
create policy "medical_docs_aal2_delete" on storage.objects
  as restrictive for delete to authenticated
  using (bucket_id <> 'medical-docs' or public.mfa_satisfied());

-- The invoker RPCs over these tables (get_person_medical_conditions,
-- get_tree_medical_conditions, get_person_medical_documents) run under
-- the caller's own policies, so they inherit everything above for free.
--
-- ─── list_tree_changes is the one that doesn't ────────────────────────
--
-- It is SECURITY DEFINER (0047, redefined in 0049), so RLS on the
-- medical tables never runs inside it, and its medical guard tests a
-- ROLE — `can_manage_privacy(tree_id)` — not an assurance level. The
-- accounts this migration exists to bind ARE the privacy managers, so
-- the guard let exactly the wrong people through: an aal1 session could
-- POST /rest/v1/rpc/list_tree_changes and read, per relative, that they
-- have medical documents, how many, when they changed, who changed them,
-- and the medical_documents primary key — the same "which relatives have
-- medical documents, and when" metadata the storage section above exists
-- to protect, and reachable while a plain select on the tables returned
-- nothing.
--
-- Redefined here rather than edited in 0049: that migration is already
-- applied in production, and the later definition is the live one.
--
-- Two changes to the guard:
--   * it now also requires public.mfa_satisfied()
--   * it now covers 'medical_condition' as well, which was never
--     excluded at all — the conditions feed named the person and the
--     condition entity for every member who could manage privacy.
--
-- Everything else is 0049's function verbatim.

create or replace function list_tree_changes(
  p_tree_id       uuid,
  p_person_id     uuid default null,
  p_before_created timestamptz default null,
  p_before_id     uuid default null,
  p_limit         int default 50
)
returns table (
  id                  uuid,
  actor_id            uuid,
  actor_name          text,
  is_self             boolean,
  entity_type         text,
  entity_id           uuid,
  person_id           uuid,
  person_name         text,
  related_person_id   uuid,
  related_person_name text,
  entity_label        text,
  action              text,
  changes             jsonb,
  is_sensitive        boolean,
  created_at          timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  if not is_tree_member(p_tree_id) then
    raise exception 'not a member of this tree' using errcode = '42501';
  end if;

  if (p_before_created is null) <> (p_before_id is null) then
    raise exception 'pagination cursor needs both p_before_created and p_before_id'
      using errcode = '22023';
  end if;

  return query
  select
    cl.id,
    cl.actor_id,
    cl.actor_name,
    -- coalesce, not a bare comparison: actor_id is nulled when the auth
    -- account is deleted, and NULL would flow to the client as a
    -- non-boolean in a boolean-typed field.
    coalesce(cl.actor_id = (select auth.uid()), false) as is_self,
    cl.entity_type,
    cl.entity_id,
    cl.person_id,
    cl.person_name,
    cl.related_person_id,
    cl.related_person_name,
    cl.entity_label,
    cl.action,
    -- Belt and braces: is_sensitive rows are written with changes null
    -- already, but a future entity type that forgets to do so still
    -- can't leak through this function.
    case when cl.is_sensitive then null else cl.changes end,
    cl.is_sensitive,
    cl.created_at
  from change_log cl
  left join persons p  on p.id  = cl.person_id
  left join persons p2 on p2.id = cl.related_person_id
  where cl.tree_id = p_tree_id
    and (p_person_id is null or cl.person_id = p_person_id)
    -- Medical documents are owner/admin-only, and unlike every other
    -- sensitive entry the mere existence of the row is the secret.
    and (
      cl.entity_type not in ('medical_document', 'medical_condition')
      or (
        (select can_manage_privacy(p_tree_id))
        and (select public.mfa_satisfied())
      )
    )
    -- A hidden person's edits are invisible to everyone who can't see
    -- the person.
    --
    -- coalesce(live, snapshot): the person's CURRENT flag decides while
    -- they exist, so un-hiding someone reveals their past edits along
    -- with the rest of their record. The write-time snapshot is the
    -- fallback for exactly one case — the person has been deleted, the
    -- join no longer matches, and a plain `p.hidden` test would fail
    -- open and dump every diff ever recorded about a hidden person into
    -- everyone's feed.
    --
    -- The second endpoint matters just as much: a relation row renders
    -- as "Anna linked Jan and <other>", so leaving related_person_id
    -- unchecked would print a hidden person's name to an editor who is
    -- not allowed to know they exist. Dropping the whole row is what
    -- get_tree_payload_slim (0017) already does with an edge that has a
    -- hidden endpoint.
    and (
      not coalesce(p.hidden, cl.person_hidden)
      or (select can_manage_privacy(p_tree_id))
    )
    and (
      not coalesce(p2.hidden, cl.related_person_hidden)
      or (select can_manage_privacy(p_tree_id))
    )
    -- Half a cursor is a bug in the caller, not a request to start over:
    -- honouring `before` alone would silently drop every row sharing
    -- that timestamp, and `beforeId` alone would re-serve page 1 forever.
    and (
      p_before_created is null
      or (cl.created_at, cl.id) < (p_before_created, p_before_id)
    )
  order by cl.created_at desc, cl.id desc
  limit v_limit;
end;
$$;

comment on function list_tree_changes(uuid, uuid, timestamptz, uuid, int) is
  'Change feed for a tree. Medical entries require can_manage_privacy AND a satisfied second factor (0051).';

grant execute on function list_tree_changes(uuid, uuid, timestamptz, uuid, int)
  to authenticated;

-- ─── The same guard, in the copy that goes out by email ───────────────
--
-- list_tree_changes_for_digest (0050) is the digest's own read path: no
-- session, no auth.uid(), service-role only, with the recipient's
-- privilege passed in as a parameter — so there is no assurance level to
-- test here. But it carried the same too-narrow entity list as its
-- sibling above, and this one MAILS the result: an editor or viewer
-- would get "X changed a medical condition for <relative>" in their
-- weekly summary, about a person whose conditions they cannot read.
--
-- Redefined here for the same reason as list_tree_changes: 0050 is
-- already applied in production. Everything else is 0050's function
-- verbatim.

create or replace function list_tree_changes_for_digest(
  p_tree_id    uuid,
  p_since      timestamptz,
  p_until      timestamptz,
  p_privileged boolean default false,
  p_limit      int default 500
)
returns table (
  id                  uuid,
  actor_id            uuid,
  actor_name          text,
  entity_type         text,
  entity_id           uuid,
  person_id           uuid,
  person_name         text,
  related_person_id   uuid,
  related_person_name text,
  entity_label        text,
  action              text,
  changes             jsonb,
  is_sensitive        boolean,
  created_at          timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 500);
  v_priv  boolean := coalesce(p_privileged, false);
begin
  if p_since is null or p_until is null then
    raise exception 'list_tree_changes_for_digest needs both ends of the window'
      using errcode = '22023';
  end if;

  return query
  select
    cl.id,
    cl.actor_id,
    cl.actor_name,
    -- No is_self column on purpose. It is caller-relative, and this
    -- function has no caller — the digest names everyone in the third
    -- person rather than rendering the mail once per recipient.
    cl.entity_type,
    cl.entity_id,
    cl.person_id,
    cl.person_name,
    cl.related_person_id,
    cl.related_person_name,
    cl.entity_label,
    cl.action,
    case when cl.is_sensitive then null else cl.changes end,
    cl.is_sensitive,
    cl.created_at
  from change_log cl
  left join persons p  on p.id  = cl.person_id
  left join persons p2 on p2.id = cl.related_person_id
  where cl.tree_id = p_tree_id
    -- Half-open, so consecutive weeks neither drop nor repeat a row
    -- that lands exactly on a boundary.
    and cl.created_at >= p_since
    and cl.created_at <  p_until
    -- Medical entries never go out by email. Not "unless you're an
    -- admin" — never.
    --
    -- 0050 excluded medical documents from non-privileged recipients and
    -- mailed them to privileged ones. But the digest renders these rows
    -- as "X attached a medical document for <relative>", so a privileged
    -- recipient's weekly mail carried which relatives have medical
    -- records, how many, when, and who touched them — in plaintext, to a
    -- mailbox, every Monday. That is the same metadata this migration's
    -- storage policies and change-feed guard exist to keep behind a
    -- second factor, and the same change that added this gate also makes
    -- password reset demand 2FA precisely because holding the mailbox
    -- must not be enough.
    --
    -- An email cannot present a second factor, so the only consistent
    -- answer is to leave medical entries out of it entirely. They remain
    -- fully visible in the app, behind the factor, in the change feed.
    -- (Conditions were never excluded here at all, so for them this also
    -- closes a leak to every editor and viewer in the tree.)
    and cl.entity_type not in ('medical_document', 'medical_condition')
    -- Hidden persons, both endpoints. coalesce(live, snapshot) for the
    -- same reason as 0047: the join misses once the person is deleted,
    -- and a bare p.hidden would then fail open.
    and (not coalesce(p.hidden, cl.person_hidden) or v_priv)
    and (not coalesce(p2.hidden, cl.related_person_hidden) or v_priv)
  order by cl.created_at asc, cl.id asc
  limit v_limit;
end;
$$;

revoke all on function list_tree_changes_for_digest(uuid, timestamptz, timestamptz, boolean, int)
  from public, anon, authenticated;
grant execute on function list_tree_changes_for_digest(uuid, timestamptz, timestamptz, boolean, int)
  to service_role;

-- ─── Unrelated, one line, and clearly wrong ───────────────────────────
--
-- purge_old_audit_rows() is SECURITY DEFINER with a write effect and
-- holds EXECUTE for anon and authenticated, so anyone with the anon key
-- can fire the retention purge over /rest/v1/rpc/. Its blast radius is
-- bounded to rows retention would have deleted anyway, which is probably
-- why it was never noticed. It is the only definer function in the
-- schema with that combination; the cron that calls it uses the service
-- role. Noticed while auditing the definer surface for this migration.
revoke all on function purge_old_audit_rows() from public, anon, authenticated;
grant execute on function purge_old_audit_rows() to service_role;

commit;
