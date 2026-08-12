// Weerzien — the parts of the reunion both sides need.
//
// No `server-only` import, deliberately: the overlay decides whether to
// offer the button, the drawer decides whether to render it, and the
// route decides whether to answer — all three need the same eligibility
// rule, and three copies of it is how a living person eventually gets
// impersonated. Same reasoning ai-settings.ts gives for staying shared.
//
// Nothing in here touches the model, the database or an API key. The
// server half lives in reunion-server.ts.

import type { TreePerson } from "@/lib/tree/types";
import type { AiChatTurn } from "@/lib/ai/proposals";

/**
 * The first user turn of every conversation.
 *
 * The Messages API requires messages[0].role === "user", and a reunion
 * opens with the ancestor speaking — so somebody has to say something
 * first, and it cannot be the visitor. This constant is that something.
 *
 * Deliberately locale-independent and never translated. It sits outside
 * the cached system prefix, the reply language is set by the system
 * prompt rather than by this line, and a per-locale variant would be one
 * more string to keep in lockstep for no gain. The system prompt tells
 * the model that bracketed lines are stage directions from the app and
 * never from the visitor, so it is never quoted back or answered as if a
 * person had said it.
 *
 * The client never composes protocol text of its own — it sends
 * `intent: "greeting"` and the server puts this here.
 */
export const REUNION_GREETING_TRIGGER =
  "[The visitor has just arrived. Greet them as yourself, briefly, and invite them to talk.]";

/** Photos the model may show, resolved to something the browser can load. */
export interface ReunionPhotoRef {
  id: string;
  caption: string | null;
  dateTaken: string | null;
  /** Already a /api/photos/... path — never a signed storage URL. */
  url: string;
  /**
   * True when `url` points at the colourised derivative rather than the
   * photograph as it was taken.
   *
   * Carried on the wire rather than inferred, because the badge that
   * depends on it is a promise: inferred colour is imagination, not
   * record, and every view of it says so. The scene is the one place a
   * family sees a colourised photograph without having asked for it, so
   * it is the last place the badge may be missing.
   */
  colorized: boolean;
}

/**
 * One turn's wire shape, both branches.
 *
 * Shared rather than redeclared on each side: the client's error map and
 * the route's error codes have to agree, and two structurally-similar
 * interfaces in two files is exactly how they stop agreeing without
 * anything failing to compile.
 */
export interface ReunionChatResponse {
  ok: boolean;
  /** Set when there isn't enough recorded to portray this person at all. */
  thin?: boolean;
  /** Set when the model declined. The client shows its own neutral line. */
  refusal?: boolean;
  text?: string;
  photos?: ReunionPhotoRef[];
  /** Only on `ok: false` — one of the route's documented codes. */
  error?: string;
}

/** How many photos one reply may bring with it. */
const MAX_REPLY_PHOTOS = 2;

/**
 * Who may be portrayed.
 *
 * `alive === false` and nothing looser. `null` means nobody recorded a
 * death, and for someone who might be a living second cousin "nobody
 * said" has to mean no — the same doctrine selectProtagonist states for
 * the weekly story (story.ts), and for the same reason: the cost of
 * being wrong is impersonating a living person to their own family.
 *
 * Note what this is NOT: isConsideredLiving() in lib/tree/share-payload.ts
 * presumes death after 110 years for the purpose of blurring a name on a
 * share link. A presumption good enough to hide a name is nowhere near
 * good enough to put words in someone's mouth.
 *
 * Placeholders have no life to speak from, and hidden persons are
 * unreachable by every other route in the app; the payload RPC drops
 * them before this is ever asked, so the check here is belt and braces.
 */
export function reunionEligible(
  p: Pick<TreePerson, "alive" | "isPlaceholder" | "name"> & { hidden?: boolean }
): boolean {
  if (p.alive !== false) return false;
  if (p.isPlaceholder) return false;
  if (p.hidden) return false;
  return !!(p.name ?? "").trim();
}

// Photo markers: `[[photo:<uuid>]]` on its own line. The model is told to
// use at most one per reply; the cap here is two, so a model that gets
// enthusiastic degrades to "showed one too many" rather than to a wall.
const PHOTO_MARKER_RE = /\[\[photo:([0-9a-fA-F-]{36})\]\]/g;
// Anything else in double brackets is stripped without being understood.
const ANY_MARKER_RE = /\[\[[^\]]*\]\]/g;
// XML-ish tags only — `<thinking>`, `</invoke>`, `<dossier>`. Written to
// require a leading letter or slash so ordinary prose ("born 1890 < 1900
// > see the register") survives intact.
const XML_TAG_RE = /<\/?[a-zA-Z][^>]*>/g;

/**
 * Split a raw model reply into what the visitor hears and which photos
 * drift in beside it.
 *
 * Unknown ids vanish rather than erroring: a hallucinated marker is a
 * model mistake, not a user-facing failure, and the sentence around it is
 * still worth hearing. Everything in double brackets and every XML-style
 * tag is stripped from the display text whether or not it parsed —
 * a spoken reply never legitimately contains either, so the strip is
 * generic instead of enumerating the tag names we happen to know about.
 */
export function sanitizeReply(
  text: string,
  validIds: ReadonlySet<string>
): { text: string; photoIds: string[] } {
  const photoIds: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(PHOTO_MARKER_RE)) {
    const id = m[1];
    if (!validIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    photoIds.push(id);
    if (photoIds.length >= MAX_REPLY_PHOTOS) break;
  }

  const display = text
    .replace(ANY_MARKER_RE, "")
    .replace(XML_TAG_RE, "")
    // Markers sit on their own line, so removing one leaves a blank line
    // behind. Collapse runs of three or more newlines to a paragraph break.
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();

  return { text: display, photoIds };
}

// ── The greeting protocol ────────────────────────────────────────────
//
// Lives here rather than in the route because a Next.js route file may
// only export the HTTP verbs and its config — anything else is a build
// error — and this is the one piece of the route worth testing on its
// own.

/** Conversation turns the client may replay. Beyond this, the oldest go. */
export const MAX_HISTORY_TURNS = 20;
/** One thing said to an ancestor. */
export const MAX_MESSAGE_CHARS = 4000;

/**
 * The messages array for one turn.
 *
 * The API requires the first message to be from the user, and a reunion
 * opens with the ancestor speaking. On the greeting turn the trigger IS
 * the conversation; on every turn after it the replayed history starts
 * with that greeting — an assistant turn — and the trigger has to go back
 * in front of it.
 *
 * That is the mirror image of the Ask-AI route, which SHIFTS a leading
 * assistant turn off. Here it is the whole point and must be kept: drop
 * it and the model loses the opening of its own conversation.
 *
 * @param message null on the greeting turn.
 */
export function buildReunionMessages(
  history: AiChatTurn[],
  message: string | null
): Array<{ role: "user" | "assistant"; content: string }> {
  if (message === null) {
    return [{ role: "user", content: REUNION_GREETING_TRIGGER }];
  }
  const turns = history
    .slice(-MAX_HISTORY_TURNS)
    .map((t) => ({ role: t.role, content: t.text.slice(0, MAX_MESSAGE_CHARS) }));
  if (turns.length > 0 && turns[0].role === "assistant") {
    turns.unshift({ role: "user" as const, content: REUNION_GREETING_TRIGGER });
  }
  return [...turns, { role: "user" as const, content: message }];
}
