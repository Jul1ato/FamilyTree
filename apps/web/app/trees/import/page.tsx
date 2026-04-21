import Link from "next/link";
import { ImportForm } from "./ImportForm";
import { getT } from "@/lib/i18n/server";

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

      <p className="mb-4 text-sm text-neutral-600">
        {t("importDescBefore")}{" "}
        <code className="rounded bg-neutral-100 px-1 text-xs">.hzb</code>{" "}
        {t("importDescAfter")}
      </p>

      <ImportForm />
    </main>
  );
}
