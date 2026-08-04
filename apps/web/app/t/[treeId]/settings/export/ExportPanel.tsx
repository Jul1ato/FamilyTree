"use client";

import { useT } from "@/lib/i18n/context";

// The honesty manifest.
//
// An export that quietly leaves things out is worse than no export: the
// user believes they have a backup and finds out otherwise years later,
// usually when the original is gone. So everything the file cannot carry
// is stated here, before the download, in plain language — and so is the
// one thing people are most likely to be surprised by in the other
// direction, which is that hidden people ARE included.

interface Props {
  treeId: string;
  personCount: number;
  relationCount: number;
  hiddenCount: number;
}

export function ExportPanel({ treeId, personCount, relationCount, hiddenCount }: Props) {
  const t = useT();

  return (
    <div className="space-y-6 text-sm">
      <p className="text-neutral-600">{t("exportIntro")}</p>

      <section className="rounded border border-neutral-200 bg-white p-4">
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
          {t("exportIncludedHeading")}
        </h3>
        <ul className="list-disc space-y-1 pl-5 text-neutral-800">
          <li>{t("exportIncludedPersons", { n: personCount.toLocaleString() })}</li>
          <li>{t("exportIncludedRelations", { n: relationCount.toLocaleString() })}</li>
          <li>{t("exportIncludedEvents")}</li>
          <li>{t("exportIncludedSources")}</li>
          {hiddenCount > 0 ? (
            <li className="text-amber-800">
              {t("exportIncludedHidden", { n: hiddenCount.toLocaleString() })}
            </li>
          ) : null}
        </ul>
      </section>

      <section className="rounded border border-amber-200 bg-amber-50 p-4">
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-amber-800">
          {t("exportExcludedHeading")}
        </h3>
        <ul className="list-disc space-y-1 pl-5 text-neutral-800">
          <li>{t("exportExcludedMedical")}</li>
          <li>{t("exportExcludedPhotos")}</li>
          <li>{t("exportExcludedApproxDates")}</li>
          <li>{t("exportExcludedSameSex")}</li>
        </ul>
      </section>

      <div className="space-y-2">
        <a
          // A top-level navigation, never fetch(). The route is not in
          // middleware's auth-refresh skip list, so a session-less fetch
          // would receive a redirect to /login and read it as a 200 full
          // of HTML — a "successful" download of the login page.
          href={`/api/trees/${treeId}/export`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          {t("exportDownload")}
        </a>
        <p className="text-xs text-neutral-500">{t("exportMfaNote")}</p>
      </div>
    </div>
  );
}
