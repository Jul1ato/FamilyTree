"use client";

import Link from "next/link";
import type { WarningCode } from "@familytree/gedcom";
import { useT } from "@/lib/i18n/context";
import type { TranslationKey } from "@/lib/i18n/translations";
import type { GedcomImportStats } from "./actions";

// The import report, shown in place rather than flashed for 800ms before a
// redirect. The HZB flow computes a quality report and throws it away; this
// one is the whole point of the "never silently drop data" rule — if
// something in the file did not map, this is where the user finds out,
// while they still have the original open in another program.
//
// Warnings arrive as codes plus parameters, never prose, so the same
// persisted report renders correctly in either language.

interface Props {
  treeId: string;
  stats: GedcomImportStats;
  elapsedMs: number;
}

type Sample = Record<string, unknown> & { line?: number };

export function GedcomReport({ treeId, stats, elapsedMs }: Props) {
  const t = useT();
  const c = stats.counts;

  const skipped: string[] = [];
  if (c.relationsOrphaned > 0) {
    skipped.push(t("gedcomSkippedOrphanRelations", { n: c.relationsOrphaned }));
  }
  if (c.relationsDeduped > 0) {
    skipped.push(t("gedcomSkippedDuplicateRelations", { n: c.relationsDeduped }));
  }
  if (c.eventsOrphaned > 0) {
    skipped.push(t("gedcomSkippedOrphanEvents", { n: c.eventsOrphaned }));
  }

  const counts: Array<[string, number]> = [
    [t("gedcomCountPersons"), c.personsInserted],
    [t("gedcomCountRelations"), c.relationsInserted],
    [t("gedcomCountEvents"), c.eventsInserted],
    [t("gedcomCountPlaces"), c.placesInserted],
    [t("gedcomCountSources"), c.sourcesInserted],
    [t("gedcomCountCitations"), c.personSourcesInserted],
  ];

  return (
    <div className="space-y-5 rounded border border-green-200 bg-green-50 p-4 text-sm">
      <div>
        <h2 className="text-base font-semibold text-green-900">{t("gedcomImportedTitle")}</h2>
        <p className="mt-1 text-green-800">
          {t("gedcomImportedLine", {
            persons: c.personsInserted.toLocaleString(),
            relations: c.relationsInserted.toLocaleString(),
            events: c.eventsInserted.toLocaleString(),
            seconds: (elapsedMs / 1000).toFixed(1),
          })}
        </p>
      </div>

      <section>
        <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-green-700">
          {t("gedcomCountsHeading")}
        </h3>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-neutral-800 sm:grid-cols-3">
          {counts.map(([label, n]) => (
            <div key={label} className="flex justify-between gap-2">
              <dt className="text-neutral-600">{label}</dt>
              <dd className="font-medium tabular-nums">{n.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
      </section>

      {skipped.length > 0 ? (
        <section>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-green-700">
            {t("gedcomSkippedHeading")}
          </h3>
          <ul className="list-disc space-y-0.5 pl-5 text-neutral-700">
            {skipped.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-green-700">
          {t("gedcomEncodingHeading")}
        </h3>
        <p className="text-neutral-700">
          {stats.encoding.declared
            ? t("gedcomEncodingLine", {
                declared: stats.encoding.declared,
                detected: stats.encoding.detected,
              })
            : t("gedcomEncodingUndeclared", { detected: stats.encoding.detected })}{" "}
          {stats.encoding.gedcomVersion
            ? t("gedcomVersionLine", { version: stats.encoding.gedcomVersion })
            : null}
        </p>
      </section>

      <section>
        <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-green-700">
          {t("gedcomWarningsHeading")}
        </h3>
        {stats.warnings.length === 0 ? (
          <p className="text-neutral-700">{t("gedcomWarningsNone")}</p>
        ) : (
          <ul className="space-y-2">
            {stats.warnings.map((w) => (
              <li key={w.code} className="rounded border border-green-200 bg-white p-2">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-neutral-800">{warningText(t, w.code, w.samples)}</span>
                  <span className="shrink-0 tabular-nums text-xs text-neutral-500">
                    {t("gedcomWarningOccurrences", { n: w.count.toLocaleString() })}
                  </span>
                </div>
                <SampleList t={t} samples={w.samples as Sample[]} />
              </li>
            ))}
          </ul>
        )}
        {stats.truncated ? (
          <p className="mt-2 text-xs text-neutral-500">{t("gedcomStatsTruncated")}</p>
        ) : null}
      </section>

      {stats.unknownTags.length > 0 || c.archivedFragments > 0 ? (
        <section>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-green-700">
            {t("gedcomArchivedHeading")}
          </h3>
          {c.archivedFragments > 0 ? (
            <p className="text-neutral-700">
              {t("gedcomArchivedLine", { n: c.archivedFragments.toLocaleString() })}
            </p>
          ) : null}
          {stats.unknownTags.length > 0 ? (
            <p className="mt-1 text-xs text-neutral-600">
              {t("gedcomUnknownTagsLine", {
                tags: stats.unknownTags.map((u) => `${u.tag} (${u.count})`).join(", "),
              })}
            </p>
          ) : null}
        </section>
      ) : null}

      <div className="flex items-center gap-4 pt-1">
        <Link
          href={`/t/${treeId}/tree-v6`}
          className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
        >
          {t("gedcomOpenTree")}
        </Link>
        <Link href="/trees" className="text-sm text-neutral-600 underline">
          {t("gedcomBackToTrees")}
        </Link>
      </div>
    </div>
  );
}

function SampleList({
  t,
  samples,
}: {
  t: ReturnType<typeof useT>;
  samples: Sample[];
}) {
  if (!samples?.length) return null;
  // Line numbers only. The parameters are already in the sentence above,
  // and repeating them per sample turns a readable note into a wall of
  // key-value noise.
  const lines = samples.map((s) => s.line).filter((n): n is number => typeof n === "number");
  if (lines.length === 0) return null;
  return (
    <p className="mt-1 text-xs text-neutral-500">
      {lines.map((n) => t("gedcomWarningLine", { line: n })).join(", ")}
    </p>
  );
}

/**
 * Warning code → translation key.
 *
 * Written out rather than composed as `gedcomWarn_${code}` for two
 * reasons. First, `translate()` indexes the table directly and would throw
 * on a key that does not exist, so a composed key is a crash waiting for
 * the next parser release. Second, typing this as `Record<WarningCode, …>`
 * makes tsc fail the build if a new warning code ships without both
 * translations — which is the only mechanism that keeps en and nl honest.
 */
const WARNING_KEYS: Record<WarningCode, TranslationKey> = {
  encoding_declared_mismatch: "gedcomWarn_encoding_declared_mismatch",
  encoding_undecodable_byte: "gedcomWarn_encoding_undecodable_byte",
  encoding_unknown_charset: "gedcomWarn_encoding_unknown_charset",
  encoding_ansel_unknown_byte: "gedcomWarn_encoding_ansel_unknown_byte",
  line_too_long: "gedcomWarn_line_too_long",
  line_malformed: "gedcomWarn_line_malformed",
  level_jump: "gedcomWarn_level_jump",
  cap_lines: "gedcomWarn_cap_lines",
  cap_records: "gedcomWarn_cap_records",
  cap_depth: "gedcomWarn_cap_depth",
  cap_value_length: "gedcomWarn_cap_value_length",
  missing_trailer: "gedcomWarn_missing_trailer",
  missing_header: "gedcomWarn_missing_header",
  date_unparsed: "gedcomWarn_date_unparsed",
  date_calendar_escape: "gedcomWarn_date_calendar_escape",
  date_phrase_only: "gedcomWarn_date_phrase_only",
  xref_dangling: "gedcomWarn_xref_dangling",
  xref_duplicate: "gedcomWarn_xref_duplicate",
  parent_child_cycle: "gedcomWarn_parent_child_cycle",
  extra_parents: "gedcomWarn_extra_parents",
  second_name_aliased: "gedcomWarn_second_name_aliased",
  notes_truncated: "gedcomWarn_notes_truncated",
  remarriage_collision: "gedcomWarn_remarriage_collision",
  asso_duplicate: "gedcomWarn_asso_duplicate",
  duplicate_vital_event: "gedcomWarn_duplicate_vital_event",
  adoption_archived: "gedcomWarn_adoption_archived",
  sensitive_tag_archived: "gedcomWarn_sensitive_tag_archived",
  divorce_filing_not_ending: "gedcomWarn_divorce_filing_not_ending",
  single_spouse_family: "gedcomWarn_single_spouse_family",
  same_sex_slot_assignment: "gedcomWarn_same_sex_slot_assignment",
  version_not_551: "gedcomWarn_version_not_551",
};

/**
 * Render one warning with the first sample's parameters filled in.
 *
 * A code with no entry falls back to the raw code: these reports are
 * persisted, so a report written by a newer parser can be read by an older
 * deploy, and an unrecognised warning must degrade to something ugly
 * rather than to a blank page.
 */
function warningText(
  t: ReturnType<typeof useT>,
  code: string,
  samples: unknown[]
): string {
  const key = WARNING_KEYS[code as WarningCode];
  if (!key) return code;
  const params = (samples?.[0] ?? {}) as Record<string, unknown>;
  const safe: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string" || typeof v === "number") safe[k] = v;
  }
  return t(key, safe);
}
