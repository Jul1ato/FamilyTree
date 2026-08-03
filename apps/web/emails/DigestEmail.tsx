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

export type DigestEmailLine = {
  sentence: string;
  details: string[];
};

type Props = {
  appName: string;
  preheader: string;
  headline: string;
  intro: string;
  countsLine: string;
  actorsLine: string | null;
  lines: DigestEmailLine[];
  moreLine: string | null;
  cta: string;
  ctaUrl: string;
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
  countsLine,
  actorsLine,
  lines,
  moreLine,
  cta,
  ctaUrl,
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
