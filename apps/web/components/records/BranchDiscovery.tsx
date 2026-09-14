"use client";
import { polishUi } from "@/lib/i18n/inline";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { BranchMap } from "./BranchMap";
import { personFieldLabel } from "@/lib/records/labels";
import { useLocale, useT } from "@/lib/i18n/context";
import type {
  BranchRow,
  BranchSelections,
} from "@/lib/records/branches/contracts";
const button =
  "rounded-lg border border-neutral-300 px-3 py-2 text-sm disabled:opacity-50";
const primary =
  "rounded-lg bg-emerald-900 px-4 py-2 text-sm text-white disabled:opacity-50";
async function request(url: string, body?: unknown, signal?: AbortSignal) {
  const res = await fetch(
    url,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store", signal },
  );
  const data = await res.json();
  if (!res.ok)
    throw Object.assign(new Error(data.error || "Request failed"), {
      status: res.status,
    });
  return data;
}
const entityLabels: Record<string, [string, string]> = {
  persons: ["people", "personen"],
  relations: ["relationships", "relaties"],
  life_events: ["events", "gebeurtenissen"],
  person_sources: ["citations", "bronverwijzingen"],
  sources: ["sources", "bronnen"],
  branch_relation_sources: ["relationship evidence", "relatiebronnen"],
  places: ["places", "plaatsen"],
  record_scans: ["document readings", "documentlezingen"],
  record_hints: ["record decisions", "bronbeoordelingen"],
};
const dutchWarnings: Record<string, string> = {
  "No record participant has a candidate connection to the starting ancestor. Inspect another record or refresh its candidates.":
    "Geen persoon uit de akten is nog gekoppeld aan de startvoorouder. Bekijk een andere akte of vernieuw de beoordeling.",
  "This proposal is limited to 20 identities. Research the remaining relatives separately.":
    "Dit voorstel bevat maximaal 20 personen. Onderzoek de overige familieleden apart.",
  "Only the latest nineteenth-century record readings are included. Other evidence remains in the investigation.":
    "Alleen de nieuwste lezingen van negentiende-eeuwse akten zijn opgenomen. Overige bronnen blijven in het onderzoek bewaard.",
};
const errors: Record<string, [string, string]> = {
  confirm_identity: [
    "Confirm each selected identity after checking its records.",
    "Bevestig elke gekozen persoon na controle van de bronnen.",
  ],
  confirm_starting_ancestor: [
    "Connect a record participant to the starting ancestor.",
    "Koppel een persoon uit de akte aan de gekozen voorouder.",
  ],
  disconnected_branch: [
    "Select the relationships connecting every chosen person to the ancestor.",
    "Selecteer de relaties die alle gekozen personen met de voorouder verbinden.",
  ],
  invalid_dependency: [
    "A selected relationship or event needs a person you have not selected.",
    "Een gekozen relatie of gebeurtenis vereist een nog niet gekozen persoon.",
  ],
  conflicting_participants_cannot_merge: [
    "These participants have a recorded relationship and cannot be the same person.",
    "Deze personen hebben een vastgelegde relatie en kunnen niet dezelfde persoon zijn.",
  ],
  same_person_selected_twice: [
    "Two groups refer to the same tree person. Combine the groups after checking their sources.",
    "Twee groepen verwijzen naar dezelfde persoon. Combineer de groepen na controle van de bronnen.",
  ],
  branch_changed_refresh: [
    "The tree, evidence or saved review changed. Reload before continuing.",
    "De stamboom, bronnen of beoordeling is gewijzigd. Laad opnieuw voordat je verdergaat.",
  ],
  select_people: [
    "Choose at least one person.",
    "Kies ten minste één persoon.",
  ],
  name_required: [
    "Choose a source for each new person's name.",
    "Kies een bron voor de naam van elke nieuwe persoon.",
  ],
  owner_or_admin_required: [
    "Only an owner or administrator can enable discovery for this tree.",
    "Alleen een eigenaar of beheerder kan ontdekkingen inschakelen.",
  ],
};
export function BranchDiscovery({
  treeId,
  investigationId,
  running = false,
  active = true,
}: {
  treeId: string;
  investigationId: string | null;
  running?: boolean;
  active?: boolean;
}) {
  const { locale } = useLocale(),
    nl = locale === "nl",
    endpoint = `/api/trees/${treeId}/records/branches`;
  const [rows, setRows] = useState<BranchRow[]>([]),
    [available, setAvailable] = useState(false),
    [enabled, setEnabled] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const descriptionId = useId();
  const identity = `${treeId}:${investigationId ?? "all"}`;
  const [loadedIdentity, setLoadedIdentity] = useState<string | null>(null);
  const loaded = loadedIdentity === identity;
  const [queueReady, setQueueReady] = useState(true);
  const loadGeneration = useRef(0);
  const lastLoaded = useRef(0);
  const lastLoadedIdentity = useRef<string | null>(null);
  const loadController = useRef<AbortController | null>(null);
  const currentRows = useRef(rows);
  useLayoutEffect(() => { currentRows.current = rows; }, [rows]);
  const load = useCallback(async (background = false) => {
    const generation = ++loadGeneration.current;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    lastLoaded.current = 0;
    try {
      const query = new URLSearchParams({includeSettings:"1"});
      if (investigationId) query.set("investigation", investigationId);
      const data = await request(`${endpoint}?${query}`, undefined, controller.signal);
      // The fallback allows an already open client to straddle a rolling deploy.
      const settings = data.settings ?? await request(`/api/trees/${treeId}/records/discovery`, undefined, controller.signal);
      if (generation !== loadGeneration.current || controller.signal.aborted) return;
      const branches = (data.branches ?? []) as BranchRow[];
      const signature = (values: BranchRow[]) => JSON.stringify(values.map(row => [row.id, row.version, row.status]));
      const changed = background && signature(currentRows.current) !== signature(branches);
      // A background return must not remount review cards and discard local
      // selections or a failed save. The existing Refresh button accepts new data.
      if (!changed) setRows(branches);
      setAvailable(data.enabled === true);
      setEnabled(settings.enabled === true);
      setQueueReady(settings.queueConfigured !== false);
      setLoadedIdentity(identity);
      setError(changed ? "branch_changed_refresh" : "");
      lastLoaded.current = Date.now();
      lastLoadedIdentity.current = identity;
    } catch (error) {
      if (generation !== loadGeneration.current || controller.signal.aborted) return;
      if ([401,403].includes((error as {status?:number}).status ?? 0)) {
        setRows([]); setLoadedIdentity(null);
        window.dispatchEvent(new CustomEvent("familytree-access-denied", {detail:{treeId}}));
      }
      throw error;
    }
  }, [endpoint, investigationId, treeId, identity]);
  useEffect(() => {
    const sameIdentity = lastLoadedIdentity.current === identity;
    const timer = active && (!sameIdentity || Date.now() - lastLoaded.current >= 30_000) ? window.setTimeout(() => {
      void load(sameIdentity && lastLoaded.current > 0).catch((e) => setError(e.message));
    }, 0) : undefined;
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      // This ref is a request generation counter, not a DOM node.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      loadGeneration.current++;
      loadController.current?.abort();
    };
  }, [load, active, identity]);
  async function prepare() {
    setBusy(true);
    setError("");
    try {
      const data = await request(endpoint, {
        action: "prepare",
        investigationId,
      });
      await load();
      if (!data.branch)
        setError(
          locale === "pl" ? polishUi("No connected branch yet. Search or inspect more nineteenth-century records.") : (nl
            ? "Nog geen verbonden familietak. Zoek of bekijk meer negentiende-eeuwse akten."
            : "No connected branch yet. Search or inspect more nineteenth-century records."),
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function toggleDiscovery() {
    setBusy(true);
    setError("");
    try {
      await request(`/api/trees/${treeId}/records/discovery`, { enabled: !enabled });
      setEnabled(!enabled);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!loaded) return (
    <div className="rounded-xl border border-stone-200 bg-white p-5">
      {error ? <p role="alert" className="text-sm text-red-800">{locale === "pl" ? polishUi("Could not load branch discovery.") : (nl ? "Ontdekkingen konden niet worden geladen." : "Could not load branch discovery.")}</p> :
        <p role="status" className="text-sm text-stone-500">{locale === "pl" ? polishUi("Loading branch discovery…") : (nl ? "Ontdekkingen laden…" : "Loading branch discovery…")}</p>}
      {error && <button type="button" className={`${button} mt-3`} onClick={() => { setError(""); void load().catch((e) => setError(e.message)); }}>{locale === "pl" ? polishUi("Try again") : (nl ? "Opnieuw proberen" : "Try again")}</button>}
    </div>
  );
  if (!available) return investigationId ? null : <p className="text-sm text-stone-500">{locale === "pl" ? polishUi("Branch discovery is not available for this tree.") : (nl ? "Familietakken ontdekken is niet beschikbaar voor deze stamboom." : "Branch discovery is not available for this tree.")}</p>;
  return (
    <section
      data-perf-ready="true"
      className="space-y-6"
      aria-label={locale === "pl" ? polishUi("Branch discoveries") : (nl ? "Familietakken ontdekken" : "Branch discoveries")}
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">
            {locale === "pl" ? polishUi("New connections") : (nl ? "Nieuwe verbindingen" : "New connections")}
          </p>
          <h3 className="mt-2 font-serif text-2xl text-emerald-950 sm:text-3xl">
            {locale === "pl" ? polishUi("Discover missing family branches") : (nl ? "Ontdek ontbrekende familietakken" : "Discover missing family branches")}
          </h3>
          <p className="mt-3 max-w-xl text-sm leading-6 text-stone-500">
            {locale === "pl" ? polishUi("Follow new leads in historical records. Check the evidence and decide which relatives belong in your tree.") : (nl
              ? "Volg nieuwe sporen in historische akten. Controleer de bronnen en beslis welke familieleden bij jouw stamboom horen."
              : "Follow new leads in historical records. Check the evidence and decide which relatives belong in your tree.")}
          </p>
        </div>
        {investigationId && (
          <button type="button" className={primary} disabled={busy || running} onClick={() => void prepare()}>
            {busy ? (locale === "pl" ? polishUi("Preparing…") : (nl ? "Voorbereiden…" : "Preparing…")) : (locale === "pl" ? polishUi("Prepare branch") : (nl ? "Familietak voorbereiden" : "Prepare branch"))}
          </button>
        )}
      </div>
      {!investigationId && (
        <>
          <ol className="grid gap-5 sm:grid-cols-3">
            {[
              [locale === "pl" ? polishUi("Start with an ancestor") : (nl ? "Een voorouder als start" : "Start with an ancestor"), locale === "pl" ? polishUi("We choose one ancestor to research in Dutch historical records.") : (nl ? "We kiezen één voorouder om in Nederlandse akten te onderzoeken." : "We choose one ancestor to research in Dutch historical records.")],
              [locale === "pl" ? polishUi("Find the connections") : (nl ? "De verbanden vinden" : "Find the connections"), locale === "pl" ? polishUi("People and relationships in the evidence become a proposed family branch.") : (nl ? "Personen en relaties uit de bronnen vormen een voorgestelde familietak." : "People and relationships in the evidence become a proposed family branch.")],
              [locale === "pl" ? polishUi("You decide") : (nl ? "Jij beslist" : "You decide"), locale === "pl" ? polishUi("Review the sources and choose what to add. Every addition needs your review.") : (nl ? "Bekijk de bronnen en kies wat wordt toegevoegd. Niets gebeurt zonder jouw beoordeling." : "Review the sources and choose what to add. Every addition needs your review.")],
            ].map(([title, description], index) => (
              <li key={title} className="text-sm">
                <span aria-hidden="true" className="mb-3 flex h-8 w-8 items-center justify-center rounded-full border border-emerald-900/15 bg-white text-xs font-semibold text-emerald-800">{index + 1}</span>
                <h4 className="font-semibold text-stone-800">{title}</h4>
                <p className="mt-1.5 text-xs leading-5 text-stone-500">{description}</p>
              </li>
            ))}
          </ol>
          <div className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
            <div className="flex items-start justify-between gap-5">
              <div>
                <h4 className="text-sm font-semibold text-stone-900">{locale === "pl" ? polishUi("Automatic research") : (nl ? "Automatisch onderzoek" : "Automatic research")}</h4>
                <p id={descriptionId} className="mt-2 max-w-lg text-sm leading-6 text-stone-500">
                  {locale === "pl" ? polishUi("One ancestor to begin with, then up to two investigations per week. You can turn this off at any time.") : (nl ? "Eerst één voorouder, daarna maximaal twee onderzoeken per week. Je kunt dit op elk moment uitschakelen." : "One ancestor to begin with, then up to two investigations per week. You can turn this off at any time.")}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-label={locale === "pl" ? polishUi("Automatic research") : (nl ? "Automatisch onderzoek" : "Automatic research")}
                aria-describedby={descriptionId}
                disabled={busy || (!enabled && !queueReady)}
                onClick={() => void toggleDiscovery()}
                className={`inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 ${enabled ? "bg-emerald-800" : "bg-stone-300"}`}
              >
                <span aria-hidden="true" className={`h-5 w-5 rounded-full bg-white shadow-sm ${enabled ? "translate-x-5" : ""}`} />
              </button>
            </div>
            <p role="status" className="mt-4 flex items-center gap-2 border-t border-stone-100 pt-4 text-xs text-stone-600">
              <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${enabled ? "bg-emerald-600" : "bg-stone-400"}`} />
              {busy ? (locale === "pl" ? polishUi("Saving…") : (nl ? "Opslaan…" : "Saving…")) : enabled ? (locale === "pl" ? polishUi("On · new investigations are scheduled automatically") : (nl ? "Ingeschakeld · nieuwe onderzoeken worden automatisch gepland" : "On · new investigations are scheduled automatically")) : (locale === "pl" ? polishUi("Off · turn on to discover new leads") : (nl ? "Uitgeschakeld · schakel in om nieuwe sporen te vinden" : "Off · turn on to discover new leads"))}
            </p>
            {!queueReady && <p className="mt-3 text-xs text-amber-800">{locale === "pl" ? polishUi("Automatic research is currently unavailable.") : (nl ? "Automatisch onderzoek is momenteel niet beschikbaar." : "Automatic research is currently unavailable.")}</p>}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-800">
          {errors[error]?.[nl ? 1 : 0] ?? error}
        </p>
      )}
      {!investigationId && (
        <div>
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-sm font-semibold text-stone-800">{locale === "pl" ? polishUi("Discovered branches") : (nl ? "Ontdekte familietakken" : "Discovered branches")} <span className="ml-2 rounded-full bg-stone-200/70 px-2 py-0.5 text-xs text-stone-600">{rows.length}</span></h4>
            <button type="button" className="rounded-lg px-2 py-1 text-xs text-emerald-800 hover:bg-emerald-50 disabled:opacity-50" disabled={busy} onClick={async () => { setBusy(true); setError(""); try { await load(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>{locale === "pl" ? polishUi("Refresh") : (nl ? "Vernieuwen" : "Refresh")}</button>
          </div>
          {rows.length === 0 && <div className="mt-3 rounded-xl border border-dashed border-stone-300 p-6 text-center">
            <p className="text-sm font-medium text-stone-700">{locale === "pl" ? polishUi("No branches to review yet") : (nl ? "Nog geen familietakken om te beoordelen" : "No branches to review yet")}</p>
            <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-stone-500">{enabled ? (locale === "pl" ? polishUi("Proposed branches will appear here when research finds new connections.") : (nl ? "Voorgestelde familietakken verschijnen hier zodra het onderzoek nieuwe verbindingen oplevert." : "Proposed branches will appear here when research finds new connections.")) : (locale === "pl" ? polishUi("Turn on automatic research, or prepare a branch from one of your investigations.") : (nl ? "Schakel automatisch onderzoek in, of bereid een familietak voor vanuit een van je onderzoeken." : "Turn on automatic research, or prepare a branch from one of your investigations."))}</p>
          </div>}
        </div>
      )}
      {rows.map((row) => (
        <BranchCard
          key={`${row.id}:${row.version}:${row.status}`}
          row={row}
          endpoint={endpoint}
          treeId={treeId}
          onChanged={load}
          nl={nl}
        />
      ))}
    </section>
  );
}
function BranchCard({
  row,
  endpoint,
  treeId,
  onChanged,
  nl,
}: {
  row: BranchRow;
  endpoint: string;
  treeId: string;
  onChanged: () => Promise<void>;
  nl: boolean;
}) {
  const translate = useT();
  const [selections, setSelections] = useState(row.selections),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [undoReady, setUndoReady] = useState(false),
    [partialUndo, setPartialUndo] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [latest, setLatest] = useState<BranchRow | null>(null);
  const version = useRef(row.version),
    queue = useRef(Promise.resolve()),
    failed = useRef(false);
  const p = row.proposal,
    editable = ["review", "deferred"].includes(row.status);
  const selected = (id: string) =>
    ["create", "match"].includes(selections.identities[id]?.decision);
  const source = (id: string) => p.sources.find((e) => e.id === id);
  async function handleFailure(error: unknown) {
    setMessage((error as Error).message);
    if ((error as { status?: number }).status !== 409) return;
    failed.current = true;
    setSaveFailed(true);
    setLatest(null);
    try {
      const data = await request(
        endpoint + `?investigation=${row.investigation_id}`,
      );
      setLatest(
        data.branches?.find((branch: BranchRow) => branch.id === row.id) ??
          null,
      );
    } catch {
      // Keep the local selections and block writes if the refresh fails.
    }
  }
  async function retrySave() {
    if (!latest || JSON.stringify(latest.proposal) !== JSON.stringify(p))
      return;
    await queue.current;
    version.current = latest.version;
    failed.current = false;
    setSaveFailed(false);
    setLatest(null);
    save(selections);
  }
  function save(next: BranchSelections) {
    setSelections(next);
    setMessage(nl ? "Opslaan…" : "Saving…");
    queue.current = queue.current.then(async () => {
      if (failed.current) return;
      try {
        const data = await request(endpoint, {
          action: "save",
          id: row.id,
          version: version.current,
          selections: next,
        });
        version.current = data.branch.version;
        setMessage(nl ? "Beoordeling opgeslagen" : "Review saved");
      } catch (e) {
        failed.current = true;
        setSaveFailed(true);
        await handleFailure(e);
      }
    });
  }
  function identity(
    id: string,
    change: Partial<BranchSelections["identities"][string]>,
  ) {
    const next = {
      ...selections,
      identities: {
        ...selections.identities,
        [id]: { ...selections.identities[id], ...change },
      },
    };
    if (change.decision || change.personId !== undefined) {
      next.relations = next.relations.filter(
        (key) =>
          !p.relations.some(
            (r) => r.id === key && (r.person1Ref === id || r.person2Ref === id),
          ),
      );
      next.events = next.events.filter(
        (key) => !p.events.some((e) => e.id === key && e.personRef === id),
      );
    }
    save(next);
  }
  async function exportPacket() {
    await queue.current;
    if (failed.current) {
      setMessage("branch_changed_refresh");
      return;
    }
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              format: "stamboom-branch-v1",
              exportedAt: new Date().toISOString(),
              branch: { ...row, selections, version: version.current },
              notice:
                "Proposals require review. Approval records a user decision, not independently established genealogical proof. Reversal status must be considered when interpreting applied identities.",
            },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `branch-${row.id}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function approve() {
    setBusy(true);
    try {
      await queue.current;
      if (failed.current) throw new Error("branch_changed_refresh");
      const data = await request(endpoint, {
        action: "save",
        id: row.id,
        version: version.current,
        selections,
      });
      version.current = data.branch.version;
      if (data.validation) throw new Error(data.validation);
      await request(endpoint, {
        action: "approve",
        id: row.id,
        version: version.current,
      });
      await onChanged();
    } catch (e) {
      await handleFailure(e);
    } finally {
      setBusy(false);
    }
  }
  async function undo(commit: boolean) {
    setBusy(true);
    try {
      const data = await request(endpoint, {
        action: "undo",
        id: row.id,
        commit,
        preserve: commit && partialUndo,
      });
      if (data.result.undone) {
        await onChanged();
        return;
      }
      if (data.result.conflicts.length) {
        setUndoReady(data.result.reversibleRows > 0);
        setPartialUndo(true);
        setMessage(
          (nl ? "Behouden onderdelen: " : "Preserved entities: ") +
            data.result.preservedTables
              .map(
                (table: string) =>
                  entityLabels[table]?.[nl ? 1 : 0] ??
                  (nl ? "gerelateerde gegevens" : "related records"),
              )
              .join(", ") +
            ". " +
            data.result.reversibleRows +
            (nl
              ? " wijzigingen kunnen worden teruggedraaid. "
              : " changes can be reversed. ") +
            (nl
              ? "Latere wijzigingen of afhankelijke gegevens verhinderen veilig terugdraaien. De tak blijft behouden; bekijk de wijzigingsgeschiedenis."
              : "Later edits or dependent records prevent a safe reversal. The branch is preserved; inspect its change history."),
        );
      } else {
        setUndoReady(true);
        setPartialUndo(false);
        setMessage(
          nl
            ? "Deze toevoeging kan veilig worden teruggedraaid. Onderzoeksbronnen blijven bewaard."
            : "This addition can be reversed. Research evidence will be retained.",
        );
      }
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const newCount = Object.values(selections.identities).filter(
    (c) => c.decision === "create",
  ).length;
  const existingCount = Object.values(selections.identities).filter(
    (c) => c.decision === "match",
  ).length;
  return (
    <article className="min-w-0 rounded-xl border border-neutral-200 bg-white p-4">
      <h4 className="font-semibold">
        {(nl ? "Familie van " : "Family of ") +
          (p.identities.find((i) =>
            i.candidates.some((c) => c.personId === p.anchorId),
          )?.name ?? (nl ? "de voorouder" : "the ancestor"))}
      </h4>
      <p className="mt-1 text-sm text-neutral-600">
        {p.identities.length}{" "}
        {nl
          ? "personen in de voorgestelde tak"
          : "people in this proposed branch"}
      </p>
      <p className="mt-1 text-sm text-neutral-600">
        {newCount}{" "}
        {nl
          ? newCount === 1
            ? "nieuwe persoon"
            : "nieuwe personen"
          : newCount === 1
            ? "new person"
            : "new people"}{" "}
        · {existingCount}{" "}
        {nl
          ? existingCount === 1
            ? "bestaande persoon met bronnen"
            : "bestaande personen met bronnen"
          : existingCount === 1
            ? "existing person with evidence"
            : "existing people with evidence"}{" "}
        · {p.originCount} {nl ? "archiefverwijzingen" : "archival references"}
      </p>
      {p.warnings.map((w) => (
        <p key={w} className="mt-2 text-sm text-amber-900">
          {nl ? (dutchWarnings[w] ?? w) : w}
        </p>
      ))}
      <button className={`${button} mt-3`} onClick={() => void exportPacket()}>
        {nl ? "Onderzoekspakket downloaden" : "Download research packet"}
      </button>
      <BranchMap proposal={p} selections={selections} nl={nl} />
      {editable ? (
        <details className="mt-3" open>
          <summary className="cursor-pointer text-sm font-medium">
            {nl
              ? "Personen, relaties en wijzigingen beoordelen"
              : "Review people, relationships and changes"}
          </summary>
          <p className="my-3 text-sm text-amber-900">
            {nl
              ? "Identiteiten zijn voorstellen, geen bewezen conclusies. Controleer ook samengevoegde vermeldingen en naamgenoten."
              : "Identities are proposals, not proven conclusions. Check grouped mentions and competing namesakes."}
          </p>
          <fieldset disabled={busy || saveFailed} className="min-w-0 space-y-4">
            {p.identities.map((i) => {
              const c = selections.identities[i.id];
              return (
                <div
                  key={i.id}
                  id={`branch-person-${i.id}`}
                  className="min-w-0 rounded-lg border border-neutral-200 p-3"
                >
                  <strong className="text-sm">{i.name}</strong>
                  <span className="ml-2 text-xs text-neutral-500">
                    {i.mentions.length} {nl ? "vermeldingen" : "mentions"}
                  </span>
                  {(i.conflicts.length > 0 || i.alternatives.length > 0) && (
                    <p className="mt-1 text-sm text-amber-900">
                      {nl
                        ? "Controleer afwijkende gegevens of andere personen met dezelfde naam."
                        : "Check conflicting facts or other people with the same name."}
                    </p>
                  )}
                  <label className="mt-2 block text-sm">
                    {nl ? "Identiteit" : "Identity"}
                    <select
                      className="mt-1 block w-full min-w-0 rounded border border-neutral-300 p-2"
                      value={
                        c.decision === "match" ? (c.personId ?? "") : c.decision
                      }
                      onChange={(e) => {
                        const v = e.target.value;
                        identity(i.id, {
                          decision: ["create", "skip", "unresolved"].includes(v)
                            ? (v as "create" | "skip" | "unresolved")
                            : "match",
                          personId: ["create", "skip", "unresolved"].includes(v)
                            ? null
                            : v,
                          confirmed: false,
                        });
                      }}
                    >
                      <option value="unresolved">
                        {nl ? "Nog niet vastgesteld" : "Unresolved"}
                      </option>
                      <option value="skip">{nl ? "Overslaan" : "Skip"}</option>
                      <option value="create">
                        {nl ? "Nieuwe persoon" : "New person"}
                      </option>
                      {i.candidates.map((v) => (
                        <option key={v.personId} value={v.personId}>
                          {v.name} {v.birth ?? ""}{" "}
                          {v.personId === p.anchorId
                            ? nl
                              ? "(startvoorouder)"
                              : "(starting ancestor)"
                            : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <details className="my-2 text-sm">
                    <summary>
                      {nl
                        ? "Bronnen en voorgestelde velden"
                        : "Sources and proposed fields"}
                    </summary>
                    {i.mentions.map((m) => (
                      <p key={`${m.evidenceId}:${m.ref}`} className="mt-2">
                        <a
                          className="underline"
                          href={
                            source(m.evidenceId)?.plan?.source.url ||
                            source(m.evidenceId)?.hit.url ||
                            undefined
                          }
                          target="_blank"
                          rel="noreferrer"
                        >
                          {source(m.evidenceId)?.hit.title}
                        </a>{" "}
                        ·{" "}
                        {
                          source(m.evidenceId)?.plan?.persons.find(
                            (x) => x.ref === m.ref,
                          )?.displayName
                        }
                      </p>
                    ))}
                    {Object.entries(i.fields)
                      .filter(([f]) => f !== "alive")
                      .map(([f, values]) => (
                        <div key={f} className="mt-2">
                          <label>
                            {personFieldLabel(
                              f as Parameters<typeof personFieldLabel>[0],
                              translate,
                            )}
                            <select
                              className="mt-1 block w-full min-w-0 rounded border border-neutral-300 p-1"
                              value={c.fields[f] ?? ""}
                              onChange={(e) => {
                                const fields = { ...c.fields };
                                if (e.target.value) fields[f] = e.target.value;
                                else delete fields[f];
                                identity(i.id, {
                                  fields,
                                  overwrite: c.overwrite.filter(
                                    (f) => f in fields,
                                  ),
                                  confirmed: false,
                                });
                              }}
                            >
                              <option value="">
                                {nl ? "Niet toevoegen" : "Do not add"}
                              </option>
                              {values.map((v, n) => (
                                <option
                                  key={`${v.evidenceId}:${n}`}
                                  value={v.evidenceId}
                                >
                                  {String(v.value)} —{" "}
                                  {source(v.evidenceId)?.hit.title}
                                </option>
                              ))}
                            </select>
                          </label>
                          {c.decision === "match" && c.fields[f] && (
                            <label className="ml-2 inline-flex gap-1">
                              <input
                                type="checkbox"
                                checked={c.overwrite.includes(f)}
                                onChange={(e) =>
                                  identity(i.id, {
                                    overwrite: e.target.checked
                                      ? [...c.overwrite, f]
                                      : c.overwrite.filter((x) => x !== f),
                                    confirmed: false,
                                  })
                                }
                              />
                              {nl
                                ? "Bestaande waarde vervangen"
                                : "Replace existing value"}
                            </label>
                          )}
                          {c.decision === "match" &&
                            i.candidates
                              .find((x) => x.personId === c.personId)
                              ?.conflicts.filter((x) => x.field === f)
                              .map((x) => (
                                <p key={x.field} className="text-amber-900">
                                  {nl ? "Huidig" : "Current"}: {x.current}
                                </p>
                              ))}
                        </div>
                      ))}
                  </details>
                  {i.mentions.length > 1 && (
                    <button
                      type="button"
                      className={button}
                      onClick={async () => {
                        await queue.current;
                        setBusy(true);
                        try {
                          await request(endpoint, {
                            action: "prepare",
                            investigationId: row.investigation_id,
                            split: i.mentions.map(
                              (m) => `${m.evidenceId}:${m.ref}`,
                            ),
                          });
                          await onChanged();
                        } catch (e) {
                          setMessage((e as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {nl
                        ? "Vermeldingen apart beoordelen (selecties worden gewist)"
                        : "Review mentions separately (clears selections)"}
                    </button>
                  )}
                  {p.identities.length > 1 && (
                    <label className="my-2 block text-sm">
                      {nl
                        ? "Samenvoegen met een andere groep (wist selecties)"
                        : "Combine with another group (clears selections)"}
                      <select
                        className="mt-1 block w-full min-w-0 rounded border border-neutral-300 p-2"
                        value=""
                        onChange={async (e) => {
                          const target = e.target.value;
                          if (!target) return;
                          setBusy(true);
                          try {
                            await queue.current;
                            await request(endpoint, {
                              action: "prepare",
                              investigationId: row.investigation_id,
                              merge: [i.id, target],
                            });
                            await onChanged();
                          } catch (error) {
                            setMessage((error as Error).message);
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <option value="">
                          {nl ? "Apart houden" : "Keep separate"}
                        </option>
                        {p.identities
                          .filter((other) => other.id !== i.id)
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              {other.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  {selected(i.id) && (
                    <label className="mt-2 flex gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={c.confirmed}
                        onChange={(e) =>
                          identity(i.id, { confirmed: e.target.checked })
                        }
                      />
                      {nl
                        ? "Ik heb deze identiteit en de gegroepeerde vermeldingen gecontroleerd."
                        : "I checked this identity and its grouped mentions."}
                    </label>
                  )}
                </div>
              );
            })}
            <div className="space-y-2">
              <h5 className="text-sm font-semibold">
                {nl
                  ? "Relaties — kies na controle van de bron"
                  : "Relationships — select after checking the source"}
              </h5>
              {p.relations.map((r) => (
                <div
                  key={r.id}
                  className="rounded border border-neutral-200 p-2"
                >
                  <label className="flex gap-2 text-sm">
                    <input
                      type="checkbox"
                      disabled={
                        !selected(r.person1Ref) || !selected(r.person2Ref)
                      }
                      checked={selections.relations.includes(r.id)}
                      onChange={(e) =>
                        save({
                          ...selections,
                          relations: e.target.checked
                            ? [...selections.relations, r.id]
                            : selections.relations.filter((x) => x !== r.id),
                        })
                      }
                    />
                    <span>
                      {p.identities.find((i) => i.id === r.person1Ref)?.name} →{" "}
                      {r.kind === "parent_child"
                        ? nl
                          ? "ouder"
                          : "parent"
                        : nl
                          ? "partner"
                          : "partner"}{" "}
                      → {p.identities.find((i) => i.id === r.person2Ref)?.name}
                    </span>
                  </label>
                  <details className="mt-1 text-xs">
                    <summary>{source(r.evidenceId)?.hit.title}</summary>
                    <p className="my-2">
                      {p.identities.find((i) => i.id === r.person1Ref)?.name} —{" "}
                      {r.kind === "parent_child"
                        ? nl
                          ? "kind van"
                          : "child of"
                        : nl
                          ? "partner van"
                          : "partner of"}{" "}
                      — {p.identities.find((i) => i.id === r.person2Ref)?.name}
                    </p>
                    {source(r.evidenceId)?.plan?.record.transcript && (
                      <blockquote className="my-2 border-l-2 pl-2 whitespace-pre-wrap">
                        {source(r.evidenceId)?.plan?.record.transcript.slice(
                          0,
                          1500,
                        )}
                      </blockquote>
                    )}
                    <a
                      className="underline"
                      href={source(r.evidenceId)?.plan?.source.url || undefined}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {nl ? "Open bron" : "Open source"}
                    </a>
                  </details>
                </div>
              ))}
            </div>
            <details>
              <summary className="text-sm">
                {nl ? "Gebeurtenissen" : "Events"}
              </summary>
              {p.events.map((e) => (
                <label key={e.id} className="mt-2 flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    disabled={!selected(e.personRef)}
                    checked={selections.events.includes(e.id)}
                    onChange={(v) =>
                      save({
                        ...selections,
                        events: v.target.checked
                          ? [...selections.events, e.id]
                          : selections.events.filter((x) => x !== e.id),
                      })
                    }
                  />
                  {p.identities.find((i) => i.id === e.personRef)?.name}:{" "}
                  {e.eventKind} {e.eventDateRaw} {e.placeText}
                </label>
              ))}
            </details>
          </fieldset>
          <div className="mt-4 flex flex-wrap gap-2">
            {saveFailed &&
              latest &&
              ["review", "deferred"].includes(latest.status) &&
              JSON.stringify(latest.proposal) === JSON.stringify(p) && (
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => void retrySave()}
                >
                  {nl
                    ? "Mijn keuzes opnieuw opslaan"
                    : "Retry saving my choices"}
                </button>
              )}
            <button
              className={primary}
              disabled={busy || saveFailed}
              onClick={() => void approve()}
            >
              {nl ? "Gekozen tak toevoegen" : "Add selected branch"}
            </button>
            <button
              className={button}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await queue.current;
                  await request(endpoint, {
                    action: "defer",
                    id: row.id,
                    version: version.current,
                  });
                  await onChanged();
                } catch (e) {
                  await handleFailure(e);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {nl ? "Later beoordelen" : "Review later"}
            </button>
          </div>
        </details>
      ) : row.status === "approved" ? (
        <div className="mt-3 flex flex-wrap gap-3">
          <a className={button} href={`/t/${treeId}/tree-v6/${p.anchorId}`}>
            {nl ? "Bekijk in stamboom" : "View in tree"}
          </a>
          <button
            className={button}
            disabled={busy}
            onClick={() => void undo(undoReady)}
          >
            {undoReady
              ? partialUndo
                ? nl
                  ? "Alleen veilige wijzigingen terugdraaien"
                  : "Undo only safe changes"
                : nl
                  ? "Terugdraaien bevestigen"
                  : "Confirm undo"
              : nl
                ? "Ontdekking terugdraaien"
                : "Undo discovery"}
          </button>
          <a className={button} href={`/t/${treeId}/changes`}>
            {nl ? "Wijzigingsgeschiedenis" : "Change history"}
          </a>
        </div>
      ) : (
        <p className="mt-2 text-sm">
          {["undone", "partially_undone"].includes(row.status)
            ? row.status === "partially_undone"
              ? nl
                ? "Veilige wijzigingen teruggedraaid; latere wijzigingen en afhankelijke gegevens behouden."
                : "Safe changes reversed; later edits and dependent records retained."
              : nl
                ? "Toevoeging teruggedraaid; onderzoek bewaard."
                : "Addition undone; research retained."
            : nl
              ? "Beoordeling is verouderd. Bereid de tak opnieuw voor."
              : "Review is stale. Prepare the branch again."}
        </p>
      )}
      {message && (
        <p role="status" className="mt-3 text-sm">
          {errors[message]?.[nl ? 1 : 0] ?? message}
        </p>
      )}
    </article>
  );
}
