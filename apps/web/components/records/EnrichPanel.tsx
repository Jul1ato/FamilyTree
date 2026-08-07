"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/context";
import {
  PROVIDER_IDS,
  type ProviderId,
} from "@/lib/records/ai-settings";
import { providerLabel } from "@/lib/records/labels";
import type { ReviewPlan } from "@/lib/records/plan";
import { errorText } from "./RecordScanUploader";

// "Go and look for records about this person."
//
// The provider toggles start from the tree's setting and can only NARROW
// it. A reviewer may decide today's search should stay inside the Dutch
// archives; nobody gets to switch on a service the tree's owner turned
// off from a checkbox on a search form. The server re-applies the same
// intersection, so this is a convenience, not the boundary.
//
// The button is only rendered for a person recorded as deceased — the
// route refuses anyone else, and offering a search that will be refused
// is a worse way to teach the rule than not offering it.

interface Props {
  treeId: string;
  personId: string;
  personName: string;
  /** The tree's enabled set. The reviewer can uncheck, never add. */
  availableProviders: ProviderId[];
  onPlans: (plans: ReviewPlan[], note: string) => void;
}

export function EnrichPanel({
  treeId,
  personId,
  personName,
  availableProviders,
  onPlans,
}: Props) {
  const t = useT();
  const [selected, setSelected] = useState<ProviderId[]>(availableProviders);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function search() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch(`/api/trees/${treeId}/ai/records/enrich`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personId, providers: selected }),
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        refusal?: boolean;
        text?: string;
        plans?: ReviewPlan[];
      } | null;

      if (!body || body.ok !== true) {
        setError(errorText(t, body?.error, res.status));
        return;
      }
      if (body.refusal) {
        setError(t("recRefusal"));
        return;
      }
      const plans = body.plans ?? [];
      setNote(body.text || (plans.length === 0 ? t("recNothingFound") : ""));
      onPlans(plans, body.text ?? "");
    } catch {
      setError(t("recExtractFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-neutral-900">
        {t("recSearchTitle", { name: personName })}
      </h3>
      <p className="mt-1 text-xs text-neutral-500">{t("recSearchHelp")}</p>

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
        {PROVIDER_IDS.filter((id) => availableProviders.includes(id)).map((id) => (
          <label key={id} className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={selected.includes(id)}
              onChange={(e) =>
                setSelected((prev) =>
                  e.target.checked
                    ? PROVIDER_IDS.filter((p) => p === id || prev.includes(p))
                    : prev.filter((p) => p !== id)
                )
              }
              className="h-4 w-4 shrink-0 rounded border-neutral-300 accent-neutral-900"
            />
            <span className="text-[13px] text-neutral-800">{providerLabel(id, t)}</span>
          </label>
        ))}
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={() => void search()}
          disabled={busy || selected.length === 0}
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? t("recSearching") : t("recSearchButton")}
        </button>
        {busy ? (
          <span className="text-xs italic text-neutral-500">{t("recSearchingHint")}</span>
        ) : null}
      </div>

      {note ? (
        <p className="mt-3 whitespace-pre-wrap text-[13px] leading-relaxed text-neutral-700">
          {note}
        </p>
      ) : null}
      {error ? (
        <p role="status" className="mt-3 text-[13px] text-red-700">
          {error}
        </p>
      ) : null}
    </section>
  );
}
