import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT, getLocale } from "@/lib/i18n/server";
import { listMemberProfiles, memberDisplayName } from "@/lib/members/profiles";
import { MemberActivityPanel } from "@/components/members/MemberActivityPanel";
import { MemberActivityFeed } from "./MemberActivityFeed";
import { ProfileCard } from "./ProfileCard";
import { deletedPersonStates } from "@/lib/changes/deleted-state";
import { personAvatarUrls } from "@/lib/changes/person-avatars";
import { CHANGES_PAGE_SIZE } from "@/lib/changes/types";
import type { ChangeRow } from "@/lib/changes/types";

/**
 * One member, and what they have done here.
 *
 * Visible to every member of the tree, which is a smaller step than it
 * sounds: the History feed already attributes every change to a named
 * actor for everyone, and list_tree_change_actors already publishes
 * per-actor totals. This page re-presents that, it does not widen it.
 * The genuinely new disclosures are role and joined-date — both come
 * from list_tree_member_profiles (0075), which returns no email.
 *
 * Deliberately not wrapped in unstable_cache: like the History page it
 * reads change_log, whose rows are written by a database trigger that
 * has no way to call revalidateTag, so a cached read goes stale the
 * moment anyone edits anything.
 */
export default async function MemberProfilePage({
  params,
}: {
  params: Promise<{ treeId: string; userId: string }>;
}) {
  const { treeId, userId } = await params;
  const t = await getT();
  const locale = await getLocale();
  const db = await createSupabaseServerClient();

  const {
    data: { session },
  } = await db.auth.getSession();
  const viewerId = session?.user.id ?? null;

  const profiles = await listMemberProfiles(db as unknown as SupabaseClient, treeId);
  // Null means the RPC refused us (not a member). A non-member should
  // not learn that this tree or this person exists.
  if (!profiles) notFound();

  const profile = profiles.find((p) => p.userId === userId);
  if (!profile) notFound();

  const isSelf = viewerId === userId;
  const name = memberDisplayName(profile, t, false);

  const joined = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : locale === "en" ? "en-GB" : "nl-NL", {
    dateStyle: "long",
    // Formatted on the server so the two passes cannot disagree about
    // what "8 August 2026" looks like — same call the members page makes.
  }).format(new Date(profile.addedAt));

  return (
    <main className="mx-auto max-w-5xl p-6">
      <div className="mb-6 flex items-baseline justify-between gap-4">
        <Link
          href={`/t/${treeId}/members`}
          className="text-sm text-neutral-500 underline"
        >
          ← {t("members")}
        </Link>
        <Link
          href={`/t/${treeId}/tree-v6`}
          className="shrink-0 text-sm text-neutral-500 underline"
        >
          {t("backToTree")}
        </Link>
      </div>

      {/* Sidebar first in markup so mobile stacks it on top, Skool-style;
          md:order-last moves it to the right once there's room for two
          columns. */}
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_300px]">
        <div className="md:order-last">
          <ProfileCard
            db={db as unknown as SupabaseClient}
            treeId={treeId}
            profile={profile}
            name={name}
            isSelf={isSelf}
            joined={joined}
            t={t}
          />
          {/* Only ever shown on your own profile: nobody else can act on
              it, and it would read as an instruction aimed at them. */}
          {isSelf && !profile.displayName ? (
            <p className="mt-3 text-xs text-neutral-500">
              {t("profileSetNameHint")}{" "}
              <Link href="/account" className="underline underline-offset-2">
                {t("profileSetNameLink")}
              </Link>
            </p>
          ) : null}
        </div>

        <div className="min-w-0 space-y-5">
          <Suspense fallback={<p role="status">{locale==='en'?'Loading activity…':'Activiteit laden…'}</p>}>
            <ProfileActivity treeId={treeId} userId={userId} memberSince={profile.addedAt}/>
          </Suspense>
        </div>
      </div>
    </main>
  );
}

async function ProfileActivity({treeId,userId,memberSince}:{treeId:string;userId:string;memberSince:string}){
  const db=await createSupabaseServerClient();
  const [{ data: changeData }, { data: treeMeta }] = await Promise.all([
    db.rpc("list_tree_changes", {
      p_tree_id: treeId,
      p_person_id: null,
      p_before_created: null,
      p_before_id: null,
      p_limit: CHANGES_PAGE_SIZE,
      p_actor: userId,
      p_kinds: null,
      p_from: null,
      p_q: null,
    }),
    db.from("trees").select("created_at").eq("id", treeId).maybeSingle(),
  ]);

  const rows = (changeData ?? []) as ChangeRow[];
  const [deletedState, avatarUrls] = await Promise.all([
    deletedPersonStates(db, treeId, rows),
    personAvatarUrls(db, treeId, rows),
  ]);

  return <><MemberActivityPanel treeId={treeId} userId={userId} treeCreated={(treeMeta as {created_at?:string}|null)?.created_at??null} memberSince={memberSince}/><MemberActivityFeed treeId={treeId} userId={userId} rows={rows} deletedState={deletedState} avatarUrls={avatarUrls}/></>;
}
