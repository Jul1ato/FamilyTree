import { describe, expect, it } from "vitest";
import { render } from "@react-email/render";
import { emailCopy, type AuthEmailAction } from "@/emails/copy";
import AuthEmail from "@/emails/AuthEmail";
import ShareLinkEmail from "@/emails/ShareLinkEmail";
import { LOCALES, APP_NAMES } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translations";
const actions: AuthEmailAction[] = ["signup", "recovery", "magiclink", "invite", "email_change", "email_change_current", "email_change_new", "reauthentication"];
const url = "https://app.stamboom.xyz/auth/callback?token_hash=test-token&type=recovery&next=%2Fauth%2Freset";

describe.each(LOCALES)("authentication emails in %s", (locale) => {
  it.each(actions)("renders %s in HTML and plain text without changing links or codes", async (action) => {
    const copy = emailCopy(action, locale, { email: "old@example.test", newEmail: "new@example.test", token: "123456" });
    const el = <AuthEmail {...copy} lang={locale} appName={APP_NAMES[locale]} ctaUrl={copy.cta ? url : undefined} token={action === "reauthentication" ? "123456" : undefined} />;
    const html = await render(el), text = await render(el, { plainText: true });
    expect(html).toContain(`lang="${locale}"`);
    expect(copy.subject).not.toContain("undefined");
    expect(text.toLocaleLowerCase(locale)).toContain(copy.headline.toLocaleLowerCase(locale));
    expect(text).toContain(copy.body);
    if (copy.cta) {
      expect(html).toContain("token_hash=test-token");
      expect(text).toContain(url);
    } else {
      expect(html).toContain("123456");
      expect(text).toContain("123456");
    }
    if (action.startsWith("email_change")) expect(text).toContain("new@example.test");
  });
});
it("renders Polish invitation emails with the invite URL and expiry", async () => {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) => translate("pl", key, vars);
  const html = await render(<ShareLinkEmail lang="pl" appName={APP_NAMES.pl} preheader="Zaproszenie" headline={t("inviteEmailSubject", { treeName: "Van der Meer" })} body={t("inviteEmailIntro", { treeName: "Van der Meer", role: t("roleViewer") })} note={t("inviteEmailExpiryNote", { hours: 72 })} cta="Przyjmij zaproszenie" ctaUrl="https://app.stamboom.xyz/invite/test-code" footer="Drzewo genealogiczne" />);
  expect(html).toContain('lang="pl"'); expect(html).toContain("Van der Meer"); expect(html).toContain("72"); expect(html).toContain("/invite/test-code");
});
