import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy — Stamboom",
  description: "How Stamboom handles your personal data.",
};

const LAST_UPDATED = "16 May 2026";
const CONTACT_EMAIL = "julianthegroot@gmail.com";

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-12 text-neutral-800">
      <Link href="/login" className="text-sm text-neutral-500 underline">
        ← Back
      </Link>
      <h1 className="mt-4 text-3xl font-semibold">Privacy Policy</h1>
      <p className="mt-2 text-sm text-neutral-500">Last updated: {LAST_UPDATED}</p>

      <section className="prose prose-neutral mt-8 space-y-6 text-[15px] leading-relaxed">
        <p>
          Stamboom (&ldquo;the Service&rdquo;, available at{" "}
          <a href="https://stamboom.xyz" className="underline">
            stamboom.xyz
          </a>
          ) is a personal-use web application for viewing and sharing family-tree data
          parsed from Haza-Data backup (HZB) files. This page describes what data we
          collect, why, and how it is handled.
        </p>

        <h2 className="mt-8 text-xl font-semibold">1. Who runs Stamboom</h2>
        <p>
          Stamboom is operated by Julian de Groot as a personal project. There is no
          company behind it. You can reach the operator at{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="underline">
            {CONTACT_EMAIL}
          </a>
          .
        </p>

        <h2 className="mt-8 text-xl font-semibold">2. What we collect</h2>
        <p>When you create an account or use the Service we collect:</p>
        <ul className="list-disc pl-6">
          <li>
            <strong>Account data.</strong> Your email address and a securely hashed
            password, or, if you sign in with Google, your Google profile email, name
            and profile picture URL.
          </li>
          <li>
            <strong>Profile data.</strong> An optional display name and language
            preference.
          </li>
          <li>
            <strong>Two-factor authentication data.</strong> If you enable 2FA, a TOTP
            secret used to verify the codes from your authenticator app.
          </li>
          <li>
            <strong>Family-tree data you upload.</strong> The contents of any HZB file
            you upload, including the names, dates, places and relationships of the
            individuals in that file. This data may include information about other
            (living) people related to you.
          </li>
          <li>
            <strong>Technical data.</strong> Your IP address and basic request metadata
            are processed for short-term rate limiting (to prevent brute-force login
            attempts).
          </li>
          <li>
            <strong>Session cookies.</strong> Cookies set by our authentication
            provider so we can keep you signed in.
          </li>
        </ul>

        <h2 className="mt-8 text-xl font-semibold">3. Why we collect it</h2>
        <ul className="list-disc pl-6">
          <li>To authenticate you and keep your account secure.</li>
          <li>To store and display the family-tree data you choose to upload.</li>
          <li>To send transactional emails (verification, password reset, invites).</li>
          <li>To prevent abuse (rate limiting login attempts).</li>
        </ul>
        <p>
          We do <strong>not</strong> use your data for advertising, profiling, or
          analytics tracking, and we do not sell or share it with third parties for
          their own purposes.
        </p>

        <h2 className="mt-8 text-xl font-semibold">4. Google sign-in</h2>
        <p>
          If you sign in with Google, we receive only the basic profile information you
          consent to: your email address, name and profile picture. Stamboom&rsquo;s use
          of information received from Google APIs adheres to the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            className="underline"
            target="_blank"
            rel="noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements. We do not use Google user data to
          serve advertisements, and we do not share it with third parties.
        </p>

        <h2 className="mt-8 text-xl font-semibold">5. Who processes your data</h2>
        <p>We use the following sub-processors to operate the Service:</p>
        <ul className="list-disc pl-6">
          <li>
            <strong>Supabase</strong> (database, authentication, file storage). Data is
            hosted in the EU region.
          </li>
          <li>
            <strong>Resend</strong> (sending transactional emails).
          </li>
          <li>
            <strong>Vercel</strong> (web hosting).
          </li>
          <li>
            <strong>Google</strong> (only if you choose to sign in with Google).
          </li>
        </ul>
        <p>
          These providers process data on our behalf under their respective privacy
          terms.
        </p>

        <h2 className="mt-8 text-xl font-semibold">6. How long we keep your data</h2>
        <p>
          We keep your account and uploaded data until you delete it or request
          deletion. You can delete your account by emailing{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="underline">
            {CONTACT_EMAIL}
          </a>
          . Once deleted, your account and the family-tree data attached to it are
          removed from the active database; backups containing residual copies are
          rotated out within 30 days.
        </p>

        <h2 className="mt-8 text-xl font-semibold">7. Your rights</h2>
        <p>
          Under the EU GDPR you have the right to access, correct, export or delete
          your personal data, and to object to its processing. To exercise any of these
          rights, email{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="underline">
            {CONTACT_EMAIL}
          </a>
          . You can also lodge a complaint with the Dutch Autoriteit Persoonsgegevens.
        </p>

        <h2 className="mt-8 text-xl font-semibold">8. Security</h2>
        <p>
          Passwords are hashed by our authentication provider; data is encrypted in
          transit (HTTPS) and at rest. We offer two-factor authentication and
          recommend you enable it. No system is perfectly secure, but we follow
          industry-standard practices for a small application.
        </p>

        <h2 className="mt-8 text-xl font-semibold">9. Children</h2>
        <p>
          Stamboom is not directed at children under 16. Do not create an account if
          you are below the age of digital consent in your country.
        </p>

        <h2 className="mt-8 text-xl font-semibold">10. Changes to this policy</h2>
        <p>
          If we change this policy in a material way, we will update the date above and
          notify signed-in users by email when reasonably possible.
        </p>
      </section>
    </main>
  );
}
