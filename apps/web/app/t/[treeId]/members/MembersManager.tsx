"use client";

import { useCallback, useState, useTransition } from "react";
import {
  createInvite,
  revokeInvite,
  removeMember,
  changeMemberRole,
  updateInviteRole,
  type InviteRole,
  type Member,
} from "./actions";
import { useT } from "@/lib/i18n/context";
import { treeRoleLabel } from "@/lib/i18n/role-label";
import { PremiumSelect } from "@/components/ui/PremiumSelect";
import { Toast } from "@/components/ui/Toast";
import { LeaveTreeButton } from "../LeaveTreeButton";
import { MfaReverifyLink } from "@/components/MfaReverifyLink";

export interface InviteRow {
  id: string;
  code: string;
  role: string;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  accepted_by: string | null;
  /** Resolved when the invite was accepted. */
  acceptedByEmail: string | null;
  acceptedByDisplayName: string | null;
  /** Current membership role if they are still a member. */
  currentMemberRole: Member["role"] | null;
}

function roleOptions(t: ReturnType<typeof useT>) {
  return [
    { value: "viewer" as const, label: t("roleViewer"), description: t("viewerDescription") },
    { value: "editor" as const, label: t("roleEditor"), description: t("editorDescription") },
    { value: "admin" as const, label: t("roleAdmin"), description: t("adminDescription") },
  ];
}

export function MembersManager({
  treeId,
  currentUserId,
  currentUserRole,
  treeName,
  members: membersProp,
  invites: invitesProp,
  siteUrl,
}: {
  treeId: string;
  currentUserId: string;
  /** Actor's membership role — owners can manage admins; invited admins cannot. */
  currentUserRole: Member["role"];
  treeName: string;
  members: Member[];
  invites: InviteRow[];
  siteUrl: string;
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [role, setRole] = useState<InviteRole>("viewer");
  const [inviteEmail, setInviteEmail] = useState("");
  const [justCreated, setJustCreated] = useState<{ code: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set when the failure was the 2FA gate rather than a permissions
  // problem: the server hands back where to re-verify, and the link is
  // the whole fix.
  const [reverifyTo, setReverifyTo] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [members, setMembers] = useState(membersProp);
  const [invites, setInvites] = useState(invitesProp);
  const [prevMembersProp, setPrevMembersProp] = useState(membersProp);
  const [prevInvitesProp, setPrevInvitesProp] = useState(invitesProp);
  const [toast, setToast] = useState<string | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);

  if (membersProp !== prevMembersProp) {
    setPrevMembersProp(membersProp);
    setMembers(membersProp);
  }
  if (invitesProp !== prevInvitesProp) {
    setPrevInvitesProp(invitesProp);
    setInvites(invitesProp);
  }

  function showError(result: { message: string; redirectTo?: string }) {
    setError(result.message);
    setReverifyTo(result.redirectTo ?? null);
  }

  function clearError() {
    setError(null);
    setReverifyTo(null);
  }

  function makeInvite() {
    clearError();
    startTransition(async () => {
      const result = await createInvite(
        treeId,
        inviteRole,
        inviteEmail.trim() || undefined
      );
      if (!result.ok) {
        showError(result);
        return;
      }
      setInviteEmail("");
      setJustCreated({ code: result.code, url: result.url });
      setInvites((prev) => [
        {
          id: result.id,
          code: result.code,
          role: result.role,
          created_at: new Date().toISOString(),
          expires_at: result.expiresAt,
          accepted_at: null,
          accepted_by: null,
          acceptedByEmail: null,
          acceptedByDisplayName: null,
          currentMemberRole: null,
        },
        ...prev,
      ]);
      setToast(t("inviteCreatedOk"));
    });
  }

  function doRevoke(inviteId: string) {
    clearError();
    const revokedCode = invites.find((i) => i.id === inviteId)?.code;
    const prevInvites = invites;
    setInvites((prev) => prev.filter((i) => i.id !== inviteId));
    startTransition(async () => {
      const result = await revokeInvite(treeId, inviteId);
      if (!result.ok) {
        showError(result);
        setInvites(prevInvites);
        return;
      }
      setJustCreated((prev) => (prev && revokedCode && prev.code === revokedCode ? null : prev));
      setToast(t("inviteRevokedOk"));
    });
  }

  function doRemove(userId: string) {
    clearError();
    const prevMembers = members;
    const member = members.find((x) => x.userId === userId);
    const name = member?.displayName || member?.email || t("thisTree");
    setMembers((m) => m.filter((x) => x.userId !== userId));
    startTransition(async () => {
      const result = await removeMember(treeId, userId);
      if (!result.ok) {
        showError(result);
        setMembers(prevMembers);
        return;
      }
      setToast(t("memberRemovedOk", { name }));
    });
  }

  function doChangeMemberRole(userId: string, newRole: InviteRole) {
    clearError();
    const prevMembers = members;
    const prevInvites = invites;
    const member = members.find((x) => x.userId === userId);
    const inviteHit = invites.find((i) => i.accepted_by === userId);
    const name =
      member?.displayName ||
      member?.email ||
      inviteHit?.acceptedByDisplayName ||
      inviteHit?.acceptedByEmail ||
      t("thisTree");
    setMembers((m) =>
      m.map((x) => (x.userId === userId ? { ...x, role: newRole } : x))
    );
    setInvites((list) =>
      list.map((i) =>
        i.accepted_by === userId ? { ...i, currentMemberRole: newRole, role: newRole } : i
      )
    );
    startTransition(async () => {
      const result = await changeMemberRole(treeId, userId, newRole);
      if (!result.ok) {
        showError(result);
        setMembers(prevMembers);
        setInvites(prevInvites);
        return;
      }
      setToast(
        t("roleChangedOk", {
          name,
          role: treeRoleLabel(t, newRole),
        })
      );
    });
  }

  function doChangeInviteRole(inviteId: string, newRole: InviteRole) {
    clearError();
    const prevInvites = invites;
    setInvites((list) =>
      list.map((i) => (i.id === inviteId ? { ...i, role: newRole } : i))
    );
    startTransition(async () => {
      const result = await updateInviteRole(treeId, inviteId, newRole);
      if (!result.ok) {
        showError(result);
        setInvites(prevInvites);
        return;
      }
      setToast(
        t("inviteRoleChangedOk", {
          role: treeRoleLabel(t, newRole),
        })
      );
    });
  }

  function copy(code: string, overrideUrl?: string) {
    const url = overrideUrl ?? `${siteUrl}/invite/${code}`;
    void navigator.clipboard.writeText(url);
    setCopiedId(code);
    setToast(t("inviteLinkCopiedOk"));
    setTimeout(() => setCopiedId(null), 1500);
  }

  const options = roleOptions(t);
  const inviteRoleOptions =
    currentUserRole === "owner"
      ? options
      : options.filter((o) => o.value !== "admin");
  const inviteRole = inviteRoleOptions.some((o) => o.value === role)
    ? role
    : "viewer";

  return (
    <div className="space-y-6">
      {/* Current members — role upgrades live here */}
      <section className="rounded border border-neutral-200 bg-white">
        <div className="border-b border-neutral-200 px-4 py-3">
          <div className="text-sm font-semibold">{t("membersCount", { count: members.length })}</div>
          <p className="mt-0.5 text-xs text-neutral-500">
            {currentUserRole === "owner"
              ? t("membersSectionIntro")
              : t("membersSectionIntroReadonly")}
          </p>
        </div>
        {members.length === 0 ? (
          <div className="px-4 py-3 text-sm text-neutral-500">{t("noMembersYet")}</div>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {members.map((m) => {
              const isSelf = m.userId === currentUserId;
              const isOwner = m.role === "owner";
              // Only the tree owner can change roles or remove members.
              // Invited admins can invite + leave, not manage Julian's people.
              const canManageThisMember =
                currentUserRole === "owner" && !isOwner && !isSelf;
              return (
                <li key={m.userId} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {m.displayName || m.email}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-neutral-400">
                      {m.displayName ? `${m.email} · ` : ""}
                      {t("joined", { date: new Date(m.addedAt).toLocaleDateString() })}
                    </div>
                  </div>
                  {!canManageThisMember ? (
                    <span className="rounded bg-neutral-900 px-2 py-0.5 text-xs text-white">
                      {treeRoleLabel(t, m.role)}
                    </span>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <PremiumSelect<InviteRole>
                        value={m.role as InviteRole}
                        disabled={pending}
                        ariaLabel={t("changeMemberRoleLabel")}
                        align="end"
                        onChange={(next) => doChangeMemberRole(m.userId, next)}
                        options={options}
                      />
                      <button
                        type="button"
                        onClick={() => doRemove(m.userId)}
                        disabled={pending}
                        className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs text-red-700 transition-colors hover:border-red-300 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {t("remove")}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {currentUserRole !== "owner" ? (
        <section className="rounded border border-neutral-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold">{t("leaveTree")}</div>
              <p className="mt-0.5 text-xs text-neutral-500">{t("leaveTreeSectionHint")}</p>
            </div>
            <LeaveTreeButton treeId={treeId} treeName={treeName} variant="list" />
          </div>
        </section>
      ) : null}

      {/* Create invite */}
      <section className="rounded border border-neutral-200 bg-white p-4">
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
        </div>

        {justCreated ? (
          <div className="mt-3 rounded border border-green-200 bg-green-50 p-3">
            <div className="mb-1 text-xs font-medium text-green-900">
              {t("shareLinkExpires")}
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded bg-white px-2 py-1 font-mono text-xs text-neutral-700">
                {justCreated.url}
              </code>
              <button
                type="button"
                onClick={() => copy(justCreated.code, justCreated.url)}
                className="rounded bg-neutral-900 px-3 py-1 text-xs text-white hover:bg-neutral-800"
              >
                {copiedId === justCreated.code ? t("copied") : t("copy")}
              </button>
            </div>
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
      </section>

      {/* All invites with status */}
      <section className="rounded border border-neutral-200 bg-white">
        <div className="border-b border-neutral-200 px-4 py-3">
          <div className="text-sm font-semibold">
            {t("invitesSectionTitle", { count: invites.length })}
          </div>
          <p className="mt-0.5 text-xs text-neutral-500">{t("invitesSectionIntro")}</p>
        </div>
        {invites.length === 0 ? (
          <div className="px-4 py-3 text-sm text-neutral-500">{t("noInvitesYet")}</div>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {invites.map((i) => {
              const isAccepted = !!i.accepted_at;
              const isExpired = !isAccepted && new Date(i.expires_at) < new Date();
              const statusLabel = isAccepted
                ? t("inviteStatusAccepted")
                : isExpired
                  ? t("inviteStatusExpired")
                  : t("inviteStatusPending");
              const statusClass = isAccepted
                ? "bg-green-100 text-green-900"
                : isExpired
                  ? "bg-red-100 text-red-800"
                  : "bg-amber-100 text-amber-950";

              const personLabel = isAccepted
                ? i.acceptedByDisplayName || i.acceptedByEmail
                  ? i.acceptedByDisplayName
                    ? `${i.acceptedByDisplayName}${i.acceptedByEmail ? ` · ${i.acceptedByEmail}` : ""}`
                    : i.acceptedByEmail
                  : t("inviteAcceptedByRemoved")
                : t("inviteAwaitingAcceptance");

              return (
                <li key={i.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded px-2 py-0.5 text-xs font-medium ${statusClass}`}>
                        {statusLabel}
                      </span>
                      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
                        {treeRoleLabel(t, i.currentMemberRole ?? i.role)}
                      </span>
                    </div>
                    <div className="mt-1 truncate text-sm text-neutral-800">{personLabel}</div>
                    <div className="mt-0.5 truncate font-mono text-xs text-neutral-400">
                      {isAccepted && i.accepted_at
                        ? t("acceptedAt", { date: new Date(i.accepted_at).toLocaleDateString() })
                        : `/invite/${i.code.slice(0, 12)}…`}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {isAccepted && i.accepted_by && i.currentMemberRole && i.currentMemberRole !== "owner" ? (
                      <PremiumSelect<InviteRole>
                        value={i.currentMemberRole as InviteRole}
                        disabled={pending}
                        ariaLabel={t("changeMemberRoleLabel")}
                        align="end"
                        onChange={(next) => doChangeMemberRole(i.accepted_by!, next)}
                        options={options}
                      />
                    ) : null}

                    {!isAccepted && !isExpired ? (
                      <PremiumSelect<InviteRole>
                        value={(i.role === "admin" || i.role === "editor" || i.role === "viewer"
                          ? i.role
                          : "viewer") as InviteRole}
                        disabled={pending}
                        ariaLabel={t("changeInviteRoleLabel")}
                        align="end"
                        onChange={(next) => doChangeInviteRole(i.id, next)}
                        options={options}
                      />
                    ) : null}

                    {!isAccepted ? (
                      <>
                        <button
                          type="button"
                          onClick={() => copy(i.code)}
                          className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-50"
                        >
                          {copiedId === i.code ? t("copied") : t("copyLink")}
                        </button>
                        <button
                          type="button"
                          onClick={() => doRevoke(i.id)}
                          disabled={pending}
                          className="rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50 disabled:cursor-not-allowed"
                        >
                          {t("revoke")}
                        </button>
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}
