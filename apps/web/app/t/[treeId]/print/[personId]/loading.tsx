import { getLocale } from "@/lib/i18n/server";

export default async function PrintLoading() {
  const locale = await getLocale();
  return <div role="status" className="mx-auto max-w-3xl p-8 text-neutral-600">
    {locale === "en" ? "Preparing your family chart…" : "Je familiekaart wordt voorbereid…"}
  </div>;
}
