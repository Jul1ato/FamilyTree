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

  // Preload the tree payload in parallel with the JS bundle. React 19
  // hoists <link> to <head>, so the browser starts the fetch as soon
  // as it parses the HTML — the FamilyTreeViewer useEffect then finds
  // the response already in the preload cache and resolves instantly.
  // URL must match what the client fetches on a cold load: "since="
  // (empty version string from an empty IDB). Warm loads send a real
  // `since=V` that won't match the preload URL — that's fine, they're
  // already fast via IDB. Omitting `crossOrigin` keeps the preload's
  // credentials mode aligned with the same-origin credentialed fetch.
  const payloadUrl = `/api/trees/${treeId}/payload?since=`;
  return (
    <div className="fixed inset-x-0 bottom-0 top-[50px]">
      <link rel="preload" as="fetch" href={payloadUrl} fetchPriority="high" />
      <FamilyTreeViewer
        treeId={treeId}
        focusedId={personId}
        canManagePrivacy={canManagePrivacy}
      />
    </div>
  );
}
