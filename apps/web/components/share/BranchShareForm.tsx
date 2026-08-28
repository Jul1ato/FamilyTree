"use client";

import { useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useT } from "@/lib/i18n/context";
import { yearOf } from "@/lib/date";
import type { TreePerson } from "@/lib/tree/types";
import type { TreeIndexes } from "@/lib/tree/indexes";
import { assignGenerations, computeRelatedSet, type FilterMode } from "@/lib/tree/pedigree-v3";
import { PRINT_MAX_CARDS } from "@/lib/tree/print-model";
import { PersonPicker } from "@/components/tree/PersonPicker";
import { PremiumSelect } from "@/components/ui/PremiumSelect";
import { Switch } from "@/components/ui/Switch";
import { MfaReverifyLink } from "@/components/MfaReverifyLink";
import { createBranchShare, sendShareEmail } from "@/app/t/[treeId]/members/actions";
import type { TranslationKey } from "@/lib/i18n/translations";

const DEPTH_OPTIONS = ["1", "2", "3", "4", "5", "6"];
const UP_OPTIONS = Array.from({ length: 19 }, (_, i) => String(i + 1));

type ExpiryOption = "never" | "1w" | "1m" | "1y";
const EXPIRY_OPTIONS: ReadonlyArray<{ value: ExpiryOption; labelKey: TranslationKey }> = [
  { value: "never", labelKey: "shareExpiryNever" },
  { value: "1w", labelKey: "shareExpiry1w" },
  { value: "1m", labelKey: "shareExpiry1m" },
  { value: "1y", labelKey: "shareExpiry1y" },
];

// The five scope options, in the same order and with the same labels the
// toolbar's own view picker uses — a share link's scope is not a new
// concept to invent copy for, it's a choice among filters the person
// minting the link already knows from the tree itself.
const SCOPE_OPTIONS: ReadonlyArray<{
  value: FilterMode;
  labelKey: TranslationKey;
  descriptionKey: TranslationKey;
}> = [
  { value: "production", labelKey: "toolbarViewClose", descriptionKey: "toolbarViewCloseDesc" },
  { value: "extended", labelKey: "toolbarViewExtended", descriptionKey: "toolbarViewExtendedDesc" },
  { value: "strict-lineage", labelKey: "toolbarViewDirect", descriptionKey: "toolbarViewDirectDesc" },
  { value: "branch", labelKey: "toolbarViewBranch", descriptionKey: "toolbarViewBranchDesc" },
  { value: "everyone", labelKey: "toolbarViewEveryone", descriptionKey: "toolbarViewEveryoneDesc" },
];

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
      {children}
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-1">
      <div className="min-w-0">
        <div className="text-[13px] text-neutral-800">{label}</div>
        {hint ? <p className="mt-0.5 text-[11px] text-neutral-500">{hint}</p> : null}
      </div>
      <Switch checked={checked} onChange={onChange} ariaLabel={label} />
    </div>
  );
}

// "Share this branch" — mints a read-only link scoped to a chosen filter
// and shows it, ready to be copied or emailed. Used both inline in the
// tree viewer (root pre-filled with whoever is on screen) and on the
// members page (root chosen from scratch), which is why the root is a
// prop rather than always "the person the viewer is looking at".
export function BranchShareForm({
  treeId,
  persons,
  indexes,
  initialRootId = null,
  initialMode = "branch",
  initialGensUp = 6,
  initialGensDown = 6,
  onPreviewBranch,
  showManageLink = true,
  onStateChange,
}: {
  treeId: string;
  persons: TreePerson[];
  indexes: TreeIndexes;
  initialRootId?: string | null;
  initialMode?: FilterMode;
  initialGensUp?: number;
  initialGensDown?: number;
  onPreviewBranch?: (rootId: string, depth: number, mode?: FilterMode) => void;
  // False when the form already lives on the page it would otherwise
  // link to (the members page's own "shared branches" card) — a link
  // to the page you're standing on is not a link.
  showManageLink?: boolean;
  /** Lets a host dialog know when a click-away would destroy something
   *  the user cannot get back: a create in flight, or a freshly minted
   *  link they have not copied yet. The members page mounts this form
   *  on a plain page and passes nothing. */
  onStateChange?: (state: "idle" | "busy" | "created") => void;
}) {
  const t = useT();
  const [rootId, setRootId] = useState<string | null>(initialRootId);
  const [mode, setMode] = useState<FilterMode>(initialMode);
  const [gensUp, setGensUp] = useState(initialGensUp);
  const [depth, setDepth] = useState(initialGensDown);
  const [showNotes, setShowNotes] = useState(false);
  const [showPhotos, setShowPhotos] = useState(true);
  // Hiding living people's details is the safer default for a link that
  // needs no account to open — a creator who wants the fuller picture
  // switches it off deliberately, rather than having to know to switch
  // privacy on.
  const [hideLiving, setHideLiving] = useState(true);
  const [yearOnlyDates, setYearOnlyDates] = useState(false);
  const [password, setPassword] = useState("");
  const [expiresIn, setExpiresIn] = useState<ExpiryOption>("never");
  const [busy, setBusy] = useState(false);
  const [shareId, setShareId] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reverifyTo, setReverifyTo] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [email, setEmail] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailResult, setEmailResult] = useState<"ok" | "failed" | null>(null);

  // Derived rather than announced from each handler: "created" has to
  // survive a re-render, and createAnother has to take it back.
  useEffect(() => {
    onStateChange?.(busy ? "busy" : url ? "created" : "idle");
  }, [busy, url, onStateChange]);

  const gensUpApplies = mode === "production";
  const gensDownApplies = mode === "production" || mode === "branch";
  const passwordTooShort = password.length > 0 && password.length < 4;

  const hiddenIds = useMemo(
    () => new Set(persons.filter((p) => p.hidden).map((p) => p.id)),
    [persons]
  );

  const root = rootId ? indexes.personById.get(rootId) : undefined;

  const preview = useMemo(() => {
    if (!rootId || !indexes.personById.has(rootId)) return null;
    const allowed = computeRelatedSet(indexes, rootId, mode, {
      gensUp: gensUpApplies ? gensUp : undefined,
      gensDown: gensDownApplies ? depth : undefined,
    });
    let personCount = 0;
    for (const id of allowed) {
      if (!indexes.personById.get(id)?.hidden) personCount++;
    }
    const gens = assignGenerations(indexes, allowed, rootId);
    let minG = 0;
    let maxG = 0;
    for (const g of gens.values()) {
      if (g < minG) minG = g;
      if (g > maxG) maxG = g;
    }
    return { personCount, generations: maxG - minG + 1 };
  }, [indexes, rootId, mode, gensUp, depth, gensUpApplies, gensDownApplies]);

  // Every scope works on the shared page itself at any size (the
  // far-zoom canvas handles thousands of cards) — only the print
  // sub-route can't produce a readable document past this many people.
  // Create stays enabled; the note below just sets that expectation.
  const overPrintLimit = !!preview && preview.personCount > PRINT_MAX_CARDS;

  async function create() {
    if (!rootId || passwordTooShort) return;
    setBusy(true);
    setError(null);
    setReverifyTo(null);
    try {
      const res = await createBranchShare(treeId, {
        rootPersonId: rootId,
        mode,
        gensUp,
        gensDown: depth,
        showNotes,
        showPhotos,
        hideLiving,
        yearOnlyDates,
        password: password.trim() || undefined,
        expiresIn: expiresIn === "never" ? null : expiresIn,
      });
      if (res.ok) {
        setShareId(res.share.id);
        setUrl(res.share.url);
      } else {
        setError(res.message);
        setReverifyTo(res.error === "mfa_verify" ? (res.redirectTo ?? null) : null);
      }
    } catch {
      setError(t("shareBranchFailed"));
    } finally {
      setBusy(false);
    }
  }

  function createAnother() {
    setShareId(null);
    setUrl(null);
    setEmail("");
    setEmailResult(null);
    setCopied(false);
    setPassword("");
  }

  async function sendEmail() {
    if (!shareId || !email.trim()) return;
    setEmailBusy(true);
    setEmailResult(null);
    try {
      const res = await sendShareEmail(treeId, shareId, email.trim());
      setEmailResult(res.ok && res.emailSent ? "ok" : "failed");
      if (!res.ok) {
        setError(res.message);
        setReverifyTo(res.error === "mfa_verify" ? (res.redirectTo ?? null) : null);
      }
    } catch {
      setEmailResult("failed");
    } finally {
      setEmailBusy(false);
    }
  }

  if (url) {
    return (
      <div className="text-[13px]">
        <div className="rounded border border-green-200 bg-green-50 p-3">
          <div className="mb-2 text-sm font-semibold text-green-900">
            {t("shareCreatedTitle")}
          </div>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <input
                  readOnly
                  value={url}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded border border-neutral-300 bg-white px-2 py-1 font-mono text-[11px] text-neutral-700"
                />
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(url);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    } catch {
                      // Clipboard blocked — the link is on screen and
                      // selectable, so there is nothing to recover from.
                    }
                  }}
                  className="shrink-0 rounded-md bg-neutral-900 px-2.5 py-1 text-[12px] font-medium text-white hover:bg-neutral-700"
                >
                  {copied ? t("shareBranchCopied") : t("shareBranchCopy")}
                </button>
              </div>
              <a
                href={url}
                target="_blank"
                rel="noopener"
                className="mt-1.5 inline-block text-[12px] text-neutral-500 underline hover:text-neutral-900"
              >
                {t("shareBranchOpen")}
              </a>
              {password ? (
                <p className="mt-1.5 text-[11px] text-amber-800">
                  {t("sharePasswordNotEmailed")}
                </p>
              ) : null}

              <div className="mt-2 flex items-center gap-1.5">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setEmailResult(null);
                  }}
                  placeholder={t("shareEmailPlaceholder")}
                  aria-label={t("shareEmailLabel")}
                  className="min-w-0 flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-[12px] outline-none focus:border-neutral-600"
                />
                <button
                  type="button"
                  onClick={sendEmail}
                  disabled={emailBusy || !email.trim()}
                  className="shrink-0 rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-[12px] text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                >
                  {emailBusy ? t("shareEmailSending") : t("shareEmailSend")}
                </button>
              </div>
              {emailResult === "ok" ? (
                <p className="mt-1 text-[11px] text-green-700">{t("shareEmailSentOk")}</p>
              ) : emailResult === "failed" ? (
                <p className="mt-1 text-[11px] text-red-700">{t("shareEmailFailed")}</p>
              ) : null}
            </div>
            <div className="shrink-0 rounded border border-green-200 bg-white p-1.5">
              <QRCodeSVG value={url} size={96} level="M" aria-label={t("shareQrLabel")} />
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={createAnother}
          className="mt-3 text-[12px] text-neutral-500 underline hover:text-neutral-900"
        >
          {t("shareCreateAnother")}
        </button>

        {error ? (
          <p className="mt-2 text-[12px] text-red-700">
            {error}
            {reverifyTo ? (
              <>
                {" "}
                <MfaReverifyLink href={reverifyTo} />
              </>
            ) : null}
          </p>
        ) : null}

        <p className="mt-2.5 border-t border-neutral-100 pt-2 text-[11px] leading-relaxed text-neutral-500">
          {t("shareBranchWarning")}
          {showManageLink ? (
            <>
              {" "}
              <a href={`/t/${treeId}/members`} className="underline hover:text-neutral-800">
                {t("shareBranchListTitle")}
              </a>
            </>
          ) : null}
        </p>
      </div>
    );
  }

  return (
    <div className="text-[13px]">
      <p className="text-neutral-600">{t("shareBranchIntro")}</p>

      <div className="mt-4">
        <SectionLabel>{t("shareGroupWho")}</SectionLabel>

        <div className="mb-1 text-xs text-neutral-600">{t("toolbarViewLabel")}</div>
        <PremiumSelect<FilterMode>
          value={mode}
          onChange={setMode}
          ariaLabel={t("toolbarViewLabel")}
          className="w-full px-3 py-1.5 text-sm"
          options={SCOPE_OPTIONS.map((o) => ({
            value: o.value,
            label: t(o.labelKey),
            description: t(o.descriptionKey),
          }))}
        />

        <div className="mt-3 mb-1 text-xs text-neutral-600">
          {mode === "everyone" ? t("shareStartPersonLabel") : t("shareBranchRootLabel")}
        </div>
        {root ? (
          <div className="flex items-center justify-between gap-2 rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5">
            <span className="truncate text-sm text-neutral-900">
              {root.name || t("unnamed")}
              {yearOf(root.birth) ? (
                <span className="ml-2 text-xs text-neutral-500">{yearOf(root.birth)}</span>
              ) : null}
            </span>
            <button
              type="button"
              onClick={() => setRootId(null)}
              className="shrink-0 text-xs text-neutral-500 underline hover:text-neutral-900"
            >
              {t("shareBranchChangeRoot")}
            </button>
          </div>
        ) : (
          <PersonPicker persons={persons} excludeIds={hiddenIds} onPick={setRootId} />
        )}

        {gensUpApplies || gensDownApplies ? (
          <div className="mt-3 flex gap-3">
            {gensUpApplies ? (
              <div className="flex-1">
                <div className="mb-1 text-xs text-neutral-600">{t("toolbarAncestors")}</div>
                <PremiumSelect<string>
                  value={String(gensUp)}
                  onChange={(next) => setGensUp(Number(next))}
                  ariaLabel={t("toolbarAncestors")}
                  className="w-full px-3 py-1.5 text-sm"
                  options={UP_OPTIONS.map((n) => ({
                    value: n,
                    label: t("shareBranchRowDepth", { count: n }),
                  }))}
                />
              </div>
            ) : null}
            {gensDownApplies ? (
              <div className="flex-1">
                <div className="mb-1 text-xs text-neutral-600">{t("shareBranchDepthLabel")}</div>
                <PremiumSelect<string>
                  value={String(depth)}
                  onChange={(next) => setDepth(Number(next))}
                  ariaLabel={t("shareBranchDepthLabel")}
                  className="w-full px-3 py-1.5 text-sm"
                  options={DEPTH_OPTIONS.map((n) => ({
                    value: n,
                    label: t("shareBranchRowDepth", { count: n }),
                  }))}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {preview ? (
          <p className="mt-2 text-xs text-neutral-500">
            {t("printSummary", { persons: preview.personCount, generations: preview.generations })}
          </p>
        ) : null}
        {overPrintLimit ? (
          <p className="mt-2 text-xs text-neutral-500">
            {t("shareBranchPrintLimitNote", { max: PRINT_MAX_CARDS })}
          </p>
        ) : null}
        {onPreviewBranch && rootId ? (
          <button
            type="button"
            onClick={() => onPreviewBranch(rootId, depth, mode)}
            className="mt-2 text-xs text-neutral-500 underline hover:text-neutral-900"
          >
            {t("shareBranchPreviewInTree")}
          </button>
        ) : null}
      </div>

      <div className="mt-4 border-t border-neutral-100 pt-3">
        <SectionLabel>{t("shareGroupWhat")}</SectionLabel>
        <div className="space-y-1">
          <ToggleRow label={t("shareShowPhotosLabel")} checked={showPhotos} onChange={setShowPhotos} />
          <ToggleRow
            label={t("shareShowNotesLabel")}
            hint={t("shareShowNotesHint")}
            checked={showNotes}
            onChange={setShowNotes}
          />
          <ToggleRow
            label={t("shareHideLivingLabel")}
            hint={t("shareHideLivingHint")}
            checked={hideLiving}
            onChange={setHideLiving}
          />
          <ToggleRow
            label={t("shareYearOnlyLabel")}
            hint={t("shareYearOnlyHint")}
            checked={yearOnlyDates}
            onChange={setYearOnlyDates}
          />
        </div>
      </div>

      <div className="mt-4 border-t border-neutral-100 pt-3">
        <SectionLabel>{t("shareGroupProtection")}</SectionLabel>

        <div className="mb-1 text-xs text-neutral-600">{t("sharePasswordLabel")}</div>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          className="w-full rounded border border-neutral-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-neutral-600"
        />
        <p className="mt-1 text-[11px] text-neutral-500">
          {passwordTooShort ? t("sharePasswordTooShort") : t("sharePasswordHint")}
        </p>

        <div className="mt-3">
          <div className="mb-1 text-xs text-neutral-600">{t("shareExpiryLabel")}</div>
          <PremiumSelect<ExpiryOption>
            value={expiresIn}
            onChange={setExpiresIn}
            ariaLabel={t("shareExpiryLabel")}
            className="w-full px-3 py-1.5 text-sm"
            options={EXPIRY_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
          />
        </div>
      </div>

      <button
        type="button"
        onClick={create}
        disabled={busy || !rootId || passwordTooShort}
        className="mt-4 rounded-md bg-neutral-900 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-neutral-700 disabled:opacity-50"
      >
        {busy ? t("shareBranchCreating") : t("shareBranchCreate")}
      </button>

      {error ? (
        <p className="mt-2 text-[12px] text-red-700">
          {error}
          {reverifyTo ? (
            <>
              {" "}
              <MfaReverifyLink href={reverifyTo} />
            </>
          ) : null}
        </p>
      ) : null}

      <p className="mt-2.5 border-t border-neutral-100 pt-2 text-[11px] leading-relaxed text-neutral-500">
        {t("shareBranchWarning")}
        {showManageLink ? (
          <>
            {" "}
            <a href={`/t/${treeId}/members`} className="underline hover:text-neutral-800">
              {t("shareBranchListTitle")}
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}
