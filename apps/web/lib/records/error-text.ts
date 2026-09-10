import type { TranslationFn } from "@/lib/i18n/translations";

export function errorText(
  t: TranslationFn,
  error: string | undefined,
  status: number
): string {
  if (error === "rate_limited") return t("recRateLimited");
  if (error === "daily_limit") return t("recDailyLimit");
  if (error === "not_configured") return t("aiNotConfigured");
  if (error === "living_person") return t("recLivingPerson");
  if (error === "no_providers") return t("recNoProviders");
  if (error === "provider_unavailable") return t("findsResolveFailed");
  if (error === "not_found" || error === "record_invalid") return t("findsRecordUnavailable");
  if (error === "hint_decided") return t("findsAlreadyHandled");
  if (error === "scan_unreadable") return t("recScanUnreadable");
  if (error === "forbidden" || status === 403) return t("aiForbidden");
  if (error === "unauthorized" || status === 401) return t("aiSignedOut");
  return t("recExtractFailed");
}
