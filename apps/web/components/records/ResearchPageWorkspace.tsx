"use client";

import { useState, type ComponentProps } from "react";
import { useSearchParams } from "next/navigation";
import { navigateResearchView, researchView, type ResearchSection } from "@/lib/records/research/navigation";
import { useLocale } from "@/lib/i18n/context";
import { researchCopy } from "@/lib/records/research/copy";
import { RecordsWorkspace } from "./RecordsWorkspace";

/** Keep the workspace mounted while URL-only section changes render immediately. */
export function ResearchPageWorkspace(props: ComponentProps<typeof RecordsWorkspace>) {
  const params = useSearchParams();
  const { locale } = useLocale();
  const copy = researchCopy[locale === "nl" ? "nl" : locale === "pl" ? "pl" : "en"];
  const view = researchView(params.get("section") ?? (params.has("hintId") ? "records" : undefined));
  const [returnView, setReturnView] = useState<ResearchSection>("search");
  return <>
    <nav aria-label={copy.title} className="mb-5 flex flex-wrap gap-1 border-b border-neutral-200 pb-2">
      {(["investigations", "discovery", "records"] as const).map(destination => {
        const active = destination === "records" ? view === "records" : destination === "discovery" ? view === "discovery" : view !== "records" && view !== "discovery";
        return <button key={destination} type="button" aria-current={active ? "page" : undefined}
          className={`min-h-10 rounded-md px-4 py-2 text-sm font-medium ${active ? "bg-neutral-100 text-neutral-900" : "text-neutral-600 hover:bg-neutral-50"}`}
          onClick={() => {
            if (active) return;
            if (view !== "records" && view !== "discovery") setReturnView(view);
            navigateResearchView(destination === "records" ? "records" : destination === "discovery" ? "discovery" : returnView);
          }}>
          {destination === "records" ? copy.recordsInbox : destination === "discovery" ? (locale === "nl" ? "Familietakken ontdekken" : locale === "pl" ? "Odkrywanie gałęzi rodziny" : "Branch discovery") : copy.investigations}
        </button>;
      })}
    </nav>
    <RecordsWorkspace {...props} view={view} />
  </>;
}
