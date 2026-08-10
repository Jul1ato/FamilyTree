"use client";

import { type ReactNode, useState } from "react";
import { useT } from "@/lib/i18n/context";
import type { Member } from "@/app/t/[treeId]/members/actions";
import { InviteCreateCard, type CreatedInvite } from "@/components/members/InviteCreateCard";

type AccessType = "link" | "member";

// The single "Share" entry point, mounted both in the tree viewer's
// dialog and on the members page: pick the kind of access, then fill in
// that kind's own form. Replaces the old branch/invite tab split — same
// idea, but framed as one decision ("who gets in, and how") instead of
// two unrelated features sitting side by side.
export function ShareAccessCard({
  treeId,
  actorRole,
  linkPane,
  onInviteCreated,
  initialAccessType = "link",
}: {
  treeId: string;
  actorRole: Member["role"];
  // The view-link form. A prop rather than mounted here because the two
  // callers hold the tree payload differently: the viewer already has it
  // in memory (BranchShareForm), the members page fetches it lazily on
  // demand (BranchShareCreate). Neither should duplicate the other's
  // loading logic.
  linkPane: ReactNode;
  onInviteCreated?: (invite: CreatedInvite) => void;
  initialAccessType?: AccessType;
}) {
  const t = useT();
  const [accessType, setAccessType] = useState<AccessType>(initialAccessType);

  return (
    <section className="rounded border border-neutral-200 bg-white p-4">
      <div className="mb-3 flex gap-1 rounded-md border border-neutral-200 bg-neutral-50 p-1 text-xs">
        <button
          type="button"
          onClick={() => setAccessType("link")}
          aria-pressed={accessType === "link"}
          className={[
            "flex-1 rounded px-2 py-1.5 text-left transition-colors",
            accessType === "link"
              ? "bg-white font-medium text-neutral-900 shadow-sm"
              : "text-neutral-600 hover:bg-white/60",
          ].join(" ")}
        >
          {t("shareAccessTypeLink")}
        </button>
        <button
          type="button"
          onClick={() => setAccessType("member")}
          aria-pressed={accessType === "member"}
          className={[
            "flex-1 rounded px-2 py-1.5 text-left transition-colors",
            accessType === "member"
              ? "bg-white font-medium text-neutral-900 shadow-sm"
              : "text-neutral-600 hover:bg-white/60",
          ].join(" ")}
        >
          {t("shareAccessTypeMember")}
        </button>
      </div>

      {accessType === "link" ? (
        linkPane
      ) : (
        <InviteCreateCard treeId={treeId} actorRole={actorRole} onCreated={onInviteCreated} />
      )}
    </section>
  );
}
