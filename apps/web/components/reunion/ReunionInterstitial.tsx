"use client";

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
// The composition is a threshold, top to bottom: where you are → who you
// are about to meet → a rule → what this actually is → the door. The
// name carries the weight, because the name is the reason anybody is
// here; the honesty copy sits below it in the reading position, where it
// gets read rather than skimmed past on the way to a button.

export function ReunionInterstitial({
  name,
  years,
  portraitSrc,
  firstRun,
  consentLines,
  onEnter,
  onCancel,
  enterRef,
}: {
  name: string;
  /** "1918 – 2011", or empty when neither year is recorded. */
  years: string;
  portraitSrc: string | null;
  firstRun: boolean;
  /** Named outside services this session will talk to, if any. */
  consentLines: string[];
  onEnter: () => void;
  onCancel: () => void;
  enterRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const t = useT();
  const initials = initialsOf(name);

  return (
    <div className="ft-reunion-enter relative flex w-full max-w-[34rem] flex-col items-center px-6">
      {/* A breath of warm light behind the column. Without it the copy
          sits on a black rectangle; with it, it sits in a room — which is
          the entire difference between a consent dialog and a threshold. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[150%] w-[190%] -translate-x-1/2 -translate-y-1/2"
        style={{
          background:
            "radial-gradient(ellipse at 50% 45%, rgba(122,96,68,0.30) 0%, rgba(42,33,25,0.20) 42%, transparent 72%)",
        }}
      />

      {/* Everything real is positioned, so it paints above the glow — an
          absolutely positioned sibling otherwise covers static content. */}
      <div className="relative flex flex-col items-center text-center">
        <p className="text-[10.5px] uppercase tracking-[0.34em] text-amber-100/45">
          {t("reunionInterstitialEyebrow")}
        </p>

        {/* Shown, not described. A face — or the frame where one would be
            — answers "who is this?" before a word of the copy is read. */}
        <div className="mt-8 flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border border-amber-200/20 bg-amber-100/[0.04]">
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
              className="select-none font-serif text-[26px] tracking-[0.08em] text-amber-100/30"
            >
              {initials}
            </span>
          )}
        </div>

        <h2 className="mt-6 font-serif text-[26px] leading-tight tracking-[0.1em] text-amber-50/95">
          {name}
        </h2>
        {years ? (
          <p className="mt-2.5 text-[11px] tracking-[0.3em] text-amber-100/45">
            {years}
          </p>
        ) : null}

        <span
          aria-hidden="true"
          className="mt-8 h-px w-16 bg-gradient-to-r from-transparent via-amber-100/25 to-transparent"
        />

        <p className="mt-8 text-[14.5px] leading-[1.75] text-neutral-300">
          {firstRun
            ? t("reunionInterstitialBody", { name })
            : t("reunionInterstitialShort")}
        </p>

        {consentLines.length > 0 ? (
          <ul className="mt-6 w-full space-y-1.5 border-t border-amber-100/10 pt-6 text-[12px] leading-snug text-amber-100/55">
            {consentLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}

        {/* Stacked rather than side by side: these are not two comparable
            options. One is the door and one is turning back. */}
        <div className="mt-10 flex flex-col items-center gap-3">
          <button
            ref={enterRef}
            type="button"
            onClick={onEnter}
            className="rounded-full border border-amber-200/45 bg-amber-100/[0.12] px-8 py-3 text-[13.5px] font-medium tracking-[0.08em] text-amber-50 shadow-[0_0_45px_-14px_rgba(251,191,36,0.55)] transition-colors hover:bg-amber-100/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/60"
          >
            {t("reunionInterstitialEnter")}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded px-3 py-1.5 text-[12.5px] text-neutral-500 transition-colors hover:text-neutral-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-600"
          >
            {t("reunionInterstitialCancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
