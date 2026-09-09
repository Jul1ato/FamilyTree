import { readResearchBootstrap } from "@/lib/records/research/index";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { aiConfigured } from "@/lib/ai/client";
import { cachedTreeAiSettings } from "@/lib/records/ai-settings-server";
import { getMembershipRole } from "@/lib/auth/membership-role";
import { listNewHints } from "@/lib/records/hints-query";
import type { HintListItem } from "@/lib/records/hint-display";
import { RecordsWorkspace } from "@/components/records/RecordsWorkspace";

// Where records come into the tree.
//
// Editors and up. A viewer 404s rather than seeing a page that would
// refuse them at every button — the page's existence is not a signal
// either, which is the same stance settings/privacy takes.
//
// `?personId=` is how the person drawer hands over: it decides who the
// "search records for…" panel is about, and floats that person to the top
// of the match lists. Everything about them read here comes through the
// caller's own client, so a hidden person is simply not found.

const UUID_RE = /^[0-9a-f-]{36}$/i;

interface FocusPerson {
  id: string;
  name: string;
  deceased: boolean;
}

/** The focus lookup and the finds list are read in one branch of the
 *  page's Promise.all: the list's scope depends on the focus person, but
 *  neither depends on the role or settings reads running alongside it. */
async function resolveFocusAndHints(
  db: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  treeId: string,
  personId: string | undefined,
): Promise<{ focus: FocusPerson | null; initialHints: HintListItem[] | null }> {
  let focus: FocusPerson | null = null;
  if (personId && UUID_RE.test(personId)) {
    // hidden is excluded explicitly as well as by RLS: an owner CAN read
    // a hidden person, and this page must not become the one surface
    // that offers to send their name to an external index.
    const { data: person } = await db
      .from("persons")
      .select("id, name, alive, hidden")
      .eq("id", personId)
      .eq("tree_id", treeId)
      .maybeSingle();
    const row = person as {
      id: string;
      name: string | null;
      alive: boolean | null;
      hidden: boolean | null;
    } | null;
    if (row && !row.hidden) {
      focus = {
        id: row.id,
        name: row.name || "N.N.",
        deceased: row.alive === false,
      };
    }
  }

  const scopedPersonId = focus?.deceased ? focus.id : null;
  const result = await listNewHints(db, treeId, {
    personId: scopedPersonId,
    limit: 50,
  });
  return { focus, initialHints: result.ok ? result.hints : null };
}

export default async function RecordsPage({
  params,
  searchParams,
}: {
  params: Promise<{ treeId: string }>;
  searchParams: Promise<{ personId?: string; hintId?: string }>;
}) {
  const { treeId } = await params;
  const { personId, hintId } = await searchParams;
  const t = await getT();

  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  const user = session?.user;
  if (!user) notFound();

  // Role, AI settings, focus/finds, and research bootstrap load together.
  // The complete Records layout is ready before the page is rendered.
  // The role check still gates the render below; running it alongside
  // reads that a non-editor's response will just discard costs nothing,
  // since RLS (not this check) is what actually protects the data.
  const [role, settings, { focus, initialHints }, initialResearch] =
    await Promise.all([
      getMembershipRole(treeId, user.id),
      cachedTreeAiSettings(treeId, user.id),
      resolveFocusAndHints(db, treeId, personId),
      readResearchBootstrap(db, treeId),
    ]);
  if (role !== "owner" && role !== "admin" && role !== "editor") notFound();

  return (
    <main className="mx-auto max-w-[1320px] px-4 py-8 sm:px-8 sm:py-10">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-serif text-3xl tracking-tight text-emerald-950 sm:text-4xl">{t("recPageTitle")}</h2>
        <Link
          href={`/t/${treeId}/tree-v6`}
          className="shrink-0 rounded-full border border-stone-200 bg-white px-4 py-2 text-sm font-medium text-stone-600 hover:border-emerald-300 hover:text-emerald-900"
        >
          <span aria-hidden="true" className="mr-2">←</span>{t("backToTree")}
        </Link>
      </div>

      <p className="mb-8 max-w-3xl text-sm leading-7 text-stone-500">{t("recPageIntro")}</p>

      <RecordsWorkspace
        treeId={treeId}
        modeCeiling={settings.applyMode}
        availableProviders={settings.enabledProviders}
        aiConfigured={aiConfigured()}
        focus={focus}
        initialHintId={hintId && UUID_RE.test(hintId) ? hintId : null}
        initialHints={initialHints}
        initialResearch={initialResearch}
      />
    </main>
  );
}
