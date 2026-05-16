"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createInvite,
  revokeInvite,
  removeMember,
  changeMemberRole,
  type InviteRole,
  type Member,
} from "./actions";
import { useT } from "@/lib/i18n/context";
import { PremiumSelect } from "@/components/ui/PremiumSelect";

interface Invite {
  id: string;
  code: string;
  role: string;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  accepted_by: string | null;
}

export function MembersManager({
  treeId,
  currentUserId,
  members,
  invites,
}: {
  treeId: string;
  currentUserId: string;
  members: Member[];
  invites: Invite[];
}) {
  const router = useRouter();
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [role, setRole] = useState<InviteRole>("viewer");
  const [justCreated, setJustCreated] = useState<{ code: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  function makeInvite() {
    setError(null);
    startTransition(async () => {
      const result = await createInvite(treeId, role);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setJustCreated({ code: result.code });
      router.refresh();
    });
  }

  function doRevoke(inviteId: string) {
    setError(null);
    startTransition(async () => {
      const result = await revokeInvite(treeId, inviteId);
      if (!result.ok) setError(result.message);
      else router.refresh();
    });
  }

  function doRemove(userId: string) {
    setError(null);
    startTransition(async () => {
      const result = await removeMember(treeId, userId);
      if (!result.ok) setError(result.message);
      else router.refresh();
    });
  }

  function doChangeRole(userId: string, newRole: "viewer" | "editor" | "admin") {
    setError(null);
    startTransition(async () => {
      const result = await changeMemberRole(treeId, userId, newRole);
      if (!result.ok) setError(result.message);
      else router.refresh();
    });
  }

  function copy(code: string) {
    const url = `${window.location.origin}/invite/${code}`;
    navigator.clipboard.writeText(url);
    setCopiedId(code);
    setTimeout(() => setCopiedId(null), 1500);
  }

  const pending_ = invites.filter((i) => !i.accepted_at);
  const used = invites.filter((i) => !!i.accepted_at);

  return (
    <div className="space-y-6">
      {/* Member roster */}
      <section className="rounded border border-neutral-200 bg-white">
        <div className="border-b border-neutral-200 px-4 py-2 text-sm font-semibold">
          {t("membersCount", { count: members.length })}
        </div>
        {members.length === 0 ? (
          <div className="px-4 py-3 text-sm text-neutral-500">{t("noMembersYet")}</div>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {members.map((m) => {
              const isSelf = m.userId === currentUserId;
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
                  {m.role === "owner" ? (
                    <span className="rounded bg-neutral-900 px-2 py-0.5 text-xs text-white">
                      {t("roleOwner")}
                    </span>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <PremiumSelect<"viewer" | "editor" | "admin">
                        value={m.role as "viewer" | "editor" | "admin"}
                        disabled={pending}
                        ariaLabel={t("roleLabel")}
                        align="end"
                        onChange={(next) => doChangeRole(m.userId, next)}
                        options={[
                          { value: "viewer", label: t("roleViewer") },
                          { value: "editor", label: t("roleEditor") },
                          { value: "admin", label: t("roleAdmin") },
                        ]}
                      />
                      {!isSelf && (
                        <button
                          type="button"
                          onClick={() => doRemove(m.userId)}
                          disabled={pending}
                          className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs text-red-700 transition-colors hover:border-red-300 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {t("remove")}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Create invite */}
      <section className="rounded border border-neutral-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold">{t("createInviteLink")}</h3>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <div className="mb-1 text-xs text-neutral-600">{t("roleLabel")}</div>
            <PremiumSelect<InviteRole>
              value={role}
              onChange={(next) => setRole(next)}
              ariaLabel={t("roleLabel")}
              className="w-full px-3 py-1.5 text-sm"
              options={[
                {
                  value: "viewer",
                  label: t("roleViewer"),
                  description: t("viewerDescription"),
                },
                {
                  value: "editor",
                  label: t("roleEditor"),
                  description: t("editorDescription"),
                },
                {
                  value: "admin",
                  label: t("roleAdmin"),
                  description: t("adminDescription"),
                },
              ]}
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

        {justCreated ? (
          <div className="mt-3 rounded border border-green-200 bg-green-50 p-3">
            <div className="mb-1 text-xs font-medium text-green-900">
              {t("shareLinkExpires")}
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded bg-white px-2 py-1 font-mono text-xs text-neutral-700">
                {typeof window !== "undefined"
                  ? `${window.location.origin}/invite/${justCreated.code}`
                  : `/invite/${justCreated.code}`}
              </code>
              <button
                type="button"
                onClick={() => copy(justCreated.code)}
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
          </div>
        ) : null}
      </section>

      {/* Pending invites */}
      <section className="rounded border border-neutral-200 bg-white">
        <div className="border-b border-neutral-200 px-4 py-2 text-sm font-semibold">
          {t("pendingInvites", { count: pending_.length })}
        </div>
        {pending_.length === 0 ? (
          <div className="px-4 py-3 text-sm text-neutral-500">{t("none")}</div>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {pending_.map((i) => {
              const isExpired = new Date(i.expires_at) < new Date();
              const inviteRole =
                i.role === "owner"
                  ? t("roleOwner")
                  : i.role === "admin"
                  ? t("roleAdmin")
                  : i.role === "editor"
                  ? t("roleEditor")
                  : t("roleViewer");
              return (
                <li key={i.id} className="flex items-center justify-between gap-2 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
                        {inviteRole}
                      </span>
                      {isExpired ? (
                        <span className="rounded bg-red-100 px-2 py-0.5 text-xs text-red-800">
                          {t("expired")}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 truncate font-mono text-xs text-neutral-500">
                      /invite/{i.code.slice(0, 12)}…
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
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
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Used (history) */}
      {used.length > 0 ? (
        <section className="rounded border border-neutral-200 bg-white">
          <div className="border-b border-neutral-200 px-4 py-2 text-sm font-semibold">
            {t("acceptedInvites", { count: used.length })}
          </div>
          <ul className="divide-y divide-neutral-200">
            {used.map((i) => {
              const inviteRole =
                i.role === "owner"
                  ? t("roleOwner")
                  : i.role === "admin"
                  ? t("roleAdmin")
                  : i.role === "editor"
                  ? t("roleEditor")
                  : t("roleViewer");
              return (
                <li key={i.id} className="px-4 py-3 text-sm">
                  <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
                    {inviteRole}
                  </span>
                  <span className="ml-2 text-xs text-neutral-500">
                    {t("acceptedAt", { date: new Date(i.accepted_at!).toLocaleDateString() })}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
