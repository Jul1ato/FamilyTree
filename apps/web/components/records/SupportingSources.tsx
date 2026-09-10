"use client";
import type { ReactNode } from "react";
import type { HintListItem } from "@/lib/records/hint-display";
import { groupSupportingSources } from "@/lib/records/facts";
import { personFieldLabel } from "@/lib/records/labels";
import { useT } from "@/lib/i18n/context";

export function SupportingSources({ hints, renderSource }: { hints: HintListItem[]; renderSource: (hint: HintListItem) => ReactNode }) {
  const t = useT();
  return <>{groupSupportingSources(hints).map(group => group.rows.length === 1 ? renderSource(group.rows[0]) : (
    <li key={group.key} className="rounded-xl border border-stone-200 bg-stone-50 p-3">
      {group.facts.length ? <FactSummary facts={group.facts} /> : <p className="text-sm">{group.rows[0].summary.eventtype} — {group.rows[0].summary.eventplace}</p>}
      <details className="mt-2">
        <summary className="cursor-pointer text-xs font-medium text-emerald-800">{t("findsSources", { count: group.sourceCount })}{!group.facts.length ? ` · ${t("findsRelatedRecords")}` : ""}</summary>
        <ul className="mt-2 space-y-2">{group.rows.map(renderSource)}</ul>
      </details>
    </li>
  ))}</>;
}

export function FactSummary({ facts }: { facts: NonNullable<HintListItem["facts"]> }) {
  const t = useT();
  if (!facts.length) return null;
  return <dl className="space-y-1 text-sm">{facts.map(fact => <div key={fact.field}>
    <dt className="inline text-stone-500">{personFieldLabel(fact.field, t)}: </dt>
    <dd className="inline">{fact.value} <span className="text-xs text-stone-500">— {t(fact.status === "recorded" ? "findsFactRecorded" : fact.status === "new" ? "findsFactNew" : "findsFactConflict")}</span></dd>
  </div>)}</dl>;
}
