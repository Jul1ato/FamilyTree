import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service — Stamboom",
  description: "The terms under which you may use Stamboom.",
};

const LAST_UPDATED = "16 May 2026";
const CONTACT_EMAIL = "julianthegroot@gmail.com";

export default function TermsPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-12 text-neutral-800">
      <Link href="/login" className="text-sm text-neutral-500 underline">
        ← Back
      </Link>
      <h1 className="mt-4 text-3xl font-semibold">Terms of Service</h1>
      <p className="mt-2 text-sm text-neutral-500">Last updated: {LAST_UPDATED}</p>

      <section className="prose prose-neutral mt-8 space-y-6 text-[15px] leading-relaxed">
        <p>
          Welcome to Stamboom (&ldquo;the Service&rdquo;, available at{" "}
          <a href="https://stamboom.xyz" className="underline">
            stamboom.xyz
          </a>
          ). By creating an account or using the Service, you agree to these Terms. If
          you do not agree, do not use the Service.
        </p>

        <h2 className="mt-8 text-xl font-semibold">1. What Stamboom is</h2>
        <p>
          Stamboom is a personal-use web application for viewing, exploring, and
          selectively sharing genealogical data that you upload from Haza-Data backup
          (HZB) files. It is operated by Julian de Groot as a personal project and is
          provided free of charge.
        </p>

        <h2 className="mt-8 text-xl font-semibold">2. Your account</h2>
        <p>
          You must be at least 16 years old (or the age of digital consent in your
          country) to create an account. You are responsible for keeping your password
          confidential and for any activity under your account. We strongly recommend
          enabling two-factor authentication.
        </p>

        <h2 className="mt-8 text-xl font-semibold">3. Your content</h2>
        <p>
          You retain all rights to the family-tree data you upload (&ldquo;Your
          Content&rdquo;). By uploading Your Content, you grant Stamboom a limited
          licence to store, process, and display it for the sole purpose of providing
          the Service to you and to the people you explicitly invite.
        </p>
        <p>
          You confirm that you have the right to upload Your Content and that doing so
          does not violate any law or third-party right. Genealogical data can include
          information about other (living) people; you are responsible for handling
          their information lawfully and respectfully.
        </p>

        <h2 className="mt-8 text-xl font-semibold">4. Acceptable use</h2>
        <p>You agree not to:</p>
        <ul className="list-disc pl-6">
          <li>Upload content that is illegal, harmful, or violates anyone&rsquo;s rights.</li>
          <li>Attempt to access other users&rsquo; data without authorization.</li>
          <li>Probe, scan, or test the vulnerability of the Service or evade rate limits.</li>
          <li>Use the Service to send spam or unsolicited messages.</li>
          <li>Reverse-engineer or scrape the Service for commercial purposes.</li>
        </ul>

        <h2 className="mt-8 text-xl font-semibold">5. Sharing and invitations</h2>
        <p>
          You may invite other people to view a tree you have uploaded. By doing so you
          confirm that those people are entitled to see that data. Invited viewers are
          subject to these same Terms.
        </p>

        <h2 className="mt-8 text-xl font-semibold">6. Availability</h2>
        <p>
          Stamboom is provided on a best-effort basis. We do not guarantee that the
          Service will be available without interruption, error-free, or that data will
          never be lost. Always keep your own backup copy of any HZB file you upload.
        </p>

        <h2 className="mt-8 text-xl font-semibold">7. Termination</h2>
        <p>
          You can stop using the Service at any time and request account deletion by
          emailing{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="underline">
            {CONTACT_EMAIL}
          </a>
          . We may suspend or terminate accounts that violate these Terms, that pose a
          security risk, or that have been inactive for an extended period.
        </p>

        <h2 className="mt-8 text-xl font-semibold">8. Disclaimer</h2>
        <p>
          The Service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;,
          without warranties of any kind, express or implied, including but not limited
          to fitness for a particular purpose, accuracy of data, and non-infringement.
        </p>

        <h2 className="mt-8 text-xl font-semibold">9. Limitation of liability</h2>
        <p>
          To the maximum extent permitted by applicable law, the operator of Stamboom
          shall not be liable for any indirect, incidental, special, consequential, or
          punitive damages, or any loss of data, arising from your use of the Service.
          The Service is free of charge; if a court finds the operator liable
          regardless, total liability is limited to EUR 10.
        </p>

        <h2 className="mt-8 text-xl font-semibold">10. Governing law</h2>
        <p>
          These Terms are governed by Dutch law. Any dispute will be submitted to the
          competent courts of the Netherlands, unless mandatory consumer-protection law
          provides otherwise.
        </p>

        <h2 className="mt-8 text-xl font-semibold">11. Changes to these Terms</h2>
        <p>
          We may update these Terms over time. The &ldquo;Last updated&rdquo; date at
          the top of this page reflects the most recent change. Material changes will
          be communicated to signed-in users by email when reasonably possible.
        </p>

        <h2 className="mt-8 text-xl font-semibold">12. Contact</h2>
        <p>
          Questions about these Terms? Email{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="underline">
            {CONTACT_EMAIL}
          </a>
          .
        </p>

        <p className="mt-8 text-sm text-neutral-500">
          See also our{" "}
          <Link href="/privacy" className="underline">
            Privacy Policy
          </Link>
          .
        </p>
      </section>
    </main>
  );
}
