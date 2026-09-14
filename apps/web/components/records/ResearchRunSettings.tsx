"use client";
import { polishUi } from "@/lib/i18n/inline";
import { useState } from "react";
import {
  countryFromPlace,
  RunBudget,
  ScopeOverride,
  type ResearchScope,
  type GeographicOverride,
} from "@/lib/records/research/scope";
import { formatResearchCost } from "@/lib/records/research/cost";
import {
  researchButton,
  researchField,
  researchPrimary,
} from "./research-styles";
const copy = {
  pl: {
    scope: "Zakres badań", budget: "Maksymalny koszt tego badania (USD)", tier: "Szczegółowość badań",
    standard: "Standardowe", deep: "Szczegółowe", country: "Inny kraj (kod dwuliterowy, np. PL)",
    place: "Miejscowość lub region", from: "Od roku", to: "Do roku", automatic: "Użyj zapisanych danych",
    run: "Zbadaj z pomocą AI", continue: "Kontynuuj z tym dodatkowym limitem",
    limits: "Standardowe: 6 wyszukiwań, 10 dokumentów, 8 kroków AI. Szczegółowe: 30 wyszukiwań, 50 dokumentów, 24 kroki AI. Limit dzienny: 10 USD na drzewo i 50 USD łącznie. Zaplanowane badania mają osobny limit.",
    manual: "Tylko wyszukiwanie ręczne — bez przeszukiwania automatycznego",
    unknown: "Lokalizacja jest niejasna. Przed wyszukiwaniem dodaj kraj lub miejscowość.",
    lead: "Zapisane wskazówki geograficzne", cost: "Szacunkowe zużycie", pending: "Oczekująca rezerwacja",
    maximum: "Limit tego badania", sources: "Dostępne źródła automatyczne", none: "Brak dla tego zakresu",
    legacy: "Dawniej zarezerwowany budżet (nie rzeczywiste wydatki)",
    estimate: "Na podstawie liczby tokenów zgłoszonej przez dostawcę; to nie jest faktura. Nierozstrzygnięte żądania pozostają oczekujące.",
    noLead: "Nie zapisano wskazówek geograficznych.", queued: "W kolejce", running: "Badanie trwa",
    complete: "Badanie zakończone", partial: "Badanie zatrzymane z częściowymi wynikami", cancelled: "Badanie anulowane",
    saved: "Badanie zakończone", last: "Ostatni ukończony krok",
  },
  en: {
    scope: "Research scope",
    budget: "Maximum cost for this run (USD)",
    tier: "Research depth",
    standard: "Standard",
    deep: "Deep",
    country: "Country override (two-letter code, e.g. PL)",
    place: "Place or region",
    from: "From year",
    to: "To year",
    automatic: "Use recorded details",
    run: "Research with AI",
    continue: "Continue with this additional maximum",
    limits:
      "Standard: 6 searches, 10 documents, 8 AI steps. Deep: 30 searches, 50 documents, 24 AI steps. Daily maximum: $10 per tree and $50 overall. Scheduled research keeps its own allowance.",
    manual: "Manual search only — not automatically searched",
    unknown: "Location is unclear. Add a country or location before searching.",
    lead: "Recorded geographic leads",
    cost: "Estimated usage",
    pending: "Pending reservation",
    maximum: "Run maximum",
    sources: "Available automated sources",
    none: "None for this scope",
    legacy: "Historical reserved budget (not actual spending)",
    estimate:
      "Based on provider-reported tokens; not an invoice. Uncertain requests remain pending.",
    noLead: "No geographic lead recorded.",
    queued: "Queued",
    running: "Researching",
    complete: "Research completed",
    partial: "Research stopped with partial results",
    cancelled: "Research cancelled",
    saved: "Research finished",
    last: "Last completed step",
  },
  nl: {
    scope: "Onderzoeksgebied",
    budget: "Maximale kosten voor deze ronde (USD)",
    tier: "Onderzoeksdiepte",
    standard: "Standaard",
    deep: "Uitgebreid",
    country: "Land aanpassen (tweelettercode, bijv. PL)",
    place: "Plaats of regio",
    from: "Vanaf jaar",
    to: "Tot jaar",
    automatic: "Gebruik vastgelegde gegevens",
    run: "Onderzoek met AI",
    continue: "Doorgaan met dit extra maximum",
    limits:
      "Standaard: 6 zoekopdrachten, 10 documenten, 8 AI-stappen. Uitgebreid: 30 zoekopdrachten, 50 documenten, 24 AI-stappen. Dagmaximum: $10 per stamboom en $50 totaal. Gepland onderzoek behoudt zijn eigen limiet.",
    manual: "Alleen handmatig zoeken — niet automatisch doorzocht",
    unknown:
      "Locatie is onduidelijk. Voeg een land of plaats toe voordat je zoekt.",
    lead: "Vastgelegde geografische aanwijzingen",
    cost: "Geschatte gebruikskosten",
    pending: "Openstaande reservering",
    maximum: "Maximum per ronde",
    sources: "Beschikbare automatische bronnen",
    none: "Geen voor dit gebied",
    legacy: "Historisch gereserveerd budget (geen werkelijke kosten)",
    estimate:
      "Gebaseerd op tokens van de aanbieder; geen factuur. Onzekere aanvragen blijven gereserveerd.",
    noLead: "Geen geografische aanwijzing vastgelegd.",
    queued: "In de wachtrij",
    running: "Bezig met onderzoek",
    complete: "Onderzoek voltooid",
    partial: "Onderzoek gestopt met gedeeltelijke resultaten",
    cancelled: "Onderzoek geannuleerd",
    saved: "Onderzoek beëindigd",
    last: "Laatst voltooide stap",
  },
};
export function ResearchRunSettings({
  scope,
  locale,
  busy,
  continuing,
  onRun,
}: {
  scope: ResearchScope;
  locale: string;
  busy: boolean;
  continuing: boolean;
  onRun: (
    tier: "standard" | "deep",
    budgetCents: number,
    override: GeographicOverride,
  ) => void;
}) {
  const t = copy[locale === "pl" ? "pl" : locale === "nl" ? "nl" : "en"];
  const [tier, setTier] = useState<"standard" | "deep">("standard"),
    [budget, setBudget] = useState("0.50"),
    [country, setCountry] = useState(""),
    [place, setPlace] = useState(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const cents = Number(budget) * 100;
  const parsedBudget = RunBudget.safeParse(Math.round(cents));
  const override = ScopeOverride.safeParse({
    country,
    place,
    yearFrom: from ? Number(from) : null,
    yearTo: to ? Number(to) : null,
  });
  const valid =
    budget.trim() !== "" &&
    Math.abs(cents - Math.round(cents)) < 0.00001 &&
    parsedBudget.success &&
    override.success;
  const selectedCountry = country || countryFromPlace(place);
  const selectedCountries = selectedCountry
    ? [selectedCountry]
    : scope.countries;
  const enabledProviders = scope.availableProviders ?? scope.automated;
  const automated = [
    ...(selectedCountries.some((c) => c === "NL" || c === "BE") &&
    enabledProviders.includes("openarch")
      ? ["openarch"]
      : []),
    ...(selectedCountries.length && enabledProviders.includes("wikitree")
      ? ["wikitree"]
      : []),
  ];
  const showPolish = selectedCountries.includes("PL");
  return (
    <section className="mt-4 space-y-3" aria-label={t.scope}>
      <p className="font-medium">
        {scope.target.name} · {scope.objective}
      </p>
      <p className="text-sm">
        {t.lead}: {scope.leads.map((l) => l.text).join("; ") || t.noLead}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          {t.country}
          <input
            className={researchField}
            value={country}
            placeholder={t.automatic}
            maxLength={2}
            disabled={busy}
            onChange={(e) => setCountry(e.target.value.toUpperCase())}
          />
        </label>
        <label className="text-sm">
          {t.place}
          <input
            className={researchField}
            value={place}
            maxLength={100}
            disabled={busy}
            onChange={(e) => setPlace(e.target.value)}
          />
        </label>
        <label className="text-sm">
          {t.from}
          <input
            type="number"
            min={1000}
            max={2200}
            className={researchField}
            value={from}
            placeholder={String(scope.yearFrom ?? "")}
            disabled={busy}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="text-sm">
          {t.to}
          <input
            type="number"
            min={1000}
            max={2200}
            className={researchField}
            value={to}
            placeholder={String(scope.yearTo ?? "")}
            disabled={busy}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <label className="text-sm">
          {t.tier}
          <select
            className={researchField}
            disabled={busy}
            value={tier}
            onChange={(e) => {
              const value = e.target.value as "standard" | "deep";
              setTier(value);
              setBudget(value === "deep" ? "3.00" : "0.50");
            }}
          >
            <option value="standard">{t.standard}</option>
            <option value="deep">{t.deep}</option>
          </select>
        </label>
        <label className="text-sm">
          {t.budget}
          <input
            type="number"
            min="0.10"
            max="10"
            step="0.01"
            value={budget}
            className={researchField}
            disabled={busy}
            onChange={(e) => setBudget(e.target.value)}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        {[0.5, 2, 3, 5, 10].map((amount) => (
          <button
            type="button"
            className={researchButton}
            disabled={busy}
            key={amount}
            onClick={() => setBudget(amount.toFixed(2))}
          >
            ${amount.toFixed(2)}
          </button>
        ))}
      </div>
      <p className="text-xs text-neutral-600">{t.limits}</p>
      <p className="text-xs">
        {t.sources}: {automated.length ? automated.join(", ") : t.none}
      </p>
      {!scope.countries.length && !country && !place && (
        <p role="status" className="text-sm">
          {t.unknown}
        </p>
      )}
      {showPolish && (
        <div className="text-sm">
          <p>{t.manual}</p>
          <a
            className="underline mr-4"
            href="https://www.szukajwarchiwach.gov.pl/"
            target="_blank"
            rel="noreferrer"
          >
            Szukaj w Archiwach
          </a>
          <a
            className="underline"
            href="https://geneteka.genealodzy.pl/"
            target="_blank"
            rel="noreferrer"
          >
            Geneteka
          </a>
          <p>
            {scope.target.name} ·{" "}
            {place || scope.leads.find((l) => l.country === "PL")?.text}
          </p>
        </div>
      )}
      <button
        type="button"
        className={researchPrimary}
        disabled={busy || !valid}
        onClick={() => {
          if (valid && override.success)
            onRun(tier, Math.round(cents), override.data);
        }}
      >
        {continuing ? t.continue : t.run}
      </button>
    </section>
  );
}
export type ResearchJobCost = {
  status: string;
  locale?: string;
  research_scope?: ResearchScope;
  accounting_version?: number;
  reserved_cents: number;
  cost_nanos?: number;
  pending_nanos?: number;
  budget_cents?: number;
  providerUsage?: Array<{ provider: string; cost_nanos: number }>;
};
export function ResearchCostStatus({
  job,
  locale,
  lastStep,
}: {
  job: ResearchJobCost;
  locale: string;
  lastStep?: string;
}) {
  const t = copy[locale === "pl" ? "pl" : locale === "nl" ? "nl" : "en"];
  const status =
    job.status in t
      ? t[
          job.status as
            | "queued"
            | "running"
            | "complete"
            | "partial"
            | "cancelled"
        ]
      : t.saved;
  return (
    <div className="mt-3 space-y-1 text-xs" role="status" aria-live="polite">
      <p>{status}</p>
      {lastStep && (
        <p>
          {t.last}:{" "}
          {(
            {
              en: {
                search: "Archive search",
                hydrate: "Document retrieval",
                read: "Document reading",
                assess: "Evidence assessment",
                finish: "Conclusion",
                translate: "Translation",
              },
              pl: { search: "Wyszukiwanie w archiwach", hydrate: "Pobranie dokumentu", read: "Odczyt dokumentu", assess: "Ocena dowodów", finish: "Wnioski", translate: "Tłumaczenie" },
              nl: {
                search: "Archiefzoekopdracht",
                hydrate: "Document opgehaald",
                read: "Document gelezen",
                assess: "Bewijs beoordeeld",
                finish: "Conclusie",
                translate: "Vertaling",
              },
            }[locale === "pl" ? "pl" : locale === "nl" ? "nl" : "en"] as Record<string, string>
          )[lastStep] ?? t.saved}
        </p>
      )}
      {job.research_scope && (
        <p>
          {t.scope}: {job.research_scope.target.name} ·{" "}
          {job.research_scope.countries.join(", ")} ·{" "}
          {job.research_scope.yearFrom ?? "?"}–
          {job.research_scope.yearTo ?? "?"} ·{" "}
          {job.locale === "pl" ? "Polski" : job.locale === "nl" ? "Nederlands" : "English"}
        </p>
      )}
      {job.accounting_version === 2 ? (
        <>
          <p>
            {t.cost}: {formatResearchCost(job.cost_nanos ?? 0)} · {t.pending}:{" "}
            {formatResearchCost(job.pending_nanos ?? 0)} · {t.maximum}:{" "}
            {formatResearchCost((job.budget_cents ?? 0) * 1e7)}
          </p>
          <p>
            {job.providerUsage
              ?.map((p) => `${p.provider}: ${formatResearchCost(p.cost_nanos)}`)
              .join(" · ")}
          </p>
          <p>{t.estimate}</p>
        </>
      ) : (
        <p>
          {t.legacy}: ${(job.reserved_cents / 100).toFixed(2)}
        </p>
      )}
    </div>
  );
}
