import Link from "next/link";
import { BranchDiscovery } from "@/components/records/BranchDiscovery";
import { unstable_cache } from "next/cache";
import { serviceSupabase } from "@/lib/supabase/service";
import { canManageMembers } from "@/lib/auth/member-perms";
import { cachedDefaultFocusPersonId } from "@/lib/tree/fetch";
import { getT } from "@/lib/i18n/server";

// Self-gating: verifies the caller's membership (isTreeMember) before the
// service-role reads run, independent of the layout's own gate.
async function cachedTreeStats(treeId: string, userId: string) {
  const { isTreeMember } = await import("@/lib/auth/member-gate");
  if (!(await isTreeMember(treeId, userId))) return null;
  return unstable_cache(
    async () => {
      const sv = serviceSupabase();
      const [
        { count: personCount },
        { count: relationCount },
        { count: placeholderCount },
        { data: samplePersons },
      ] = await Promise.all([
        sv.from("persons").select("*", { count: "exact", head: true }).eq("tree_id", treeId),
        sv.from("relations").select("*", { count: "exact", head: true }).eq("tree_id", treeId),
        sv
          .from("persons")
          .select("*", { count: "exact", head: true })
          .eq("tree_id", treeId)
          .eq("is_placeholder", true),
        sv
          .from("persons")
          .select("id, name, gender, nickname, birth_date_raw")
          .eq("tree_id", treeId)
          .eq("is_placeholder", false)
          .order("source_id", { ascending: true })
          .limit(10),
      ]);
      return {
        personCount: personCount ?? 0,
        relationCount: relationCount ?? 0,
        placeholderCount: placeholderCount ?? 0,
        samplePersons: samplePersons ?? [],
      };
    },
    [`tree-stats:${treeId}`],
    { tags: [`dashboard:${treeId}`] }
  )();
}

export default async function TreeDashboard({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const t = await getT();
  const { getSessionUser } = await import("@/lib/supabase/session-user");
  const { db, user } = await getSessionUser();
  const { data: membership } = user
    ? await db
        .from("memberships")
        .select("role")
        .eq("tree_id", treeId)
        .eq("user_id", user.id)
        .maybeSingle()
    : { data: null };
  const showInviteLink = canManageMembers(membership?.role);

  // Parallelize the two cached reads — same tag, similar cost.
  // Resolving the default person here lets the "Open visual tree"
  // button link *directly* to /t/{id}/tree-v6/{personId}, skipping the
  // /t/{id}/tree-v6 redirect that used to add a server round trip.
  // Speculation Rules prerender can now follow the real URL.
  const [stats, defaultPersonId] = user
    ? await Promise.all([
        cachedTreeStats(treeId, user.id),
        cachedDefaultFocusPersonId(treeId, user.id),
      ])
    : [null, null];
  const { personCount, relationCount, placeholderCount, samplePersons } =
    stats ?? {
      personCount: 0,
      relationCount: 0,
      placeholderCount: 0,
      samplePersons: [],
    };

  return (
    <main data-perf-ready="true" className="mx-auto max-w-3xl p-6">
      <h2 className="mb-4 text-xl font-semibold">{t("dashboard")}</h2>
      {["owner","admin","editor"].includes(membership?.role??"") && <BranchDiscovery treeId={treeId} investigationId={null}/>}

      <div className="mb-6 grid grid-cols-3 gap-3">
        <Stat label={t("persons")} value={personCount} />
        <Stat label={t("relations")} value={relationCount} />
        <Stat label={t("placeholders")} value={placeholderCount} />
      </div>

      {personCount === 0 ? (
        <section className="rounded border border-dashed border-neutral-300 bg-white p-6 text-center">
          <h3 className="mb-1 text-sm font-medium text-neutral-800">
            {t("emptyTreeTitle")}
          </h3>
          <p className="mb-4 text-sm text-neutral-600">{t("emptyTreeHelp")}</p>
          <Link
            href={`/t/${treeId}/start`}
            prefetch={true}
            className="inline-block rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
          >
            {t("addFirstPerson")}
          </Link>
        </section>
      ) : (
        <section className="rounded border border-neutral-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-medium text-neutral-600">
            {t("first10Persons")}
          </h3>
          <ul className="divide-y divide-neutral-100">
            {samplePersons.map((p) => (
              <li key={p.id} className="flex items-center justify-between py-2 text-sm">
                <span>
                  {p.name}
                  {p.nickname ? (
                    <span className="ml-2 text-xs text-neutral-500">&ldquo;{p.nickname}&rdquo;</span>
                  ) : null}
                </span>
                <span className="text-xs uppercase text-neutral-400">{p.gender}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Link
          // Direct URL (no redirect) when we know the default person —
          // saves 300-500ms and unlocks Speculation Rules prerender.
          // No default person (empty tree, or every person is a
          // placeholder) sends straight to /start, skipping the
          // tree-v6 redirect hop.
          href={
            defaultPersonId
              ? `/t/${treeId}/tree-v6/${defaultPersonId}`
              : `/t/${treeId}/start`
          }
          prefetch={true}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          {defaultPersonId ? t("openVisualTree") : t("addFirstPerson")}
        </Link>
        {showInviteLink ? (
          <Link
            href={`/t/${treeId}/members`}
            prefetch={true}
            className="rounded border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50"
          >
            {t("navMembersInvite")}
          </Link>
        ) : null}
        <Link href="/trees" className="text-sm text-neutral-500 underline">
          {t("backToTrees")}
        </Link>
      </div>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded border border-neutral-200 bg-white p-4">
      <div className="text-2xl font-semibold tabular-nums">
        {value.toLocaleString()}
      </div>
      <div className="text-xs uppercase tracking-wide text-neutral-500">{label}</div>
    </div>
  );
}
