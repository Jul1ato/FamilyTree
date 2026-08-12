"use client";

import { useT } from "@/lib/i18n/context";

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

export function ReunionInterstitial({
  name,
  firstRun,
  consentLines,
  onEnter,
  onCancel,
  enterRef,
}: {
  name: string;
  firstRun: boolean;
  /** Named outside services this session will talk to, if any. */
  consentLines: string[];
  onEnter: () => void;
  onCancel: () => void;
  enterRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const t = useT();

  return (
    <div className="ft-reunion-enter flex max-w-lg flex-col items-center px-6 text-center">
      <h2 className="text-[13px] font-semibold uppercase tracking-[0.18em] text-amber-100/70">
        {t("reunionInterstitialTitle", { name })}
      </h2>
      <p className="mt-4 text-[14px] leading-relaxed text-neutral-200">
        {firstRun
          ? t("reunionInterstitialBody", { name })
          : t("reunionInterstitialShort")}
      </p>

      {consentLines.length > 0 ? (
        <ul className="mt-4 space-y-1 text-[12px] leading-snug text-amber-100/60">
          {consentLines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}

      <div className="mt-7 flex items-center gap-3">
        <button
          ref={enterRef}
          type="button"
          onClick={onEnter}
          className="rounded-md border border-amber-200/40 bg-amber-100/10 px-5 py-2 text-[13px] font-medium text-amber-50 transition-colors hover:bg-amber-100/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200/60"
        >
          {t("reunionInterstitialEnter")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md px-3 py-2 text-[13px] text-neutral-400 transition-colors hover:text-neutral-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-500"
        >
          {t("reunionInterstitialCancel")}
        </button>
      </div>
    </div>
  );
}
