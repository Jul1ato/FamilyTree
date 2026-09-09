import { Inbox } from "@/components/collaboration/Inbox";
export default async function InboxPage({
  params,
}: {
  params: Promise<{ treeId: string }>;
}) {
  return <Inbox treeId={(await params).treeId} />;
}
