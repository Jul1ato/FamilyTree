import { redirect } from "next/navigation";

// The legacy V5 viewer this route used to mount was retired from the
// nav in the V6 rollout and never got the mobile treatment (pinch zoom,
// sheet panels, phone toolbar). Old bookmarks land on the current
// viewer for the same person instead of a desktop-only relic.

export default async function TreeCanvas({
  params,
}: {
  params: Promise<{ treeId: string; personId: string }>;
}) {
  const { treeId, personId } = await params;
  redirect(`/t/${treeId}/tree-v6/${personId}`);
}
