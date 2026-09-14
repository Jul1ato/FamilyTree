import type { AuthEmailAction, AuthEmailCopy } from "./copy";

/** Static copy: authentication email delivery never depends on a translation API. */
export function polishAuthCopy(action: AuthEmailAction, vars: { email?: string; newEmail?: string }): AuthEmailCopy {
  const app = "Drzewo genealogiczne";
  const email = vars.email ?? "";
  const next = vars.newEmail ?? "";
  const emailFooter = "Jeśli ta zmiana nie była przez Ciebie zlecona, zignoruj tę wiadomość. Twój adres e-mail pozostanie bez zmian.";
  const copy: Record<AuthEmailAction, AuthEmailCopy> = {
    signup: {
      subject: `Witamy w aplikacji ${app} — potwierdź adres e-mail`,
      preheader: "Potwierdź adres e-mail, aby aktywować konto.", headline: `Witamy w aplikacji ${app}`,
      body: "Dziękujemy za rejestrację. Potwierdź swój adres e-mail, aby aktywować konto.", cta: "Potwierdź adres e-mail",
      footer: "Jeśli nie rejestrowano konta z użyciem Twojego adresu, zignoruj tę wiadomość. Konto nie zostanie aktywowane.",
    },
    recovery: {
      subject: `Zresetuj hasło — ${app}`, preheader: "Ustaw nowe hasło. Link wygaśnie za godzinę.", headline: "Zresetuj hasło",
      body: "Otrzymaliśmy prośbę o zresetowanie hasła. Kliknij przycisk, aby ustawić nowe hasło. Link wygaśnie za godzinę.", cta: "Ustaw nowe hasło",
      footer: "Jeśli nie proszono o zmianę hasła, zignoruj tę wiadomość. Twoje hasło pozostanie bez zmian.",
    },
    magiclink: {
      subject: `Twój link do logowania — ${app}`, preheader: "Zaloguj się bez hasła. Link wygaśnie za godzinę.", headline: "Twój link do logowania",
      body: "Kliknij poniższy przycisk, aby zalogować się bez hasła. Link wygaśnie za godzinę.", cta: "Zaloguj się",
      footer: "Jeśli nie proszono o ten link, zignoruj tę wiadomość. Twoje konto pozostaje bezpieczne.",
    },
    invite: {
      subject: `Zaproszenie do aplikacji ${app}`, preheader: "Aktywuj konto, aby przyjąć zaproszenie.", headline: `Zaproszenie do aplikacji ${app}`,
      body: "Otrzymujesz zaproszenie do przeglądania drzewa genealogicznego. Kliknij przycisk, aby aktywować konto.", cta: "Przyjmij zaproszenie",
      footer: "Jeśli nie znasz nadawcy, zignoruj tę wiadomość.",
    },
    email_change: {
      subject: `Potwierdź nowy adres e-mail — ${app}`, preheader: `Potwierdź zmianę adresu na ${next}.`, headline: "Potwierdź nowy adres e-mail",
      body: `Poproszono o zmianę adresu e-mail Twojego konta z ${email} na ${next}. Kliknij przycisk, aby potwierdzić zmianę.`, cta: "Potwierdź zmianę", footer: emailFooter,
    },
    email_change_current: {
      subject: `Potwierdź zmianę adresu e-mail — ${app}`, preheader: `Potwierdź zmianę adresu na ${next}.`, headline: "Potwierdź zmianę adresu e-mail",
      body: `Poproszono o zmianę adresu e-mail Twojego konta z ${email} na ${next}. Potwierdź zmianę z tego, dotychczasowego adresu, aby ją zatwierdzić.`, cta: "Potwierdź zmianę", footer: emailFooter,
    },
    email_change_new: {
      subject: `Potwierdź nowy adres e-mail — ${app}`, preheader: `Potwierdź, że adres ${next} należy do Ciebie.`, headline: "Potwierdź nowy adres e-mail",
      body: `Potwierdź, że ten adres (${next}) należy do Ciebie, aby zakończyć zmianę z adresu ${email}.`, cta: "Potwierdź adres",
      footer: "Jeśli ta zmiana nie była przez Ciebie zlecona, zignoruj tę wiadomość. Twoje konto pozostanie bez zmian.",
    },
    reauthentication: {
      subject: `Kod potwierdzający — ${app}`, preheader: "Wpisz 6-cyfrowy kod, aby kontynuować.", headline: "Kod potwierdzający",
      body: "Wpisz 6-cyfrowy kod, aby kontynuować. Kod wygaśnie za godzinę.",
      footer: "Jeśli nie proszono o ten kod, zignoruj tę wiadomość. W razie obaw o bezpieczeństwo konta zmień hasło.",
    },
  };
  return copy[action];
}
