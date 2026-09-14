import { polishUi } from "@/lib/i18n/inline";
import { researchCopy } from "./copy";
export function researchJobFailure(code: string, locale: string): string {
  const t = researchCopy[locale === "pl" ? "pl" : locale === "nl" ? "nl" : "en"];
  if (code === "context_no_longer_visible" || code === "access_revoked")
    return t.stoppedVisibility;
  if (
    code === "context_incomplete" ||
    code === "context_unavailable_or_too_large"
  )
    return t.stoppedContext;
  const nl = locale === "nl";
  if (code.includes("daily_budget_reached"))
    return locale === "pl" ? polishUi("The daily allowance cannot cover this run. Choose a smaller maximum or try again tomorrow. Saved findings remain available.") : (nl
      ? "Het dagbudget is bereikt. Kies een kleiner maximum of probeer het morgen opnieuw. Opgeslagen resultaten blijven beschikbaar."
      : "The daily allowance cannot cover this run. Choose a smaller maximum or try again tomorrow. Saved findings remain available.");
  if (code === "step_limit_reached")
    return locale === "pl" ? polishUi("The search or AI-step limit was reached. Continue with an explicitly selected additional budget.") : (nl
      ? "De zoek- of stappenlimiet is bereikt. Je kunt doorgaan met een nieuw, expliciet gekozen budget."
      : "The search or AI-step limit was reached. Continue with an explicitly selected additional budget.");
  if (code === "geography_required")
    return locale === "pl" ? polishUi("The location is unclear. Add a country or place in the research scope. No AI request was made.") : (nl
      ? "De locatie is onduidelijk. Geef een land of plaats op bij het onderzoeksgebied. Er is geen AI-aanvraag gedaan."
      : "The location is unclear. Add a country or place in the research scope. No AI request was made.");
  if (code === "source_coverage_unavailable")
    return locale === "pl" ? polishUi("Suitable automated coverage is unavailable for this scope. Use the manual archive links or adjust the scope. These archives have not been automatically searched.") : (nl
      ? "Er is geen geschikte automatische bron voor dit onderzoeksgebied. Gebruik de handmatige archieflinks of pas het gebied aan. Deze archieven zijn niet automatisch doorzocht."
      : "Suitable automated coverage is unavailable for this scope. Use the manual archive links or adjust the scope. These archives have not been automatically searched.");
  if (code === "accounting_unavailable")
    return locale === "pl" ? polishUi("Usage accounting is temporarily unavailable. Pending reservations are retained and saved findings remain available.") : (nl
      ? "Kostenregistratie is tijdelijk niet beschikbaar. Openstaande reserveringen blijven behouden; opgeslagen resultaten zijn beschikbaar."
      : "Usage accounting is temporarily unavailable. Pending reservations are retained and saved findings remain available.");
  if (code === "provider_rejected")
    return locale === "pl" ? polishUi("The AI provider rejected the request. Check the API account configuration.") : (nl
      ? "De AI-aanbieder heeft de aanvraag geweigerd. Controleer de API-accountconfiguratie."
      : "The AI provider rejected the request. Check the API account configuration.");
  if (code === "archive_unavailable")
    return locale === "pl" ? polishUi("The archive is temporarily unavailable. The search did not complete. Retry when ready; earlier findings remain available.") : (nl
      ? "Het archief is tijdelijk niet beschikbaar. De zoekopdracht is niet voltooid. Probeer opnieuw; eerdere resultaten blijven behouden."
      : "The archive is temporarily unavailable. The search did not complete. Retry when ready; earlier findings remain available.");
  if (code === "provider_transient")
    return locale === "pl" ? polishUi("The AI provider is temporarily unavailable. Retry when ready; saved findings remain available.") : (nl
      ? "De AI-aanbieder is tijdelijk niet beschikbaar. Je kunt het opnieuw proberen; opgeslagen resultaten blijven behouden."
      : "The AI provider is temporarily unavailable. Retry when ready; saved findings remain available.");
  if (code === "budget_reached") return t.stoppedBudget;
  return t.stoppedOther;
}
