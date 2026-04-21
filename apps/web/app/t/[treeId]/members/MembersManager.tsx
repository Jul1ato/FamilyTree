"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createInvite,
  revokeInvite,
  type InviteRole,
} from "./actions";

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
  invites,
}: {
  treeId: string;
  invites: Invite[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [role, setRole] = useState<InviteRole>("viewer");
  const [justCreated, setJustCreated] = useState<{ code: string; url: string } | null>(null);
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
      setJustCreated({ code: result.code, url: result.url });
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

  function copy(code: string, url: string) {
    const finalUrl = url || `${window.location.origin}/invite/${code}`;
    navigator.clipboard.writeText(finalUrl);
    setCopiedId(code);
    setTimeout(() => setCopiedId(null), 1500);
  }

  const pending_ = invites.filter((i) => !i.accepted_at);
  const used = invites.filter((i) => !!i.accepted_at);

  return (
    <div className="space-y-6">
      {/* Create invite */}
      <section className="rounded border border-neutral-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold">Create an invite link</h3>
        <div className="flex items-end gap-2">
          <label className="flex-1 text-xs text-neutral-600">
            Role
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as InviteRole)}
              className="mt-1 block w-full rounded border border-neutral-300 bg-white px-2 py-1.5 text-sm"
            >
              <option value="viewer">Viewer — can see the tree</option>
              <option value="editor">Editor — can see and edit</option>
            </select>
          </label>
          <button
            type="button"
            onClick={makeInvite}
            disabled={pending}
            className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
          >
            {pending ? "Creating…" : "Create link"}
          </button>
        </div>

        {justCreated ? (
          <div className="mt-3 rounded border border-green-200 bg-green-50 p-3">
            <div className="mb-1 text-xs font-medium text-green-900">
              Share this link — it expires in 14 days.
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate rounded bg-white px-2 py-1 font-mono text-xs text-neutral-700">
                {justCreated.url || `…/invite/${justCreated.code}`}
              </code>
              <button
                type="button"
                onClick={() => copy(justCreated.code, justCreated.url)}
                className="rounded bg-neutral-900 px-3 py-1 text-xs text-white hover:bg-neutral-800"
              >
                {copiedId === justCreated.code ? "Copied" : "Copy"}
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
          Pending invites ({pending_.length})
        </div>
        {pending_.length === 0 ? (
          <div className="px-4 py-3 text-sm text-neutral-500">None.</div>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {pending_.map((i) => {
              const url = `${typeof window !== "undefined" ? window.location.origin : ""}/invite/${i.code}`;
              const expired = new Date(i.expires_at) < new Date();
              return (
                <li key={i.id} className="flex items-center justify-between gap-2 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
                        {i.role}
                      </span>
                      {expired ? (
                        <span className="rounded bg-red-100 px-2 py-0.5 text-xs text-red-800">
                          expired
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
                      onClick={() => copy(i.code, url)}
                      className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-50"
                    >
                      {copiedId === i.code ? "Copied" : "Copy link"}
                    </button>
                    <button
                      type="button"
                      onClick={() => doRevoke(i.id)}
                      disabled={pending}
                      className="rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50 disabled:cursor-not-allowed"
                    >
                      Revoke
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
            Accepted ({used.length})
          </div>
          <ul className="divide-y divide-neutral-200">
            {used.map((i) => (
              <li key={i.id} className="px-4 py-3 text-sm">
                <span className="rounded bg-neutral-100 px-2 py-0.5 text-xs">
                  {i.role}
                </span>
                <span className="ml-2 text-xs text-neutral-500">
                  accepted {new Date(i.accepted_at!).toLocaleDateString()}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
