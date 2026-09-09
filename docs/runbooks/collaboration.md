# Collaboration rollout

The feature adds optional explanations to person, relative, relationship, and
burial saves; persistent discussions and explicit grouping in History; person
following; an in-app Inbox; and updates in the existing digest. Replies can be
edited or removed, explanations use append-only corrections, and replies reopen
resolved discussions. Viewers may participate without receiving editing rights.

## Release order

1. Apply `supabase/migrations/202609090001_collaboration.sql` through the normal
   database release process, after the existing migrations. The migration is
   additive; existing trees remain disabled and historical changes produce no
   retroactive notifications.
2. Deploy the web application and workflows. Both collaboration delivery and the
   existing digest use `CRON_SECRET` and `DIGEST_SITE_URL`; no new email provider
   or immediate email trigger is introduced.
3. Enable one test tree using its actual UUID from an administrator SQL session:

   ```sql
   insert into collaboration_settings(tree_id, enabled)
   values ('<test-tree-uuid>', true)
   on conflict (tree_id) do update set enabled = excluded.enabled;
   ```

4. Test with two builders and a viewer: explain a recoverable deletion, group two
   changes, reply as the viewer, mention the other builder, mark Inbox updates
   read, resolve/reopen, and restore through the existing History/Trash controls.
   Verify the same discussions after restoration and after purging a disposable
   deletion snapshot. Check both Dutch and English and a phone-sized viewport.
5. Run the collaboration delivery workflow and the digest's existing dry-run
   workflow for that tree. Verify discussion-only activity appears in the digest
   and excluded/opted-out members receive no email. Expand the allowlist by
   enabling additional tree rows only after those checks pass.

Disabling a tree's `enabled` flag immediately blocks the APIs and delivery.
Reloading hides the collaboration UI. Existing audit history and genealogy
editing keep working. Preserve the additive tables so conversations are available
when the feature is re-enabled.

## Verification

From `apps/web`:

```sh
npx vitest run tests/collaboration tests/security tests/import tests/export tests/trash lib/changes/__tests__ lib/digest/__tests__
npx tsc --noEmit
npm run lint
node scripts/check-audit.js
npm run build
```

From the repository root:

```sh
python3 apps/web/scripts/test-collaboration-db.py
```

The database harness starts a disposable native PostgreSQL cluster, applies all
repository migrations, runs both SQL suites and concurrent mutation tests, and
shuts it down. It never reads deployment credentials. Set
`COLLABORATION_PG_BIN` to your PostgreSQL `bin` directory if it is not on PATH.
Supabase-owned auth/storage tables are test stand-ins; validate the release on a
Supabase test project as well. CI runs both the browser-component/API tests and
the database harness.

The automated checks cover permission boundaries, hidden relationship endpoints,
MFA, revoked members, direct-table denial, mutation/reply idempotency, simultaneous
edits, safe URLs, preserved drafts, grouping without losing replies or old links,
notification deduplication, muted updates versus mentions, stable pagination,
deleted-person context, and discussion-only digest eligibility.

## Operational behavior

- Mutation functions run genealogy writes with caller privileges. Audit triggers
  attach the explanation using the transaction's operation ID. Idempotency
  records keep a SHA-256 payload fingerprint, not a second copy of person notes.
- The normal deletion action still snapshots person, relationship, photo, model,
  and medical data before deleting. The operation ID deduplicates that snapshot.
  An unconfirmed deletion retains its snapshot and asks the builder to refresh;
  it never removes the only recovery copy on the strength of a network error.
- Cascaded medical/relationship logs retain independent visibility. Explicitly
  grouped discussions require access to every constituent change. Grouping
  preserves posts, subscriptions, notification links, and old discussion URLs.
- Inbox content and counts recheck visibility. Mentions validate recipients.
  Medical discussion excerpts never enter email; collaboration digests contain
  eligible activity counts and an authenticated Inbox link. Membership, role,
  and email opt-out are rechecked before rendering each recipient's digest.
- Notification events are committed with their source action. Interactive paths
  try a bounded delivery batch; the five-minute workflow drains remaining events
  using `FOR UPDATE SKIP LOCKED`. Unique event/recipient keys make retries safe.
- The Inbox refreshes on focus and every 30 seconds while visible. Mark-all-read
  is bounded by the Inbox snapshot time so later notifications stay unread.
- Server logs record tree/action/error codes and delivery backlog counts, never
  discussion bodies. The delivery endpoint returns `delivered` and `pending`.
  Investigate repeated failures or a persistently growing pending count. Re-run
  the workflow after recovery; no manual duplicate notifications are needed.

## Validation record

Local verification used the disposable PostgreSQL harness, the automated API
and component suites, and an isolated browser preview with synthetic data at
desktop and 390px widths. It did not modify a live tree or send email. Deployment
and per-tree enablement are separate release steps above.
