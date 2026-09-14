import {
  Body,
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
import { Button } from "@react-email/components";

type Props = {
  headline: string;
  preheader: string;
  body: string;
  cta?: string;
  ctaUrl?: string;
  token?: string;
  footer: string;
  appName: string;
  lang?: string;
};

export default function AuthEmail({
  headline,
  preheader,
  body,
  cta,
  ctaUrl,
  token,
  footer,
  appName,
  lang = "en",
}: Props) {
  return (
    <Html lang={lang}>
      <Head />
      <Preview>{preheader}</Preview>
      <Tailwind>
        <Body className="bg-[#F4F4F5] font-sans text-[#0F172A] m-0 p-0">
          <Container className="mx-auto my-8 max-w-[520px] overflow-hidden rounded-xl border border-solid border-[#E2E8F0] bg-white">
            {/* Header */}
            <Section className="bg-[#0F172A] px-7 py-5">
              <Text className="m-0 text-sm font-semibold tracking-wide text-white">
                {appName}
              </Text>
            </Section>

            {/* Body */}
            <Section className="px-7 py-7">
              <Heading className="m-0 mb-2 text-xl font-semibold text-[#0F172A]">
                {headline}
              </Heading>
              <Text className="m-0 mb-4 text-sm leading-relaxed text-[#334155]">
                {body}
              </Text>

              {/* CTA button — when ctaUrl is supplied */}
              {cta && ctaUrl ? (
                <Section className="mb-6">
                  <Button
                    href={ctaUrl}
                    className="rounded-md bg-[#0F172A] px-5 py-2.5 text-sm font-semibold text-white no-underline"
                  >
                    {cta}
                  </Button>
                </Section>
              ) : null}

              {/* Code box — for reauthentication */}
              {token ? (
                <Section className="mb-6 rounded-md border border-solid border-[#E2E8F0] bg-[#F8FAFC] px-5 py-4 text-center">
                  <Text className="m-0 font-mono text-[28px] font-semibold tracking-[0.4em] text-[#0F172A]">
                    {token}
                  </Text>
                </Section>
              ) : null}

              {ctaUrl ? (
                <Text className="mt-6 text-xs leading-relaxed text-[#64748B]">
                  {lang === "pl" ? "Przycisk nie działa? Skopiuj i wklej ten link:" : lang === "nl" ? "Werkt de knop niet? Kopieer en plak deze link:" : "Button not working? Copy & paste:"}
                  <br />
                  <Link
                    href={ctaUrl}
                    className="break-all text-[#1D4ED8] underline"
                  >
                    {ctaUrl}
                  </Link>
                </Text>
              ) : null}
            </Section>

            <Hr className="m-0 border-[#E2E8F0]" />

            {/* Footer */}
            <Section className="bg-[#F8FAFC] px-7 py-4">
              <Text className="m-0 text-[11px] leading-snug text-[#64748B]">
                {footer}
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
