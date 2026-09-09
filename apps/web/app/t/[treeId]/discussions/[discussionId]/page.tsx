import { DiscussionPanel } from "@/components/collaboration/DiscussionPanel";
export default async function DiscussionPage({
  params,
}: {
  params: Promise<{ treeId: string; discussionId: string }>;
}) {
  return <DiscussionPanel {...await params} />;
}
