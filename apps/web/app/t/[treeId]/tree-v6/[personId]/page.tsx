import { FamilyTreeViewerV6 } from "@/components/tree/FamilyTreeViewerV6";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Parallel V6 tree page. Mirrors /t/[treeId]/tree/[personId] in shell
// shape (auth, payload preload, fixed-height container) but renders the
// V6 layout engine instead of the framework wrapper. The framework
// tree at /tree/ is unaffected.

export default async function TreeCanvasV6({
  params,
}: {
  params: Promise<{ treeId: string; personId: string }>;
}) {
  const { treeId, personId } = await params;

  const db = await createSupabaseServerClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  const { data: membership } = session?.user
    ? await db
        .from("memberships")
        .select("role")
        .eq("tree_id", treeId)
        .eq("user_id", session.user.id)
        .maybeSingle()
    : { data: null };
  const canManagePrivacy =
    membership?.role === "owner" || membership?.role === "admin";
  // Wording only — the AI panel's edit proposals are gated server-side
  // in the chat route, which re-reads the role rather than believing
  // this prop.
  const canEdit = canManagePrivacy || membership?.role === "editor";

  // Match the framework tree's preload URL so a warm IDB miss doesn't
  // re-fetch — the V6 viewer reads the same /api/trees/[treeId]/payload
  // endpoint.
  const payloadUrl = `/api/trees/${treeId}/payload?since=`;
  return (
    <div className="fixed inset-x-0 bottom-0 top-[50px]">
      <link rel="preload" as="fetch" href={payloadUrl} fetchPriority="high" />
      <FamilyTreeViewerV6
        treeId={treeId}
        focusedId={personId}
        canManagePrivacy={canManagePrivacy}
        canEdit={canEdit}
      />
    </div>
  );
}
