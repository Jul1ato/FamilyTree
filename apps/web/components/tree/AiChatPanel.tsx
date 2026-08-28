"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/context";
import type { TranslationFn } from "@/lib/i18n/translations";
import type { TreePerson } from "@/lib/tree/types";
import type {
  AiChatTurn,
  ProposedEdit,
  ProposedPersonFields,
} from "@/lib/ai/proposals";
import {
  addRelation,
  createLifeEvent,
  createPersonAndLink,
  type LifeEventEdits,
  type PersonEdits,
  type UpdatePersonResult,
} from "@/app/t/[treeId]/tree/[personId]/actions";
import { AiModeMenu, type ReunionProviderAvailability } from "./AiModeMenu";
import { renderChatMarkdown } from "@/lib/markdown/chat-markdown";
import type { ApplyMode, ProviderId, TreeAiSettings } from "@/lib/records/ai-settings";

// The "Ask AI" side panel.
//
// Docked, not floating: it is a sibling of the person drawer and shares
// its width and border so the canvas reflows the same way whichever one
// is open. Both are never open at once — opening this closes that.
//
// Two things are load-bearing here and should survive any redesign:
//
//  1. A proposal is a card, not an action. The model's `propose_edit`
//     tool records an intention; nothing reaches the database until
//     someone presses Confirm, and the write then goes through the very
//     same route handler and server actions the drawer's Save button
//     uses — so RLS, the validation schemas, the compare-and-set, and
//     the change_log row that makes it revertable all still apply.
//
//  2. Answers are answers, not records. Nothing said here is stored;
//     the transcript lives in this component's state and is gone when
//     the panel closes. The tree is the archive, the chat is not.

interface Props {
  treeId: string;
  /** Whose page we're on — resolves "this person" in the question. */
  focusedPersonId: string | null;
  /** The payload's persons, for building a complete edit from a partial one. */
  persons: TreePerson[];
  canEdit: boolean;
  onClose: () => void;
  /** Optimistic local patch after a confirmed field update. */
  onPatchPerson: (updated: TreePerson) => void;
  /** Structural change (new person / new relation) — re-read the payload. */
  onTreeChanged: () => void;
  /** This session's working mode for record-plan review (clamped by treeAi.applyMode). */
  sessionMode: ApplyMode;
  onSessionModeChange: (mode: ApplyMode) => void;
  /** The tree's AI ceiling + enabled providers, from tree_ai_settings. */
  treeAi: TreeAiSettings;
  onTreeAiSaved: (next: TreeAiSettings) => void;
  isAdmin: boolean;
  configuredProviders: ProviderId[];
  /** Which paid Weerzien layers this deployment holds a key for. */
  reunionProviders: ReunionProviderAvailability;
  /** Opens the records overlay on the currently focused person. */
  onOpenRecords: () => void;
}

type Entry =
  | { kind: "user"; id: number; text: string }
  | {
      kind: "assistant";
      id: number;
      text: string;
      proposals: ProposalState[];
    }
  | { kind: "error"; id: number; text: string };

interface ProposalState {
  proposal: ProposedEdit;
  status: "pending" | "saving" | "applied" | "dismissed" | "failed";
  message?: string;
}

let nextId = 1;

function AiChatPanelImpl({
  treeId,
  focusedPersonId,
  persons,
  canEdit,
  onClose,
  onPatchPerson,
  onTreeChanged,
  sessionMode,
  onSessionModeChange,
  treeAi,
  onTreeAiSaved,
  isAdmin,
  configuredProviders,
  reunionProviders,
  onOpenRecords,
}: Props) {
  const t = useT();
  const { locale } = useLocale();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Follow the conversation down as it grows. `entries` changes on every
  // answer and on every proposal state change, which is exactly when the
  // bottom is what you want to be looking at.
  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [entries, busy]);

  const send = useCallback(async () => {
    const message = draft.trim();
    if (!message || busy) return;

    // History is text-only, and rebuilt from what is on screen — the
    // server re-derives anything it needs with its own tools rather than
    // trusting a client-supplied transcript of what it read last turn.
    const history: AiChatTurn[] = entries
      .filter(
        (e): e is Extract<Entry, { kind: "user" | "assistant" }> =>
          (e.kind === "user" || e.kind === "assistant") && e.text.length > 0
      )
      .map((e) => ({ role: e.kind === "user" ? "user" : "assistant", text: e.text }));

    setEntries((prev) => [...prev, { kind: "user", id: nextId++, text: message }]);
    setDraft("");
    setBusy(true);

    try {
      const res = await fetch(`/api/trees/${treeId}/ai/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          history,
          focusedPersonId,
          locale,
        }),
      });
      // fetch follows redirects, so an expired session bounced to /login
      // arrives as a 200 page of HTML. Only the route's own answer counts.
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        refusal?: boolean;
        text?: string;
        proposals?: ProposedEdit[];
      } | null;

      if (!body || body.ok !== true) {
        setEntries((prev) => [
          ...prev,
          { kind: "error", id: nextId++, text: errorText(t, body?.error, res.status) },
        ]);
        return;
      }
      if (body.refusal) {
        setEntries((prev) => [
          ...prev,
          { kind: "error", id: nextId++, text: t("aiRefusal") },
        ]);
        return;
      }
      setEntries((prev) => [
        ...prev,
        {
          kind: "assistant",
          id: nextId++,
          text: body.text ?? "",
          proposals: (body.proposals ?? []).map((proposal) => ({
            proposal,
            status: "pending" as const,
          })),
        },
      ]);
    } catch {
      setEntries((prev) => [
        ...prev,
        { kind: "error", id: nextId++, text: t("aiFailed") },
      ]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }, [draft, busy, entries, treeId, focusedPersonId, locale, t]);

  const setProposalStatus = useCallback(
    (entryId: number, index: number, next: Partial<ProposalState>) => {
      setEntries((prev) =>
        prev.map((e) =>
          e.kind === "assistant" && e.id === entryId
            ? {
                ...e,
                proposals: e.proposals.map((p, i) =>
                  i === index ? { ...p, ...next } : p
                ),
              }
            : e
        )
      );
    },
    []
  );

  const confirm = useCallback(
    async (entryId: number, index: number, proposal: ProposedEdit) => {
      setProposalStatus(entryId, index, { status: "saving", message: undefined });
      try {
        const failure = await applyProposal({
          treeId,
          proposal,
          persons,
          onPatchPerson,
          onTreeChanged,
        });
        if (failure) {
          setProposalStatus(entryId, index, { status: "failed", message: failure });
        } else {
          setProposalStatus(entryId, index, { status: "applied" });
        }
      } catch (err) {
        setProposalStatus(entryId, index, {
          status: "failed",
          message: err instanceof Error ? err.message : t("aiFailed"),
        });
      }
    },
    [treeId, persons, onPatchPerson, onTreeChanged, setProposalStatus, t]
  );

  return (
    // Below md: full-screen (h-dvh, not a partial sheet) — the input is
    // bottom-anchored, and full height is what lets iOS Safari's
    // scroll-into-view put it above the keyboard instead of half under
    // it. At md+: the classic 360px sidebar.
    <aside className="fixed inset-0 z-40 flex h-dvh w-full flex-col bg-white pb-safe pt-safe md:static md:inset-auto md:z-auto md:h-full md:w-[360px] md:shrink-0 md:border-l md:border-neutral-200 md:pb-0 md:pt-0">
      <header className="flex shrink-0 items-center gap-2 border-b border-neutral-200 px-4 py-2.5">
        <h2 className="text-sm font-semibold text-neutral-900">
          {t("aiPanelTitle")}
        </h2>
        <button
          type="button"
          onClick={onOpenRecords}
          className="ml-auto rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-700 transition-colors hover:border-neutral-400 hover:bg-neutral-50"
        >
          {t("aiOpenRecords")}
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("aiClose")}
          className="rounded-md px-2 py-1 text-sm text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
        >
          ✕
        </button>
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {entries.length === 0 ? (
          <div className="text-[13px] leading-relaxed text-neutral-500">
            <p className="mb-3">{t("aiIntro")}</p>
            <ul className="space-y-1.5">
              {[t("aiExampleOne"), t("aiExampleTwo"), t("aiExampleThree")].map(
                (example) => (
                  <li key={example}>
                    <button
                      type="button"
                      onClick={() => {
                        setDraft(example);
                        inputRef.current?.focus();
                      }}
                      className="w-full rounded-md border border-neutral-200 px-2.5 py-1.5 text-left text-[13px] text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-50"
                    >
                      {example}
                    </button>
                  </li>
                )
              )}
            </ul>
            {!canEdit ? (
              <p className="mt-4 text-xs text-neutral-400">
                {t("aiViewerNotice")}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-3">
          {entries.map((entry) => {
            if (entry.kind === "user") {
              return (
                <div key={entry.id} className="flex justify-end">
                  <p className="max-w-[92%] whitespace-pre-wrap rounded-lg rounded-br-sm bg-neutral-900 px-3 py-2 text-[13px] leading-relaxed text-white">
                    {entry.text}
                  </p>
                </div>
              );
            }
            if (entry.kind === "error") {
              return (
                <p
                  key={entry.id}
                  role="status"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] leading-relaxed text-red-800"
                >
                  {entry.text}
                </p>
              );
            }
            return (
              <div key={entry.id} className="space-y-2">
                {entry.text ? (
                  // Rendered, not printed raw: model answers legitimately
                  // come back with bold and bullets (much more so from
                  // the OpenAI fallback than from Claude), and showing
                  // the asterisks is worse than showing the structure.
                  <div className="space-y-2 text-[13px] leading-relaxed text-neutral-800">
                    {renderChatMarkdown(entry.text)}
                  </div>
                ) : null}
                {entry.proposals.map((state, i) => (
                  <ProposalCard
                    key={i}
                    state={state}
                    onConfirm={() => confirm(entry.id, i, state.proposal)}
                    onDismiss={() =>
                      setProposalStatus(entry.id, i, { status: "dismissed" })
                    }
                  />
                ))}
              </div>
            );
          })}
          {busy ? (
            <p className="text-[13px] italic text-neutral-400">
              {t("aiThinking")}
            </p>
          ) : null}
        </div>
      </div>

      <div className="shrink-0 border-t border-neutral-200 px-3 py-2.5">
        <textarea
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter breaks the line. A chat box that
            // needs a mouse to send is a chat box nobody uses twice.
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          rows={2}
          maxLength={4000}
          placeholder={t("aiInputPlaceholder")}
          aria-label={t("aiInputPlaceholder")}
          className="w-full resize-none rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-[13px] outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
        />
        <div className="mt-1.5 flex items-center gap-2">
          <AiModeMenu
            treeId={treeId}
            sessionMode={sessionMode}
            onSessionModeChange={onSessionModeChange}
            treeAi={treeAi}
            onTreeAiSaved={onTreeAiSaved}
            isAdmin={isAdmin}
            configuredProviders={configuredProviders}
            reunionProviders={reunionProviders}
          />
          <p className="min-w-0 flex-1 text-[11px] leading-snug text-neutral-400">
            {t("aiDisclaimer")}
          </p>
          <button
            type="button"
            onClick={() => void send()}
            disabled={busy || draft.trim().length === 0}
            className="shrink-0 rounded-md bg-neutral-900 px-3 py-1.5 text-[13px] font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? t("aiThinkingShort") : t("aiSend")}
          </button>
        </div>
      </div>
    </aside>
  );
}

// Memoized at the source module for the same reason as PersonDrawer:
// FamilyTreeViewerV6 renders this through a `next/dynamic` wrapper, so a
// memo at the call site would never bail. The panel holds a live chat
// transcript and re-mounting/re-rendering it on every canvas pan frame is
// pure waste.
export const AiChatPanel = memo(AiChatPanelImpl);

function ProposalCard({
  state,
  onConfirm,
  onDismiss,
}: {
  state: ProposalState;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const t = useT();
  const { proposal, status, message } = state;

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
        {t("aiProposalTitle")}
      </p>
      <p className="mt-1 text-[13px] leading-relaxed text-neutral-800">
        {proposal.summary}
      </p>

      {status === "pending" || status === "saving" ? (
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={onConfirm}
            disabled={status === "saving"}
            className="rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {status === "saving" ? t("saving") : t("aiConfirm")}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            disabled={status === "saving"}
            className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-50"
          >
            {t("aiDismiss")}
          </button>
        </div>
      ) : null}

      {status === "applied" ? (
        <p className="mt-2 text-xs text-emerald-800">{t("aiApplied")}</p>
      ) : null}
      {status === "dismissed" ? (
        <p className="mt-2 text-xs text-neutral-500">{t("aiDismissed")}</p>
      ) : null}
      {status === "failed" ? (
        <p className="mt-2 text-xs text-red-700">{message || t("aiFailed")}</p>
      ) : null}
    </div>
  );
}

// ── Applying a confirmed proposal ────────────────────────────────────
//
// Every branch goes through a surface that already exists and is already
// covered by RLS, validation and the change log. Nothing here writes to
// Supabase directly, and nothing here is a second implementation of a
// rule the drawer also has.
//
// @returns an error message, or null on success.

async function applyProposal(args: {
  treeId: string;
  proposal: ProposedEdit;
  persons: TreePerson[];
  onPatchPerson: (updated: TreePerson) => void;
  onTreeChanged: () => void;
}): Promise<string | null> {
  const { treeId, proposal, persons, onPatchPerson, onTreeChanged } = args;

  switch (proposal.kind) {
    case "update_person_fields": {
      const person = persons.find((p) => p.id === proposal.personId);
      if (!person) return "That person is no longer in this tree.";

      // The update is a whole-row write, so the fields the model did not
      // mention have to be filled from what is currently stored — notes
      // and the raw date encodings are omitted from the slim payload and
      // come from the same lazy endpoint the drawer uses. Reading them
      // instead of sending "" is the difference between an edit and a
      // silent erasure.
      const res = await fetch(`/api/persons/${person.id}`, { cache: "no-store" });
      if (!res.ok) return "Couldn't read the current values. Nothing was changed.";
      const details = (await res.json().catch(() => null)) as {
        notes?: string | null;
        birthDateRaw?: string | null;
        deathDateRaw?: string | null;
      } | null;
      if (!details) return "Couldn't read the current values. Nothing was changed.";

      const current: PersonEdits = {
        name: person.name ?? "",
        firstName: person.firstName ?? "",
        middleName: person.middleName ?? "",
        surname: person.surname ?? "",
        nickname: person.nickname ?? "",
        gender: person.gender,
        birthDateRaw: details.birthDateRaw ?? "",
        deathDateRaw: details.deathDateRaw ?? "",
        birthPlace: person.birthPlace ?? "",
        deathPlace: person.deathPlace ?? "",
        alive: person.alive,
        notes: details.notes ?? "",
        isPlaceholder: person.isPlaceholder,
      };
      const edits = mergeFields(current, proposal.fields);

      const saveRes = await fetch(`/api/persons/${person.id}/update`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          treeId,
          expectedUpdatedAt: person.updatedAt,
          edits,
        }),
      });
      const result = (await saveRes.json().catch(() => null)) as
        | UpdatePersonResult
        | null;
      if (!result || typeof result !== "object" || !("ok" in result)) {
        return "The save didn't go through. Nothing was changed.";
      }
      if (!result.ok) return result.message;

      onPatchPerson({
        ...person,
        name: edits.name,
        firstName: edits.firstName,
        middleName: edits.middleName,
        surname: edits.surname,
        nickname: edits.nickname,
        gender: edits.gender,
        birthRaw: edits.birthDateRaw || null,
        birthPlace: edits.birthPlace || null,
        deathRaw: edits.deathDateRaw || null,
        deathPlace: edits.deathPlace || null,
        // A death date always means deceased — the server forces this
        // and the local copy has to agree or the card contradicts itself.
        alive: edits.deathDateRaw.trim() ? false : edits.alive,
        notes: edits.notes,
        updatedAt: result.updatedAt || person.updatedAt,
      });
      // The decoded birth/death strings are computed server-side, so the
      // canvas card only settles after a re-read.
      onTreeChanged();
      return null;
    }

    case "add_person": {
      const result = await createPersonAndLink(
        treeId,
        proposal.anchorPersonId,
        proposal.role,
        { name: proposal.name, gender: proposal.gender }
      );
      if (!result.ok) return result.message;
      onTreeChanged();
      return null;
    }

    case "add_relation": {
      // A proposal persisted before 0069 can still carry the retired
      // "lives_with" kind — coerce it rather than let the action reject it.
      const relationKind =
        proposal.relationKind === "lives_with" ? "partner" : proposal.relationKind;
      const result = await addRelation(
        treeId,
        proposal.person1Id,
        proposal.person2Id,
        relationKind
      );
      if (!result.ok) return result.message;
      onTreeChanged();
      return null;
    }

    case "add_life_event": {
      const edits: LifeEventEdits = {
        kind: proposal.eventKind,
        eventDateRaw: proposal.eventDateRaw,
        eventDateEndRaw: "",
        placeText: proposal.placeText,
        profession: proposal.profession,
        residence: proposal.residence,
        area: "",
        houseNumber: "",
        specification: "",
        ageAtEvent: null,
        isPrimary: false,
        info: proposal.info,
      };
      const result = await createLifeEvent(treeId, proposal.personId, edits);
      if (!result.ok) return result.message;
      // Life events don't move a card on the canvas, but the drawer
      // re-reads them on open, so nothing to invalidate here.
      return null;
    }
  }
}

/** Overlay only the keys the model actually asked to change. */
function mergeFields(
  current: PersonEdits,
  fields: ProposedPersonFields
): PersonEdits {
  const next: PersonEdits = { ...current };
  for (const key of [
    "name",
    "firstName",
    "middleName",
    "surname",
    "nickname",
    "birthDateRaw",
    "deathDateRaw",
    "birthPlace",
    "deathPlace",
    "notes",
  ] as const) {
    const value = fields[key];
    if (typeof value === "string") next[key] = value;
  }
  if (fields.gender) next.gender = fields.gender;
  if (fields.alive !== undefined) next.alive = fields.alive;
  return next;
}

/**
 * The route answers with a short machine code rather than prose so the
 * wording stays here, in the language the reader chose. Anything
 * unrecognised falls through to the generic failure — a new server-side
 * code should never surface as a blank bubble.
 */
function errorText(
  t: TranslationFn,
  error: string | undefined,
  status: number
): string {
  if (error === "rate_limited") return t("aiRateLimited");
  if (error === "daily_limit") return t("aiDailyLimit");
  if (error === "not_configured") return t("aiNotConfigured");
  if (error === "forbidden" || status === 403) return t("aiForbidden");
  if (error === "unauthorized" || status === 401) return t("aiSignedOut");
  return t("aiFailed");
}
