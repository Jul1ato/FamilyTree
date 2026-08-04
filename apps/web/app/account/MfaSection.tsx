"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useT } from "@/lib/i18n/context";
import { MfaReverifyLink } from "@/components/MfaReverifyLink";
import {
  shouldNudgeForBackupFactor,
  isLastVerifiedFactor,
} from "@/lib/auth/mfa-policy";
import {
  mfaStartEnrollment,
  mfaConfirmEnrollment,
  mfaRemoveFactor,
  type MfaFactor,
} from "./mfa-actions";
import { WebAuthnEnroll } from "./WebAuthnEnroll";

type Props = {
  factors: MfaFactor[];
};

type Panel = "none" | "totp" | "webauthn";

export function MfaSection({ factors }: Props) {
  const t = useT();
  const router = useRouter();

  // Drafts from an abandoned enrollment protect nothing, so the list the
  // user manages is the verified one. The server still sees the drafts
  // and sweeps them when a new enrollment starts.
  const verified = factors.filter((f) => f.status === "verified");
  // A native (Supabase) factor has to exist before a key may be added.
  const hasApp = verified.some((f) => f.source === "supabase");
  const enabled = verified.length > 0;

  const [panel, setPanel] = useState<Panel>("none");
  const [enrollment, setEnrollment] = useState<{
    factorId: string;
    totpUri: string;
    secret: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  // Set when the server says "this is your last factor" — which happens
  // when this page's list is stale (a factor removed in another tab).
  // Without it the confirm button re-sent the same stale answer forever
  // and only a page reload escaped.
  const [confirmDisableAll, setConfirmDisableAll] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [reverifyTo, setReverifyTo] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function reset() {
    setError(null);
    setReverifyTo(null);
    setMessage(null);
  }

  function startTotpEnroll() {
    reset();
    startTransition(async () => {
      const result = await mfaStartEnrollment();
      if (result.ok) {
        setPanel("totp");
        setEnrollment({
          factorId: result.factorId,
          totpUri: result.totpUri,
          secret: result.secret,
        });
      } else {
        setError(result.message);
        if (result.redirectTo) setReverifyTo(result.redirectTo);
      }
    });
  }

  function confirmEnroll() {
    if (!enrollment) return;
    reset();
    startTransition(async () => {
      const result = await mfaConfirmEnrollment(enrollment.factorId, code);
      if (result.ok) {
        setEnrollment(null);
        setPanel("none");
        setCode("");
        setMessage(t("twoFactorEnabledOk"));
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  }

  function remove(factorId: string, disableAll: boolean) {
    reset();
    startTransition(async () => {
      const result = await mfaRemoveFactor(factorId, {
        confirmDisableAll: disableAll,
      });
      if (result.ok) {
        setRemoving(null);
        setConfirmDisableAll(false);
        // `disableAll` is what the SERVER acted on, including the case
        // where this page's list was stale because another tab already
        // removed one. Reading the stale prop here reported "Method
        // removed." while actually turning two-factor off.
        setMessage(disableAll ? t("twoFactorDisabledOk") : t("twoFactorRemovedOk"));
        router.refresh();
        return;
      }
      setError(result.message);
      // "stale"/"aal2_required" come back with somewhere to go; a link is
      // the whole fix, and it beats the dead-end prose this used to show.
      if (result.error === "mfa_verify" && result.redirectTo) {
        setReverifyTo(result.redirectTo);
      }
      // The server knows better than this page's snapshot: arm the
      // confirmation so the next press actually goes through.
      if (result.error === "last_factor") setConfirmDisableAll(true);
      // Another tab already removed this one. Re-read, or the row and its
      // open remove-panel sit there claiming to still exist.
      if (result.error === "not_found") {
        setRemoving(null);
        router.refresh();
      }
    });
  }

  return (
    <section className="mt-6 rounded-lg border border-neutral-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
          {t("twoFactor")}
        </h2>
        <div className="flex items-center gap-2">
          {enabled ? (
            <Link
              href="/login/mfa?force=1&next=%2Faccount"
              className="text-[11px] text-neutral-500 underline-offset-4 hover:underline"
            >
              {t("twoFactorReverify")}
            </Link>
          ) : null}
          <StatusBadge enabled={enabled} />
        </div>
      </div>
      <p className="mb-3 text-xs text-neutral-500">{t("twoFactorHelp")}</p>

      {enabled ? (
        <div className="mb-3">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
            {t("twoFactorMethodsTitle")}
          </div>
          <ul className="divide-y divide-neutral-100 rounded-md border border-neutral-200">
            {verified.map((factor) => (
              <li key={factor.id} className="p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span aria-hidden className="text-base leading-none">
                    {factor.factorType === "webauthn" ? "🔑" : "📱"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-neutral-800">
                      {factor.friendlyName ?? t("twoFactorUnnamedKey")}
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      {factorTypeLabel(factor.factorType, t)} ·{" "}
                      {t("twoFactorAddedOn", {
                        date: new Date(factor.createdAt).toLocaleDateString(),
                      })}
                    </div>
                  </div>
                  {removing === factor.id ? null : (
                    <button
                      type="button"
                      onClick={() => {
                        reset();
                        setConfirmDisableAll(false);
                        setRemoving(factor.id);
                      }}
                      className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs text-red-700 transition-colors hover:border-red-300 hover:bg-red-50"
                    >
                      {t("twoFactorRemove")}
                    </button>
                  )}
                </div>

                {removing === factor.id ? (
                  <div className="mt-2 space-y-2 rounded-md border border-red-200 bg-red-50/40 p-2.5">
                    <p className="text-xs text-red-800">
                      {isLastVerifiedFactor(factors, factor.id) ||
                      confirmDisableAll
                        ? t("twoFactorRemoveLastWarning")
                        : t("twoFactorRemoveConfirm")}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          remove(
                            factor.id,
                            confirmDisableAll ||
                              isLastVerifiedFactor(factors, factor.id)
                          )
                        }
                        disabled={pending}
                        className="rounded-md bg-red-700 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {pending
                          ? t("saving")
                          : isLastVerifiedFactor(factors, factor.id) ||
                              confirmDisableAll
                            ? t("yesDisable")
                            : t("twoFactorRemove")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRemoving(null);
                          setConfirmDisableAll(false);
                          reset();
                        }}
                        className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50"
                      >
                        {t("cancel")}
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>

          {shouldNudgeForBackupFactor(factors) ? (
            <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
              {t("twoFactorBackupNudge")}
            </p>
          ) : null}
        </div>
      ) : null}

      {panel === "none" ? (
        // A security key can only be added once an authenticator app
        // exists (webauthn-actions.ts explains why), so until there is
        // one the app is the primary action. Leading with a button that
        // is going to refuse would be a worse way to teach the rule.
        <div className="flex flex-wrap gap-2">
          {hasApp ? (
            <>
              <button
                type="button"
                onClick={() => {
                  reset();
                  setPanel("webauthn");
                }}
                disabled={pending}
                className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {t("twoFactorAddKey")}
              </button>
              <button
                type="button"
                onClick={startTotpEnroll}
                disabled={pending}
                className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
              >
                {pending ? t("preparing") : t("twoFactorAddApp")}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={startTotpEnroll}
              disabled={pending}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {pending ? t("preparing") : t("twoFactorAddApp")}
            </button>
          )}
        </div>
      ) : null}

      {panel === "webauthn" ? (
        <WebAuthnEnroll
          onCancel={() => {
            reset();
            setPanel("none");
          }}
          onNeedsReverify={(to) => setReverifyTo(to)}
          onRefresh={() => router.refresh()}
          onDone={(msg) => {
            // reset() first: a stale "Verify 2FA →" from an earlier
            // failed attempt would otherwise sit in red under the green
            // "key added" line.
            reset();
            setPanel("none");
            setMessage(msg);
            router.refresh();
          }}
        />
      ) : null}

      {/* Authenticator-app enrollment in flight */}
      {panel === "totp" && enrollment ? (
        <div className="space-y-3 rounded-md border border-neutral-200 bg-neutral-50/60 p-3">
          <ol className="list-decimal space-y-1 pl-5 text-xs text-neutral-700">
            <li>{t("twoFactorStep1")}</li>
            <li>{t("twoFactorStep2")}</li>
            <li>{t("twoFactorStep3")}</li>
          </ol>
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <div className="rounded-md border border-neutral-200 bg-white p-2">
              <QRCodeSVG value={enrollment.totpUri} size={160} level="M" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="mb-1 text-[10px] uppercase tracking-wide text-neutral-500">
                {t("manualKey")}
              </div>
              <code className="block break-all rounded bg-white px-2 py-1 text-xs text-neutral-800 ring-1 ring-inset ring-neutral-200">
                {enrollment.secret}
              </code>
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs text-neutral-700">
              {t("verificationCode")}
            </span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder="000000"
              className="w-32 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-center font-mono text-base tracking-widest outline-none focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={confirmEnroll}
              disabled={code.length !== 6 || pending}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? t("saving") : t("verifyAndEnable")}
            </button>
            <button
              type="button"
              onClick={() => {
                setEnrollment(null);
                setPanel("none");
                setCode("");
              }}
              className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50"
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : null}

      {message ? (
        <p className="mt-2 text-xs text-emerald-700">{message}</p>
      ) : null}
      {error || reverifyTo ? (
        <p className="mt-2 text-xs text-red-700">
          {error}
          {reverifyTo ? (
            <>
              {" "}
              <MfaReverifyLink href={reverifyTo} />
            </>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

function factorTypeLabel(
  type: MfaFactor["factorType"],
  t: ReturnType<typeof useT>
): string {
  if (type === "webauthn") return t("twoFactorTypeKey");
  if (type === "phone") return t("twoFactorTypePhone");
  return t("twoFactorTypeApp");
}

function StatusBadge({ enabled }: { enabled: boolean }) {
  const t = useT();
  return enabled ? (
    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-emerald-700">
      {t("statusEnabled")}
    </span>
  ) : (
    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-neutral-600">
      {t("statusDisabled")}
    </span>
  );
}
