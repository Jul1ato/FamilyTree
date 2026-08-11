import Link from "next/link";
import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getT } from "@/lib/i18n/server";
import { aiConfigured } from "@/lib/ai/client";
import { fetchTreeAiSettings } from "@/lib/records/ai-settings";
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

  const { data: membership } = await db
    .from("memberships")
    .select("role")
    .eq("tree_id", treeId)
    .eq("user_id", user.id)
    .maybeSingle();
  const role = (membership as { role?: string } | null)?.role;
  if (role !== "owner" && role !== "admin" && role !== "editor") notFound();

  const settings = await fetchTreeAiSettings(db as unknown as SupabaseClient, treeId);

  let focus: { id: string; name: string; deceased: boolean } | null = null;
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
    const row = person as
      | { id: string; name: string | null; alive: boolean | null; hidden: boolean | null }
      | null;
    if (row && !row.hidden) {
      focus = {
        id: row.id,
        name: row.name || "N.N.",
        deceased: row.alive === false,
      };
    }
  }

  return (
    <main className="mx-auto max-w-3xl p-6">
      <div className="mb-6 flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-semibold">{t("recPageTitle")}</h2>
        <Link
          href={`/t/${treeId}/tree-v6`}
          className="shrink-0 text-sm text-neutral-500 underline"
        >
          {t("backToTree")}
        </Link>
      </div>

      <p className="mb-6 text-sm text-neutral-600">{t("recPageIntro")}</p>

      <RecordsWorkspace
        treeId={treeId}
        modeCeiling={settings.applyMode}
        availableProviders={settings.enabledProviders}
        aiConfigured={aiConfigured()}
        focus={focus}
        initialHintId={hintId && UUID_RE.test(hintId) ? hintId : null}
      />
    </main>
  );
}
