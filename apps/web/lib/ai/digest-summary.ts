import "server-only";
import { changeSentence } from "@/lib/changes/sentence";
import { readableDiff } from "@/lib/changes/field-labels";
import type { ChangeRow } from "@/lib/changes/types";
import { coalesceChanges } from "@/lib/digest/coalesce";
import { actorLabels } from "@/lib/digest/render";
import { translate, type Locale, type TranslationFn } from "@/lib/i18n/translations";
import { getAnthropic, AI_MODEL, AI_BETAS } from "./client";

// Two or three sentences at the top of the change digest: what actually
// happened this week, in the words a relative would use.
//
// The digest is a list, and a list is exactly the wrong shape for the
// question a reader actually has — "did anything happen that I care
// about?". That question is what this answers. The list stays; this
// goes above it.
//
// PRIVACY. The model is given the finished sentences of the ORDINARY
// MEMBER's email — the plain, non-privileged view — and nothing else:
// no payload, no notes, no dates of birth beyond what a diff line
// already quotes. Three consequences, all deliberate:
//
//  1. Nothing reaches the model that every member of the tree could not
//     already read at /t/[treeId]/changes. The RPC decides visibility
//     (0050); this file never widens it, and building from the plain
//     view means owners and admins get a summary of the ordinary view
//     rather than the reverse.
//  2. No medical anything. Sensitive rows arrive redacted from the RPC
//     already, and are dropped again here by is_sensitive and by
//     entity_type — belt and braces, because this is the one mistake
//     that cannot be taken back once it is in an inbox.
//  3. Nothing is invented. The list is the entire world; the model may
//     summarize it and may not add to it. A digest that credits someone
//     with a change they never made is worse than no digest, because it
//     will be believed.
//
// And one inversion of the story email's rule: the story exists only if
// the model wrote it, so a failure there means no email. Here the email
// is the point and the summary is a bonus — every path below returns
// null rather than throwing, and the caller sends the digest anyway.

/** Enough for a fortnight of a busy family; beyond it the tail adds noise. */
const MAX_ITEMS = 50;
/** Diff lines quoted per change, matching what the email itself shows. */
const MAX_DETAILS = 2;
/** Two short paragraphs, and room to think about them first. */
const MAX_TOKENS = 3_000;
/** More than this and it stops being a summary. */
const MAX_PARAGRAPHS = 2;

export interface DigestSummaryItem {
  /** The finished sentence, exactly as the email will print it. */
  what: string;
  /** How many separate changes this one sentence stands for. */
  occurrences: number;
  details: string[];
}

export interface DigestSummaryInput {
  tree: string;
  period: { from: string; to: string };
  totals: { added: number; edited: number; removed: number };
  changes: DigestSummaryItem[];
}

function boundT(locale: Locale): TranslationFn {
  return (key, vars) => translate(locale, key, vars);
}

/**
 * What the model is allowed to see, built from the same rows the email
 * is built from.
 *
 * Pure and exported so the filtering can be tested without an API key —
 * the assertions that matter are about what is NOT in here.
 *
 * @returns null when nothing survives the filters, in which case there
 * is nothing to summarize and the caller must not spend a model call.
 */
export function buildDigestSummaryInput(
  rows: ChangeRow[],
  locale: Locale,
  treeName: string,
  window: { since: Date; until: Date },
  actorNames?: Map<string, string>
): DigestSummaryInput | null {
  const t = boundT(locale);
  const week = coalesceChanges(rows);

  const groups = week.groups
    .filter((g) => {
      // Churn is not a development; it is a correction, and a summary
      // that leads with one reads as an accusation.
      if (g.net === "churn") return false;
      if (g.representative.is_sensitive) return false;
      return !g.representative.entity_type.startsWith("medical_");
    })
    // Newest first, so a cap drops the stalest changes rather than an
    // arbitrary slice.
    .sort((a, b) =>
      b.representative.created_at.localeCompare(a.representative.created_at)
    )
    .slice(0, MAX_ITEMS);

  if (groups.length === 0) return null;

  // The same one-name-per-member rule the email uses, so the summary
  // and the list under it never call the same person two things.
  const labels = actorLabels(rows, actorNames);
  const changes: DigestSummaryItem[] = groups.map((group) => {
    const row = namedActor(group.representative, labels);
    return {
      what: changeSentence(row, t),
      occurrences: group.occurrences,
      details: readableDiff(row.changes, t, row.entity_type)
        .slice(0, MAX_DETAILS)
        .map((d) =>
          d.markerOnly
            ? `${d.label}: ${t("changesNotesEdited")}`
            : row.action === "insert"
              ? `${d.label}: ${d.to}`
              : `${d.label}: ${d.from} → ${d.to}`
        ),
    };
  });

  return {
    tree: treeName,
    period: {
      from: window.since.toISOString().slice(0, 10),
      to: window.until.toISOString().slice(0, 10),
    },
    totals: week.counts,
    changes,
  };
}

function namedActor(row: ChangeRow, labels: Map<string, string>): ChangeRow {
  if (!row.actor_id) return row;
  const name = labels.get(row.actor_id);
  return name && name !== row.actor_name ? { ...row, actor_name: name } : row;
}

const DIGEST_SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    paragraphs: {
      type: "array",
      items: { type: "string" },
      description:
        "One or two short paragraphs of plain prose. No markdown, no headings, no greeting.",
    },
  },
  required: ["paragraphs"],
  additionalProperties: false,
} as const;

function systemPrompt(locale: Locale): string {
  if (locale === "nl") {
    return [
      `Je schrijft de opening van de wijzigingsmail van een privé-stamboom. Daaronder staat de volledige lijst met wijzigingen; jouw stuk is het antwoord op de vraag "is er iets gebeurd dat ik moet weten?".`,
      ``,
      `Schrijf in natuurlijk, modern Nederlands — niet vertaald uit het Engels.`,
      ``,
      `## De harde regel`,
      `De lijst die je krijgt is de hele wereld. Elke naam, elke datum, elke plaats en elk verband in je tekst moet er letterlijk in staan. Je mag niets aannemen omdat het aannemelijk is, en je mag geen familierelatie leggen die er niet staat. Weet je iets niet, dan schrijf je erover heen — niet eromheen fantaseren.`,
      ``,
      `## Wat je schrijft`,
      `Twee tot vier zinnen, één alinea (twee mag als het echt twee onderwerpen zijn). Begin bij het belangrijkste dat er is gebeurd en noem het concreet, met de naam erbij: een nieuw familielid, een tak die is aangevuld, een reeks correcties aan één persoon. Wat er verder was mag in één samenvattende zin.`,
      `Herhaal de aantallen niet — die staan er al ("3 toegevoegd · 1 bijgewerkt"). Som de lijst ook niet op; die staat er ook al. Jij vertelt wat het betekent.`,
      `Toon: warm en droog, zoals een familielid dat het archief bijhoudt. Niet enthousiast, geen uitroeptekens, geen "wat een week!". Als er weinig is gebeurd, schrijf je dat rustig op.`,
      `Namen en spelling neem je exact over. Geen begroeting, geen afsluiting, geen opsommingstekens, geen markdown.`,
      ``,
      `## Medisch`,
      `Medische gegevens zitten niet in de lijst en horen niet in je tekst. Schrijf er niet over, ook niet in algemene bewoordingen.`,
    ].join("\n");
  }
  return [
    `You write the opening of a private family archive's change email. The full list of changes appears underneath it; your few sentences answer the question "did anything happen that I should know about?".`,
    ``,
    `Write in English.`,
    ``,
    `## The one hard rule`,
    `The list you are given is the entire world. Every name, date, place and relationship in your text must be in it, literally. You may not add a detail because it is plausible, and you may not infer a family connection that is not stated. Where the list is silent, write around it — never fill it in.`,
    ``,
    `## What you write`,
    `Two to four sentences, one paragraph (two only if there are genuinely two subjects). Lead with the most meaningful thing that happened and name it concretely: a new relative, a branch that was filled in, a run of corrections to one person. Everything else can share one closing sentence.`,
    `Do not restate the counts — they are printed already ("3 added · 1 edited"). Do not enumerate the list either; it is printed below you. Your job is what it amounts to.`,
    `Tone: warm and dry, like a relative who keeps the archive. Not excited, no exclamation marks, no "what a week!". If little happened, say so plainly.`,
    `Names and spellings are copied exactly as given. No greeting, no sign-off, no bullet points, no markdown.`,
    ``,
    `## Medical`,
    `Medical information is not in the list and does not belong in your text. Do not write about it, not even in general terms.`,
  ].join("\n");
}

/**
 * @returns null on anything short of a usable summary — a refusal, an
 * empty or unparseable answer, a model that isn't reachable. The caller
 * sends the digest without it; that is the whole contract of this
 * feature and the reason it needed no migration and no setting.
 */
export async function generateDigestSummary(
  input: DigestSummaryInput,
  locale: Locale
): Promise<string[] | null> {
  const anthropic = getAnthropic();

  const message = await anthropic.beta.messages.create({
    model: AI_MODEL,
    max_tokens: MAX_TOKENS,
    betas: [...AI_BETAS],
    fallbacks: "default",
    system: systemPrompt(locale),
    output_config: {
      format: {
        type: "json_schema",
        schema: DIGEST_SUMMARY_SCHEMA,
      },
    },
    messages: [
      {
        role: "user",
        content: `Here is what changed. Write the opening.\n\n${JSON.stringify(
          input,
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
  const candidate = parsed as { paragraphs?: unknown };
  const paragraphs = Array.isArray(candidate.paragraphs)
    ? candidate.paragraphs
        .filter((p): p is string => typeof p === "string")
        .map((p) => p.trim())
        .filter(Boolean)
        .slice(0, MAX_PARAGRAPHS)
    : [];
  return paragraphs.length > 0 ? paragraphs : null;
}
