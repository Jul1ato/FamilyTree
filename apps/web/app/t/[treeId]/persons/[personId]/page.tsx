import { notFound, redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { fetchPersonPagePayload } from "@/lib/tree/fetch";
import { PersonPage } from "@/components/tree/PersonPage";

export default async function PersonProfilePage({ params }: {
  params: Promise<{ treeId: string; personId: string }>;
}) {
  const { treeId, personId } = await params;
  const db = await createSupabaseServerClient();
  const { data: { session } } = await db.auth.getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(`/t/${treeId}/persons/${personId}`)}`);
  const { data: membership } = await db.from("memberships").select("role")
    .eq("tree_id", treeId).eq("user_id", session.user.id).maybeSingle();
  if (!membership) notFound();
  const canManagePrivacy = membership.role === "owner" || membership.role === "admin";
  // The caller's RPC enforces membership and hidden-person visibility.
  const payload = await fetchPersonPagePayload(db as unknown as SupabaseClient, treeId, personId, canManagePrivacy);
  if (!payload.persons.some((person) => person.id === personId)) notFound();
  return <PersonPage key={`${treeId}:${personId}`} treeId={treeId} personId={personId}
    initialPayload={payload} canManagePrivacy={canManagePrivacy}
    canEdit={canManagePrivacy || membership.role === "editor"} />;
}
