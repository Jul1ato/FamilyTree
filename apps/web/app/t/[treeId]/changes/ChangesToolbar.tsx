"use client";

import { useEffect, useRef, useState, type ChangeEvent, type CompositionEvent } from "react";
import { useT } from "@/lib/i18n/context";
import type { TranslationKey } from "@/lib/i18n/translations";
import { useHeaderMenu } from "@/components/nav/use-header-menu";
import {
  CHANGE_CATEGORIES,
  RANGE_PRESETS,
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

// Every control on the bar is exactly this tall. The three of them were
// each sized by their own padding before, which left the search box, the
// chip group and the two menus landing on three different heights and
// no shared baseline — the single biggest reason the bar read as
// unfinished rather than designed.
const CONTROL_H = "h-8";

const TRIGGER = `inline-flex ${CONTROL_H} shrink-0 items-center gap-1.5 rounded-md border border-neutral-300 bg-white px-3 text-xs text-neutral-700 transition-colors hover:bg-neutral-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1`;
// Width is deliberately not baked in here — ActorMenu and RangeMenu need
// different ones, and appending a second `w-*` utility at the call site
// would leave two width classes in one string fighting over Tailwind's
// source-order cascade instead of one cleanly overriding the other.
const PANEL =
  "absolute left-0 top-full z-30 mt-1.5 max-h-72 overflow-y-auto rounded-md border border-neutral-200 bg-white py-1 shadow-[0_10px_30px_-8px_rgba(15,23,42,0.18),0_2px_6px_-2px_rgba(15,23,42,0.08)] ring-1 ring-black/5";
const MENU_ROW =
  "flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-neutral-700 transition-colors hover:bg-neutral-50 focus-visible:bg-neutral-50 focus:outline-none";

/**
 * The filter bar.
 *
 * Two deliberate rows rather than one wrapping one: a search box, seven
 * category chips and two menus cannot fit across `max-w-3xl`, so a
 * single `flex-wrap` row broke wherever it happened to run out of space
 * and left the menus stranded on a second line looking accidental.
 * Splitting it on purpose — text input and menus above, the chip group
 * below — gives the search room to be typed in and makes the wrap a
 * decision instead of an accident.
 */
export function ChangesToolbar({
  filter,
  actors,
  canSeeMedical,
  resultCount,
  hasMore,
  onChange,
  onHeightChange,
}: {
  filter: ChangesFilter;
  actors: ChangeActorRow[];
  canSeeMedical: boolean;
  resultCount: number;
  hasMore: boolean;
  /**
   * Hands the new filter to the feed, which fetches it in place and
   * writes the URL itself. This bar used to call router.push/replace
   * directly; that made every chip click a server navigation, which
   * re-rendered the page and remounted this very component — so a
   * settling search debounce could pull the caret out of the box the
   * reader was still typing in. `replace` asks the feed to overwrite the
   * current history entry rather than add one: right for a search box
   * that fires as you type, wrong for a chip you should be able to undo
   * with Back.
   */
  onChange: (next: Partial<ChangesFilter>, opts?: { replace?: boolean }) => void;
  /**
   * Reports this bar's rendered height so the feed's day headings know
   * how far down to stick — they share a scroll pane with it and would
   * otherwise pin themselves underneath it. Measured rather than
   * hard-coded because the height genuinely moves: the chip row wraps on
   * a narrow window, and the result/clear line only exists while a
   * filter is on.
   */
  onHeightChange?: (height: number) => void;
}) {
  const t = useT();
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = barRef.current;
    if (!node || !onHeightChange || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      onHeightChange(Math.round(entry.contentRect.height));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [onHeightChange]);

  const navigate = onChange;
  const active = isFilterActive(filter);

  return (
    <div
      ref={barRef}
      className="sticky top-0 z-20 -mx-6 border-b border-neutral-200 bg-neutral-50 px-6 pb-3 pt-4"
    >
      <div className="flex items-center gap-2">
        <SearchBox filter={filter} onSearch={(q) => navigate({ q }, { replace: true })} />
        <ActorMenu value={filter.actor} actors={actors} onChange={(actor) => navigate({ actor })} />
        <RangeMenu value={filter.range} onChange={(range) => navigate({ range })} />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <CategoryControl
          value={filter.category}
          canSeeMedical={canSeeMedical}
          onChange={(category) => navigate({ category })}
        />

        {/* Sits beside the chips rather than on a third row: it appears
            and disappears with the filter state, and a row that only
            sometimes exists makes the whole bar jump by its height every
            time someone clears a filter. */}
        {active ? (
          <div className="flex items-center gap-2 text-xs text-neutral-500">
            <span className="tabular-nums">
              {hasMore
                ? t("changesShownCountMore", { count: resultCount })
                : t("changesShownCount", { count: resultCount })}
            </span>
            <span aria-hidden>·</span>
            <button
              type="button"
              onClick={() => navigate({ actor: null, category: null, range: null, q: null })}
              className="rounded underline underline-offset-2 transition-colors hover:text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1"
            >
              {t("changesClearFilters")} <span aria-hidden>✕</span>
            </button>
          </div>
        ) : null}
      </div>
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
  // person-filter's "show all" link, must clear the box too. This is the
  // external-state-sync case the rule exempts, same as ChangesFeed's
  // reconcile effect; the lint gate in deploy-test.sh catches it, which
  // `npm run build` does not because it skips linting.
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
    <div className="relative min-w-0 flex-1">
      <label htmlFor="changes-search" className="sr-only">
        {t("changesSearchLabel")}
      </label>
      <span
        aria-hidden
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor">
          <circle cx="6" cy="6" r="4.25" strokeWidth="1.4" />
          <path d="M9.3 9.3 L12.5 12.5" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </span>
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
        // The webkit cancel button is suppressed because there is already
        // a clear button below: WebKit draws its own ✕ inside a
        // type=search input the moment it has a value, so on this app's
        // own machines the box was rendering two of them side by side.
        className={`${CONTROL_H} w-full rounded-md border border-neutral-300 bg-white pl-8 pr-8 text-sm text-neutral-800 transition-colors placeholder:text-neutral-400 focus:outline-none focus-visible:border-neutral-400 focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-1 [&::-webkit-search-cancel-button]:appearance-none`}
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
          className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400"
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
      className={`inline-flex ${CONTROL_H} items-center gap-0.5 rounded-md border border-neutral-300 bg-white p-0.5`}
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
        "inline-flex h-7 items-center rounded px-2.5 text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400",
        active
          ? "bg-neutral-900 font-medium text-white"
          : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900",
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
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        className={`${TRIGGER} ${selected ? "border-neutral-400 font-medium text-neutral-900" : ""}`}
      >
        <span className="max-w-[8rem] truncate">
          {selected ? selected.actor_name || t("changesSomeone") : t("changesActorLabel")}
        </span>
        <Chevron open={open} />
      </button>
      {open ? (
        <div role="menu" className={`${PANEL} right-0 left-auto w-64`}>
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
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        className={`${TRIGGER} ${value ? "border-neutral-400 font-medium text-neutral-900" : ""}`}
      >
        <span>{value ? t(RANGE_LABEL_KEYS[value]) : t("changesRangeLabel")}</span>
        <Chevron open={open} />
      </button>
      {open ? (
        <div role="menu" className={`${PANEL} right-0 left-auto w-48`}>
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
