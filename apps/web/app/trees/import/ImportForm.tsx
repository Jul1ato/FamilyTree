"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createTreeFromHzb, type CreateFromHzbResult } from "./actions";

export function ImportForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CreateFromHzbResult | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [dragOver, setDragOver] = useState(false);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) {
      setError("Pick a .hzb file first.");
      return;
    }
    if (!name.trim()) {
      setError("Give the tree a name.");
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
        // Give the user a moment to see the stats before we jump into
        // the tree — feels more confident than a silent redirect.
        setTimeout(() => router.push(`/t/${result.treeId}/tree`), 800);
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
          Tree name
        </span>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Papa's side"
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
              Pick a different file
            </button>
          </>
        ) : (
          <>
            <span className="text-neutral-700">Drag & drop a .hzb file here</span>
            <span className="text-xs text-neutral-500">or click to browse</span>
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
          Imported {report.report.personsInserted.toLocaleString()} persons and{" "}
          {report.report.relationsInserted.toLocaleString()} relations in{" "}
          {(report.elapsedMs / 1000).toFixed(1)} s.{" "}
          {report.report.relationsOrphaned > 0
            ? `(${report.report.relationsOrphaned} orphan relations skipped.)`
            : null}{" "}
          Redirecting…
        </div>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
      >
        {pending ? "Importing…" : "Import"}
      </button>
    </form>
  );
}
