"use client";

import { btnPrimaryCls, btnSecondaryCls } from "@/components/tree/PersonDrawer";
import { useT } from "@/lib/i18n/context";
import { initialsOf } from "./LivingPortrait";

// The door you walk through, and the only place the whole truth is set
// out at length.
//
// Identical for everyone. There is deliberately no gentler version for
// someone who died last year and no sterner one for a stranger four
// generations back: the app does not know which deaths are raw, guessing
// would be presumptuous, and a family that is not ready simply does not
// press the button. That is decision 5 of the plan, and it is a decision
// about respect rather than about copy.
//
// Long form on the first visit, short form afterwards — but "afterwards"
// is remembered in localStorage, which a browser may refuse, so the long
// form has to be good enough to read every time.
//
// It renders as a body inside the shell's card: the header above already
// carries the name, the years and the amber AI mark, so this does not
// repeat them. What is left is a face, one heading, the honesty, and the
// door — laid out on the app's own type scale rather than a private one.

export function ReunionInterstitial({
  name,
  portraitSrc,
  firstRun,
  consentLines,
  onEnter,
  onCancel,
  enterRef,
}: {
  name: string;
  portraitSrc: string | null;
  firstRun: boolean;
  /** Named outside services this session will talk to, if any. */
  consentLines: string[];
  onEnter: () => void;
  onCancel: () => void;
  enterRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const t = useT();

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8">
      <div className="mx-auto flex max-w-md flex-col items-center text-center">
        {/* Shown, not described — a face, or the frame where one would
            be, answers "who is this?" before a word of copy is read. */}
        <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-full border border-neutral-200 bg-neutral-50">
          {portraitSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={portraitSrc}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="h-full w-full select-none object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="select-none text-[22px] font-medium tracking-wide text-neutral-300"
            >
              {initialsOf(name)}
            </span>
          )}
        </div>

        <h3 className="mt-5 text-[15px] font-semibold tracking-tight text-neutral-900">
          {t("reunionInterstitialEyebrow")}
        </h3>

        <p className="mt-3 text-[13px] leading-relaxed text-neutral-600">
          {firstRun
            ? t("reunionInterstitialBody", { name })
            : t("reunionInterstitialShort")}
        </p>

        {/* Amber note, the app's standing convention for "an AI did
            this" — the same block the chat panel uses for its own
            disclosures. */}
        {consentLines.length > 0 ? (
          <ul className="mt-5 w-full space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-left text-[12px] leading-snug text-amber-900">
            {consentLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}

        <div className="mt-7 flex items-center gap-2">
          <button
            ref={enterRef}
            type="button"
            onClick={onEnter}
            className={btnPrimaryCls}
          >
            {t("reunionInterstitialEnter")}
          </button>
          <button type="button" onClick={onCancel} className={btnSecondaryCls}>
            {t("reunionInterstitialCancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
