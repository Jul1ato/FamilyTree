import { describe, test, expect } from "vitest";
import { render } from "@react-email/render";
import DigestEmail, { type DigestEmailAi } from "../DigestEmail";
import { translate, type Locale } from "@/lib/i18n/translations";

// Same contract as story-email.test.tsx, and for the same reason: the
// AI disclosure is a legal requirement rather than copy, so its
// presence, its wording and its POSITION are asserted here instead of
// being left to whoever next rearranges this template.
//
// With one addition the story doesn't need — this email is sent with or
// without a model, and the version sent without one must not mention AI
// anywhere at all.

const LOCALES: Locale[] = ["nl", "en", "pl"];

function element(locale: Locale, ai?: DigestEmailAi) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  return (
    <DigestEmail
      appName="Stamboom"
      preheader={ai ? t("digestAiPreheader") : t("digestCounts")}
      headline="What's new in De Groot"
      intro={t("digestIntro")}
      ai={ai}
      countsLine="2 added · 1 edited · 0 removed"
      actorsLine="Most active: julian"
      lines={[{ sentence: "CHANGE_LINE_MARKER", details: ["Nickname: — → Jantje"] }]}
      moreLine={null}
      cta={t("digestCta")}
      ctaUrl="https://example.test/t/1/changes"
      unsubscribeLabel={t("digestUnsubscribe")}
      unsubscribeUrl="https://example.test/unsub"
      footer="footer line"
      lang={locale}
    />
  );
}

function summary(locale: Locale): DigestEmailAi {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  return {
    paragraphs: ["SUMMARY_MARKER", "second paragraph"],
    label: t("digestAiLabel"),
    disclaimer: t("digestAiDisclaimer"),
  };
}

describe.each(LOCALES)("DigestEmail AI disclosure (%s)", (locale) => {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);

  test("the notice is in the HTML", async () => {
    const html = await render(element(locale, summary(locale)));
    expect(html).toContain(t("digestAiLabel"));
    // A fragment, so the assertion survives a comma being reworded.
    expect(html).toContain(locale === "pl" ? "AI" : locale === "nl" ? "AI-model" : "AI model");
  });

  test("it is read BEFORE the summary, and the summary before the changes", async () => {
    const html = await render(element(locale, summary(locale)));
    expect(html.indexOf(t("digestAiLabel"))).toBeLessThan(
      html.indexOf("SUMMARY_MARKER")
    );
    expect(html.indexOf("SUMMARY_MARKER")).toBeLessThan(
      html.indexOf("CHANGE_LINE_MARKER")
    );
  });

  test("it survives into the plain-text part", async () => {
    const text = await render(element(locale, summary(locale)), {
      plainText: true,
    });
    expect(text).toContain(t("digestAiLabel"));
    expect(text.indexOf(t("digestAiLabel"))).toBeLessThan(
      text.indexOf("SUMMARY_MARKER")
    );
  });

  test("the preheader discloses it too — that is the inbox preview", () => {
    expect(t("digestAiPreheader").toLowerCase()).toContain("ai");
  });

  // The model is unreachable often enough (no key, no credit, a refusal)
  // that this is the version most digests are. It has to be a complete
  // email that never mentions a summary it doesn't have.
  test("without a summary there is no notice, no amber box, no AI at all", async () => {
    const html = await render(element(locale));
    expect(html).not.toContain(t("digestAiLabel"));
    expect(html).not.toContain(t("digestAiDisclaimer"));
    expect(html.toUpperCase()).not.toContain("FFFBEB");
    expect(html).toContain("CHANGE_LINE_MARKER");
    expect(html).toContain("2 added · 1 edited · 0 removed");
  });
});
