import { describe, test, expect } from "vitest";
import { render } from "@react-email/render";
import StoryEmail from "../StoryEmail";
import { translate, type Locale } from "@/lib/i18n/translations";

// The AI disclosure is a legal requirement, not copy. It has to survive
// a refactor of this template by somebody who is only thinking about
// layout — so its presence, its wording and its POSITION are asserted
// here rather than left to review.

const LOCALES: Locale[] = ["nl", "en", "pl"];

function element(locale: Locale) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  return (
    <StoryEmail
      appName="Stamboom"
      preheader={t("storyPreheader")}
      kicker={t("storyKicker")}
      title="The baker of Kerkstraat"
      about="About Willem de Groot (1841–1907)"
      paragraphs={["FIRST_PARAGRAPH_MARKER", "second paragraph"]}
      aiLabel={t("storyAiLabel")}
      disclaimer={t("storyDisclaimer")}
      cta={t("storyCta")}
      ctaUrl="https://example.test/t/1"
      unsubscribeLabel={t("storyUnsubscribe")}
      unsubscribeUrl="https://example.test/unsub"
      footer="footer line"
      lang={locale}
    />
  );
}

describe.each(LOCALES)("StoryEmail AI disclosure (%s)", (locale) => {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);

  test("the notice is in the HTML", async () => {
    const html = await render(element(locale));
    expect(html).toContain(t("storyAiLabel"));
    // A fragment, so the assertion survives a comma being reworded.
    expect(html).toContain(locale === "pl" ? "AI" : locale === "nl" ? "AI-model" : "AI model");
  });

  test("it is read BEFORE the story, not after it", async () => {
    const html = await render(element(locale));
    // Footer chrome is where this used to live and where nobody read it.
    expect(html.indexOf(t("storyAiLabel"))).toBeLessThan(
      html.indexOf("FIRST_PARAGRAPH_MARKER")
    );
  });

  test("it survives into the plain-text part", async () => {
    const text = await render(element(locale), { plainText: true });
    expect(text).toContain(t("storyAiLabel"));
    expect(text.indexOf(t("storyAiLabel"))).toBeLessThan(
      text.indexOf("FIRST_PARAGRAPH_MARKER")
    );
  });

  test("the preheader discloses it too — that is the inbox preview", () => {
    expect(t("storyPreheader").toLowerCase()).toContain("ai");
  });
});
