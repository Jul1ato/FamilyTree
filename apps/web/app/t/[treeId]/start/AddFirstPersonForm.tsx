"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import { createFirstPerson } from "./actions";

const inputCls =
  "w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200";
const labelCls = "mb-1 block text-xs font-medium uppercase tracking-wide text-neutral-500";

export function AddFirstPersonForm({ treeId }: { treeId: string }) {
  const t = useT();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [firstName, setFirstName] = useState("");
  const [surname, setSurname] = useState("");
  const [gender, setGender] = useState<"M" | "V" | "X">("X");

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await createFirstPerson(treeId, { firstName, surname, gender });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.push(`/t/${treeId}/tree-v6/${result.personId}`);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded border border-neutral-200 bg-white p-4">
      <label className="block">
        <span className={labelCls}>{t("firstName")}</span>
        <input
          required
          value={firstName}
          onChange={(e) => setFirstName(e.target.value)}
          className={inputCls}
        />
      </label>
      <label className="block">
        <span className={labelCls}>{t("surname")}</span>
        <input
          value={surname}
          onChange={(e) => setSurname(e.target.value)}
          className={inputCls}
        />
      </label>
      <label className="block">
        <span className={labelCls}>{t("genderLabel")}</span>
        <select
          value={gender}
          onChange={(e) => setGender(e.target.value as "M" | "V" | "X")}
          className={inputCls}
        >
          <option value="M">{t("genderMaleOption")}</option>
          <option value="V">{t("genderFemaleOption")}</option>
          <option value="X">{t("genderUnknownOption")}</option>
        </select>
      </label>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:bg-neutral-300"
      >
        {pending ? t("saving") : t("addFirstPerson")}
      </button>
    </form>
  );
}
