"use client";
import { polishUi } from "@/lib/i18n/inline";
import {
  ResearchRunSettings,
  ResearchCostStatus,
  type ResearchJobCost,
} from "./ResearchRunSettings";
import type { ResearchScope } from "@/lib/records/research/scope";
import { researchJobFailure } from "@/lib/records/research/job-failure";
import {
  navigateResearchView,
  type ResearchSection,
} from "@/lib/records/research/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/context";
import {
  claimLabel,
  mentionLabel,
  compareEvidenceDates,
} from "@/lib/records/research/presentation";
import { personRoleLabel } from "@/lib/records/labels";
import { researchCopy } from "@/lib/records/research/copy";
import {
  SearchQuery,
  type Investigation,
  type Evidence,
} from "@/lib/records/research/contracts";
import type { ResearchBootstrap } from "@/lib/records/research/index";
import type { ReviewPlan } from "@/lib/records/plan";
import type { ApplySelections, ApplySummary } from "@/lib/records/apply";
import { researchHtml, researchPacket } from "@/lib/records/research/export";
import { COLLECTIONS } from "@/lib/records/research/catalog";
import { CollectionBrowser } from "./CollectionBrowser";
import { RecordReviewPanel } from "./RecordReviewPanel";
import { RecordScanUploader } from "./RecordScanUploader";
import { BranchDiscovery } from "./BranchDiscovery";
import { ReviewDialog } from "./ReviewDialog";
import {
  researchField as field,
  researchButton as button,
  researchPrimary as primary,
} from "./research-styles";

type Draft = {
  id: string;
  evidence_id: string;
  hint_id?: string | null;
  plan: ReviewPlan;
  status: string;
  selections: ApplySelections | null;
  version: number;
};
type Detail = {
  v2?: boolean;
  scope?: ResearchScope | null;
  investigation: Investigation;
  evidence: Evidence[];
  drafts: Draft[];
  jobs: Array<
    ResearchJobCost & {
      id: string;
      status: string;
      error: string | null;
      searches: number;
      hydrations: number;
      models: number;
      reserved_cents: number;
    }
  >;
  steps: Array<{ id: string; kind: string; data: unknown; created_at: string }>;
  watch: { enabled: boolean } | null;
  checks: Array<{ kind: string; detail: string }>;
};
export function ResearchWorkspace({
  treeId,
  section,
  focus,
  onReady,
  incoming,
  onApplied,
  initialResearch,
}: {
  treeId: string;
  section?: ResearchSection;
  focus: { id: string; name: string; deceased: boolean } | null;
  onReady?: (ready: boolean) => void;
  onApplied?: (summary: ApplySummary) => void;
  initialResearch?: ResearchBootstrap;
  incoming?: { requestId: string; plan: ReviewPlan; hintId?: string } | null;
}) {
  const { locale } = useLocale(),
    t = researchCopy[locale === "pl" ? "pl" : locale === "nl" ? "nl" : "en"];
  const translate = useT();
  const endpoint = `/api/trees/${treeId}/records/research`;
  const [enabled, setEnabled] = useState(initialResearch?.enabled ?? false),
    [queue, setQueue] = useState(initialResearch?.queueConfigured ?? false),
    [list, setList] = useState<
      Array<Pick<Investigation, "id" | "title" | "status">>
    >(initialResearch?.investigations ?? []);
  const [active, setActive] = useState<string | null>(null),
    [detail, setDetail] = useState<Detail | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(initialResearch?.error ? t.error : "");
  const [goal, setGoal] = useState(""),
    [person, setPerson] = useState(focus?.deceased ? focus.id : ""),
    [personName, setPersonName] = useState(focus?.deceased ? focus.name : ""),
    [personTerm, setPersonTerm] = useState(""),
    [people, setPeople] = useState<
      Array<{ id: string; name: string; birth: string | null }>
    >(initialResearch?.persons ?? []);
  const [manualOpen, setManualOpen] = useState(false);
  const collectionReturn = useRef<ResearchSection>("search");
  const [localTab, updateTab] = useState<ResearchSection>(section ?? "search"),
    [query, setQuery] = useState(() =>
      SearchQuery.parse({ text: focus?.deceased ? focus.name : "*" }),
    ),
    [text, setText] = useState(focus?.deceased ? focus.name : ""),
    [note, setNote] = useState(""),
    [message, setMessage] = useState(""),
    [selected, setSelected] = useState<string | null>(null),
    [review, setReview] = useState<Draft | null>(null);
  const tab = section ?? localTab;
  function setTab(next: ResearchSection) {
    updateTab(next);
    if (section) navigateResearchView(next);
  }
  const noteContext = detail?.investigation.id ?? "";
  const [previousNoteContext, setPreviousNoteContext] = useState(noteContext);
  if (previousNoteContext !== noteContext) {
    setPreviousNoteContext(noteContext);
    if (noteContext) setNote(detail?.investigation.state.notes ?? "");
  }
  const activeRef = useRef(active);
  const detailRef = useRef(detail);
  const lock = useRef(false);
  const imported = useRef<string | null>(null);
  const draftVersions = useRef(new Map<string, number>());
  const draftSaves = useRef(Promise.resolve());
  const draftBlocked = useRef(new Set<string>());
  const draftGeneration = useRef(new Map<string, number>());
  const [draftRetry, setDraftRetry] = useState<{
    id: string;
    version: number;
  } | null>(null);
  const loadList = useCallback(async () => {
    const res = await fetch(endpoint, { cache: "no-store" });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    setEnabled(body.enabled === true);
    onReady?.(body.enabled === true);
    setQueue(body.queueConfigured === true);
    setList(body.investigations ?? []);
    if (initialResearch?.error) setError("");
  }, [endpoint, onReady, initialResearch?.error]);
  const load = useCallback(
    async (id: string) => {
      const res = await fetch(`${endpoint}?id=${encodeURIComponent(id)}`, {
        cache: "no-store",
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      if (activeRef.current === id) {
        detailRef.current = body;
        setDetail(body);
      }
      return body as Detail;
    },
    [endpoint],
  );
  async function refreshDraftConflict(
    id: string,
    investigationId: string,
    plan: ReviewPlan,
  ) {
    draftBlocked.current.add(id);
    draftGeneration.current.set(id, (draftGeneration.current.get(id) ?? 0) + 1);
    setDraftRetry(null);
    setError(t.conflict);
    const latest = await load(investigationId);
    const draft = latest.drafts.find((d) => d.id === id);
    if (
      draft &&
      ["review", "deferred"].includes(draft.status) &&
      JSON.stringify(draft.plan) === JSON.stringify(plan)
    ) {
      setDraftRetry({ id, version: draft.version });
    }
  }
  useEffect(() => {
    // The page already supplied this data. Embedded entry points still load it here.
    if (initialResearch && !initialResearch.error) return;
    let live = true;
    const timer = setTimeout(() => {
      void loadList().catch(() => {
        if (live) setError(t.error);
      });
    }, 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [loadList, t.error, initialResearch]);
  useEffect(() => {
    if (!active) return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    let interval = 2000;
    async function poll() {
      if (stopped) return;
      if (document.hidden) {
        timer = setTimeout(poll, 8000);
        return;
      }
      try {
        await load(active!);
        interval = Math.min(12000, interval * 1.3);
      } catch {
        if (!stopped) setError(t.error);
        interval = 12000;
      }
      if (!stopped) timer = setTimeout(poll, interval);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, load, t.error]);
  useEffect(() => {
    if (
      !enabled ||
      (personTerm === "" && initialResearch && !initialResearch.error)
    )
      return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`${endpoint}?people=${encodeURIComponent(personTerm)}`, {
        signal: controller.signal,
      })
        .then((r) => r.json())
        .then((b) => setPeople(b.persons ?? []))
        .catch(() => {});
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled, personTerm, endpoint, initialResearch]);
  async function command(action: string, extra: Record<string, unknown> = {}) {
    if (lock.current) return null;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const current = detailRef.current?.investigation;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          id: current?.id,
          revision: current?.revision,
          ...extra,
        }),
      });
      const body = await res.json();
      if (res.status === 409) {
        // Refresh the revision, preserving local input. Only the user may retry
        // the command; replaying its stale payload can overwrite newer work.
        setError(t.conflict);
        if (current) await load(current.id).catch(() => undefined);
        return null;
      }
      if (!res.ok) throw new Error(body.error);
      if (body.investigation) {
        const id = body.investigation.id;
        activeRef.current = id;
        setActive(id);
        await load(id);
      } else if (current) await load(current.id);
      await loadList();
      return body;
    } catch (e) {
      setError(
        e instanceof Error && e.message.includes("stale")
          ? t.conflict
          : e instanceof Error && /budget|coverage|geography/.test(e.message)
            ? researchJobFailure(e.message, locale)
            : t.error,
      );
      return null;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    if (
      !incoming ||
      !enabled ||
      busy ||
      imported.current === incoming.requestId
    )
      return;
    const timer = setTimeout(() => {
      if (imported.current === incoming.requestId) return;
      imported.current = incoming.requestId;
      void (async () => {
        const created = await command("create", {
          requestId: incoming.requestId,
          text: incoming.plan.source.title || t.question,
          personId: focus?.deceased ? focus.id : null,
          hintId: incoming.hintId,
        });
        if (created) {
          const saved = await command("import", {
            plan: incoming.plan,
            hintId: incoming.hintId,
          });
          if (saved) setTab("branch");
        }
      })();
    }, 0);
    return () => clearTimeout(timer);
    // An incoming record is a one-shot navigation request, not a render-derived state update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming, enabled, busy]);

  function showCollections() {
    collectionReturn.current = tab === "catalog" ? "search" : tab;
    setTab("catalog");
  }
  function home() {
    setActive(null);
    activeRef.current = null;
    setDetail(null);
    detailRef.current = null;
    setTab("search");
    setGoal("");
    setError("");
  }
  function open(id: string) {
    if (!section) setTab("search");
    setManualOpen(false);
    activeRef.current = id;
    setActive(id);
    setDetail(null);
    detailRef.current = null;
    setSelected(null);
    setNote("");
    setError("");
  }
  async function search(start = 0) {
    const parsed = SearchQuery.safeParse({ ...query, text, start });
    if (!parsed.success) {
      setError(t.error);
      return;
    }
    await command("search", { query: parsed.data });
  }
  function download(format: "json" | "html") {
    if (!detail) return;
    const data =
      format === "json"
        ? JSON.stringify(
            researchPacket(detail.investigation, detail.evidence),
            null,
            2,
          )
        : researchHtml(detail.investigation, detail.evidence);
    const url = URL.createObjectURL(
      new Blob([data], {
        type:
          format === "json" ? "application/json" : "text/html;charset=utf-8",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `research-${detail.investigation.id}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const current = detail?.investigation,
    source =
      detail?.evidence.find((e) => e.id === selected) ??
      detail?.evidence.at(-1);
  const running =
    detail?.jobs.some((j) => ["queued", "running"].includes(j.status)) ?? false;
  const last = current?.state.searches.at(-1);
  if (!enabled)
    return error ? (
      <p role="status" className="mb-4 text-sm text-neutral-600">
        {error}
      </p>
    ) : null;
  return (
    <section
      aria-label={t.title}
      className="mb-6 overflow-hidden rounded-xl border border-stone-200 bg-[#fbfbfa] shadow-[0_12px_32px_-28px_rgba(28,25,23,0.45)]"
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-200 bg-white/70 px-5 py-5 sm:px-7">
        <div>
          <h3 className="text-lg font-semibold tracking-tight text-neutral-900">
            {section ? t[tab] : t.title}
          </h3>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-neutral-500">
            {section ? t.sectionDescriptions[tab] : t.description}
          </p>
        </div>
        {tab !== "catalog" && !active && (
          <button className={button} onClick={showCollections}>
            {t.catalog}
          </button>
        )}
      </header>
      <div className="mx-auto max-w-4xl p-5 sm:p-7">
        {(active || tab === "catalog") && (
          <button
            className="mb-5 inline-flex min-h-10 items-center gap-2 rounded-md text-sm text-neutral-600 hover:text-neutral-950 focus-visible:outline-2 focus-visible:outline-neutral-400"
            onClick={() =>
              tab === "catalog" ? setTab(collectionReturn.current) : home()
            }
          >
            <span aria-hidden="true">←</span>{" "}
            {tab === "catalog" ? t.backToResearch : t.backToStart}
          </button>
        )}
        {error && (
          <p
            role="alert"
            className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          >
            {error}
          </p>
        )}
        <div
          hidden={
            section ? tab !== "branch" : tab !== "search" && tab !== "branch"
          }
        >
          <BranchDiscovery
            treeId={treeId}
            investigationId={active}
            running={running}
          />
        </div>
        {!active && tab !== "search" && tab !== "catalog" && (
          <div className="mx-auto max-w-2xl space-y-5">
            <p className="text-sm text-neutral-600">
              {list.length ? t.chooseInvestigation : t.noInvestigations}
            </p>
            {list.length > 0 && (
              <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200">
                {list.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => open(item.id)}
                      className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-neutral-400"
                    >
                      <span className="font-medium">{item.title}</span>
                      <span aria-hidden="true">→</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className={button} onClick={home}>
              {t.start}
            </button>
          </div>
        )}
        {!active && tab === "search" ? (
          <div className="mx-auto max-w-2xl">
            <form
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault();
                const name = personName;
                void command("create", {
                  text:
                    goal.trim() ||
                    (name ? `${t.findFor} ${name}` : t.manualSearch),
                  personId: person || null,
                  requestId: crypto.randomUUID(),
                });
              }}
            >
              <div>
                <h4 className="mb-2 text-sm font-medium">{t.person}</h4>
                {person && (
                  <p className="mb-2 text-lg font-semibold">{personName}</p>
                )}
                <details open={!person}>
                  <summary className="cursor-pointer text-sm text-neutral-600 underline underline-offset-2">
                    {person ? t.changePerson : t.choose}
                  </summary>
                  <div className="mt-3 space-y-2">
                    <input
                      aria-label={t.choose}
                      placeholder={t.choose}
                      value={personTerm}
                      onChange={(e) => {
                        setPersonTerm(e.target.value);
                        if (
                          !e.target.value &&
                          initialResearch &&
                          !initialResearch.error
                        )
                          setPeople(initialResearch.persons);
                      }}
                      className={field}
                    />
                    <select
                      aria-label={t.person}
                      value={person}
                      onChange={(e) => {
                        const id = e.target.value;
                        const name =
                          people.find((p) => p.id === id)?.name ??
                          (focus?.id === id ? focus.name : "");
                        setPerson(id);
                        setPersonName(name);
                        setText(name);
                        setQuery({ ...query, text: name || "*" });
                      }}
                      className={field}
                    >
                      <option value="">{t.manual}</option>
                      {person && !people.some((p) => p.id === person) && (
                        <option value={person}>{personName}</option>
                      )}
                      {focus?.deceased &&
                        focus.id !== person &&
                        !people.some((p) => p.id === focus.id) && (
                          <option value={focus.id}>{focus.name}</option>
                        )}
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} {p.birth ?? ""}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-neutral-500">{t.deceasedOnly}</p>
                  </div>
                </details>
              </div>
              {query.archive && (
                <p role="status" className="text-sm text-neutral-600">
                  {t.collectionSelected}: {query.archive} /{" "}
                  {query.archiveNumber} / {query.inventory}
                </p>
              )}
              <label className="block text-sm font-medium">
                {t.question}
                <input
                  maxLength={300}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder={t.placeholder}
                  className={`${field} mt-2`}
                />
              </label>
              <button className={primary} disabled={busy}>
                {busy ? t.busy : t.continue}
              </button>
            </form>
            {list.length > 0 && (
              <details className="mt-8 border-t border-neutral-200 pt-4">
                <summary className="cursor-pointer text-sm font-medium text-neutral-700">
                  {t.resume} ({list.length})
                </summary>
                <ul className="mt-3 max-h-72 divide-y divide-neutral-100 overflow-y-auto">
                  {list.map((i) => (
                    <li key={i.id}>
                      <button
                        onClick={() => open(i.id)}
                        className="flex min-h-12 w-full items-center justify-between gap-3 rounded-md px-2 py-3 text-left text-sm hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-neutral-400"
                      >
                        <span
                          className="line-clamp-2 font-medium"
                          title={i.title}
                        >
                          {i.title}
                        </span>
                        <span className="shrink-0 text-xs text-neutral-500">
                          {["queued", "running"].includes(i.status)
                            ? t.busy
                            : i.status === "complete"
                              ? t.ready
                              : t.saved}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ) : null}
        {active && !detail ? <p role="status">{t.loading}</p> : null}
        {current && (
          <>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold tracking-tight text-neutral-900">
                  {current.title}
                </h3>
                <p className="mt-1 text-xs text-neutral-500">
                  {t.updated}:{" "}
                  {new Date(current.updated_at).toLocaleString(locale)}
                </p>
              </div>
            </div>
            {tab !== "catalog" && (
              <>
                {!section && (
                  <nav
                    aria-label={t.title}
                    className="mb-4 grid grid-cols-3 gap-1 border-b border-neutral-200 pb-2"
                  >
                    {(["search", "evidence", "branch"] as const).map((key) => (
                      <button
                        key={key}
                        aria-current={tab === key ? "page" : undefined}
                        onClick={() => setTab(key)}
                        className={`min-h-10 rounded-md px-2 py-2 text-xs sm:text-sm focus-visible:outline-2 focus-visible:outline-neutral-400 ${tab === key ? "bg-neutral-100 font-medium text-neutral-900" : "text-neutral-500 hover:bg-neutral-100"}`}
                      >
                        {key === "search"
                          ? t.researchTab
                          : key === "evidence"
                            ? t.sourcesTab
                            : t.reviewTab}
                        {key === "evidence" && detail?.evidence.length
                          ? ` (${detail.evidence.length})`
                          : key === "branch" && detail?.drafts.length
                            ? ` (${detail.drafts.length})`
                            : ""}
                      </button>
                    ))}
                  </nav>
                )}
                <details className="mb-5">
                  <summary className="cursor-pointer text-sm text-neutral-600">
                    {t.tools}
                  </summary>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(["timeline", "notes", "history"] as const).map((key) => (
                      <button
                        key={key}
                        className={button}
                        aria-current={tab === key ? "page" : undefined}
                        onClick={() => {
                          setTab(key);
                        }}
                      >
                        {t[key]}
                      </button>
                    ))}
                    <button className={button} onClick={showCollections}>
                      {t.catalog}
                    </button>
                    <button className={button} onClick={() => download("html")}>
                      {t.export} HTML
                    </button>
                    <button className={button} onClick={() => download("json")}>
                      {t.export} JSON
                    </button>
                  </div>
                </details>
              </>
            )}
          </>
        )}
        {tab === "catalog" && (
          <div>
            {!section && (
              <h3 className="mb-2 text-lg font-semibold">{t.catalog}</h3>
            )}
            <p className="mb-5 text-sm text-neutral-500">{t.collectionHelp}</p>
            <CollectionBrowser
              treeId={treeId}
              onChoose={(archive, archiveNumber, inventory) => {
                setQuery({
                  ...query,
                  mode: "fulltext",
                  archive,
                  archiveNumber,
                  inventory,
                });
                setManualOpen(true);
                setTab("search");
              }}
            />
            <details className="mt-5">
              <summary className="cursor-pointer text-sm font-medium text-neutral-700">
                {t.directory}
              </summary>
              <div className="grid gap-3 sm:grid-cols-2">
                {COLLECTIONS.map((c) => (
                  <article
                    key={c.id}
                    className="rounded-md border border-neutral-200 bg-white p-4"
                  >
                    <h3 className="font-semibold">{c.name}</h3>
                    <p className="mt-1 text-xs text-neutral-500">{c.region}</p>
                    <p className="mt-3 text-sm">{c.coverage}</p>
                    <details className="mt-3">
                      <summary className="cursor-pointer text-xs text-neutral-600">
                        {t.collectionDetails}
                      </summary>
                      <p className="mt-2 text-xs text-neutral-500">
                        {c.rights}
                      </p>
                      <p className="mt-3 text-xs font-medium text-neutral-600">
                        {c.access === "available"
                          ? c.capabilities.join(" · ")
                          : t.inaccessible}
                      </p>
                    </details>
                    <a
                      className="mt-2 block text-sm underline"
                      href={c.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t.original}
                    </a>
                  </article>
                ))}
              </div>
            </details>
          </div>
        )}
        {current && detail && (
          <>
            {tab === "search" && (
              <div className="space-y-5">
                <aside className="rounded-md border border-neutral-200 bg-neutral-50 p-4 sm:p-5">
                  <h4 className="font-semibold text-neutral-900">
                    {t.research}
                  </h4>
                  <p className="mt-1 text-sm text-neutral-500">
                    {t.researchHelp}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {running ? (
                      <button
                        className={button}
                        disabled={busy}
                        onClick={() => void command("cancel")}
                      >
                        {t.cancel}
                      </button>
                    ) : detail.v2 ? null : (
                      <>
                        <button
                          className={primary}
                          disabled={
                            busy || running || !queue || !current.person_id
                          }
                          onClick={() =>
                            void command("run", {
                              tier: "standard",
                              requestId: crypto.randomUUID(),
                            })
                          }
                        >
                          {t.run}
                        </button>
                      </>
                    )}
                  </div>
                  {detail.v2 && detail.scope && !running && (
                    <ResearchRunSettings
                      key={current.id}
                      scope={detail.scope}
                      locale={locale}
                      busy={busy || !queue || !current.person_id}
                      continuing={!!detail.jobs.length}
                      onRun={(tier, budgetCents, geographicOverride) =>
                        void command("run", {
                          tier,
                          budgetCents,
                          geographicOverride,
                          previousJobId: detail.jobs[0]?.id,
                          requestId: crypto.randomUUID(),
                        })
                      }
                    />
                  )}
                  {!detail.v2 && (
                    <p className="mt-3 text-xs text-neutral-600">
                      {!queue ? t.queue : t.standardBudget}
                    </p>
                  )}
                  {detail.jobs[0] && (
                    <ResearchCostStatus
                      job={detail.jobs[0]}
                      locale={locale}
                      lastStep={detail.steps[0]?.kind}
                    />
                  )}
                  {detail.jobs[0]?.error && !running && (
                    <p
                      role="alert"
                      className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"
                    >
                      {researchJobFailure(detail.jobs[0].error, locale)}
                    </p>
                  )}
                  {current.state.messages
                    .filter((m) => m.role !== "user")
                    .at(-1) && (
                    <p
                      className="mt-4 whitespace-pre-wrap text-sm leading-relaxed"
                      aria-live="polite"
                    >
                      {
                        current.state.messages
                          .filter((m) => m.role !== "user")
                          .at(-1)?.text
                      }
                    </p>
                  )}
                  <details className="mt-4">
                    <summary className="cursor-pointer text-sm text-neutral-600">
                      {t.researchOptions}
                    </summary>
                    <div className="mt-3 space-y-3">
                      {!detail.v2 && (
                        <button
                          className={button}
                          disabled={
                            busy || running || !queue || !current.person_id
                          }
                          onClick={() =>
                            void command("run", {
                              tier: "deep",
                              requestId: crypto.randomUUID(),
                            })
                          }
                        >
                          {t.deep}
                        </button>
                      )}
                      <label className="mt-4 flex gap-2 text-xs">
                        <input
                          type="checkbox"
                          className="accent-neutral-900"
                          checked={detail.watch?.enabled ?? false}
                          disabled={
                            busy || running || !queue || !current.person_id
                          }
                          onChange={(e) =>
                            void command("watch", { enabled: e.target.checked })
                          }
                        />
                        {t.watch}
                      </label>
                      <p className="text-xs text-neutral-500">{t.budget}</p>
                    </div>
                  </details>
                  <details className="mt-4">
                    <summary className="cursor-pointer text-sm text-neutral-600">
                      {t.instructions}
                    </summary>
                    <div
                      className="mt-3 max-h-80 space-y-3 overflow-y-auto"
                      aria-live="polite"
                    >
                      {current.state.messages.slice(-8).map((m, index) => (
                        <p
                          key={index}
                          className={`rounded-md p-3 text-sm leading-relaxed ${m.role === "user" ? "bg-white" : "text-neutral-900"}`}
                        >
                          {m.text}
                        </p>
                      ))}
                    </div>
                    <textarea
                      aria-label={t.additionalInstructions}
                      placeholder={t.instructionPlaceholder}
                      className={`${field} mt-3`}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      maxLength={3000}
                    />
                    <button
                      className={`${button} mt-2`}
                      disabled={busy || running || !message.trim()}
                      onClick={() =>
                        void command("message", { text: message }).then((b) => {
                          if (b) setMessage("");
                        })
                      }
                    >
                      {t.send}
                    </button>
                  </details>
                </aside>
                <div>
                  <details
                    open={manualOpen}
                    onToggle={(event) =>
                      setManualOpen(event.currentTarget.open)
                    }
                    className="mb-4 rounded-md border border-neutral-200 p-4"
                  >
                    <summary className="cursor-pointer text-sm font-medium">
                      {t.manualSearch}
                    </summary>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void search();
                      }}
                      className="mt-4 space-y-3"
                    >
                      <label className="block text-sm font-medium">
                        {t.text}
                        <input
                          required
                          value={text}
                          onChange={(e) => setText(e.target.value)}
                          className={`${field} mt-1`}
                        />
                      </label>
                      <div className="flex gap-2">
                        <select
                          aria-label={t.type}
                          value={query.mode}
                          onChange={(e) =>
                            setQuery({
                              ...query,
                              mode: e.target.value as SearchQuery["mode"],
                            })
                          }
                          className={field}
                        >
                          <option value="records">{t.keywords}</option>
                          <option value="fulltext">{t.fulltext}</option>
                          <option value="trees">{t.trees}</option>
                        </select>
                        <button disabled={busy || running} className={primary}>
                          {t.search}
                        </button>
                      </div>
                      <details>
                        <summary className="cursor-pointer text-sm text-neutral-900">
                          {t.advanced}
                        </summary>
                        <div className="mt-3 grid grid-cols-2 gap-3">
                          {(
                            [
                              "place",
                              "birthPlace",
                              "archive",
                              "sourceType",
                              "role",
                              "country",
                              "archiveNumber",
                              "inventory",
                            ] as const
                          ).map((k) => (
                            <label key={k} className="text-xs">
                              {k === "sourceType" ? t.type : t[k]}
                              <input
                                value={query[k]}
                                onChange={(e) =>
                                  setQuery({ ...query, [k]: e.target.value })
                                }
                                className={`${field} mt-1`}
                              />
                            </label>
                          ))}
                          {(["yearFrom", "yearTo"] as const).map((k) => (
                            <label key={k} className="text-xs">
                              {k === "yearFrom" ? t.from : t.to}
                              <input
                                type="number"
                                min={1000}
                                max={2200}
                                value={query[k] ?? ""}
                                onChange={(e) =>
                                  setQuery({
                                    ...query,
                                    [k]: e.target.value
                                      ? Number(e.target.value)
                                      : null,
                                  })
                                }
                                className={`${field} mt-1`}
                              />
                            </label>
                          ))}
                          <label className="text-xs">
                            {t.sort}
                            <select
                              className={field}
                              value={query.sort}
                              onChange={(e) =>
                                setQuery({
                                  ...query,
                                  sort: SearchQuery.shape.sort.parse(
                                    Number(e.target.value),
                                  ),
                                })
                              }
                            >
                              <option value={4}>↑ {t.timeline}</option>
                              <option value={-4}>↓ {t.timeline}</option>
                              <option value={1}>{t.person}</option>
                              <option value={5}>{t.place}</option>
                            </select>
                          </label>
                        </div>
                      </details>
                    </form>
                  </details>
                  {last && (
                    <p className="my-4 text-xs text-neutral-600" role="status">
                      {last.status !== "complete"
                        ? t.partial
                        : last.count === 0
                          ? t.none
                          : `${last.count} · ${last.query.text}`}
                    </p>
                  )}
                  <div className="mt-4 space-y-3">
                    {!current.state.hits.length && (
                      <p className="rounded-md border border-neutral-200 border-dashed p-5 text-sm text-neutral-500">
                        {t.empty}
                      </p>
                    )}
                    {current.state.hits
                      .slice()
                      .reverse()
                      .map((h) => (
                        <article
                          key={h.key}
                          className="rounded-md border border-neutral-200 bg-white p-4"
                        >
                          <p className="text-xs font-medium text-neutral-600">
                            {h.archive} · {h.dateRaw}
                          </p>
                          <h4 className="mt-1 font-semibold">{h.title}</h4>
                          <p className="mt-2 text-sm leading-relaxed text-neutral-600">
                            {h.snippet}
                          </p>
                          <div className="mt-3 flex flex-wrap gap-3">
                            <button
                              className={button}
                              disabled={busy || running}
                              onClick={() =>
                                void command("hydrate", {
                                  hitKey: h.key,
                                }).then((b) => {
                                  if (b) setTab("evidence");
                                })
                              }
                            >
                              {h.origin === "index" ? t.read : t.inspect}
                            </button>
                            {h.url && (
                              <a
                                className="self-center text-sm underline"
                                href={h.url}
                                rel="noreferrer"
                                target="_blank"
                              >
                                {t.original}
                              </a>
                            )}
                          </div>
                        </article>
                      ))}
                  </div>
                  {last?.next !== null && last?.next !== undefined && (
                    <button
                      className={`${button} mt-4`}
                      disabled={busy || running}
                      onClick={() => {
                        setQuery(last.query);
                        setText(last.query.text);
                        void command("search", {
                          query: { ...last.query, start: last.next },
                        });
                      }}
                    >
                      {t.more}
                    </button>
                  )}
                </div>
              </div>
            )}
            {tab === "evidence" && (
              <div className="grid gap-4 xl:grid-cols-[210px_minmax(0,1fr)]">
                <div className="space-y-2">
                  {detail.evidence.map((e) => (
                    <button
                      key={e.id}
                      className={`${button} w-full justify-start text-left ${source?.id === e.id ? "border-neutral-400 bg-neutral-100" : ""}`}
                      onClick={() => setSelected(e.id)}
                    >
                      {e.hit.title}
                    </button>
                  ))}
                  <details className="mt-4">
                    <summary className="cursor-pointer text-sm text-neutral-600">
                      {t.upload}
                    </summary>
                    <RecordScanUploader
                      treeId={treeId}
                      onExtracted={(plan) => {
                        void command("import", { plan });
                      }}
                    />
                  </details>
                </div>
                <article className="min-w-0 rounded-md border border-neutral-200 bg-white p-5">
                  {source ? (
                    <>
                      <h3 className="text-lg font-semibold">
                        {source.hit.title}
                      </h3>
                      <p className="mt-1 text-xs text-neutral-500">
                        {source.hit.archive} · {source.hit.locator}
                      </p>
                      {source.hit.url && (
                        <a
                          className="mt-3 inline-block text-sm text-neutral-600 underline"
                          href={source.hit.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t.original}
                        </a>
                      )}
                      {source.plan?.archiveScan?.viewerUrl && (
                        <a
                          className="ml-3 text-sm underline"
                          href={source.plan.archiveScan.viewerUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t.source}
                        </a>
                      )}
                      <h4 className="mt-5 text-sm font-semibold">{t.source}</h4>
                      <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap font-sans text-sm leading-relaxed">
                        {source.plan?.record.transcript || source.hit.snippet}
                      </pre>
                      {!source.plan && (
                        <p className="mt-3 text-sm text-amber-900">
                          {t.sourceOnly}
                        </p>
                      )}
                      {current.state.translations
                        ?.filter((x) => x.evidenceId === source.id)
                        .map((x) => (
                          <section
                            key={x.language}
                            className="mt-4 rounded-md border border-neutral-200 p-4"
                          >
                            <h4 className="text-sm font-semibold">
                              {t.translation} · {x.language}
                            </h4>
                            <pre className="mt-2 whitespace-pre-wrap font-sans text-sm">
                              {x.text}
                            </pre>
                          </section>
                        ))}
                      {source.plan && (
                        <details className="mt-4">
                          <summary className="cursor-pointer text-sm text-neutral-600">
                            {locale === "pl" ? polishUi("Correct reading (original is preserved)") : (locale === "nl"
                              ? "Lezing corrigeren (origineel blijft bewaard)"
                              : "Correct reading (original is preserved)")}
                          </summary>
                          <form
                            key={source.id}
                            className="mt-3 space-y-3"
                            onSubmit={(event) => {
                              event.preventDefault();
                              const form = new FormData(event.currentTarget);
                              const fields = new Set([
                                "name",
                                "firstName",
                                "surname",
                                "birthDateRaw",
                                "deathDateRaw",
                                "birthPlace",
                                "deathPlace",
                                "occupation",
                                "residence",
                                "ageAtRecord",
                              ]);
                              const corrections = source.claims
                                .filter((c) => fields.has(c.field))
                                .map((c, n) => ({
                                  ref: c.ref,
                                  field: c.field,
                                  value: String(
                                    form.get(`claim-${n}`) ?? c.original,
                                  ),
                                }))
                                .filter((c) =>
                                  source.claims.some(
                                    (old) =>
                                      old.ref === c.ref &&
                                      old.field === c.field &&
                                      old.original !== c.value,
                                  ),
                                );
                              void command("correct", {
                                evidenceId: source.id,
                                text: String(form.get("reason") ?? ""),
                                transcript: String(
                                  form.get("transcript") ?? "",
                                ),
                                corrections,
                              }).then((b) => {
                                if (b) setSelected(null);
                              });
                            }}
                          >
                            <label className="block text-xs">
                              {t.source}
                              <textarea
                                name="transcript"
                                defaultValue={source.plan.record.transcript}
                                className={`${field} mt-1 min-h-32`}
                                maxLength={40000}
                              />
                            </label>
                            {source.claims
                              .filter((c) =>
                                [
                                  "name",
                                  "firstName",
                                  "surname",
                                  "birthDateRaw",
                                  "deathDateRaw",
                                  "birthPlace",
                                  "deathPlace",
                                  "occupation",
                                  "residence",
                                  "ageAtRecord",
                                ].includes(c.field),
                              )
                              .map((c, n) => (
                                <label key={c.id} className="block text-xs">
                                  {mentionLabel(source, c.ref)} ·{" "}
                                  {claimLabel(c.field, locale)}
                                  <input
                                    name={`claim-${n}`}
                                    defaultValue={c.original}
                                    maxLength={200}
                                    className={`${field} mt-1`}
                                  />
                                </label>
                              ))}
                            <label className="block text-xs">
                              {locale === "pl" ? polishUi("Reason for correction") : (locale === "nl"
                                ? "Reden voor de correctie"
                                : "Reason for correction")}
                              <input
                                name="reason"
                                required
                                maxLength={1000}
                                className={`${field} mt-1`}
                              />
                            </label>
                            <button
                              disabled={busy || running}
                              className={button}
                            >
                              {t.save}
                            </button>
                          </form>
                        </details>
                      )}
                      {source.plan?.record.confidenceNote && (
                        <p className="mt-3 text-sm">
                          {t.uncertainty}: {source.plan.record.confidenceNote}
                        </p>
                      )}
                      <details className="mt-4">
                        <summary className="cursor-pointer text-sm font-medium">
                          {t.evidence} ({source.claims.length})
                        </summary>
                        <dl className="mt-2 space-y-2">
                          {source.claims.map((c) => (
                            <div
                              id={c.id}
                              key={c.id}
                              className="rounded bg-neutral-50 p-2 text-xs"
                            >
                              <dt className="font-semibold">
                                {mentionLabel(source, c.ref)} ·{" "}
                                {claimLabel(c.field, locale)}
                              </dt>
                              <dd>{c.original}</dd>
                            </div>
                          ))}
                        </dl>
                      </details>
                      {current.state.assessments
                        .filter((a) => a.evidenceId === source.id)
                        .map((a) => (
                          <div
                            key={a.mentionRef}
                            className="mt-4 rounded-md bg-neutral-100 p-4"
                          >
                            <h4 className="text-sm font-semibold">
                              {t.assessment} · {t[a.status]}
                            </h4>
                            <p className="mt-2 text-sm">{a.explanation}</p>
                            {a.conflicts.map((c, n) => (
                              <p
                                key={n}
                                className="mt-2 text-sm text-amber-900"
                              >
                                {c}
                              </p>
                            ))}
                            <p className="mt-2 text-sm">{a.nextQuestion}</p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              {a.evidenceIds.map((id) => (
                                <a
                                  className="text-xs underline"
                                  key={id}
                                  href={`#${id}`}
                                >
                                  {id.split(":").slice(1).join(" / ")}
                                </a>
                              ))}
                            </div>
                          </div>
                        ))}
                    </>
                  ) : (
                    <p className="text-sm text-neutral-500">{t.select}</p>
                  )}
                </article>
              </div>
            )}
            {tab === "branch" && (
              <div className="space-y-4">
                {!detail.drafts.length && (
                  <p className="text-sm text-neutral-500">{t.noDraft}</p>
                )}
                {detail.drafts.map((d) => (
                  <article
                    key={d.id}
                    className="rounded-md border border-neutral-200 bg-white p-5"
                  >
                    <h3 className="font-semibold">{d.plan.source.title}</h3>
                    <p className="mt-1 text-xs text-neutral-500">
                      {d.plan.source.citation}
                    </p>
                    <ul className="my-4 grid gap-2 sm:grid-cols-2">
                      {d.plan.persons.map((p) => (
                        <li
                          key={p.ref}
                          className="rounded-md border-l-2 border-neutral-400 bg-neutral-50 p-3 text-sm"
                        >
                          <b>{p.displayName}</b>
                          <span className="ml-2 text-neutral-500">
                            {personRoleLabel(p.role, translate)}
                          </span>
                          <p className="mt-1 text-xs text-neutral-500">
                            {t.unresolved}
                          </p>
                        </li>
                      ))}
                    </ul>
                    {d.plan.relations.map((r, n) => (
                      <p key={n} className="mb-1 text-sm">
                        {
                          d.plan.persons.find((p) => p.ref === r.person1Ref)
                            ?.displayName
                        }{" "}
                        →{" "}
                        {r.kind === "parent_child"
                          ? locale === "pl" ? polishUi("parent") : (locale === "nl"
                            ? "ouder"
                            : "parent")
                          : locale === "pl" ? polishUi("partner") : (locale === "nl"
                            ? "partner"
                            : "partner")}{" "}
                        →{" "}
                        {
                          d.plan.persons.find((p) => p.ref === r.person2Ref)
                            ?.displayName
                        }
                      </p>
                    ))}
                    {d.status === "stale" ? (
                      <div className="mt-4 text-sm text-amber-900">
                        <p>{t.stale}</p>
                        <button
                          className={`${button} mt-2`}
                          disabled={busy || running}
                          onClick={() =>
                            void command("refresh", {
                              evidenceId: d.evidence_id,
                            })
                          }
                        >
                          {locale === "pl" ? polishUi("Refresh assessment") : (locale === "nl"
                            ? "Opnieuw beoordelen"
                            : "Refresh assessment")}
                        </button>
                      </div>
                    ) : d.status === "approved" ? (
                      <p className="mt-4 text-sm text-neutral-600">
                        {t.applied}
                      </p>
                    ) : (
                      <div className="mt-4 flex gap-2">
                        <button
                          className={primary}
                          disabled={running}
                          onClick={() => {
                            draftVersions.current.set(
                              d.id,
                              Math.max(
                                d.version,
                                draftVersions.current.get(d.id) ?? 0,
                              ),
                            );
                            setReview(d);
                          }}
                        >
                          {t.review}
                        </button>
                        <button
                          className={button}
                          disabled={busy || running}
                          onClick={() =>
                            void command("defer", { draftId: d.id })
                          }
                        >
                          {t.defer}
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
            {tab === "timeline" && (
              <ol className="space-y-4 border-l-2 border-neutral-200 pl-5">
                {detail.evidence.length === 0 && (
                  <li className="text-sm text-neutral-500">
                    {t.emptyTimeline}
                  </li>
                )}
                {detail.evidence
                  .slice()
                  .sort(compareEvidenceDates)
                  .map((e) => (
                    <li key={e.id} className="rounded-md bg-white p-4">
                      <span className="text-xs font-semibold text-neutral-600">
                        {e.hit.dateRaw || "—"} · {e.hit.place}
                      </span>
                      <p className="mt-1 text-sm">{e.hit.title}</p>
                      <button
                        className="mt-2 text-sm underline"
                        onClick={() => {
                          setSelected(e.id);
                          setTab("evidence");
                        }}
                      >
                        {t.inspect}
                      </button>
                    </li>
                  ))}
                {detail.checks.length > 0 && (
                  <li>
                    <h4 className="font-semibold">{t.check}</h4>
                    <p className="mt-2 text-sm">{t.chronology}</p>
                  </li>
                )}
              </ol>
            )}
            {tab === "notes" && (
              <div>
                <label className="text-sm font-medium">
                  {t.notes}
                  <textarea
                    className={`${field} mt-3 min-h-64`}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={10000}
                  />
                </label>
                <button
                  className={`${primary} mt-3`}
                  disabled={busy || running}
                  onClick={() => void command("note", { text: note })}
                >
                  {t.save}
                </button>
              </div>
            )}
            {tab === "history" && (
              <ol className="space-y-3">
                {current.state.searches.length === 0 &&
                  !current.state.outcome && (
                    <li className="text-sm text-neutral-500">
                      {t.emptyHistory}
                    </li>
                  )}
                {current.state.searches.map((s, n) => (
                  <li
                    key={n}
                    className="rounded-md border border-neutral-200 bg-white p-4 text-sm"
                  >
                    <b>{s.query.text}</b>
                    <p className="mt-1 text-xs text-neutral-500">
                      {s.query.mode} · {s.query.place} ·{" "}
                      {s.query.yearFrom ?? ""}–{s.query.yearTo ?? ""} ·{" "}
                      {s.count} {t.evidence.toLowerCase()}
                    </p>
                    {s.status !== "complete" && (
                      <p className="mt-2 text-amber-900">{t.partial}</p>
                    )}
                  </li>
                ))}
                {current.state.outcome && (
                  <li className="rounded-md bg-neutral-100 p-4 text-sm">
                    {current.state.outcome}
                  </li>
                )}
              </ol>
            )}
          </>
        )}
      </div>
      {review && (
        <ReviewDialog title={t.review} onClose={() => setReview(null)}>
          {draftRetry?.id === review.id && (
            <button
              className={button}
              onClick={() => {
                draftVersions.current.set(draftRetry.id, draftRetry.version);
                draftBlocked.current.delete(draftRetry.id);
                setDraftRetry(null);
              }}
            >
              {locale === "pl" ? polishUi("Use latest revision for my next save") : (locale === "nl"
                ? "Laatste versie gebruiken voor mijn volgende opslag"
                : "Use latest revision for my next save")}
            </button>
          )}
          <RecordReviewPanel
            key={review.id}
            treeId={treeId}
            plan={review.plan}
            modeCeiling="review"
            draftId={review.id}
            hintId={review.hint_id ?? undefined}
            savedSelections={review.selections ?? undefined}
            onDraftChange={(selections) => {
              const id = review.id;
              if (draftBlocked.current.has(id))
                return Promise.reject(new Error("stale_review"));
              const generation = draftGeneration.current.get(id) ?? 0;
              draftSaves.current = draftSaves.current
                .catch(() => {})
                .then(async () => {
                  if (
                    draftBlocked.current.has(id) ||
                    generation !== (draftGeneration.current.get(id) ?? 0)
                  )
                    throw new Error("stale_review");
                  const i = detailRef.current?.investigation;
                  if (!i) return;
                  const response = await fetch(endpoint, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      action: "draft",
                      id: i.id,
                      revision: i.revision,
                      draftId: id,
                      draftVersion: draftVersions.current.get(id) ?? 1,
                      selections,
                    }),
                  });
                  const body = await response.json();
                  if (response.status === 409) {
                    await refreshDraftConflict(id, i.id, review.plan);
                    throw new Error(body.error || "stale_review");
                  }
                  if (!response.ok) throw new Error(body.error);
                  draftVersions.current.set(id, body.version);
                })
                .catch((error) => {
                  setError(t.conflict);
                  throw error;
                });
              return draftSaves.current;
            }}
            onDone={(summary) => {
              onApplied?.(summary);
              if(summary.treeChanged)window.dispatchEvent(new CustomEvent('tree-server-changed',{detail:{treeId}}));
              if (summary.failed === 0) {
                window.dispatchEvent(
                  new CustomEvent("records-changed", { detail: { treeId } }),
                );
                if (active) void load(active);
              } else if (
                active &&
                summary.results.some(
                  (result) => result.message === "stale_review",
                )
              ) {
                void refreshDraftConflict(review.id, active, review.plan).catch(
                  () => setError(t.conflict),
                );
              }
            }}
          />
        </ReviewDialog>
      )}
    </section>
  );
}
