"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale } from "@/lib/i18n/context";
import { renderChatMarkdown } from "@/lib/markdown/chat-markdown";
import {
  topics,
  querySchema,
  type InsightsQuery,
  type Scope,
  type PublicMetric,
} from "@/lib/insights/types";
import {
  metricTitle,
  metricMethod,
  topicLabels,
  bucketLabel,
} from "@/lib/insights/labels";
import type { InsightChart, Briefing } from "@/lib/insights/ai";
import type { publicSnapshot } from "@/lib/insights/server";
type Data = ReturnType<typeof publicSnapshot>;
type Person = { id: string; name: string; birth: string | null };
type EvidenceTarget = {
  metric: PublicMetric;
  bucket?: string;
  comparison?: boolean;
  query: InsightsQuery;
};
const control =
  "rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600";
const button = `${control} hover:bg-neutral-50 disabled:opacity-50`;
function ScopeFields({
  value,
  onChange,
  people,
  nl,
  label,
}: {
  value: Scope;
  onChange: (s: Scope) => void;
  people: Person[];
  nl: boolean;
  label: string;
}) {
  const [search, setSearch] = useState("");
  const candidates = people
    .filter(
      (p) =>
        p.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()) ||
        p.id === value.personId,
    )
    .slice(0, 30);
  const chosen = people.find((p) => p.id === value.personId);
  if (chosen && !candidates.some((p) => p.id === chosen.id))
    candidates.unshift(chosen);
  return (
    <fieldset className="flex flex-wrap items-end gap-3 rounded-xl bg-neutral-50 p-4">
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <label className="grid gap-1 text-xs">
        {nl ? "Selectie" : "Selection"}
        <select
          className={control}
          value={value.direction}
          onChange={(e) =>
            onChange({
              ...value,
              direction: e.target.value as Scope["direction"],
              generation: undefined,
              personId: e.target.value === "all" ? undefined : value.personId,
            })
          }
        >
          <option value="all">{nl ? "Hele stamboom" : "Whole tree"}</option>
          <option value="ancestors">{nl ? "Voorouders" : "Ancestors"}</option>
          <option value="descendants">
            {nl ? "Nakomelingen" : "Descendants"}
          </option>
        </select>
      </label>
      {value.direction !== "all" && (
        <>
          <label className="grid gap-1 text-xs">
            {nl ? "Zoek persoon" : "Find person"}
            <input
              className={control}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={nl ? "Typ een naam" : "Type a name"}
            />
          </label>
          <label className="grid gap-1 text-xs">
            {nl ? "Persoon" : "Person"}
            <select
              required
              className={`${control} max-w-64`}
              value={value.personId ?? ""}
              onChange={(e) =>
                onChange({ ...value, personId: e.target.value || undefined })
              }
            >
              <option value="">{nl ? "Kies persoon" : "Choose person"}</option>
              {candidates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.birth ? `(${p.birth})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs">
            {nl ? "Generatie (0 = zelf)" : "Generation (0 = self)"}
            <input
              className={`${control} w-28`}
              type="number"
              min={0}
              max={100}
              value={value.generation ?? ""}
              placeholder={nl ? "Alle" : "All"}
              onChange={(e) =>
                onChange({
                  ...value,
                  generation:
                    e.target.value === "" ? undefined : Number(e.target.value),
                })
              }
            />
          </label>
        </>
      )}
      <label className="grid gap-1 text-xs">
        {nl ? "Geboortejaar vanaf" : "Birth year from"}
        <input
          className={`${control} w-28`}
          type="number"
          min={1}
          max={9999}
          value={value.from ?? ""}
          onChange={(e) =>
            onChange({
              ...value,
              from: e.target.value === "" ? undefined : Number(e.target.value),
            })
          }
        />
      </label>
      <label className="grid gap-1 text-xs">
        {nl ? "Tot en met" : "Through"}
        <input
          className={`${control} w-28`}
          type="number"
          min={value.from ?? 1}
          max={9999}
          value={value.to ?? ""}
          onChange={(e) =>
            onChange({
              ...value,
              to: e.target.value === "" ? undefined : Number(e.target.value),
            })
          }
        />
      </label>
    </fieldset>
  );
}
export function MetricCard({
  metric,
  comparison,
  nl,
  onEvidence,
  onAsk,
}: {
  metric: PublicMetric;
  comparison?: PublicMetric;
  nl: boolean;
  onEvidence: (bucket?: string, comparison?: boolean) => void;
  onAsk: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const keys = [
    ...new Set([
      ...metric.buckets.map((b) => b.key),
      ...(comparison?.buckets.map((b) => b.key) ?? []),
    ]),
  ];
  const a = new Map(metric.buckets.map((b) => [b.key, b.value])),
    b = new Map(comparison?.buckets.map((b) => [b.key, b.value]));
  const shown = keys.slice(0, expanded ? keys.length : 8),
    max = Math.max(1, ...a.values(), ...b.values());
  return (
    <article className="min-w-0 rounded-2xl border border-neutral-200 bg-white p-5">
      <h3 className="font-semibold text-neutral-900">
        {metricTitle(metric.id, nl)}
      </h3>
      <p className="mt-1 text-xs leading-5 text-neutral-500">
        {metricMethod(metric.id, nl)}
      </p>
      <p className="my-3 text-xs text-neutral-600">
        A: {metric.included}/{metric.denominator} {nl ? "bruikbaar" : "usable"}{" "}
        · {metric.missing} {nl ? "ontbrekend" : "missing"} · {metric.excluded}{" "}
        {nl ? "uitgesloten" : "excluded"}
        {comparison && (
          <>
            {" "}
            · B: {comparison.included}/{comparison.denominator}{" "}
            {nl ? "bruikbaar" : "usable"} · {comparison.missing}{" "}
            {nl ? "ontbrekend" : "missing"} · {comparison.excluded}{" "}
            {nl ? "uitgesloten" : "excluded"}
          </>
        )}
      </p>
      {Object.keys(metric.reasons).length > 0 && (
        <p className="mb-3 text-xs text-neutral-500">
          {Object.entries(metric.reasons)
            .map(
              ([reason, count]) =>
                `${reason === "invalid_date" ? (nl ? "Onbruikbare of tegenstrijdige datum" : "Unusable or contradictory date") : reason === "ambiguous_order" ? (nl ? "Onzekere geboortevolgorde" : "Uncertain birth order") : nl ? "Niet geregistreerd of onvoldoende precies" : "Not recorded or insufficient precision"}: ${count}`,
            )
            .join(" · ")}
        </p>
      )}
      {!keys.length ? (
        <p className="py-6 text-sm text-neutral-500">
          {nl
            ? "Nog onvoldoende gegevens voor deze statistiek."
            : "Not enough recorded data for this statistic yet."}
        </p>
      ) : (
        <div className="space-y-3">
          {shown.map((key) => (
            <div key={key}>
              <div className="mb-1 truncate text-xs" title={key}>
                {bucketLabel(key, nl)}
              </div>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded focus-visible:ring-2 focus-visible:ring-teal-600"
                disabled={!a.get(key)}
                onClick={() => onEvidence(key)}
                aria-label={`${bucketLabel(key, nl)}, A: ${a.get(key) ?? 0}. ${nl ? "Bekijk personen" : "View people"}`}
              >
                <span
                  className="h-2 min-w-px rounded-full bg-teal-700"
                  style={{ width: `${((a.get(key) ?? 0) / max) * 85}%` }}
                />
                <span className="text-xs tabular-nums">
                  {comparison ? "A: " : ""}
                  {a.get(key) ?? 0}
                </span>
              </button>
              {comparison && (
                <button
                  type="button"
                  className="mt-1 flex w-full items-center gap-2 rounded focus-visible:ring-2 focus-visible:ring-amber-600"
                  disabled={!b.get(key)}
                  onClick={() => onEvidence(key, true)}
                  aria-label={`${bucketLabel(key, nl)}, B: ${b.get(key) ?? 0}. ${nl ? "Bekijk personen" : "View people"}`}
                >
                  <span
                    className="h-2 min-w-px rounded-full bg-amber-600"
                    style={{ width: `${((b.get(key) ?? 0) / max) * 85}%` }}
                  />
                  <span className="text-xs tabular-nums">
                    B: {b.get(key) ?? 0}
                  </span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {keys.length > 8 && (
        <button
          className="mt-3 text-xs underline"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? nl
              ? "Minder tonen"
              : "Show fewer"
            : `${nl ? "Alles tonen" : "Show all"} (${keys.length})`}
        </button>
      )}
      <details className="mt-4 text-xs">
        <summary className="cursor-pointer">
          {nl ? "Gegevenstabel" : "Data table"}
        </summary>
        <div className="max-h-64 overflow-auto">
          <table className="mt-2 w-full text-left">
            <caption className="sr-only">{metricTitle(metric.id, nl)}</caption>
            <thead>
              <tr>
                <th>{nl ? "Groep" : "Group"}</th>
                <th>A</th>
                {comparison && <th>B</th>}
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key}>
                  <th scope="row" className="py-1 font-normal">
                    {bucketLabel(key, nl)}
                  </th>
                  <td>{a.get(key) ?? 0}</td>
                  {comparison && <td>{b.get(key) ?? 0}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="mt-4 flex flex-wrap gap-3 border-t border-neutral-100 pt-3 text-xs">
        <button
          className="font-medium text-teal-800 underline"
          onClick={() => onEvidence()}
        >
          {nl ? "Bekijk personen" : "View people"}
        </button>
        <button className="text-neutral-600 underline" onClick={onAsk}>
          {nl ? "Vraag hierover" : "Ask about this"}
        </button>
      </div>
    </article>
  );
}
function EvidenceDialog({
  treeId,
  target,
  nl,
  onClose,
}: {
  treeId: string;
  target: EvidenceTarget;
  nl: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    [page, setPage] = useState(0),
    [data, setData] = useState<{
      totalPeople: number;
      totalRecords: number;
      people: Person[];
    } | null>(null),
    [error, setError] = useState(false);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    const search = new URLSearchParams({
      q: JSON.stringify(target.query),
      metric: target.metric.id,
      page: String(page),
      comparison: String(!!target.comparison),
    });
    if (target.bucket !== undefined) search.set("bucket", target.bucket);
    fetch(`/api/trees/${treeId}/insights/evidence?${search}`, {
      signal: abort.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then(setData)
      .catch(() => {
        if (!abort.signal.aborted) setError(true);
      });
    return () => abort.abort();
  }, [page, target, treeId]);
  return (
    <dialog
      ref={ref}
      onCancel={onClose}
      className="m-auto max-h-[85dvh] w-[min(92vw,38rem)] overflow-auto rounded-2xl border border-neutral-200 p-6 shadow-xl backdrop:bg-black/30"
    >
      <div className="flex justify-between gap-4">
        <h2 className="text-lg font-semibold">
          {metricTitle(target.metric.id, nl)}
          {target.bucket ? ` · ${bucketLabel(target.bucket, nl)}` : ""}
        </h2>
        <button autoFocus className={button} onClick={onClose}>
          {nl ? "Sluiten" : "Close"}
        </button>
      </div>
      {error ? (
        <p role="alert">
          {nl
            ? "Gegevens konden niet worden geladen."
            : "Could not load evidence."}
        </p>
      ) : !data ? (
        <p role="status" className="py-6">
          {nl ? "Laden…" : "Loading…"}
        </p>
      ) : (
        <>
          <p className="my-4 text-sm text-neutral-500">
            {data.totalRecords} {nl ? "waarnemingen" : "observations"} ·{" "}
            {data.totalPeople} {nl ? "unieke personen" : "unique people"}
          </p>
          <ul className="divide-y divide-neutral-100">
            {data.people.map((p) => (
              <li className="py-3" key={p.id}>
                <Link
                  className="text-teal-800 underline"
                  href={`/t/${treeId}/tree-v6/${p.id}`}
                >
                  {p.name || (nl ? "Naam onbekend" : "Unknown name")}
                </Link>
                <span className="ml-2 text-sm text-neutral-500">{p.birth}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex items-center justify-between">
            <button
              className={button}
              disabled={page === 0}
              onClick={() => {
                setData(null);
                setError(false);
                setPage(page - 1);
              }}
            >
              {nl ? "Vorige" : "Previous"}
            </button>
            <span>
              {page + 1} / {Math.max(1, Math.ceil(data.totalPeople / 25))}
            </span>
            <button
              className={button}
              disabled={(page + 1) * 25 >= data.totalPeople}
              onClick={() => {
                setData(null);
                setError(false);
                setPage(page + 1);
              }}
            >
              {nl ? "Volgende" : "Next"}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
export function InsightsPage({
  treeId,
  initial,
  initialQuery,
  people,
}: {
  treeId: string;
  initial: Data;
  initialQuery: InsightsQuery;
  people: Person[];
}) {
  const { locale } = useLocale(),
    nl = locale === "nl",
    router = useRouter(),
    [pending, startTransition] = useTransition();
  const [activeTopic, setActiveTopic] = useState(initialQuery.topic);
  const [scope, setScope] = useState(initialQuery.scope),
    [compare, setCompare] = useState(initialQuery.compare),
    [target, setTarget] = useState<EvidenceTarget | null>(null);
  const [briefing, setBriefing] = useState<Briefing | null>(null),
    [briefError, setBriefError] = useState(false),
    [retry, setRetry] = useState(0);
  const [conversationQuery, setConversationQuery] = useState(initialQuery);
  const [draft, setDraft] = useState(""),
    [busy, setBusy] = useState(false),
    [chatError, setChatError] = useState(false),
    [turns, setTurns] = useState<
      { role: "user" | "assistant"; text: string; charts?: InsightChart[] }[]
    >([]);
  const question = useRef<HTMLTextAreaElement>(null);
  const qString = JSON.stringify(initialQuery);
  useEffect(() => {
    const abort = new AbortController();
    fetch(`/api/trees/${treeId}/insights/briefing`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: JSON.parse(qString), locale }),
      signal: abort.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then(setBriefing)
      .catch(() => {
        if (!abort.signal.aborted) setBriefError(true);
      });
    return () => abort.abort();
  }, [treeId, qString, locale, retry]);
  const navigate = (query: InsightsQuery) =>
    startTransition(() =>
      router.push(
        `/t/${treeId}/insights?q=${encodeURIComponent(JSON.stringify(query))}`,
      ),
    );
  const ask = (metric: PublicMetric, query: InsightsQuery) => {
    setConversationQuery(query);
    setDraft(
      nl
        ? `Wat valt op aan ${metricTitle(metric.id, true).toLowerCase()}? Gebruik statistiek ${metric.id} en toon de onderliggende gegevens.`
        : `What stands out about ${metricTitle(metric.id, false).toLowerCase()}? Use metric ${metric.id} and show the evidence.`,
    );
    question.current?.focus();
    question.current?.scrollIntoView({ block: "center" });
  };
  const renderMetric = (
    metric: PublicMetric,
    query = initialQuery,
    comparison = query === initialQuery
      ? initial.comparison?.metrics.find((m) => m.id === metric.id)
      : undefined,
  ) => (
    <MetricCard
      key={`${metric.id}:${JSON.stringify(query)}`}
      metric={metric}
      comparison={comparison}
      nl={nl}
      onAsk={() => ask(metric, query)}
      onEvidence={(bucket, isComparison) =>
        setTarget({ metric, bucket, comparison: isComparison, query })
      }
    />
  );
  const suggestions = nl
    ? [
        "Welke tak heeft de langste geregistreerde levensduur?",
        "Hoe veranderde het aantal geregistreerde kinderen door de tijd?",
        "Waar ontbreken de meeste gegevens?",
      ]
    : [
        "Which branch has the longest recorded lives?",
        "How did recorded family size change over time?",
        "Where are the biggest gaps in our records?",
      ];
  const fallback = [...initial.primary.metrics]
    .filter((m) => m.included > 0)
    .sort(
      (a, b) =>
        Number(["birthPlace", "birthDecade", "status"].includes(b.id)) -
        Number(["birthPlace", "birthDecade", "status"].includes(a.id)),
    )
    .slice(0, 3)
    .map((m) => ({ metricId: m.id, angle: "distribution" as const }));
  return (
    <main className="mx-auto w-full max-w-7xl space-y-7 px-4 py-8 sm:px-8">
      <header>
        <p className="text-xs font-semibold uppercase tracking-widest text-teal-700">
          {nl ? "Je familie, beter begrepen" : "Understand your family"}
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          {nl ? "Familie-inzichten" : "Family Insights"}
        </h1>
        <p className="mt-2 max-w-2xl text-neutral-500">
          {nl
            ? "Ontdek patronen, vergelijk familietakken en stel vragen over de gegevens achter je stamboom."
            : "Discover patterns, compare family branches, and ask questions about the records behind your tree."}
        </p>
      </header>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const query = querySchema.safeParse({
            ...initialQuery,
            topic: activeTopic,
            scope,
            compare,
          });
          if (query.success) navigate(query.data);
        }}
      >
        <ScopeFields
          value={scope}
          onChange={setScope}
          people={people}
          nl={nl}
          label={nl ? "Selectie A" : "Selection A"}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!compare}
            onChange={(e) =>
              setCompare(e.target.checked ? { direction: "all" } : undefined)
            }
          />
          {nl
            ? "Vergelijk met een andere selectie"
            : "Compare with another selection"}
        </label>
        {compare && (
          <ScopeFields
            value={compare}
            onChange={setCompare}
            people={people}
            nl={nl}
            label={nl ? "Selectie B" : "Selection B"}
          />
        )}
        <button
          className={`${button} bg-teal-800 text-white hover:bg-teal-900`}
          disabled={pending}
        >
          {pending
            ? nl
              ? "Laden…"
              : "Loading…"
            : nl
              ? "Selectie toepassen"
              : "Apply selection"}
        </button>
      </form>
      <div className="flex flex-wrap gap-4 text-sm text-neutral-600">
        <span>
          A: <strong>{initial.primary.people.toLocaleString(locale)}</strong>{" "}
          {nl ? "personen" : "people"}
        </span>
        <span>
          {initial.primary.placeholders}{" "}
          {nl
            ? "naamloze plaatsaanduidingen apart gehouden"
            : "unnamed placeholders kept separate"}
        </span>
        {initial.comparison && (
          <>
            <span>
              B:{" "}
              <strong>
                {initial.comparison.people.toLocaleString(locale)}
              </strong>
            </span>
            <span>
              {initial.overlap}{" "}
              {nl
                ? "personen in beide selecties; groepen zijn niet onafhankelijk"
                : "people in both selections; groups are not independent"}
            </span>
          </>
        )}
        <span>
          {nl ? "Berekend op" : "Calculated"} {initial.asOf}
        </span>
      </div>
      <section className="rounded-2xl bg-teal-50/60 p-5 sm:p-6">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              {nl ? "Wat je stamboom laat zien" : "What your tree reveals"}
            </h2>
            {!briefing && (
              <p className="mt-1 text-sm font-medium text-teal-800">
                {nl ? "Berekende samenvatting" : "Computed statistical summary"}
              </p>
            )}
            <p className="mt-1 text-sm text-neutral-600" role="status">
              {briefing
                ? nl
                  ? "Door AI geselecteerde inzichten, met controleerbare cijfers."
                  : "AI-selected findings, backed by verifiable calculations."
                : briefError
                  ? nl
                    ? "AI is nu niet beschikbaar. Je statistieken blijven werken."
                    : "AI is unavailable right now. Your statistics still work."
                  : nl
                    ? "AI bekijkt de patronen. Hieronder staan alvast berekende hoogtepunten."
                    : "AI is reviewing the patterns. Computed highlights are ready below."}
            </p>
          </div>
          {briefError && (
            <button
              className={button}
              onClick={() => {
                setBriefError(false);
                setBriefing(null);
                setRetry(retry + 1);
              }}
            >
              {nl ? "Opnieuw proberen" : "Retry AI"}
            </button>
          )}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {(briefing?.findings ?? fallback).map((f) => {
            const m = initial.primary.metrics.find((m) => m.id === f.metricId);
            return m ? (
              <div key={m.id}>
                <p className="mb-2 text-xs font-medium text-teal-800">
                  {f.angle === "coverage"
                    ? nl
                      ? "Lees dit met de ontbrekende gegevens in gedachten."
                      : "Read this alongside the gaps in the records."
                    : f.angle === "comparison"
                      ? nl
                        ? "Vergelijk de verdeling en de dekking van A en B."
                        : "Compare both the distribution and coverage of A and B."
                      : nl
                        ? "Een patroon in de geregistreerde familiegegevens."
                        : "A pattern in the recorded family data."}
                </p>
                {renderMetric(m)}
              </div>
            ) : null;
          })}
        </div>
        {initial.primary.people === 0 && (
          <p className="text-sm">
            {nl
              ? "Voeg personen toe of verruim je selectie om patronen te ontdekken."
              : "Add people or broaden your selection to discover patterns."}
          </p>
        )}
      </section>
      <section className="rounded-2xl border border-neutral-200 p-5 sm:p-6">
        <h2 className="text-lg font-semibold">
          {nl ? "Vraag het aan je stamboom" : "Ask your family tree"}
        </h2>
        <div className="my-3 flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button
              key={s}
              className={`${button} text-xs`}
              onClick={() => {
                setDraft(s);
                setConversationQuery(initialQuery);
                question.current?.focus();
              }}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="space-y-4" aria-live="polite">
          {turns.map((t, i) => (
            <div
              key={i}
              className={
                t.role === "user"
                  ? "rounded-lg bg-neutral-50 p-3 text-sm"
                  : "space-y-3 text-sm leading-6"
              }
            >
              <p className="mb-1 text-xs font-semibold text-neutral-500">
                {t.role === "user" ? (nl ? "Jij" : "You") : "AI"}
              </p>
              {t.role === "assistant" ? renderChatMarkdown(t.text) : t.text}
              {t.charts && (
                <div className="grid gap-4 md:grid-cols-2">
                  {t.charts.map((c) =>
                    renderMetric(c.metric, c.query, c.comparison),
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        <form
          className="mt-4 space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !draft.trim()) return;
            const message = draft.trim(),
              history = turns.map(({ role, text }) => ({ role, text }));
            setTurns([...turns, { role: "user", text: message }]);
            setDraft("");
            setBusy(true);
            setChatError(false);
            try {
              const r = await fetch(`/api/trees/${treeId}/ai/chat`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  message,
                  history,
                  locale,
                  insights: conversationQuery,
                }),
              });
              if (!r.ok) throw new Error();
              const data = await r.json();
              const lastChart = data.charts?.at(-1);
              if (lastChart) setConversationQuery(lastChart.query);
              setTurns((t) => [
                ...t,
                {
                  role: "assistant",
                  text: data.refusal
                    ? nl
                      ? "Deze vraag kan ik niet beantwoorden."
                      : "I cannot answer this question."
                    : data.text,
                  charts: data.charts,
                },
              ]);
            } catch {
              setChatError(true);
              setDraft(message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="sr-only" htmlFor="insights-question">
            {nl ? "Je vraag" : "Your question"}
          </label>
          <textarea
            ref={question}
            id="insights-question"
            className={`${control} min-h-24 w-full`}
            value={draft}
            maxLength={4000}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              nl
                ? "Wat wil je ontdekken over je familie?"
                : "What would you like to discover about your family?"
            }
          />
          <button className={button} disabled={busy || !draft.trim()}>
            {busy
              ? nl
                ? "Gegevens onderzoeken…"
                : "Exploring the records…"
              : nl
                ? "Vraag aan AI"
                : "Ask AI"}
          </button>
          {chatError && (
            <p role="alert" className="text-sm text-red-700">
              {nl
                ? "AI kon niet antwoorden. Je vraag staat klaar om opnieuw te proberen."
                : "AI could not answer. Your question is ready to retry."}
            </p>
          )}
        </form>
      </section>
      <section>
        <nav
          aria-label={nl ? "Statistiekonderwerpen" : "Statistics topics"}
          className="mb-5 flex gap-1 overflow-x-auto border-b border-neutral-200"
        >
          {topics.map((topic) => (
            <button
              key={topic}
              className={`shrink-0 border-b-2 px-3 py-3 text-sm ${activeTopic === topic ? "border-teal-700 font-semibold text-teal-800" : "border-transparent text-neutral-500"}`}
              aria-current={activeTopic === topic ? "page" : undefined}
              onClick={() => {
                // Every topic is already in the snapshot. Keep the URL shareable
                // without a server navigation or restarting the AI briefing.
                setActiveTopic(topic);
                window.history.replaceState(null, "",
                  `/t/${treeId}/insights?q=${encodeURIComponent(JSON.stringify({ ...initialQuery, topic }))}`,
                );
              }}
            >
              {topicLabels[topic][nl ? 1 : 0]}
            </button>
          ))}
        </nav>
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {initial.primary.metrics
            .filter((m) => m.topic === activeTopic)
            .map((m) => renderMetric(m))}
        </div>
      </section>
      {target && (
        <EvidenceDialog
          treeId={treeId}
          target={target}
          nl={nl}
          onClose={() => setTarget(null)}
        />
      )}
    </main>
  );
}
