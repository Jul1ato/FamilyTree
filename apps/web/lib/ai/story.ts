import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import type { TreeIndexes } from "@/lib/tree/indexes";
import type { Locale } from "@/lib/i18n/translations";
import { getAnthropic, AI_MODEL, AI_BETAS } from "./client";

// The weekly story: one ancestor, 250-400 words, warm rather than
// reverent, sent to everyone in the tree who hasn't turned it off.
//
// Three rules shape everything below, and none of them is negotiable:
//
//  1. Deceased people only. Not "mostly deceased", not "deceased plus a
//     living grandchild for context". Living relatives appear as counts
//     ("four children, two of them still with us") and never by name.
//     A family archive that emails strangers' anecdotes about living
//     people is a privacy incident, not a feature.
//
//  2. No medical anything. medical_conditions and medical_documents are
//     behind an AAL2 gate (0051) and are not queried here — not
//     filtered out downstream, not read and discarded: never selected.
//
//  3. Nothing is invented. The model gets a dossier and is told the
//     dossier is the whole world. A story that gives someone a trade
//     they never had is worse than no story, because it will be
//     forwarded and believed.

/** Weeks of history consulted before re-using a subject. */
const ROTATION_MEMORY = 8;
/** Ceiling on how much of one life goes into the prompt. */
const MAX_EVENTS = 30;
const MAX_RELATIVES = 12;
/** Thinking plus ~400 words of prose, with room to spare. */
const MAX_TOKENS = 12_000;

export interface StoryDossier {
  subject: {
    name: string;
    gender: "M" | "V" | "X";
    birth: string | null;
    birthPlace: string | null;
    death: string | null;
    deathPlace: string | null;
    notes: string | null;
  };
  events: Array<Record<string, string>>;
  occupations: string[];
  parents: RelativeLine[];
  partners: RelativeLine[];
  children: RelativeLine[];
  siblings: RelativeLine[];
  /** Relatives left out because they are living or their status is unknown. */
  livingRelativesOmitted: number;
}

interface RelativeLine {
  name: string;
  birth: string | null;
  death: string | null;
}

export interface GeneratedStory {
  title: string;
  paragraphs: string[];
}

// ── Choosing this week's subject ─────────────────────────────────────

/**
 * Deterministic given (treeId, periodEnd, candidate set): the same week
 * re-run picks the same person, which is what makes a retry a retry
 * rather than a second, different email. Rotation comes from excluding
 * the ids in `recentPersonIds` — the last few weeks' `story_runs` rows —
 * not from randomness.
 *
 * @returns null when the tree has nobody worth writing about, in which
 * case the caller skips it entirely and writes no ledger row: a tree
 * that grows its first dated ancestor next week should get a story then.
 */
export function selectProtagonist(
  payload: TreePayload,
  treeId: string,
  periodEnd: string,
  recentPersonIds: string[]
): TreePerson | null {
  const recent = new Set(recentPersonIds);
  const candidates = payload.persons
    .filter((p) => {
      // alive === false is an explicit "deceased" recorded against the
      // row. `null` means nobody said, and for a person who might be
      // a living second cousin, "nobody said" has to mean no.
      if (p.alive !== false) return false;
      if (p.isPlaceholder) return false;
      if (!(p.name ?? "").trim()) return false;
      // Something to hang a story on. A name and nothing else produces
      // 300 words of padding.
      if (!p.birth && !p.death) return false;
      return !recent.has(p.id);
    })
    // Sorted so the hash below indexes into a stable list — the payload's
    // own order follows source_id and would shift as rows are added.
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  if (candidates.length === 0) return null;

  const digest = createHash("md5")
    .update(`${treeId}:${periodEnd}`)
    .digest("hex")
    .slice(0, 8);
  const index = parseInt(digest, 16) % candidates.length;
  return candidates[index];
}

// ── Assembling what is known ─────────────────────────────────────────

function relativeLine(p: TreePerson): RelativeLine {
  return { name: p.name || "N.N.", birth: p.birth, death: p.death };
}

/** Deceased only — the caller counts what this drops. */
function splitByStatus(
  ids: string[] | undefined,
  indexes: TreeIndexes
): { deceased: TreePerson[]; omitted: number } {
  const deceased: TreePerson[] = [];
  let omitted = 0;
  for (const id of ids ?? []) {
    const p = indexes.personById.get(id);
    if (!p) continue;
    if (p.alive === false && !p.isPlaceholder) deceased.push(p);
    else omitted += 1;
  }
  // Sorted before it is cut, for the same reason selectProtagonist sorts
  // its candidates: `ids` arrives in whatever order get_tree_payload_slim
  // happened to aggregate the relations, and that json_agg has no ORDER
  // BY. Unsorted, an unlucky ancestor with more than MAX_RELATIVES
  // children keeps a different twelve of them from one turn to the next —
  // the portrayal gains and loses relatives mid-conversation, and the
  // cached prompt prefix is invalidated each time it happens.
  deceased.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { deceased: deceased.slice(0, MAX_RELATIVES), omitted };
}

export async function assembleDossier(
  svc: SupabaseClient,
  treeId: string,
  subject: TreePerson,
  indexes: TreeIndexes
): Promise<StoryDossier> {
  // Explicit column lists, explicit tables. The service-role client
  // bypasses RLS, so "select *" here would be one careless migration
  // away from putting a new sensitive column into a mass email.
  const [detailsRes, eventsRes, occupationsRes] = await Promise.all([
    svc
      .from("persons")
      .select("notes")
      .eq("id", subject.id)
      .maybeSingle(),
    // ORDER BY is load-bearing, not tidiness. Postgres guarantees no row
    // order without one, so an unordered LIMIT picks a different subset
    // and a different sequence from run to run. For the weekly story that
    // is merely untidy; for Weerzien the dossier is JSON.stringify'd into
    // a system prompt that carries a `cache_control` marker, so a
    // reshuffle between turns invalidates the cached prefix and every
    // remaining turn of the conversation pays full price for a
    // five-thousand-token prompt. `id` last, so the sort is total even
    // when two events share a date.
    svc
      .from("life_events")
      .select(
        "kind, event_date, place_text, profession, residence, area, specification, info, place_id"
      )
      .eq("tree_id", treeId)
      .eq("person_id", subject.id)
      .order("event_date", { ascending: true, nullsFirst: false })
      .order("id", { ascending: true })
      .limit(MAX_EVENTS),
    svc
      .from("occupations")
      .select("title, period")
      .eq("tree_id", treeId)
      .eq("person_id", subject.id)
      .order("title", { ascending: true })
      .order("id", { ascending: true })
      .limit(MAX_RELATIVES),
  ]);

  // life_events.place_text is often blank because the place lives in
  // places.name via place_id; resolve the handful we need in one go.
  const rawEvents = (eventsRes.data ?? []) as Array<Record<string, unknown>>;
  const placeIds = [
    ...new Set(
      rawEvents
        .map((e) => e.place_id)
        .filter((v): v is string => typeof v === "string")
    ),
  ];
  const placeNames = new Map<string, string>();
  if (placeIds.length > 0) {
    const { data: places } = await svc
      .from("places")
      .select("id, name")
      .in("id", placeIds);
    for (const row of (places ?? []) as Array<{ id: string; name: string }>) {
      placeNames.set(row.id, row.name);
    }
  }

  const events = rawEvents.map((e) => {
    const out: Record<string, string> = { kind: String(e.kind ?? "other") };
    const place =
      (typeof e.place_text === "string" && e.place_text.trim()) ||
      (typeof e.place_id === "string" ? placeNames.get(e.place_id) ?? "" : "");
    if (place) out.place = place;
    for (const [from, to] of [
      ["event_date", "date"],
      ["profession", "profession"],
      ["residence", "residence"],
      ["area", "area"],
      ["specification", "detail"],
      ["info", "info"],
    ] as const) {
      const v = e[from];
      if (typeof v === "string" && v.trim()) out[to] = v.trim();
    }
    return out;
  });

  const parents = splitByStatus(indexes.parentsOf.get(subject.id), indexes);
  const partners = splitByStatus(indexes.partnersOf.get(subject.id), indexes);
  const children = splitByStatus(indexes.childrenOf.get(subject.id), indexes);

  const siblingIds = new Set<string>();
  for (const pid of indexes.parentsOf.get(subject.id) ?? []) {
    for (const cid of indexes.childrenOf.get(pid) ?? []) {
      if (cid !== subject.id) siblingIds.add(cid);
    }
  }
  const siblings = splitByStatus([...siblingIds], indexes);

  const details = (detailsRes.data ?? null) as { notes?: string | null } | null;

  return {
    subject: {
      name: subject.name,
      gender: subject.gender,
      birth: subject.birth,
      birthPlace: subject.birthPlace,
      death: subject.death,
      deathPlace: subject.deathPlace,
      notes: details?.notes?.trim() || null,
    },
    events,
    occupations: ((occupationsRes.data ?? []) as Array<{
      title: string;
      period: string | null;
    }>)
      .map((o) => (o.period ? `${o.title} (${o.period})` : o.title))
      .filter(Boolean),
    parents: parents.deceased.map(relativeLine),
    partners: partners.deceased.map(relativeLine),
    children: children.deceased.map(relativeLine),
    siblings: siblings.deceased.map(relativeLine),
    livingRelativesOmitted:
      parents.omitted + partners.omitted + children.omitted + siblings.omitted,
  };
}

/**
 * Is there enough here to be worth 400 words? A name and a birth year
 * produces filler, and filler is what teaches a family to stop opening
 * the email.
 */
export function dossierIsThin(dossier: StoryDossier): boolean {
  const signals =
    dossier.events.length +
    dossier.occupations.length +
    dossier.parents.length +
    dossier.partners.length +
    dossier.children.length +
    dossier.siblings.length +
    (dossier.subject.notes ? 2 : 0) +
    (dossier.subject.birthPlace ? 1 : 0) +
    (dossier.subject.deathPlace ? 1 : 0);
  return signals < 3;
}

// ── Writing it ───────────────────────────────────────────────────────

const STORY_SCHEMA = {
  type: "object",
  properties: {
    title: {
      type: "string",
      description:
        "A short, inviting title. Not 'The life of X' — something from the story itself.",
    },
    paragraphs: {
      type: "array",
      items: { type: "string" },
      description: "3 to 5 paragraphs of plain prose. No markdown, no headings.",
    },
  },
  required: ["title", "paragraphs"],
  additionalProperties: false,
} as const;

function systemPrompt(locale: Locale, treeName: string): string {
  const language =
    locale === "nl"
      ? "Dutch (Nederlands), in natural, modern Dutch — not translated-sounding English."
      : "English.";

  return [
    `You write the weekly story for a private family archive called "${treeName}". Each week one ancestor gets 250-400 words. Family members read it over breakfast; most of them have never heard of the person you are writing about.`,
    ``,
    `Write in ${language}`,
    ``,
    `## The one hard rule`,
    `The dossier you are given is the entire world. Every fact in your story — every date, place, trade, name, relationship — must be in it. You may not add a detail because it is plausible, typical of the period, or would make the paragraph land better. If the dossier says a man was a wheelwright in Winterswijk in 1874 and nothing else, that is what you have.`,
    `Where the record is silent you may say so, and you may wonder aloud — "what he made of the move, the register does not say" — but wondering must read as wondering, never as knowledge.`,
    ``,
    `## Where the warmth comes from`,
    `Not from jokes at anyone's expense, and never from death, infant mortality, poverty or illness — those are in every one of these families and they are not funny. The humour, where there is any, comes from the ordinary strangeness of the record itself: a trade nobody has heard of any more, a man who moved three streets in forty years, a name repeated so many times down one line that four cousins answer to it, a wedding four days after the banns. Dry, affectionate, the tone of a relative who has read the archive and finds it good company.`,
    `If a life offers nothing to smile at, write it straight and with dignity. A warm short piece beats a forced funny one.`,
    ``,
    `## Living people`,
    `The dossier contains only people who have died. Living relatives are given to you as a count and nothing else — you may write "two of his children were still living when this was written" but you may not name, describe, guess at or address them. Do not speculate about who in the family is descended from whom today.`,
    ``,
    `## Form`,
    `Three to five paragraphs of plain prose. No headings, no bullet points, no markdown, no salutation, no sign-off. Do not open with the person's full name and dates like a gravestone; start somewhere in the life and let the facts arrive as they are needed. Dutch names, places and spellings stay exactly as the dossier gives them.`,
  ].join("\n");
}

/**
 * @returns null when the model declined. The caller skips the tree
 * rather than sending an empty email — and leaves no ledger row, so the
 * week can still be recovered by a re-dispatch.
 */
export async function generateStory(
  dossier: StoryDossier,
  locale: Locale,
  treeName: string
): Promise<GeneratedStory | null> {
  const anthropic = getAnthropic();

  const message = await anthropic.beta.messages.create({
    model: AI_MODEL,
    max_tokens: MAX_TOKENS,
    betas: [...AI_BETAS],
    fallbacks: "default",
    system: systemPrompt(locale, treeName),
    output_config: {
      format: {
        type: "json_schema",
        schema: STORY_SCHEMA,
      },
    },
    messages: [
      {
        role: "user",
        content: `Here is this week's dossier. Write the story.\n\n${JSON.stringify(
          dossier,
          null,
          2
        )}`,
      },
    ],
  });

  if (message.stop_reason === "refusal") return null;

  const text = message.content
    .filter((b): b is typeof b & { type: "text"; text: string } => b.type === "text")
    .map((b) => b.text)
    .join("");
  if (!text.trim()) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const candidate = parsed as { title?: unknown; paragraphs?: unknown };
  const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
  const paragraphs = Array.isArray(candidate.paragraphs)
    ? candidate.paragraphs
        .filter((p): p is string => typeof p === "string")
        .map((p) => p.trim())
        .filter(Boolean)
    : [];
  if (!title || paragraphs.length === 0) return null;

  return { title, paragraphs };
}
