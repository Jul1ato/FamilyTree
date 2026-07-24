"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptInvite } from "@/app/t/[treeId]/members/actions";
import { useT } from "@/lib/i18n/context";

export function AcceptInviteButton({ code }: { code: string }) {
  const router = useRouter();
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function accept() {
    setError(null);
    startTransition(async () => {
      const result = await acceptInvite(code);
      if (!result.ok) {
        if (result.error === "self") setError(t("inviteOwnLinkBlocked"));
        else if (result.error === "already_member") setError(t("inviteAlreadyMemberShort"));
        else setError(result.message);
        return;
      }
      router.push(`/t/${result.treeId}/tree-v6`);
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={accept}
        disabled={pending}
        className="w-full rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
      >
        {pending ? t("joiningInvite") : t("acceptInvite")}
      </button>
      {error ? (
        <div className="mt-3 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
          {error}
        </div>
      ) : null}
    </>
  );
}
