"use client";

import { useState, useTransition } from "react";
import {
  createInvite,
  type InviteRole,
  type Member,
} from "@/app/t/[treeId]/members/actions";
import { useT } from "@/lib/i18n/context";
import { PremiumSelect } from "@/components/ui/PremiumSelect";
import { MfaReverifyLink } from "@/components/MfaReverifyLink";

export function roleOptions(t: ReturnType<typeof useT>) {
  return [
    { value: "viewer" as const, label: t("roleViewer"), description: t("viewerDescription") },
    { value: "editor" as const, label: t("roleEditor"), description: t("editorDescription") },
    { value: "admin" as const, label: t("roleAdmin"), description: t("adminDescription") },
  ];
}

export interface CreatedInvite {
  id: string;
  code: string;
  url: string;
  role: InviteRole;
  expiresAt: string;
}

// The invite half of "Share": lifted out of MembersManager so the same
// card can also live inside the viewer's Share dialog, next to the
// branch-link form it used to have no counterpart for.
export function InviteCreateCard({
  treeId,
  actorRole,
  onCreated,
}: {
  treeId: string;
  /** Actor's membership role — only owners may mint admin invites. */
  actorRole: Member["role"];
  onCreated?: (invite: CreatedInvite) => void;
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [role, setRole] = useState<InviteRole>("viewer");
  const [inviteEmail, setInviteEmail] = useState("");
  const [sendByEmail, setSendByEmail] = useState(true);
  const [justCreated, setJustCreated] = useState<{ code: string; url: string } | null>(null);
  const [emailResult, setEmailResult] = useState<"ok" | "failed" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reverifyTo, setReverifyTo] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const options = roleOptions(t);
  const inviteRoleOptions =
    actorRole === "owner" ? options : options.filter((o) => o.value !== "admin");
  const inviteRole = inviteRoleOptions.some((o) => o.value === role) ? role : "viewer";
  const emailFilled = inviteEmail.trim().length > 0;

  function makeInvite() {
    setError(null);
    setReverifyTo(null);
    setEmailResult(null);
    startTransition(async () => {
      const trimmedEmail = inviteEmail.trim() || undefined;
      const result = await createInvite(
        treeId,
        inviteRole,
        trimmedEmail,
        emailFilled && sendByEmail
      );
      if (!result.ok) {
        setError(result.message);
        setReverifyTo(result.redirectTo ?? null);
        return;
      }
      setInviteEmail("");
      setJustCreated({ code: result.code, url: result.url });
      if (emailFilled && sendByEmail) {
        setEmailResult(result.emailSent ? "ok" : "failed");
      }
      onCreated?.({
        id: result.id,
        code: result.code,
        url: result.url,
        role: result.role,
        expiresAt: result.expiresAt,
      });
    });
  }

  return (
    <div>
      <h3 className="mb-3 text-sm font-semibold">{t("createInviteLink")}</h3>
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <div className="mb-1 text-xs text-neutral-600">{t("roleLabel")}</div>
          <PremiumSelect<InviteRole>
            value={inviteRole}
            onChange={(next) => setRole(next)}
            ariaLabel={t("roleLabel")}
            className="w-full px-3 py-1.5 text-sm"
            options={inviteRoleOptions}
          />
        </div>
        <button
          type="button"
          onClick={makeInvite}
          disabled={pending}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {pending ? t("creating") : t("createLink")}
        </button>
      </div>
      <div className="mt-2">
        <div className="mb-1 text-xs text-neutral-600">{t("inviteEmailLabel")}</div>
        <input
          type="email"
          value={inviteEmail}
          onChange={(e) => setInviteEmail(e.target.value)}
          placeholder={t("inviteEmailPlaceholder")}
          className="w-full rounded border border-neutral-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-neutral-600"
        />
        <p className="mt-1 text-xs text-neutral-500">{t("inviteEmailHint")}</p>
        <label className="mt-1.5 flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={sendByEmail}
            disabled={!emailFilled}
            onChange={(e) => setSendByEmail(e.target.checked)}
            className="h-3.5 w-3.5 accent-blue-600 disabled:opacity-50"
          />
          <span className="text-xs text-neutral-600">{t("inviteSendByEmailLabel")}</span>
        </label>
      </div>

      {justCreated ? (
        <div className="mt-3 rounded border border-green-200 bg-green-50 p-3">
          <div className="mb-1 text-xs font-medium text-green-900">{t("shareLinkExpires")}</div>
          <div className="flex items-center gap-2">
            <code className="flex-1 truncate rounded bg-white px-2 py-1 font-mono text-xs text-neutral-700">
              {justCreated.url}
            </code>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(justCreated.url);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="rounded bg-neutral-900 px-3 py-1 text-xs text-white hover:bg-neutral-800"
            >
              {copied ? t("copied") : t("copy")}
            </button>
          </div>
          {emailResult === "ok" ? (
            <p className="mt-1.5 text-[11px] text-green-800">{t("shareEmailSentOk")}</p>
          ) : emailResult === "failed" ? (
            <p className="mt-1.5 text-[11px] text-amber-800">{t("shareEmailFailed")}</p>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="mt-3 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-800">
          {error}
          {reverifyTo ? (
            <>
              {" "}
              <MfaReverifyLink href={reverifyTo} />
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
