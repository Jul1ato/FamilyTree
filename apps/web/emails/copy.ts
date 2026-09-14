import { polishAuthCopy } from "./copy-pl";
import { APP_NAMES, resolveLocale } from "@/lib/i18n/locales";
// Localised copy for every Supabase auth email. Keyed by the action
// type Supabase sends in the webhook payload (`email_action_type`).

import type { Locale } from "@/lib/i18n/translations";

// The action types Supabase fires through the send-email hook. Names
// match the strings the auth service sends verbatim.
export type AuthEmailAction =
  | "signup"
  | "recovery"
  | "magiclink"
  | "invite"
  | "email_change"
  | "email_change_current"
  | "email_change_new"
  | "reauthentication";

export type AuthEmailCopy = {
  subject: string;
  preheader: string;
  headline: string;
  body: string;
  cta?: string;
  footer: string;
};

const APP_NAME = APP_NAMES;

export function emailCopy(
  action: AuthEmailAction,
  locale: Locale,
  vars: { email?: string; newEmail?: string; token?: string } = {}
): AuthEmailCopy {
  locale = resolveLocale(locale);
  if (locale === "pl") return polishAuthCopy(action, vars);
  const app = APP_NAME[locale];
  const safeEmail = vars.email ?? "";
  const safeNewEmail = vars.newEmail ?? "";

  const dict: Record<AuthEmailAction, Record<Exclude<Locale, "pl">, AuthEmailCopy>> = {
    signup: {
      nl: {
        subject: `Welkom bij ${app} — bevestig uw e-mailadres`,
        preheader: "Bevestig uw e-mailadres om uw account te activeren.",
        headline: `Welkom bij ${app}`,
        body: "Bedankt voor uw aanmelding. Bevestig uw e-mailadres om uw account te activeren.",
        cta: "E-mailadres bevestigen",
        footer:
          "Heeft u deze e-mail niet aangevraagd? Negeer dit bericht; uw account wordt niet aangemaakt.",
      },
      en: {
        subject: `Welcome to ${app} — confirm your email`,
        preheader: "Confirm your email to activate your account.",
        headline: `Welcome to ${app}`,
        body: "Thanks for signing up. Confirm your email address to activate your account.",
        cta: "Confirm email",
        footer:
          "Didn't request this email? Ignore it; no account will be created.",
      },
    },
    recovery: {
      nl: {
        subject: `Wachtwoord opnieuw instellen — ${app}`,
        preheader: "Stel een nieuw wachtwoord in. De link verloopt over 1 uur.",
        headline: "Wachtwoord opnieuw instellen",
        body: "We hebben een verzoek ontvangen om uw wachtwoord opnieuw in te stellen. Klik op de knop om een nieuw wachtwoord te kiezen. De link verloopt over 1 uur.",
        cta: "Nieuw wachtwoord instellen",
        footer:
          "Heeft u dit niet aangevraagd? Negeer dit bericht en uw wachtwoord blijft ongewijzigd.",
      },
      en: {
        subject: `Reset your password — ${app}`,
        preheader: "Choose a new password. The link expires in 1 hour.",
        headline: "Reset your password",
        body: "We received a request to reset your password. Click the button to choose a new one. The link expires in 1 hour.",
        cta: "Reset password",
        footer:
          "Didn't request this? Ignore it and your password stays unchanged.",
      },
    },
    magiclink: {
      nl: {
        subject: `Uw inloglink — ${app}`,
        preheader: "Log in zonder wachtwoord. De link verloopt over 1 uur.",
        headline: "Uw inloglink",
        body: "Klik op de knop hieronder om in te loggen zonder wachtwoord. De link verloopt over 1 uur.",
        cta: "Inloggen",
        footer:
          "Heeft u deze e-mail niet aangevraagd? Negeer dit bericht; uw account blijft veilig.",
      },
      en: {
        subject: `Your sign-in link — ${app}`,
        preheader: "Sign in without a password. The link expires in 1 hour.",
        headline: "Your sign-in link",
        body: "Click the button below to sign in without a password. The link expires in 1 hour.",
        cta: "Sign in",
        footer:
          "Didn't request this email? Ignore it; your account stays safe.",
      },
    },
    invite: {
      nl: {
        subject: `U bent uitgenodigd voor ${app}`,
        preheader: "Activeer uw account om de uitnodiging te accepteren.",
        headline: `U bent uitgenodigd voor ${app}`,
        body: "Iemand heeft u uitgenodigd om een stamboom te bekijken. Klik op de knop om uw account te activeren.",
        cta: "Uitnodiging accepteren",
        footer: "Kent u de afzender niet? Negeer dit bericht.",
      },
      en: {
        subject: `You've been invited to ${app}`,
        preheader: "Activate your account to accept the invite.",
        headline: `You've been invited to ${app}`,
        body: "Someone invited you to view a family tree. Click the button to activate your account.",
        cta: "Accept invite",
        footer: "Don't know the sender? Ignore this email.",
      },
    },
    email_change: {
      nl: {
        subject: `Bevestig nieuw e-mailadres — ${app}`,
        preheader: `Bevestig de wijziging naar ${safeNewEmail}.`,
        headline: "Bevestig nieuw e-mailadres",
        body: `U hebt het e-mailadres van uw account gewijzigd van ${safeEmail} naar ${safeNewEmail}. Klik op de knop om de wijziging te bevestigen.`,
        cta: "Wijziging bevestigen",
        footer:
          "Heeft u dit niet aangevraagd? Negeer dit bericht en uw e-mailadres blijft ongewijzigd.",
      },
      en: {
        subject: `Confirm your new email — ${app}`,
        preheader: `Confirm the change to ${safeNewEmail}.`,
        headline: "Confirm your new email",
        body: `You changed your account email from ${safeEmail} to ${safeNewEmail}. Click the button to confirm.`,
        cta: "Confirm change",
        footer:
          "Didn't request this? Ignore it and your email stays unchanged.",
      },
    },
    // Variants sent to the old / new address respectively when
    // double-confirm is enabled. Same copy as email_change works fine.
    email_change_current: {
      nl: {
        subject: `Bevestig e-mailwijziging — ${app}`,
        preheader: `Bevestig de wijziging naar ${safeNewEmail}.`,
        headline: "Bevestig e-mailwijziging",
        body: `Uw account vraagt om het e-mailadres te wijzigen van ${safeEmail} naar ${safeNewEmail}. Bevestig vanaf dit (oude) adres om de wijziging door te zetten.`,
        cta: "Wijziging bevestigen",
        footer:
          "Heeft u dit niet aangevraagd? Negeer dit bericht en uw e-mailadres blijft ongewijzigd.",
      },
      en: {
        subject: `Confirm email change — ${app}`,
        preheader: `Confirm the change to ${safeNewEmail}.`,
        headline: "Confirm email change",
        body: `Your account is requesting a change from ${safeEmail} to ${safeNewEmail}. Confirm from this (old) address to authorise the change.`,
        cta: "Confirm change",
        footer:
          "Didn't request this? Ignore it and your email stays unchanged.",
      },
    },
    email_change_new: {
      nl: {
        subject: `Bevestig uw nieuwe e-mailadres — ${app}`,
        preheader: `Bevestig dat ${safeNewEmail} van u is.`,
        headline: "Bevestig uw nieuwe e-mailadres",
        body: `Bevestig dat dit adres (${safeNewEmail}) van u is om de wijziging vanaf ${safeEmail} af te ronden.`,
        cta: "Adres bevestigen",
        footer:
          "Heeft u dit niet aangevraagd? Negeer dit bericht en uw account blijft ongewijzigd.",
      },
      en: {
        subject: `Confirm your new email — ${app}`,
        preheader: `Confirm that ${safeNewEmail} is yours.`,
        headline: "Confirm your new email",
        body: `Confirm that this address (${safeNewEmail}) belongs to you to finish the change from ${safeEmail}.`,
        cta: "Confirm address",
        footer:
          "Didn't request this? Ignore it and your account stays unchanged.",
      },
    },
    reauthentication: {
      nl: {
        subject: `Bevestigingscode — ${app}`,
        preheader: "Voer deze 6-cijferige code in om door te gaan.",
        headline: "Bevestigingscode",
        body: "Voer deze 6-cijferige code in om door te gaan. De code verloopt over 1 uur.",
        footer:
          "Heeft u deze code niet aangevraagd? Negeer dit bericht en wijzig uw wachtwoord als u zich zorgen maakt.",
      },
      en: {
        subject: `Confirmation code — ${app}`,
        preheader: "Enter this 6-digit code to continue.",
        headline: "Confirmation code",
        body: "Enter this 6-digit code to continue. The code expires in 1 hour.",
        footer:
          "Didn't request this code? Ignore it and change your password if you're concerned.",
      },
    },
  };

  return dict[action][locale];
}
