"use client";
import { useRef, useState } from "react";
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
}: {
  value: { body: string; sourceUrl: string };
  onChange: (v: { body: string; sourceUrl: string }) => void;
  disabled?: boolean;
}) {
  const enabled = useCollaboration();
  const t = useCollaborationLabels();
  if (!enabled) return null;
  return (
    <details className="my-2 rounded-lg border border-neutral-200 p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        {t.addExplanation}
      </summary>
      <p className="my-2 text-xs text-neutral-500">{t.optional}</p>
      <div className="mb-2 flex flex-wrap gap-2" aria-label={t.reason}>
        {(["duplicate", "connection", "mistake"] as const).map((k) => (
          <button
            key={k}
            type="button"
            disabled={disabled}
            className="rounded border border-neutral-300 px-2 py-1 text-xs"
            onClick={() =>
              onChange({
                ...value,
                body: value.body ? `${value.body}\n${t[k]}` : t[k],
              })
            }
          >
            {t[k]}
          </button>
        ))}
      </div>
      <label className="block">
        {t.explanation}
        <textarea
          disabled={disabled}
          maxLength={4000}
          rows={3}
          value={value.body}
          onChange={(e) => onChange({ ...value, body: e.target.value })}
          className="mt-1 w-full rounded border border-neutral-300 p-2"
        />
      </label>
      <label className="mt-2 block">
        {t.source}
        <input
          type="url"
          disabled={disabled}
          maxLength={2000}
          value={value.sourceUrl}
          onChange={(e) => onChange({ ...value, sourceUrl: e.target.value })}
          className="mt-1 w-full rounded border border-neutral-300 p-2"
          placeholder="https://…"
        />
      </label>
    </details>
  );
}
