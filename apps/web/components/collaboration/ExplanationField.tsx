"use client";
import { useRef, useState } from "react";
import { Icon, inputClass, quietButton } from "./Primitives";
import type { Explanation } from "@/lib/collaboration/types";
import { useCollaboration, useCollaborationLabels } from "./Provider";
export function useExplanation() {
  const enabled = useCollaboration();
  const [text, setText] = useState({ body: "", sourceUrl: "" });
  const pending = useRef(new Map<string, Explanation>());
  function context(payload?: unknown): Explanation | undefined {
    if (!enabled) return undefined;
    const key = JSON.stringify([text, payload]);
    if (!pending.current.has(key))
      pending.current.set(key, { ...text, operationId: crypto.randomUUID() });
    return pending.current.get(key);
  }
  function reset() {
    pending.current.clear();
    setText({ body: "", sourceUrl: "" });
  }
  return { text, setText, context, reset };
}
export function ExplanationField({
  value,
  onChange,
  disabled = false,
  expanded = false,
}: {
  value: { body: string; sourceUrl: string };
  onChange: (v: { body: string; sourceUrl: string }) => void;
  disabled?: boolean;
  expanded?: boolean;
}) {
  const enabled = useCollaboration();
  const t = useCollaborationLabels();
  if (!enabled) return null;
  return (
    <details
      open={expanded || undefined}
      className="group/explanation my-3 rounded-xl border border-neutral-200/80 bg-neutral-50/60 text-sm"
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2.5 font-medium text-neutral-600 [&::-webkit-details-marker]:hidden">
        <Icon name="chat" />
        <span>{t.addExplanation}</span>
        {value.body || value.sourceUrl ? (
          <Icon name="check" className="ml-auto h-4 w-4 text-emerald-700" />
        ) : (
          <span className="ml-auto text-xs font-normal text-neutral-500">
            {t.optionalShort}
          </span>
        )}
        <Icon
          name="chevron"
          className="h-3 w-3 group-open/explanation:rotate-90"
        />
      </summary>
      <div className="space-y-3 border-t border-neutral-200/70 p-3">
        <p className="text-xs leading-relaxed text-neutral-500">
          {t.explanationHint}
        </p>
        <div className="flex flex-wrap gap-1.5" aria-label={t.reason}>
          {(["duplicate", "connection", "mistake"] as const).map((k) => (
            <button
              key={k}
              type="button"
              disabled={disabled}
              aria-pressed={value.body.split("\n").includes(t[k])}
              className="min-h-8 rounded-full border border-neutral-200 bg-white px-2.5 py-1 text-xs text-neutral-600 hover:border-emerald-300 hover:text-emerald-800 aria-pressed:border-emerald-200 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-800 disabled:opacity-50"
              onClick={() => {
                if (!value.body.split("\n").includes(t[k]))
                  onChange({
                    ...value,
                    body: value.body ? `${value.body}\n${t[k]}` : t[k],
                  });
              }}
            >
              {t[k]}
            </button>
          ))}
        </div>
        <label className="block">
          <span className="sr-only">{t.explanation}</span>
          <textarea
            disabled={disabled}
            maxLength={4000}
            rows={3}
            value={value.body}
            placeholder={t.explanationPlaceholder}
            onChange={(e) => onChange({ ...value, body: e.target.value })}
            className={inputClass}
          />
        </label>
        <details open={value.sourceUrl ? true : undefined}>
          <summary
            className={`${quietButton} w-fit cursor-pointer list-none !min-h-8 !px-0 !py-0 text-xs [&::-webkit-details-marker]:hidden`}
          >
            <Icon name="link" />
            {t.addSource}
          </summary>
          <label className="mt-2 block">
            <span className="sr-only">{t.source}</span>
            <input
              type="url"
              disabled={disabled}
              maxLength={2000}
              value={value.sourceUrl}
              onChange={(e) =>
                onChange({ ...value, sourceUrl: e.target.value })
              }
              className={inputClass}
              placeholder="https://…"
            />
          </label>
        </details>
      </div>
    </details>
  );
}
