import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Tailwind,
  Text,
} from "@react-email/components";

// The weekly digest's shell. Same visual language as AuthEmail — dark
// header bar, 520px card, slate palette — but a separate component
// rather than a wrapper: AuthEmail takes flat strings and has no slot to
// put a list of changes into, and bending it into one would make every
// auth email pay for a shape only this one needs.
//
// Props stay dumb (strings and arrays, already translated) so the whole
// thing renders identically from a cron with no request context.
//
// `ai` is the one optional part: a few sentences written by a model
// from the same changes listed below it. It is absent whenever the
// model wasn't reachable — the email is complete without it, and must
// stay that way — and when it is present its disclosure sits directly
// above it, amber and bordered, the same notice StoryEmail carries.
// Disclosure has to be read BEFORE the sentences it applies to; do not
// move it into the footer to tidy the layout.

export type DigestEmailLine = {
  sentence: string;
  details: string[];
};

export type DigestEmailAi = {
  paragraphs: string[];
  /** Short heading for the notice, e.g. "Summarized by AI". */
  label: string;
  disclaimer: string;
};

type Props = {
  appName: string;
  preheader: string;
  headline: string;
  intro: string;
  ai?: DigestEmailAi;
  countsLine: string;
  collaborationLine?: string;
  collaborationUrl?: string;
  actorsLine: string | null;
  lines: DigestEmailLine[];
  moreLine: string | null;
  cta: string;
  ctaUrl: string;
  hintsLine?: string | null;
  hintsCta?: string | null;
  hintsUrl?: string;
  unsubscribeLabel: string;
  unsubscribeUrl: string;
  footer: string;
  lang: string;
};

export default function DigestEmail({
  appName,
  preheader,
  headline,
  intro,
  ai,
  countsLine,
  collaborationLine,
  collaborationUrl,
  actorsLine,
  lines,
  moreLine,
  cta,
  ctaUrl,
  hintsLine,
  hintsCta,
  hintsUrl,
  unsubscribeLabel,
  unsubscribeUrl,
  footer,
  lang,
}: Props) {
  return (
    <Html lang={lang}>
      <Head />
      <Preview>{preheader}</Preview>
      <Tailwind>
        <Body className="bg-[#F4F4F5] font-sans text-[#0F172A] m-0 p-0">
          <Container className="mx-auto my-8 max-w-[520px] overflow-hidden rounded-xl border border-solid border-[#E2E8F0] bg-white">
            <Section className="bg-[#0F172A] px-7 py-5">
              <Text className="m-0 text-sm font-semibold tracking-wide text-white">
                {appName}
              </Text>
            </Section>

            <Section className="px-7 py-7">
              <Heading className="m-0 mb-2 text-xl font-semibold text-[#0F172A]">
                {headline}
              </Heading>
              <Text className="m-0 mb-4 text-sm leading-relaxed text-[#334155]">
                {intro}
              </Text>

              {/* The week in a sentence or two, and the notice that says
                  who wrote them. Nothing renders here at all when there
                  is no summary — no empty box, and no mention of AI in
                  an email that didn't use any. */}
              {ai ? (
                <>
                  <Section className="mb-4 rounded-md border border-solid border-[#FCD34D] bg-[#FFFBEB] px-4 py-3">
                    <Text className="m-0 text-[12px] font-semibold uppercase tracking-wide text-[#92400E]">
                      {ai.label}
                    </Text>
                    <Text className="m-0 mt-1 text-[12px] leading-snug text-[#78350F]">
                      {ai.disclaimer}
                    </Text>
                  </Section>
                  {ai.paragraphs.map((paragraph, i) => (
                    <Text
                      key={i}
                      className="m-0 mb-4 text-[15px] leading-7 text-[#0F172A]"
                    >
                      {paragraph}
                    </Text>
                  ))}
                </>
              ) : null}

              {/* The week at a glance — the one line a reader who opens
                  this on a phone and closes it again will actually take in. */}
              <Section className="mb-5 rounded-md border border-solid border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3">
                <Text className="m-0 text-sm font-semibold text-[#0F172A]">
                  {countsLine}
                </Text>
                {actorsLine ? (
                  <Text className="m-0 mt-1 text-xs text-[#64748B]">
                    {actorsLine}
                  </Text>
                ) : null}
              </Section>

              {collaborationLine && collaborationUrl ? (
                <Section className="mb-4">
                  <Link href={collaborationUrl}>{collaborationLine}</Link>
                </Section>
              ) : null}
              {lines.map((line, i) => (
                <Section key={i} className="mb-3">
                  <Text className="m-0 text-sm leading-relaxed text-[#0F172A]">
                    {line.sentence}
                  </Text>
                  {line.details.map((detail, j) => (
                    <Text
                      key={j}
                      className="m-0 mt-0.5 text-xs leading-relaxed text-[#64748B]"
                    >
                      {detail}
                    </Text>
                  ))}
                </Section>
              ))}

              {moreLine ? (
                <Text className="m-0 mb-5 mt-4 text-xs text-[#64748B]">
                  {moreLine}
                </Text>
              ) : null}

              {/* Vondsten's nightly scan — one line, amber like the AI
                  notice but never confused for it: this is a fact about
                  the archives, not a disclosure about who wrote the mail. */}
              {hintsLine && hintsUrl ? (
                <Section className="mb-5 mt-2 rounded-md border border-solid border-[#FDE68A] bg-[#FFFBEB] px-5 py-3">
                  <Text className="m-0 text-sm text-[#92400E]">
                    {hintsLine}{" "}
                    {hintsCta ? (
                      <Link href={hintsUrl} className="font-semibold underline">
                        {hintsCta}
                      </Link>
                    ) : null}
                  </Text>
                </Section>
              ) : null}

              <Section className="mb-2 mt-4">
                <Button
                  href={ctaUrl}
                  className="rounded-md bg-[#0F172A] px-5 py-2.5 text-sm font-semibold text-white no-underline"
                >
                  {cta}
                </Button>
              </Section>
            </Section>

            <Hr className="m-0 border-[#E2E8F0]" />

            <Section className="bg-[#F8FAFC] px-7 py-4">
              <Text className="m-0 text-[11px] leading-snug text-[#64748B]">
                {footer}
              </Text>
              {/* Never behind a "manage preferences" maze: one link, one
                  click, and the sender stops. */}
              <Text className="m-0 mt-2 text-[11px] leading-snug">
                <Link
                  href={unsubscribeUrl}
                  className="text-[#1D4ED8] underline"
                >
                  {unsubscribeLabel}
                </Link>
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
