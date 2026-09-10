import type { SupabaseClient } from "@supabase/supabase-js";
import { FamilyTreeViewerV6 } from "@/components/tree/FamilyTreeViewerV6";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { aiConfigured } from "@/lib/ai/client";
import { fetchTreeAiSettings } from "@/lib/records/ai-settings";
import { configuredProviderIds } from "@/lib/records/providers";
import { reunionProviders } from "@/lib/ai/reunion-server";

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
  const user = session?.user ?? null;
  const [{ data: membership }, { data: treeMeta }] = user
    ? await Promise.all([
        db
          .from("memberships")
          .select("role")
          .eq("tree_id", treeId)
          .eq("user_id", user.id)
          .maybeSingle(),
        db.from("trees").select("owner_id").eq("id", treeId).maybeSingle(),
      ])
    : [{ data: null }, { data: null }];
  const isTreeOwner =
    membership?.role === "owner" || (!!user && treeMeta?.owner_id === user.id);
  const memberRole = (isTreeOwner
    ? "owner"
    : membership?.role ?? "viewer") as "owner" | "admin" | "editor" | "viewer";
  const canManagePrivacy = memberRole === "owner" || memberRole === "admin";
  // Wording only — the AI panel's edit proposals are gated server-side
  // in the chat route, which re-reads the role rather than believing
  // this prop.
  const canEdit = canManagePrivacy || memberRole === "editor";

  // Feeds the chat composer's mode popup — the tree's AI ceiling and
  // enabled providers, plus whether the assistant is configured on this
  // deployment at all. Read with the caller's own client; the table's
  // select policy is is_tree_member, and a query error already falls
  // back to the cautious defaults inside fetchTreeAiSettings.
  const aiSettings = await fetchTreeAiSettings(
    db as unknown as SupabaseClient,
    treeId
  );

  // Match the framework tree's preload URL so a warm IDB miss doesn't
  // re-fetch — the V6 viewer reads the same /api/trees/[treeId]/payload
  // endpoint.
  const payloadUrl = `/api/trees/${treeId}/payload?since=`;
  // h-full inside the tree layout's scrolling pane — NOT `fixed` with a
  // hardcoded header offset. The offset was a guess at the header's
  // height and painted over it whenever the header wrapped.
  return (
    <div className="h-full overflow-hidden">
      <link rel="preload" as="fetch" crossOrigin="anonymous" href={payloadUrl} fetchPriority="high" />
      <FamilyTreeViewerV6
        treeId={treeId}
        focusedId={personId}
        canManagePrivacy={canManagePrivacy}
        canEdit={canEdit}
        memberRole={memberRole}
        aiSettings={aiSettings}
        aiConfigured={aiConfigured()}
        aiConfiguredProviders={configuredProviderIds()}
        reunionProviders={reunionProviders()}
      />
    </div>
  );
}
