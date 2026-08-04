import Link from "next/link";
import { ImportForm } from "./ImportForm";
import { getT } from "@/lib/i18n/server";

// Server actions POSTed to a page run under that page's segment config, so
// this is the ceiling for both import actions.
//
// It was missing entirely, which made the HZB action's 30-second parse
// timeout unreachable: the platform's default limit killed the function
// first, and a file slow enough to need the timeout got a dead connection
// instead of an error message. The GEDCOM action's own 50-second deadline
// sits inside this, leaving room to roll back before the platform cuts in.
export const maxDuration = 60;

export default async function ImportTreePage() {
  const t = await getT();

  return (
    <main className="mx-auto max-w-xl p-6">
      <div className="mb-6 flex items-baseline justify-between">
        <h1 className="text-xl font-semibold">{t("importAFamilyTree")}</h1>
        <Link href="/trees" className="text-sm text-neutral-500 underline">
          {t("back")}
        </Link>
      </div>

      <p className="mb-2 text-sm text-neutral-600">
        {t("importDescBefore")}{" "}
        <code className="rounded bg-neutral-100 px-1 text-xs">.hzb</code>{" "}
        {t("importDescAfter")}
      </p>

      <p className="mb-4 text-sm text-neutral-600">{t("importDescGedcom")}</p>

      <ImportForm />
    </main>
  );
}
