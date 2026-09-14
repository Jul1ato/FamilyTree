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

// A share link or an invite, handed to someone outside the tree by
// email instead of copy-paste. Same visual shell as AuthEmail — dark
// header bar, 520px card — but its own component: this one is sent from
// a server action with the sender's own locale already resolved, not
// from the Supabase auth webhook, and the two are free to diverge (a
// preview image, a "who sent this" line) without dragging the other
// along.
//
// Props stay dumb (already-translated strings) so a server action can
// render it without pulling in the request-scoped i18n machinery twice.

type Props = {
  appName: string;
  lang?: string;
  preheader: string;
  headline: string;
  body: string;
  note?: string;
  cta: string;
  ctaUrl: string;
  footer: string;
};

export default function ShareLinkEmail({
  appName,
  lang = "en",
  preheader,
  headline,
  body,
  note,
  cta,
  ctaUrl,
  footer,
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
                {body}
              </Text>

              {note ? (
                <Text className="m-0 mb-4 text-xs leading-relaxed text-[#64748B]">
                  {note}
                </Text>
              ) : null}

              <Section className="mb-6">
                <Button
                  href={ctaUrl}
                  className="rounded-md bg-[#0F172A] px-5 py-2.5 text-sm font-semibold text-white no-underline"
                >
                  {cta}
                </Button>
              </Section>

              <Text className="mt-6 text-xs leading-relaxed text-[#64748B]">
                {lang === "pl" ? "Przycisk nie działa? Skopiuj i wklej ten link:" : lang === "nl" ? "Werkt de knop niet? Kopieer en plak deze link:" : "Button not working? Copy & paste:"}
                <br />
                <Link href={ctaUrl} className="break-all text-[#1D4ED8] underline">
                  {ctaUrl}
                </Link>
              </Text>
            </Section>

            <Hr className="m-0 border-[#E2E8F0]" />

            <Section className="bg-[#F8FAFC] px-7 py-4">
              <Text className="m-0 text-[11px] leading-snug text-[#64748B]">{footer}</Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
