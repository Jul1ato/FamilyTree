import { FamilyTreeViewer } from "@/components/tree/FamilyTreeViewer";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Data loading happens client-side now: the viewer reads IndexedDB first
// (warm loads paint in <100ms), then fetches /api/trees/[treeId]/payload
// on a miss. Keeping the page server-rendered without the payload means
// the shell ships immediately instead of blocking on a ~550KB DB hit.
// The parent layout's RLS-gated query still enforces membership.

export default async function TreeCanvas({
  params,
}: {
  params: Promise<{ treeId: string; personId: string }>;
}) {
  const { treeId, personId } = await params;

  // Role drives the "Show hidden" toolbar toggle and the per-person
  // hide checkbox inside the drawer. Reading it once here avoids every
  // drawer-open paying a round-trip to learn whether to render the
  // privacy controls. RLS / trigger still enforce the rule server-side
  // if a client lies about their role.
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

  return (
    <div className="fixed inset-x-0 bottom-0 top-[50px]">
      <FamilyTreeViewer
        treeId={treeId}
        focusedId={personId}
        canManagePrivacy={canManagePrivacy}
      />
    </div>
  );
}
