import { redirect } from "next/navigation";
import { defaultFocusPersonId } from "@/lib/tree/fetch";
import { getSessionUser } from "@/lib/supabase/session-user";
import { getT } from "@/lib/i18n/server";
import { aiConfigured } from "@/lib/ai/client";
import { fetchTreeAiSettings } from "@/lib/records/ai-settings";
import { resolveProviders, webSearchEnabled } from "@/lib/records/providers";
import { fetchWizardSnapshot } from "./wizard-snapshot";
import { StartWizard } from "./StartWizard";

// Owns the wizard's "tree with zero people, or an in-progress pedigree"
// state. The layout above already enforces membership, so this only
// has to decide between four things:
//
//  - no default person at all → fresh wizard, starting at "about"
//  - a default person exists but home_person_id was never set → an
//    imported/organic tree, not a wizard candidate: straight to the
//    viewer
//  - home_person_id is set but a slot is still empty → resume the
//    wizard at whatever step that implies
//  - every slot is filled → the wizard is done, straight to the viewer
//
// A caller who can't write gets a quiet waiting card in every one of
// the first three cases — RLS would reject their insert anyway.
export default async function StartPage({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  const { treeId } = await params;
  const { db, user } = await getSessionUser();

  const [defaultId, snapshot] = await Promise.all([
    defaultFocusPersonId(treeId),
    fetchWizardSnapshot(db, treeId),
  ]);

  if (!snapshot.root) {
    if (defaultId) redirect(`/t/${treeId}/tree-v6/${defaultId}`);
  } else {
    const allFilled =
      snapshot.father &&
      snapshot.mother &&
      snapshot.paternalGrandfather &&
      snapshot.paternalGrandmother &&
      snapshot.maternalGrandfather &&
      snapshot.maternalGrandmother;
    if (allFilled) redirect(`/t/${treeId}/tree-v6/${snapshot.root.id}`);
  }

  const t = await getT();
  const { data: membership } = user
    ? await db
        .from("memberships")
        .select("role")
        .eq("tree_id", treeId)
        .eq("user_id", user.id)
        .maybeSingle()
    : { data: null };

  if (membership?.role === "viewer") {
    return (
      <main className="mx-auto max-w-xl p-6">
        <h1 className="mb-2 text-xl font-semibold">{t("startPageTitle")}</h1>
        <p className="text-sm text-neutral-600">{t("emptyTreeViewerWaiting")}</p>
      </main>
    );
  }

  const settings = await fetchTreeAiSettings(db, treeId);
  const discoveryConfigured =
    aiConfigured() &&
    (resolveProviders(settings.enabledProviders, null).length > 0 ||
      webSearchEnabled(settings.enabledProviders, null));

  return (
    <StartWizard
      treeId={treeId}
      initialSnapshot={snapshot}
      discoveryConfigured={discoveryConfigured}
      modeCeiling={settings.applyMode}
    />
  );
}
