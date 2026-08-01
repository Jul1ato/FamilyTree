"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useT } from "@/lib/i18n/context";
import {
  mfaStartEnrollment,
  mfaConfirmEnrollment,
  mfaDisable,
  type MfaFactor,
} from "./mfa-actions";

type Props = {
  factors: MfaFactor[];
};

export function MfaSection({ factors }: Props) {
  const t = useT();
  const router = useRouter();

  const verified = factors.find((f) => f.status === "verified") ?? null;
  const enabled = !!verified;

  const [enrollment, setEnrollment] = useState<{
    factorId: string;
    totpUri: string;
    secret: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [disabling, setDisabling] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function startEnroll() {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const result = await mfaStartEnrollment();
      if (result.ok) {
        setEnrollment({
          factorId: result.factorId,
          totpUri: result.totpUri,
          secret: result.secret,
        });
      } else {
        setError(result.message);
      }
    });
  }

  function confirmEnroll() {
    if (!enrollment) return;
    setError(null);
    startTransition(async () => {
      const result = await mfaConfirmEnrollment(enrollment.factorId, code);
      if (result.ok) {
        setEnrollment(null);
        setCode("");
        setMessage(t("twoFactorEnabledOk"));
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  }

  function confirmDisable() {
    if (!verified) return;
    setError(null);
    startTransition(async () => {
      const result = await mfaDisable(verified.id, disablePassword);
      if (result.ok) {
        setDisabling(false);
        setDisablePassword("");
        setMessage(t("twoFactorDisabledOk"));
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <section className="mt-6 rounded-lg border border-neutral-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
          {t("twoFactor")}
        </h2>
        <StatusBadge enabled={enabled} />
      </div>
      <p className="mb-3 text-xs text-neutral-500">{t("twoFactorHelp")}</p>

      {/* Enabled state — show disable flow */}
      {enabled && !disabling ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-neutral-600">
            {t("twoFactorSince", {
              date: new Date(verified.createdAt).toLocaleDateString(),
            })}
          </span>
          <button
            type="button"
            onClick={() => setDisabling(true)}
            className="ml-auto rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs text-red-700 transition-colors hover:border-red-300 hover:bg-red-50"
          >
            {t("disableTwoFactor")}
          </button>
        </div>
      ) : null}

      {/* Disable confirmation: re-auth with password */}
      {disabling ? (
        <div className="space-y-2 rounded-md border border-red-200 bg-red-50/40 p-3">
          <p className="text-xs text-red-800">{t("disableTwoFactorWarning")}</p>
          <label className="block">
            <span className="mb-1 block text-xs text-neutral-700">
              {t("currentPassword")}
            </span>
            <input
              type="password"
              autoComplete="current-password"
              value={disablePassword}
              onChange={(e) => setDisablePassword(e.target.value)}
              className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={confirmDisable}
              disabled={!disablePassword || pending}
              className="rounded-md bg-red-700 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? t("saving") : t("yesDisable")}
            </button>
            <button
              type="button"
              onClick={() => {
                setDisabling(false);
                setDisablePassword("");
              }}
              className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50"
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : null}

      {/* Not enabled, no enrollment in flight: invite to enable */}
      {!enabled && !enrollment ? (
        <button
          type="button"
          onClick={startEnroll}
          disabled={pending}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {pending ? t("preparing") : t("enableTwoFactor")}
        </button>
      ) : null}

      {/* Enrollment in flight */}
      {enrollment ? (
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
      {error ? <p className="mt-2 text-xs text-red-700">{error}</p> : null}
    </section>
  );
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
