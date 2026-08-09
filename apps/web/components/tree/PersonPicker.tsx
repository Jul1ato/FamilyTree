"use client";

import { useMemo, useState } from "react";
import type { TreePerson } from "@/lib/tree/types";
import { useT } from "@/lib/i18n/context";
import { yearOf } from "@/lib/date";
import { searchPersons } from "@/lib/search";

// Type-ahead picker over an in-memory list of persons. We already load
// the full payload for the viewer, so search stays client-side and
// instant even at 13k rows.
//
// Ranked by the shared engine (lib/search), which matters more here than
// in the toolbar: this box is how a parent gets attached to a child, and
// a picker that cannot find "Jansen" when the user types "Janszen" is a
// picker that quietly invites a duplicate person to be created instead.
// The "+ Create" row below is right there, one line down.
//
// Optional "+ Create" row: if `onCreate` is supplied, we surface a
// "+ Create '<typed>'" action when the user has typed something and no
// existing result is selected.

interface Props {
  persons: TreePerson[];
  excludeIds: Set<string>;
  onPick: (personId: string) => void;
  onCreate?: (name: string, gender: "M" | "V" | "X") => void;
  placeholder?: string;
  disabled?: boolean;
}

export function PersonPicker({
  persons,
  excludeIds,
  onPick,
  onCreate,
  placeholder,
  disabled,
}: Props) {
  const t = useT();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [gender, setGender] = useState<"M" | "V" | "X">("X");

  const resolvedPlaceholder = placeholder ?? t("typeAName");

  const matches = useMemo(() => {
    const query = q.trim();
    if (query.length < 2) return [];
    const wantsPlaceholders = query.toLowerCase().startsWith("n.n");
    return searchPersons(persons, query, {
      limit: 10,
      exclude: (p) =>
        excludeIds.has(p.id) ||
        // N.N. stand-ins are noise in a picker unless they are what was
        // asked for — they have no name to tell them apart by.
        (!wantsPlaceholders && (p as TreePerson).isPlaceholder),
    }).map((hit) => hit.person);
  }, [q, persons, excludeIds]);

  const trimmed = q.trim();
  const showCreate = !!onCreate && trimmed.length >= 2;

  return (
    <div className="relative">
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setTimeout(() => setOpen(false), 180);
        }}
        placeholder={resolvedPlaceholder}
        disabled={disabled}
        className="w-full rounded border border-neutral-300 bg-white px-2 py-1 text-sm outline-none focus:border-neutral-600 disabled:cursor-not-allowed disabled:bg-neutral-100"
      />
      {open && (matches.length > 0 || showCreate) ? (
        <div className="absolute left-0 right-0 top-full z-10 mt-1 rounded border border-neutral-200 bg-white shadow-lg">
          {matches.length > 0 ? (
            <ul className="max-h-64 overflow-y-auto">
              {matches.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onPick(p.id);
                      setQ("");
                      setOpen(false);
                    }}
                    className="block w-full truncate px-2 py-1 text-left text-sm hover:bg-neutral-100"
                  >
                    {p.name || t("unnamed")}
                    {yearOf(p.birth) ? (
                      <span className="ml-2 text-xs text-neutral-500">{yearOf(p.birth)}</span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {showCreate ? (
            <div className="border-t border-neutral-100 bg-neutral-50 p-2">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-neutral-500">
                {t("noMatchCreate")}
              </div>
              <div className="flex items-center gap-1">
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as "M" | "V" | "X")}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="rounded border border-neutral-300 bg-white px-1 py-1 text-xs"
                  aria-label={t("genderForNew")}
                >
                  <option value="X">?</option>
                  <option value="M">M</option>
                  <option value="V">V</option>
                </select>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (!onCreate) return;
                    onCreate(trimmed, gender);
                    setQ("");
                    setGender("X");
                    setOpen(false);
                  }}
                  className="flex-1 truncate rounded bg-neutral-900 px-2 py-1 text-left text-xs text-white hover:bg-neutral-800"
                >
                  {t("createNew", { name: trimmed })}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
