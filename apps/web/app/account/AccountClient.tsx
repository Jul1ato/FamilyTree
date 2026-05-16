"use client";

import { useRouter } from "next/navigation";
import { useLocale, useT } from "@/lib/i18n/context";
import { signOutAction } from "@/app/actions/auth";

type Props = {
  email: string;
  provider: string;
};

export function AccountClient({ email, provider }: Props) {
  const t = useT();
  const router = useRouter();
  const { locale, setLocale } = useLocale();
  const initial = (email[0] ?? "?").toUpperCase();

  function switchLanguage(next: "nl" | "en") {
    if (next === locale) return;
    setLocale(next);
    router.refresh();
  }

  const providerLabel =
    provider === "google" ? t("signedInWithGoogle") : t("signedInWithEmail");

  return (
    <>
      <button
        type="button"
        onClick={() => router.back()}
        className="mb-6 text-sm text-neutral-500 transition-colors hover:text-neutral-900"
      >
        ← {t("back")}
      </button>

      <h1 className="text-2xl font-semibold text-neutral-900">{t("account")}</h1>
      <p className="mt-1 text-sm text-neutral-500">{t("accountIntro")}</p>

      {/* Profile */}
      <Section title={t("profile")}>
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-base font-semibold uppercase text-white">
            {initial}
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-neutral-900">
              {email}
            </div>
            <div className="text-xs text-neutral-500">{providerLabel}</div>
          </div>
        </div>
      </Section>

      {/* Language */}
      <Section title={t("language")}>
        <div className="flex gap-2">
          <LangChip
            active={locale === "nl"}
            onClick={() => switchLanguage("nl")}
          >
            Nederlands
          </LangChip>
          <LangChip
            active={locale === "en"}
            onClick={() => switchLanguage("en")}
          >
            English
          </LangChip>
        </div>
      </Section>

      {/* Session */}
      <Section title={t("session")}>
        <form action={signOutAction}>
          <button
            type="submit"
            className="rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-700 transition-colors hover:border-neutral-300 hover:bg-neutral-50"
          >
            {t("signOut")}
          </button>
        </form>
      </Section>
    </>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-6 rounded-lg border border-neutral-200 bg-white p-4">
      <h2 className="mb-3 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
        {title}
      </h2>
      {children}
    </section>
  );
}

function LangChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "rounded-md border px-3 py-1.5 text-sm transition-colors",
        active
          ? "border-neutral-900 bg-neutral-900 text-white"
          : "border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50",
      ].join(" ")}
    >
      {children}
    </button>
  );
}
