"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useT } from "@/lib/i18n/context";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { signOutAction } from "@/app/actions/auth";
import {
  updateDisplayName,
  updateAboutMe,
  changePassword,
  changeEmail,
  uploadAvatar,
  removeAvatar,
} from "./actions";
import { compressImageForUpload } from "@/lib/image";
import { Spinner } from "@/components/ui/Spinner";
import { MfaReverifyLink } from "@/components/MfaReverifyLink";

type Props = {
  email: string;
  provider: string;
  displayName: string | null;
  /** Their photo, already pointed at the proxy. Null falls back to the initial. */
  avatarUrl: string | null;
  bio: string | null;
  location: string | null;
  /** Inverse of profiles.digest_opt_out — the checkbox reads positively. */
  digestEnabled: boolean;
  /** Same, for profiles.story_opt_out. Independent of the digest. */
  storyEnabled: boolean;
  // Server-rendered slot for the MFA section (which needs the
  // server-fetched factor list). Rendered for every account now that
  // managing a factor is gated on a step-up rather than a password —
  // Google sign-ins can hold security keys too.
  mfaSlot?: React.ReactNode;
};

export function AccountClient({
  email,
  provider,
  displayName,
  avatarUrl,
  bio,
  location,
  digestEnabled,
  storyEnabled,
  mfaSlot,
}: Props) {
  const t = useT();
  const router = useRouter();
  const { locale, setLocale } = useLocale();
  const [, startLocaleTransition] = useTransition();
  const initial = (
    (displayName && displayName[0]) ||
    email[0] ||
    "?"
  ).toUpperCase();

  function switchLanguage(next: "nl" | "en") {
    if (next === locale) return;
    setLocale(next);
    startLocaleTransition(() => {
      router.refresh();
    });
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

      <h1 className="text-2xl font-semibold text-neutral-900">{t("settings")}</h1>
      <p className="mt-1 text-sm text-neutral-500">{t("accountIntro")}</p>

      {/* Profile */}
      <Section title={t("profile")}>
        <div className="flex items-center gap-3">
          <AvatarControl initial={initial} avatarUrl={avatarUrl} />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-neutral-900">
              {displayName || email}
            </div>
            <div className="truncate text-xs text-neutral-500">
              {displayName ? email : providerLabel}
            </div>
          </div>
        </div>
      </Section>

      {/* Display name */}
      <DisplayNameSection initial={displayName} />

      {/* Bio + location */}
      <AboutSection initialBio={bio} initialLocation={location} />

      {/* Email + password — email/password users only */}
      {provider === "email" ? <EmailSection currentEmail={email} /> : null}
      {provider === "email" ? <PasswordSection /> : null}

      {/* Two-factor: security keys, Touch ID, authenticator apps */}
      {mfaSlot}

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

      {/* Weekly emails: the change digest and the AI story, independently */}
      <WeeklyEmailsSection
        digestEnabled={digestEnabled}
        storyEnabled={storyEnabled}
      />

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

/**
 * Your photo, where your face already is.
 *
 * Put in the Profile section rather than a section of its own: the
 * initial was already rendered here, and a separate "Photo" card would
 * have shown the same face twice. The upload is compressed in the
 * browser first — `compressImageForUpload` resizes to 512px WebP, which
 * turns a 5 MB phone photo into a couple of hundred kilobytes and is
 * the difference between an instant change and a visible wait on a
 * phone connection. A compression failure falls through to the original
 * file rather than blocking the upload.
 */
function AvatarControl({
  initial,
  avatarUrl,
}: {
  initial: string;
  avatarUrl: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [url, setUrl] = useState(avatarUrl);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    // Cleared immediately so choosing the same file twice still fires.
    e.target.value = "";
    startTransition(async () => {
      let body: Blob = file;
      let name = file.name;
      let type = file.type;
      try {
        const smaller = await compressImageForUpload(file);
        body = smaller;
        type = smaller.type || "image/webp";
        name = file.name.replace(/\.[^.]+$/, "") + ".webp";
      } catch {
        // Upload the original.
      }
      const fd = new FormData();
      fd.append("file", new File([body], name, { type }));
      const result = await uploadAvatar(fd);
      if (result.ok) {
        setBroken(false);
        setUrl(result.avatarUrl);
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  }

  function clear() {
    setError(null);
    startTransition(async () => {
      const result = await removeAvatar();
      if (result.ok) {
        setUrl(null);
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <div className="flex items-center gap-3">
      {url && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt=""
          aria-hidden
          onError={() => setBroken(true)}
          className="h-12 w-12 shrink-0 rounded-full bg-neutral-100 object-cover"
        />
      ) : (
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-base font-semibold uppercase text-white">
          {initial}
        </span>
      )}

      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={pending}
            className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 px-2.5 py-1 text-xs text-neutral-700 transition-colors hover:bg-neutral-50 disabled:opacity-50"
          >
            {pending ? <Spinner size="xs" tone="neutral" /> : null}
            {pending
              ? t("uploadingPhoto")
              : url
                ? t("changePhoto")
                : t("addPhoto")}
          </button>
          {url && !pending ? (
            <button
              type="button"
              onClick={clear}
              className="rounded-md px-1.5 py-1 text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800"
            >
              {t("removePhoto")}
            </button>
          ) : null}
        </div>
        {error ? <p className="text-xs text-red-700">{error}</p> : null}
      </div>

      {/* `style` rather than a hidden class: Tailwind's `hidden` sets
          display:none on an input some browsers then refuse to open a
          file picker for. */}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={pick}
        style={{ display: "none" }}
      />
    </div>
  );
}

function DisplayNameSection({ initial }: { initial: string | null }) {
  const t = useT();
  const router = useRouter();
  const [value, setValue] = useState(initial ?? "");
  const [savedValue, setSavedValue] = useState(initial ?? "");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dirty = value.trim() !== (savedValue ?? "").trim();

  function save() {
    if (!dirty || pending) return;
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const result = await updateDisplayName(value);
      if (result.ok) {
        setSavedValue(result.displayName ?? "");
        setMessage(t("displayNameSaved"));
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <Section title={t("displayName")}>
      <p className="mb-2 text-xs text-neutral-500">{t("displayNameHelp")}</p>
      <div className="flex items-stretch gap-2">
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={60}
          placeholder={t("displayNamePlaceholder")}
          className="min-w-0 flex-1 rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
        />
        <button
          type="button"
          onClick={save}
          disabled={!dirty || pending}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? t("saving") : t("save")}
        </button>
      </div>
      {message ? (
        <p className="mt-2 text-xs text-emerald-700">{message}</p>
      ) : null}
      {error ? <p className="mt-2 text-xs text-red-700">{error}</p> : null}
    </Section>
  );
}

/**
 * Bio + location, shown on the member profile page for anyone you share
 * a tree with. One Save button for both fields: they read on screen as
 * a single "about me" card, not two independent settings.
 */
function AboutSection({
  initialBio,
  initialLocation,
}: {
  initialBio: string | null;
  initialLocation: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const [bio, setBio] = useState(initialBio ?? "");
  const [location, setLocation] = useState(initialLocation ?? "");
  const [savedBio, setSavedBio] = useState(initialBio ?? "");
  const [savedLocation, setSavedLocation] = useState(initialLocation ?? "");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dirty = bio.trim() !== savedBio.trim() || location.trim() !== savedLocation.trim();

  function save() {
    if (!dirty || pending) return;
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const result = await updateAboutMe(bio, location);
      if (result.ok) {
        setSavedBio(result.bio ?? "");
        setSavedLocation(result.location ?? "");
        setMessage(t("accountAboutSaved"));
        router.refresh();
      } else {
        setError(result.message);
      }
    });
  }

  return (
    <Section title={t("accountAboutTitle")}>
      <label className="block">
        <span className="mb-1 block text-xs text-neutral-600">{t("accountBioLabel")}</span>
        <textarea
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={280}
          rows={3}
          className="w-full resize-y rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
        />
      </label>
      <label className="mt-3 block">
        <span className="mb-1 block text-xs text-neutral-600">
          {t("accountLocationLabel")}
        </span>
        <input
          type="text"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          maxLength={80}
          placeholder={t("accountLocationPlaceholder")}
          className="w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200"
        />
      </label>
      <p className="mt-2 text-xs text-neutral-500">{t("accountBioHelp")}</p>
      <button
        type="button"
        onClick={save}
        disabled={!dirty || pending}
        className="mt-3 rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? t("saving") : t("save")}
      </button>
      {message ? <p className="mt-2 text-xs text-emerald-700">{message}</p> : null}
      {error ? <p className="mt-2 text-xs text-red-700">{error}</p> : null}
    </Section>
  );
}

function EmailSection({ currentEmail }: { currentEmail: string }) {
  const t = useT();
  const [newEmail, setNewEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reverifyTo, setReverifyTo] = useState<string | null>(null);

  const canSubmit =
    newEmail.includes("@") &&
    newEmail.toLowerCase() !== currentEmail.toLowerCase() &&
    currentPassword.length > 0 &&
    !pending;

  function submit() {
    if (!canSubmit) return;
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const result = await changeEmail(newEmail, currentPassword);
      if (result.ok) {
        setNewEmail("");
        setCurrentPassword("");
        setMessage(t("changeEmailSent", { email: newEmail }));
      } else {
        setError(result.message);
        setReverifyTo(result.error === "mfa_verify" ? result.redirectTo ?? null : null);
      }
    });
  }

  const inputCls =
    "w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200";

  return (
    <Section title={t("changeEmail")}>
      <p className="mb-3 text-xs text-neutral-500">{t("changeEmailHelp")}</p>
      <div className="space-y-2">
        <label className="block">
          <span className="mb-1 block text-xs text-neutral-600">
            {t("newEmail")}
          </span>
          <input
            type="email"
            autoComplete="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder={currentEmail}
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-neutral-600">
            {t("currentPassword")}
          </span>
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className={inputCls}
          />
        </label>
      </div>
      <button
        type="button"
        onClick={submit}
        disabled={!canSubmit}
        className="mt-3 rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? t("saving") : t("changeEmail")}
      </button>
      {message ? (
        <p className="mt-2 text-xs text-emerald-700">{message}</p>
      ) : null}
      {error ? (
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
    </Section>
  );
}

function PasswordSection() {
  const t = useT();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reverifyTo, setReverifyTo] = useState<string | null>(null);

  const canSubmit =
    current.length > 0 &&
    next.length >= MIN_PASSWORD_LENGTH &&
    confirm === next &&
    !pending;

  function submit() {
    if (!canSubmit) return;
    setError(null);
    setMessage(null);
    if (next !== confirm) {
      setError(t("passwordsDontMatch"));
      return;
    }
    startTransition(async () => {
      const result = await changePassword(current, next);
      if (result.ok) {
        setCurrent("");
        setNext("");
        setConfirm("");
        setMessage(t("passwordChanged"));
      } else if (result.error === "wrong_current") {
        setError(t("wrongCurrentPassword"));
        setReverifyTo(null);
      } else {
        setError(result.message);
        setReverifyTo(result.error === "mfa_verify" ? result.redirectTo ?? null : null);
      }
    });
  }

  const inputCls =
    "w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm outline-none transition-colors focus:border-neutral-400 focus:ring-2 focus:ring-neutral-200";

  return (
    <Section title={t("changePassword")}>
      <p className="mb-3 text-xs text-neutral-500">{t("changePasswordHelp")}</p>
      <div className="space-y-2">
        <label className="block">
          <span className="mb-1 block text-xs text-neutral-600">
            {t("currentPassword")}
          </span>
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-neutral-600">
            {t("newPassword")}
          </span>
          <input
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-neutral-600">
            {t("confirmNewPassword")}
          </span>
          <input
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={inputCls}
          />
          {confirm.length > 0 && confirm !== next ? (
            <span className="mt-1 block text-xs text-red-700">
              {t("passwordsDontMatch")}
            </span>
          ) : null}
        </label>
      </div>
      <button
        type="button"
        onClick={submit}
        disabled={!canSubmit}
        className="mt-3 rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? t("saving") : t("changePassword")}
      </button>
      {message ? (
        <p className="mt-2 text-xs text-emerald-700">{message}</p>
      ) : null}
      {error ? (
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
    </Section>
  );
}

/**
 * Both weekly mailings in one place, because "which emails does this
 * app send me" is one question. They stay two independent switches
 * writing two independent columns: somebody who wants to know what the
 * family changed but not read a story about a great-grandfather must be
 * able to say exactly that.
 */
function WeeklyEmailsSection({
  digestEnabled,
  storyEnabled,
}: {
  digestEnabled: boolean;
  storyEnabled: boolean;
}) {
  const t = useT();
  return (
    <Section title={t("accountWeeklyEmailsTitle")}>
      <div className="space-y-3">
        <EmailToggle
          initial={digestEnabled}
          endpoint="/api/profile/digest"
          label={t("accountDigestLabel")}
          hint={t("accountDigestHint")}
          failedMessage={t("accountDigestFailed")}
        />
        <EmailToggle
          initial={storyEnabled}
          endpoint="/api/profile/story"
          label={t("accountStoryLabel")}
          hint={t("accountStoryHint")}
          failedMessage={t("accountStoryFailed")}
        />
      </div>
    </Section>
  );
}

/**
 * The only checkboxes on this page — everything else is a chip, a text
 * field or a button — so they're styled here rather than promoted to a
 * shared control on the strength of two uses.
 *
 * Optimistic: the box flips immediately and only rolls back if the save
 * fails. A preference toggle that waits on a round-trip feels broken.
 */
function EmailToggle({
  initial,
  endpoint,
  label,
  hint,
  failedMessage,
}: {
  initial: boolean;
  endpoint: string;
  label: string;
  hint: string;
  failedMessage: string;
}) {
  const [enabled, setEnabled] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function toggle(next: boolean) {
    setEnabled(next);
    setError(null);
    setSaving(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      // fetch follows redirects, so an expired session bounced to /login
      // arrives as a 200 page of HTML. Only the route's own answer means
      // the preference was actually stored.
      const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      if (!res.ok || body?.ok !== true) throw new Error("save failed");
    } catch {
      setEnabled(!next);
      setError(failedMessage);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <label className="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          checked={enabled}
          disabled={saving}
          onChange={(e) => toggle(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300 accent-neutral-900"
        />
        <span className="min-w-0">
          <span className="block text-sm text-neutral-800">{label}</span>
          <span className="mt-0.5 block text-xs text-neutral-500">{hint}</span>
        </span>
      </label>
      {error ? (
        <p role="status" className="mt-2 text-xs text-red-700">
          {error}
        </p>
      ) : null}
    </div>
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
