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

// The weekly story's shell. Sibling of DigestEmail — same dark header,
// 520px card and slate palette — but a different body: this one is prose
// with generous line height, not a list of changes with a counts box.
//
// Props stay dumb (already-translated strings) so the whole thing
// renders identically from a cron with no request context.
//
// The disclaimer is not decoration, and it is not footer chrome either.
// This text is written by a model from a dossier, and it will be
// forwarded, printed and quoted back at the family; disclosure has to
// reach the reader BEFORE the prose does, in something that does not
// look like the unsubscribe boilerplate. So it sits above the title, in
// its own bordered notice, and it is the first thing under the header.
//
// It is also carried in the preheader, which is what an inbox shows in
// the list before anything is opened — the first point of exposure.

type Props = {
  appName: string;
  preheader: string;
  kicker: string;
  title: string;
  about: string;
  paragraphs: string[];
  /** Short heading for the notice, e.g. "Written by AI". */
  aiLabel: string;
  disclaimer: string;
  cta: string;
  ctaUrl: string;
  unsubscribeLabel: string;
  unsubscribeUrl: string;
  footer: string;
  lang: string;
};

export default function StoryEmail({
  appName,
  preheader,
  kicker,
  title,
  about,
  paragraphs,
  aiLabel,
  disclaimer,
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
              {/* Amber, bordered, and above the fold on every client:
                  this has to be legible as a notice at a glance, which
                  11px grey next to an unsubscribe link is not. Do not
                  move it into the footer to "tidy" the layout. */}
              <Section className="mb-6 rounded-md border border-solid border-[#FCD34D] bg-[#FFFBEB] px-4 py-3">
                <Text className="m-0 text-[12px] font-semibold uppercase tracking-wide text-[#92400E]">
                  {aiLabel}
                </Text>
                <Text className="m-0 mt-1 text-[12px] leading-snug text-[#78350F]">
                  {disclaimer}
                </Text>
              </Section>

              <Text className="m-0 mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                {kicker}
              </Text>
              <Heading className="m-0 mb-1 text-xl font-semibold text-[#0F172A]">
                {title}
              </Heading>
              <Text className="m-0 mb-5 text-xs text-[#64748B]">{about}</Text>

              {/* Slightly looser leading than the digest: this is meant
                  to be read through, not scanned for a name. */}
              {paragraphs.map((paragraph, i) => (
                <Text
                  key={i}
                  className="m-0 mb-4 text-[15px] leading-7 text-[#0F172A]"
                >
                  {paragraph}
                </Text>
              ))}

              <Section className="mb-2 mt-6">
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
              {/* The AI notice used to live here, which is exactly why
                  it was easy to miss. It is at the top now. */}
              <Text className="m-0 text-[11px] leading-snug text-[#64748B]">
                {footer}
              </Text>
              {/* One link, one click, and the sender stops — and this one
                  stops only the stories, not the change digest. */}
              <Text className="m-0 mt-2 text-[11px] leading-snug">
                <Link href={unsubscribeUrl} className="text-[#1D4ED8] underline">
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
