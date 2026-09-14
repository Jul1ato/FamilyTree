import Link from "next/link";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";
import { isTreeMember } from "@/lib/auth/member-gate";
import { canManageMembers } from "@/lib/auth/member-perms";
import { appOrigin } from "@/lib/app-origin";
import { MembersManager, type InviteRow } from "./MembersManager";
import { listMembers, listBranchShares, type Member } from "./actions";
import { listMemberProfiles } from "@/lib/members/profiles";
import { MemberRoster } from "@/components/members/MemberRoster";
import { getT, getLocale } from "@/lib/i18n/server";

// Self-gating: membership check before the service-role read (the page
// additionally restricts to owner/admin via canManage before calling).
async function cachedInvites(treeId: string, userId: string | null) {
  if (!userId || !(await isTreeMember(treeId, userId))) return [];
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const { data } = await sv
        .from("tree_invites")
        .select("id, code, role, created_at, created_by, expires_at, accepted_at, accepted_by")
        .eq("tree_id", treeId)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
    [`members-invites:${treeId}`],
    // Tag-based revalidation is the fast path (see lib/invites/accept.ts);
    // this TTL is only a backstop, so a future missed revalidateTag call
    // shows stale status for at most a minute instead of the ~1-year
    // default unstable_cache falls back to with no revalidate at all.
    { tags: [`members:${treeId}`], revalidate: 60 }
  )();
}

async function enrichInvites(
  raw: Array<{
    id: string;
    code: string;
    role: string;
    created_at: string;
    created_by: string;
    expires_at: string;
    accepted_at: string | null;
    accepted_by: string | null;
  }>,
  members: Member[]
): Promise<InviteRow[]> {
  const byId = new Map(members.map((m) => [m.userId, m]));

  // For acceptors who are no longer members, resolve email via admin API.
  const missingIds = [
    ...new Set(
      raw
        .map((i) => i.accepted_by)
        .filter((id): id is string => !!id && !byId.has(id))
    ),
  ];
  const orphanEmails = new Map<string, string | null>();
  if (missingIds.length > 0) {
    const sv = serviceSupabase();
    await Promise.all(
      missingIds.map(async (id) => {
        try {
          const { data } = await sv.auth.admin.getUserById(id);
          orphanEmails.set(id, data.user?.email ?? null);
        } catch {
          orphanEmails.set(id, null);
        }
      })
    );
  }

  const enriched = raw.map((i) => {
    const member = i.accepted_by ? byId.get(i.accepted_by) : undefined;
    return {
      id: i.id,
      code: i.code,
      role: i.role,
      created_at: i.created_at,
      expires_at: i.expires_at,
      accepted_at: i.accepted_at,
      accepted_by: i.accepted_by,
      acceptedByEmail: member?.email ?? (i.accepted_by ? orphanEmails.get(i.accepted_by) ?? null : null),
      acceptedByDisplayName: member?.displayName ?? null,
      currentMemberRole: member?.role ?? null,
    };
  });

  return dedupeInvitesForDisplay(enriched);
}

/** One row per open link; for accepted invites, one row per person (latest accept). */
function dedupeInvitesForDisplay(invites: InviteRow[]): InviteRow[] {
  const open: InviteRow[] = [];
  const latestAcceptedByUser = new Map<string, InviteRow>();

  for (const invite of invites) {
    if (!invite.accepted_at || !invite.accepted_by) {
      open.push(invite);
      continue;
    }
    const prev = latestAcceptedByUser.get(invite.accepted_by);
    if (!prev) {
      latestAcceptedByUser.set(invite.accepted_by, invite);
      continue;
    }
    const prevAt = new Date(prev.accepted_at!).getTime();
    const nextAt = new Date(invite.accepted_at).getTime();
    if (nextAt > prevAt) {
      latestAcceptedByUser.set(invite.accepted_by, invite);
    }
  }

  return [...open, ...latestAcceptedByUser.values()].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export default async function MembersPage({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const db = await createSupabaseServerClient();
  const t = await getT();

  // Session read is cookie-only — middleware already validated the
  // JWT for this request, so no network round-trip.
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user ?? null;

  // Check membership on every request (security boundary — must not serve
  // cached data to a revoked user). Then fetch cached members data only if owner.
  const { data: myMembership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user?.id ?? "")
    .maybeSingle();

  const { data: treeMeta } = await db
    .from("trees")
    .select("name, owner_id")
    .eq("id", treeId)
    .maybeSingle();

  const isTreeOwner =
    myMembership?.role === "owner" ||
    (!!user && treeMeta?.owner_id === user.id);
  const actorRole = (isTreeOwner
    ? "owner"
    : myMembership?.role ?? "viewer") as Member["role"];

  const canManage = canManageMembers(actorRole);

  const [rawInvites, { members, error: memberError }] = canManage
    ? await Promise.all([
        cachedInvites(treeId, user?.id ?? null),
        listMembers(treeId),
      ])
    : [[], { members: [], error: null }];

  // Read through the member-gated RPC rather than reusing `members`
  // above: that one is owner/admin-only and carries email addresses,
  // neither of which belongs in a roster every member can see.
  const roster = await listMemberProfiles(db as unknown as SupabaseClient, treeId);

  // Invites are per creator — admins must not see links minted by the
  // owner (or other admins). Members list stays tree-wide.
  const myInvites = canManage && user
    ? rawInvites.filter((i) => i.created_by === user.id)
    : [];
  const invites = canManage ? await enrichInvites(myInvites, members) : [];

  const siteUrl = await appOrigin();

  // Branch links are tree-wide, not per creator like invites: a link that
  // is out in the world showing the family to strangers is everyone's
  // business, and the manager who needs it gone may not be its author.
  const locale = await getLocale();
  const shareRows = canManage ? await listBranchShares(treeId) : [];
  const dateFmt = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : locale === "en" ? "en-GB" : "nl-NL", {
    dateStyle: "medium",
  });
  const shares = shareRows.map((s) => ({
    id: s.id,
    url: s.url,
    rootName: s.rootName,
    mode: s.mode,
    gensUp: s.gensUp,
    gensDown: s.gensDown,
    showNotes: s.showNotes,
    showPhotos: s.showPhotos,
    hideLiving: s.hideLiving,
    yearOnlyDates: s.yearOnlyDates,
    hasPassword: s.hasPassword,
    // Formatted here so the server and the browser cannot disagree about
    // what "8 August 2026" looks like.
    createdLabel: dateFmt.format(new Date(s.createdAt)),
    expiresLabel: s.expiresAt ? dateFmt.format(new Date(s.expiresAt)) : null,
    expired: !!s.expiresAt && new Date(s.expiresAt) < new Date(),
  }));

  return (
    <main data-perf-ready="true" className="mx-auto max-w-2xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h2 className="text-xl font-semibold">{t("members")}</h2>
        <Link href={`/t/${treeId}/tree-v6`} className="text-sm text-neutral-500 underline">
          {t("backToTree")}
        </Link>
      </div>

      {/* The roster is for everyone. A viewer used to get nothing here
          but "you're not a manager", which made the one page about
          people the one page that never showed you any — while the
          History feed named them on every row. No emails: those stay
          behind the manager-gated list below. */}
      {roster && roster.length > 0 ? (
        <div className="mb-6">
          <MemberRoster treeId={treeId} members={roster} viewerId={user?.id ?? null} />
        </div>
      ) : null}

      {!canManage ? (
        <div className="rounded border border-neutral-200 bg-white p-4 text-sm text-neutral-600">
          {t("notManagerMsg")}{" "}
          <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
            {myMembership?.role ?? "—"}
          </span>
        </div>
      ) : (
        <>
          {memberError ? (
            <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <div className="font-medium">Couldn&apos;t load members</div>
              <div className="mt-1 font-mono text-xs">{memberError}</div>
              <div className="mt-2 text-xs text-red-700">
                If this says <code>function list_tree_members(...) does not exist</code>,
                the database migrations haven&apos;t been applied to this Supabase project.
                Run <code>supabase db push</code> or apply migration 0006 in the SQL editor.
              </div>
            </div>
          ) : null}
          <MembersManager
            treeId={treeId}
            currentUserId={user?.id ?? ""}
            currentUserRole={actorRole}
            treeName={treeMeta?.name ?? ""}
            members={members}
            invites={invites}
            shares={shares}
            siteUrl={siteUrl}
          />
        </>
      )}
    </main>
  );
}
