"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createTreeFromHzb, type CreateFromHzbResult } from "./actions";
import { useT } from "@/lib/i18n/context";

export function ImportForm() {
  const router = useRouter();
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CreateFromHzbResult | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [dragOver, setDragOver] = useState(false);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) {
      setError(t("pickFileFirst"));
      return;
    }
    if (!name.trim()) {
      setError(t("giveTreeName"));
      return;
    }
    setError(null);
    setReport(null);
    const fd = new FormData();
    fd.set("name", name.trim());
    fd.set("file", file);
    startTransition(async () => {
      const result = await createTreeFromHzb(fd);
      setReport(result);
      if (result.ok) {
        setTimeout(() => router.push(`/t/${result.treeId}/tree-v6`), 800);
      } else {
        setError(result.message);
      }
    });
  }

  function onDrop(e: React.DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) setFile(f);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <label className="block">
        <span className="mb-1 block text-xs font-medium uppercase tracking-wide text-neutral-500">
          {t("treeName")}
        </span>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("treeNamePlaceholder")}
          className="w-full rounded border border-neutral-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-neutral-600"
        />
      </label>

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center justify-center gap-2 rounded border-2 border-dashed p-8 text-center text-sm ${
          dragOver
            ? "border-neutral-600 bg-neutral-50"
            : "border-neutral-300 bg-white"
        }`}
      >
        {file ? (
          <>
            <span className="font-medium">{file.name}</span>
            <span className="text-xs text-neutral-500">
              {(file.size / 1024 / 1024).toFixed(2)} MB
            </span>
            <button
              type="button"
              onClick={() => setFile(null)}
              className="text-xs text-neutral-500 underline"
            >
              {t("pickDifferentFile")}
            </button>
          </>
        ) : (
          <>
            <span className="text-neutral-700">{t("dragDropFile")}</span>
            <span className="text-xs text-neutral-500">{t("orClickToBrowse")}</span>
          </>
        )}
        <input
          type="file"
          accept=".hzb"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="hidden"
        />
      </label>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      {report && report.ok ? (
        <div className="rounded border border-green-200 bg-green-50 p-3 text-sm text-green-800">
          {t("importedLine", {
            persons: report.report.personsInserted.toLocaleString(),
            relations: report.report.relationsInserted.toLocaleString(),
            seconds: (report.elapsedMs / 1000).toFixed(1),
          })}{" "}
          {report.report.relationsOrphaned > 0
            ? t("orphanSkipped", { n: report.report.relationsOrphaned })
            : null}{" "}
          {t("redirecting")}
        </div>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
      >
        {pending ? t("importing") : t("import")}
      </button>
    </form>
  );
}
