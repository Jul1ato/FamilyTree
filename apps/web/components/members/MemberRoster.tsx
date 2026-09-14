import { MemberPresence, MemberPresenceProvider } from "./MemberPresence";
import Link from "next/link";
import { getT, getLocale } from "@/lib/i18n/server";
import { MemberAvatar } from "@/components/members/MemberAvatar";
import { memberDisplayName, roleLabel, type MemberProfile } from "@/lib/members/profiles";

/**
 * Who else is here — for everyone, not just managers.
 *
 * Until now a viewer or editor opening the members page saw a single
 * line telling them they aren't a manager, and the nav hid the page from
 * them entirely. So there was no surface anywhere in the app where one
 * member could see who the others are, even though the History feed
 * names them on every row.
 *
 * This is that surface, and it is careful about exactly one thing:
 * NO EMAIL ADDRESSES. Emails stay behind list_tree_members, which is
 * owner/admin-gated; this roster comes from list_tree_member_profiles
 * (0075), which cannot return one.
 */
export async function MemberRoster({
  treeId,
  members,
  viewerId,
}: {
  treeId: string;
  members: MemberProfile[];
  viewerId: string | null;
}) {
  const t = await getT();
  const locale = await getLocale();
  const dateFmt = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : locale === "en" ? "en-GB" : "nl-NL", {
    dateStyle: "medium",
  });

  return (
    <MemberPresenceProvider treeId={treeId}>
    <section>
      <h3 className="text-sm font-semibold text-neutral-900">
        {t("profileRosterTitle")}
      </h3>
      <p className="mb-3 mt-1 text-xs text-neutral-500">{t("profileRosterIntro")}</p>

      <ul className="divide-y divide-neutral-100 overflow-hidden rounded-lg border border-neutral-200 bg-white">
        {members.map((m) => {
          const name = memberDisplayName(m, t, false);
          return (
            <li key={m.userId}>
              <Link
                href={`/t/${treeId}/members/${m.userId}`}
                className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-neutral-50"
              >
                <MemberAvatar userId={m.userId} name={name} avatarUrl={m.avatarUrl} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-neutral-900">
                    {name}
                    {m.userId === viewerId ? (
                      <span className="ml-1.5 text-xs font-normal text-neutral-500">
                        {t("profileYouTag")}
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-neutral-500">
                    {roleLabel(m.role, t)} ·{" "}
                    {t("joined", { date: dateFmt.format(new Date(m.addedAt)) })}
                  </span>
                  <MemberPresence userId={m.userId} />
                </span>
                <span aria-hidden className="shrink-0 text-neutral-300">
                  →
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
    </MemberPresenceProvider>
  );
}
