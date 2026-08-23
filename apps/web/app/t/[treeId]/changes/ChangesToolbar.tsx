"use client";

import { useEffect, useRef, useState, type ChangeEvent, type CompositionEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useT } from "@/lib/i18n/context";
import type { TranslationKey } from "@/lib/i18n/translations";
import { useHeaderMenu } from "@/components/nav/use-header-menu";
import {
  CHANGE_CATEGORIES,
  RANGE_PRESETS,
  filterToSearchParams,
  isFilterActive,
  type ChangeCategory,
  type ChangesFilter,
  type RangePreset,
} from "@/lib/changes/filters";
import type { ChangeActorRow } from "@/lib/changes/types";

const CATEGORY_LABEL_KEYS: Record<ChangeCategory, TranslationKey> = {
  persons: "changesCatPersons",
  relations: "changesCatRelations",
  photos: "changesCatPhotos",
  finds: "changesCatFinds",
  medical: "changesCatMedical",
  imports: "changesCatImports",
};

const RANGE_LABEL_KEYS: Record<RangePreset, TranslationKey> = {
  "24h": "changesRange24h",
  "7d": "changesRange7d",
  "30d": "changesRange30d",
  "1y": "changesRange1y",
};

/** Debounce for the search box — long enough that a fast typist doesn't
 *  fire a request per keystroke, short enough to still feel live. */
const SEARCH_DEBOUNCE_MS = 300;

const TRIGGER =
  "flex items-center gap-1.5 rounded-md border border-neutral-300 px-2.5 py-1 text-xs text-neutral-700 transition-colors hover:bg-neutral-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1";
// Width is deliberately not baked in here — ActorMenu and RangeMenu need
// different ones, and appending a second `w-*` utility at the call site
// would leave two width classes in one string fighting over Tailwind's
// source-order cascade instead of one cleanly overriding the other.
const PANEL =
  "absolute left-0 top-full z-30 mt-1.5 max-h-72 overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 shadow-[0_10px_30px_-8px_rgba(15,23,42,0.18),0_2px_6px_-2px_rgba(15,23,42,0.08)] ring-1 ring-black/5";
const MENU_ROW =
  "flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus:outline-none";

export function ChangesToolbar({
  filter,
  actors,
  canSeeMedical,
  resultCount,
  hasMore,
}: {
  filter: ChangesFilter;
  actors: ChangeActorRow[];
  canSeeMedical: boolean;
  resultCount: number;
  hasMore: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();

  function navigate(next: Partial<ChangesFilter>, opts?: { replace?: boolean }) {
    const merged: ChangesFilter = { ...filter, ...next };
    const qs = filterToSearchParams(merged).toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (opts?.replace) router.replace(url, { scroll: false });
    else router.push(url);
  }

  const active = isFilterActive(filter);

  return (
    <div className="sticky top-0 z-20 -mx-6 border-b border-neutral-200 bg-neutral-50 px-6 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox filter={filter} onSearch={(q) => navigate({ q }, { replace: true })} />
        <CategoryControl
          value={filter.category}
          canSeeMedical={canSeeMedical}
          onChange={(category) => navigate({ category })}
        />
        <ActorMenu value={filter.actor} actors={actors} onChange={(actor) => navigate({ actor })} />
        <RangeMenu value={filter.range} onChange={(range) => navigate({ range })} />
      </div>

      {active ? (
        <div className="mt-2 flex items-center gap-2 text-xs text-neutral-500">
          <span>
            {hasMore
              ? t("changesShownCountMore", { count: resultCount })
              : t("changesShownCount", { count: resultCount })}
          </span>
          <span aria-hidden>·</span>
          <button
            type="button"
            onClick={() => navigate({ actor: null, category: null, range: null, q: null })}
            className="underline underline-offset-2 hover:text-neutral-800"
          >
            {t("changesClearFilters")} <span aria-hidden>✕</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ─── Search ─────────────────────────────────────────────────────────

function SearchBox({
  filter,
  onSearch,
}: {
  filter: ChangesFilter;
  onSearch: (q: string | null) => void;
}) {
  const t = useT();
  const [value, setValue] = useState(filter.q ?? "");
  const composing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The URL is the source of truth — a filter chip clearing `q`, or the
  // person-filter's "show all" link, must clear the box too.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValue(filter.q ?? "");
  }, [filter.q]);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function schedule(next: string) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      onSearch(next.trim() ? next : null);
    }, SEARCH_DEBOUNCE_MS);
  }

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.value;
    setValue(next);
    // Mid-composition (typing accented/CJK characters via an IME), the
    // value isn't the reader's intended text yet — searching on it would
    // fire on every intermediate keystroke of the composition.
    if (composing.current) return;
    schedule(next);
  }

  function handleCompositionEnd(e: CompositionEvent<HTMLInputElement>) {
    composing.current = false;
    schedule((e.target as HTMLInputElement).value);
  }

  return (
    <div className="relative min-w-[12rem] flex-1 sm:flex-none sm:basis-64">
      <label htmlFor="changes-search" className="sr-only">
        {t("changesSearchLabel")}
      </label>
      <input
        id="changes-search"
        type="search"
        value={value}
        onChange={handleChange}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={handleCompositionEnd}
        placeholder={t("changesSearchPlaceholder")}
        className="w-full rounded-md border border-neutral-300 bg-white px-3 py-1 text-xs text-neutral-800 placeholder:text-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1"
      />
      {value ? (
        <button
          type="button"
          onClick={() => {
            setValue("");
            if (timer.current) clearTimeout(timer.current);
            onSearch(null);
          }}
          aria-label={t("changesSearchClear")}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
        >
          <span aria-hidden>✕</span>
        </button>
      ) : null}
    </div>
  );
}

// ─── Category ───────────────────────────────────────────────────────

function CategoryControl({
  value,
  canSeeMedical,
  onChange,
}: {
  value: ChangeCategory | null;
  canSeeMedical: boolean;
  onChange: (category: ChangeCategory | null) => void;
}) {
  const t = useT();
  const categories = CHANGE_CATEGORIES.filter((c) => c !== "medical" || canSeeMedical);

  return (
    <div
      role="radiogroup"
      aria-label={t("changesCategoryLabel")}
      className="flex flex-wrap gap-0.5 rounded-md border border-neutral-300 p-0.5"
    >
      <Option active={value === null} label={t("changesCatAll")} onClick={() => onChange(null)} />
      {categories.map((c) => (
        <Option
          key={c}
          active={value === c}
          label={t(CATEGORY_LABEL_KEYS[c])}
          onClick={() => onChange(c)}
        />
      ))}
    </div>
  );
}

function Option({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={[
        "rounded px-2 py-1 text-xs transition-colors",
        active ? "bg-neutral-900 font-medium text-white" : "text-neutral-600 hover:bg-neutral-100",
      ].join(" ")}
    >
      {label}
    </button>
  );
}

// ─── Actor / period dropdowns ───────────────────────────────────────

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="10"
      height="10"
      viewBox="0 0 10 10"
      className={`shrink-0 text-neutral-400 transition-transform ${open ? "rotate-180" : ""}`}
    >
      <path
        d="M2 3.5 L5 6.5 L8 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ActorMenu({
  value,
  actors,
  onChange,
}: {
  value: string | null;
  actors: ChangeActorRow[];
  onChange: (actor: string | null) => void;
}) {
  const t = useT();
  const { open, setOpen, containerRef, triggerRef, onTriggerKeyDown } = useHeaderMenu();
  const named = actors.filter((a): a is ChangeActorRow & { actor_id: string } => a.actor_id !== null);
  const selected = named.find((a) => a.actor_id === value);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        className={TRIGGER}
      >
        <span className="max-w-[8rem] truncate">
          {selected ? selected.actor_name || t("changesSomeone") : t("changesActorLabel")}
        </span>
        <Chevron open={open} />
      </button>
      {open ? (
        <div role="menu" className={`${PANEL} w-64`}>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
            className={MENU_ROW}
          >
            <span>{t("changesActorAll")}</span>
          </button>
          {named.map((a) => (
            <button
              key={a.actor_id}
              type="button"
              role="menuitem"
              onClick={() => {
                onChange(a.actor_id);
                setOpen(false);
              }}
              className={MENU_ROW}
            >
              <span className="truncate">{a.actor_name || t("changesSomeone")}</span>
              <span className="shrink-0 tabular-nums text-neutral-400">{a.change_count}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function RangeMenu({
  value,
  onChange,
}: {
  value: RangePreset | null;
  onChange: (range: RangePreset | null) => void;
}) {
  const t = useT();
  const { open, setOpen, containerRef, triggerRef, onTriggerKeyDown } = useHeaderMenu();

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        className={TRIGGER}
      >
        <span>{value ? t(RANGE_LABEL_KEYS[value]) : t("changesRangeLabel")}</span>
        <Chevron open={open} />
      </button>
      {open ? (
        <div role="menu" className={`${PANEL} w-48`}>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
            className={MENU_ROW}
          >
            <span>{t("changesRangeAll")}</span>
          </button>
          {RANGE_PRESETS.map((r) => (
            <button
              key={r}
              type="button"
              role="menuitem"
              onClick={() => {
                onChange(r);
                setOpen(false);
              }}
              className={MENU_ROW}
            >
              <span>{t(RANGE_LABEL_KEYS[r])}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
