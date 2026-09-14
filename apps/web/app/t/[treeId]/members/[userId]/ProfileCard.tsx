import { Fragment, type ReactNode } from "react";
import { MemberPresence, MemberPresenceProvider } from "@/components/members/MemberPresence";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TranslationFn } from "@/lib/i18n/translations";
import type { MemberProfile } from "@/lib/members/profiles";
import { roleLabel } from "@/lib/members/profiles";
import { avatarPublicUrl } from "@/lib/tree/avatar-url";
import { MemberAvatar } from "@/components/members/MemberAvatar";
import { ThisIsMePicker } from "./ThisIsMePicker";

/**
 * The Skool-style sidebar: face, name, role, bio, location, and (when
 * one is linked) which person in the tree this member is. Everything
 * here is either already on MemberProfile or, for the linked person, one
 * extra read scoped by the VIEWER's own RLS — a privacy-hidden person
 * therefore silently drops the line for every reader, owners included,
 * rather than this card becoming a second place hidden-person rules have
 * to be re-implemented.
 */
export async function ProfileCard({
  db,
  treeId,
  profile,
  name,
  isSelf,
  joined,
  t,
}: {
  db: SupabaseClient;
  treeId: string;
  profile: MemberProfile;
  name: string;
  isSelf: boolean;
  joined: string;
  t: TranslationFn;
}) {
  const linkedPerson = profile.personId
    ? await db
        .from("persons")
        .select("id, name, avatar_path, hidden")
        .eq("id", profile.personId)
        .eq("tree_id", treeId)
        .maybeSingle()
        .then((r) => r.data as { id: string; name: string; avatar_path: string | null; hidden: boolean | null } | null)
    : null;
  const showLinkedPerson = !!linkedPerson && !linkedPerson.hidden;

  return (
    <div data-perf-ready="true" className="rounded-lg border border-neutral-200 bg-white p-5">
      <div className="flex flex-col items-center text-center">
        <MemberAvatar userId={profile.userId} name={name} avatarUrl={profile.avatarUrl} size="xl" />
        <h2 className="mt-3 truncate text-lg font-semibold text-neutral-900">
          {name}
          {isSelf ? (
            <span className="ml-2 align-middle text-xs font-normal text-neutral-500">
              {t("profileYouTag")}
            </span>
          ) : null}
        </h2>
        <MemberPresenceProvider treeId={treeId}>
          <MemberPresence userId={profile.userId} />
        </MemberPresenceProvider>
        <span className="mt-1 rounded bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700">
          {roleLabel(profile.role, t)}
        </span>
      </div>

      {profile.bio ? (
        <p className="mt-4 whitespace-pre-line text-sm text-neutral-700">{profile.bio}</p>
      ) : null}

      <div className="mt-4 space-y-1.5 text-sm text-neutral-600">
        {profile.location ? <p>{profile.location}</p> : null}
        {showLinkedPerson && linkedPerson ? (
          <p>
            {fillTokens(t("profileIsPerson"), {
              member: name,
              person: <PersonLink treeId={treeId} person={linkedPerson} t={t} />,
            })}
          </p>
        ) : null}
        <p className="text-neutral-500">{t("profileMemberSince", { date: joined })}</p>
      </div>

      {isSelf ? (
        <div className="mt-4 space-y-3 border-t border-neutral-100 pt-4">
          <Link
            href="/account"
            className="block w-full rounded-md bg-neutral-900 px-3 py-1.5 text-center text-sm font-medium text-white transition-opacity hover:opacity-90"
          >
            {t("profileEditButton")}
          </Link>
          <ThisIsMePicker treeId={treeId} linked={!!profile.personId} />
        </div>
      ) : null}
    </div>
  );
}

function PersonLink({
  treeId,
  person,
  t,
}: {
  treeId: string;
  person: { id: string; name: string; avatar_path: string | null };
  t: TranslationFn;
}) {
  const avatarUrl = avatarPublicUrl(person.avatar_path);
  return (
    <Link
      href={`/t/${treeId}/tree-v6/${person.id}`}
      className="font-medium text-neutral-900 underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-800"
    >
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt=""
          aria-hidden
          className="mr-1 inline-block h-4 w-4 shrink-0 rounded-full object-cover align-[-3px]"
        />
      ) : null}
      {person.name || t("unnamed")}
    </Link>
  );
}

/**
 * Same token-splice trick ChangesList's `fill()` uses to put React nodes
 * into a translated sentence — kept as a small local copy rather than an
 * import, since that one lives on a client component's internals and
 * this card is a plain server component.
 */
function fillTokens(template: string, nodes: Record<string, ReactNode>): ReactNode[] {
  return template.split(/(\{\w+\})/g).map((part, i) => {
    const token = /^\{(\w+)\}$/.exec(part)?.[1];
    if (token && token in nodes) {
      return <Fragment key={i}>{nodes[token]}</Fragment>;
    }
    return part ? <Fragment key={i}>{part}</Fragment> : null;
  });
}
