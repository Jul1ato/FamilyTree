import "server-only";
import { betaTool } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TreePayload, TreePerson } from "@/lib/tree/types";
import type { TreeIndexes } from "@/lib/tree/indexes";
import { partnerEdgeKey } from "@/lib/tree/indexes";
import { computeRelatedSet } from "@/lib/tree/pedigree-v3";
import type { Locale } from "@/lib/i18n/translations";
import { fold } from "@/lib/text/fold";
// Aliased: the tool below is itself called searchPersons, and the two
// names meeting in one scope is exactly the confusion this import is
// meant to remove.
import { searchPersons as rankPersons } from "@/lib/search";
import {
  LIFE_EVENT_KINDS,
  type LifeEventKind,
  type ProposedEdit,
  type ProposedPersonFields,
} from "./proposals";

// The model's whole view of the family tree.
//
// Why tools and not context: the reference tree is ~13,000 persons and
// ~26,000 relations — about 550KB of slim payload before anyone asks a
// question. Pasting that into every turn would be slow, expensive, and
// would still lose to a targeted lookup on anything relational ("how is
// X related to Y" is a graph search, not a reading-comprehension task).
// So the payload stays on the server and the model gets seven ways to
// interrogate it.
//
// Every read below is over `payload` / `indexes`, which the route built
// with the CALLER'S OWN Supabase client. That is the whole privacy
// story: RLS decided what is in there before this file ever ran, hidden
// persons are already filtered out, and there is no table access here
// that could reach around it. The two RPCs used by get_person_dossier
// are likewise called on the caller's client.
//
// Medical data is absent by construction and must stay that way:
// medical_conditions and medical_documents are AAL2-gated (0051) and
// nothing here queries them.

/** Cap on rows any one tool returns — keeps a turn's context bounded. */
const MAX_RESULTS = 25;
const MAX_RELATIVES = 120;
const MAX_PATH_DEPTH = 15;

export type TreeRole = "owner" | "admin" | "editor" | "viewer";

export interface ChatToolContext {
  payload: TreePayload;
  indexes: TreeIndexes;
  treeId: string;
  role: TreeRole;
  db: SupabaseClient;
  /** Mutated by propose_edit; drained by the route after the run. */
  proposals: ProposedEdit[];
}

// ── Formatting helpers ───────────────────────────────────────────────
// Tool results are JSON strings. Compact keys, nulls dropped: every byte
// is an input token on the next iteration, and a 25-row search result
// with spelled-out field names costs more than the answer is worth.

interface BriefPerson {
  id: string;
  name: string;
  b?: string;
  d?: string;
  bp?: string;
  dp?: string;
  living?: true;
  placeholder?: true;
}

function brief(p: TreePerson): BriefPerson {
  const out: BriefPerson = { id: p.id, name: p.name || "(no name)" };
  if (p.birth) out.b = p.birth;
  if (p.death) out.d = p.death;
  if (p.birthPlace) out.bp = p.birthPlace;
  if (p.deathPlace) out.dp = p.deathPlace;
  if (p.alive === true) out.living = true;
  if (p.isPlaceholder) out.placeholder = true;
  return out;
}

function json(value: unknown): string {
  return JSON.stringify(value);
}

function personOr404(
  ctx: ChatToolContext,
  id: string
): TreePerson | { error: string } {
  const p = ctx.indexes.personById.get(id);
  if (!p) {
    return {
      error:
        "No person with that id is visible in this tree. Use search_persons to find the right id.",
    };
  }
  return p;
}

function isMissing(v: unknown): v is { error: string } {
  return typeof v === "object" && v !== null && "error" in v;
}

function canEdit(role: TreeRole): boolean {
  return role === "owner" || role === "admin" || role === "editor";
}

// ── The tools ────────────────────────────────────────────────────────

/**
 * Tool order is fixed and the schemas are literals, because the tool
 * block sits inside the cached prefix — a set that varies between turns
 * invalidates the cache for the whole request. The only variation is
 * propose_edit, which is present for editors and absent for viewers;
 * that splits the cache into two stable shapes rather than making it
 * churn.
 */
export function buildChatTools(ctx: ChatToolContext) {
  const searchPersons = betaTool({
    name: "search_persons",
    description:
      "Find people in this family tree by name, best match first. Matches " +
      "any part of the name (first, middle, surname, nickname), ignoring " +
      "case and accents, and forgives spelling differences: 'Janszen' " +
      "finds 'Jansen', 'Meyer' finds 'Meijer'. A four-digit year in the " +
      "query is read as a birth or death year, so 'Jan 1890' works. " +
      "Always start here when the user names someone — you need the id " +
      "before any other tool is useful.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Name or part of a name, optionally with a year: " +
            "'de Groot', 'Willem', 'Jan Jansen 1890'.",
        },
        birthYear: {
          type: "string",
          description:
            "Optional 4-digit birth year. People born within a year or " +
            "two of it are returned; people with no recorded birth date " +
            "are also returned, ranked last, because an unrecorded date " +
            "is not a contradicted one.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
    run: async (input) => {
      const typed = (input.query ?? "").trim();
      if (!typed) return json({ error: "query is empty" });

      // The separate birthYear argument becomes a birth sigil in the
      // query string, so one parser handles both ways of asking and the
      // tool cannot develop its own opinion about what a year means.
      const year = (input.birthYear ?? "").trim();
      const full = /^\d{4}$/.test(year) ? `${typed} *${year}` : typed;

      const hits = rankPersons(ctx.payload.persons, full, {
        limit: MAX_RESULTS + 1,
      });
      const truncated = hits.length > MAX_RESULTS;
      return json({
        count: truncated ? `${MAX_RESULTS}+` : hits.length,
        truncated,
        persons: hits.slice(0, MAX_RESULTS).map((hit) => {
          const row: BriefPerson & { approx?: string } = brief(hit.person);
          // Flagged, because the difference between "your tree contains
          // Janszen" and "your tree contains Jansen, which may be the
          // same family" is a difference the model must be able to see.
          if (hit.fuzzy && hit.matchedText) row.approx = hit.matchedText;
          return row;
        }),
      });
    },
  });

  const getPersonDossier = betaTool({
    name: "get_person_dossier",
    description:
      "Everything known about one person: their own fields, their notes, " +
      "their recorded life events (baptism, professions, residences, " +
      "burial, …), and their immediate family. Use this before answering " +
      "any question about a specific individual.",
    inputSchema: {
      type: "object",
      properties: {
        personId: { type: "string", description: "Person uuid." },
      },
      required: ["personId"],
      additionalProperties: false,
    },
    run: async (input) => {
      const person = personOr404(ctx, input.personId);
      if (isMissing(person)) return json(person);

      // Notes and the raw date encodings are omitted from the slim
      // payload; both RPCs run on the caller's client, so RLS answers
      // for them exactly as it does for the drawer.
      const [detailsRes, eventsRes] = await Promise.all([
        ctx.db.rpc("get_person_details", { p_person_id: person.id }),
        ctx.db.rpc("get_person_events", { p_person_id: person.id }),
      ]);

      const details = (detailsRes.data ?? null) as {
        notes?: string | null;
        birthDateRaw?: string | null;
        deathDateRaw?: string | null;
      } | null;

      const rawEvents = (eventsRes.data ?? []) as Array<Record<string, unknown>>;
      const events = rawEvents.slice(0, MAX_RESULTS).map((e) => {
        const out: Record<string, unknown> = { kind: e.kind };
        for (const [from, to] of [
          ["event_date", "date"],
          ["place_text", "place"],
          ["profession", "profession"],
          ["residence", "residence"],
          ["info", "info"],
          ["other_person_name", "with"],
        ] as const) {
          const v = e[from];
          if (typeof v === "string" && v.trim()) out[to] = v;
        }
        return out;
      });

      const relatives = (ids: string[] | undefined) =>
        (ids ?? [])
          .map((id) => ctx.indexes.personById.get(id))
          .filter((p): p is TreePerson => !!p)
          .map(brief);

      const partnerIds = ctx.indexes.partnersOf.get(person.id) ?? [];
      const partners = partnerIds
        .map((id) => {
          const p = ctx.indexes.personById.get(id);
          if (!p) return null;
          const edge = ctx.indexes.partnerMarriage.get(
            partnerEdgeKey(person.id, id)
          );
          return {
            ...brief(p),
            ...(edge?.relationshipType ? { type: edge.relationshipType } : {}),
            ...(edge?.date ? { married: edge.date } : {}),
            ...(edge?.place ? { marriedAt: edge.place } : {}),
            ...(edge?.isEnded ? { ended: edge.endDate || "date unknown" } : {}),
          };
        })
        .filter((v): v is NonNullable<typeof v> => v !== null);

      // Siblings = the other children of this person's parents.
      const siblingIds = new Set<string>();
      for (const pid of ctx.indexes.parentsOf.get(person.id) ?? []) {
        for (const cid of ctx.indexes.childrenOf.get(pid) ?? []) {
          if (cid !== person.id) siblingIds.add(cid);
        }
      }

      return json({
        person: {
          ...brief(person),
          gender: person.gender,
          ...(person.nickname ? { nickname: person.nickname } : {}),
          ...(details?.notes ? { notes: details.notes } : {}),
          ...(details?.birthDateRaw ? { birthRaw: details.birthDateRaw } : {}),
          ...(details?.deathDateRaw ? { deathRaw: details.deathDateRaw } : {}),
        },
        parents: relatives(ctx.indexes.parentsOf.get(person.id)),
        partners,
        children: relatives(ctx.indexes.childrenOf.get(person.id)),
        siblings: relatives([...siblingIds]),
        events,
        eventsTruncated: rawEvents.length > MAX_RESULTS,
      });
    },
  });

  const getRelatives = betaTool({
    name: "get_relatives",
    description:
      "The family around one person, several generations up and down — " +
      "ancestors, descendants, siblings, spouses and their parents. Use " +
      "this for questions about a branch or a line of descent, rather " +
      "than calling get_person_dossier repeatedly.",
    inputSchema: {
      type: "object",
      properties: {
        personId: { type: "string", description: "Person uuid." },
        generationsUp: {
          type: "integer",
          description: "Ancestor generations to include, 0-4. Default 3.",
        },
        generationsDown: {
          type: "integer",
          description: "Descendant generations to include, 0-4. Default 3.",
        },
      },
      required: ["personId"],
      additionalProperties: false,
    },
    run: async (input) => {
      const person = personOr404(ctx, input.personId);
      if (isMissing(person)) return json(person);

      const clamp = (v: number | undefined, dflt: number) =>
        Math.max(0, Math.min(4, typeof v === "number" ? v : dflt));

      // The viewer's own filter, reused verbatim. Whatever the canvas
      // draws around this person is what the model is told about — an
      // answer that names someone the user cannot see on screen would
      // be worse than no answer.
      const related = computeRelatedSet(ctx.indexes, person.id, "production", {
        gensUp: clamp(input.generationsUp, 3),
        gensDown: clamp(input.generationsDown, 3),
      });

      const ids = [...related].slice(0, MAX_RELATIVES);
      const kept = new Set(ids);
      const persons = ids
        .map((id) => ctx.indexes.personById.get(id))
        .filter((p): p is TreePerson => !!p)
        .map(brief);

      // Edges, so the model can reconstruct the shape rather than guess
      // it from birth years.
      const parentOf: Array<[string, string]> = [];
      const partnerOf: Array<[string, string]> = [];
      for (const id of kept) {
        for (const pid of ctx.indexes.parentsOf.get(id) ?? []) {
          if (kept.has(pid)) parentOf.push([pid, id]);
        }
        for (const sid of ctx.indexes.partnersOf.get(id) ?? []) {
          if (kept.has(sid) && id < sid) partnerOf.push([id, sid]);
        }
      }

      return json({
        focus: brief(person),
        count: persons.length,
        truncated: related.size > MAX_RELATIVES,
        persons,
        parentOf,
        partnerOf,
        legend: "parentOf: [parentId, childId]. partnerOf: [idA, idB].",
      });
    },
  });

  const findRelationshipPath = betaTool({
    name: "find_relationship_path",
    description:
      "The shortest chain of family links between two people, if there " +
      "is one. Answers 'how is A related to B'. Returns the hops, each " +
      "labelled parent / child / partner.",
    inputSchema: {
      type: "object",
      properties: {
        fromPersonId: { type: "string" },
        toPersonId: { type: "string" },
      },
      required: ["fromPersonId", "toPersonId"],
      additionalProperties: false,
    },
    run: async (input) => {
      const from = personOr404(ctx, input.fromPersonId);
      if (isMissing(from)) return json(from);
      const to = personOr404(ctx, input.toPersonId);
      if (isMissing(to)) return json(to);
      if (from.id === to.id) {
        return json({ found: true, hops: [], note: "Same person." });
      }

      // Plain breadth-first over the three edge types. Undirected, so
      // "shortest" is genuinely shortest rather than shortest-upward.
      const prev = new Map<string, { from: string; via: string }>();
      const seen = new Set<string>([from.id]);
      let frontier = [from.id];
      let depth = 0;
      let found = false;

      while (frontier.length && depth < MAX_PATH_DEPTH && !found) {
        const next: string[] = [];
        for (const id of frontier) {
          const steps: Array<[string[], string]> = [
            [ctx.indexes.parentsOf.get(id) ?? [], "parent"],
            [ctx.indexes.childrenOf.get(id) ?? [], "child"],
            [ctx.indexes.partnersOf.get(id) ?? [], "partner"],
          ];
          for (const [neighbours, via] of steps) {
            for (const nid of neighbours) {
              if (seen.has(nid) || !ctx.indexes.personById.has(nid)) continue;
              seen.add(nid);
              prev.set(nid, { from: id, via });
              if (nid === to.id) {
                found = true;
                break;
              }
              next.push(nid);
            }
            if (found) break;
          }
          if (found) break;
        }
        frontier = next;
        depth += 1;
      }

      if (!found) {
        return json({
          found: false,
          note:
            depth >= MAX_PATH_DEPTH
              ? `No link within ${MAX_PATH_DEPTH} steps.`
              : "These two are not connected in this tree.",
        });
      }

      const hops: Array<{ via: string; to: BriefPerson }> = [];
      let cursor = to.id;
      while (cursor !== from.id) {
        const step = prev.get(cursor);
        if (!step) break;
        const p = ctx.indexes.personById.get(cursor);
        if (p) hops.unshift({ via: step.via, to: brief(p) });
        cursor = step.from;
      }

      return json({
        found: true,
        from: brief(from),
        to: brief(to),
        hops,
        legend:
          "Read left to right from `from`. via=parent means the next " +
          "person is a PARENT of the previous one; via=child means a CHILD.",
      });
    },
  });

  const getTreeStats = betaTool({
    name: "get_tree_stats",
    description:
      "Numbers about the whole tree: how many people, the span of years " +
      "covered, the commonest surnames and birth places, how many are " +
      "recorded as living. Use for 'how big', 'where are we from', " +
      "'which name is most common' questions.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    run: async () => {
      const persons = ctx.payload.persons;
      const surnames = new Map<string, number>();
      const places = new Map<string, number>();
      let earliest: number | null = null;
      let latest: number | null = null;
      let living = 0;
      let deceased = 0;
      let placeholders = 0;

      for (const p of persons) {
        if (p.isPlaceholder) placeholders += 1;
        if (p.alive === true) living += 1;
        else if (p.alive === false) deceased += 1;
        if (p.surname.trim()) {
          surnames.set(p.surname, (surnames.get(p.surname) ?? 0) + 1);
        }
        if (p.birthPlace) {
          places.set(p.birthPlace, (places.get(p.birthPlace) ?? 0) + 1);
        }
        for (const d of [p.birth, p.death]) {
          const year = Number((d ?? "").slice(0, 4));
          if (!Number.isFinite(year) || year < 1000) continue;
          if (earliest === null || year < earliest) earliest = year;
          if (latest === null || year > latest) latest = year;
        }
      }

      const top = (m: Map<string, number>) =>
        [...m.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .slice(0, 10)
          .map(([name, count]) => ({ name, count }));

      return json({
        persons: persons.length,
        relations: ctx.payload.relations.length,
        living,
        deceased,
        unknownStatus: persons.length - living - deceased,
        placeholders,
        earliestYear: earliest,
        latestYear: latest,
        topSurnames: top(surnames),
        topBirthPlaces: top(places),
      });
    },
  });

  const listPlaceResidents = betaTool({
    name: "list_place_residents",
    description:
      "People born or who died in a given place. Matches on the place " +
      "name recorded against birth and death, ignoring case and accents.",
    inputSchema: {
      type: "object",
      properties: {
        place: {
          type: "string",
          description: "Place name or part of one, e.g. 'Winterswijk'.",
        },
      },
      required: ["place"],
      additionalProperties: false,
    },
    run: async (input) => {
      const needle = fold((input.place ?? "").trim());
      if (!needle) return json({ error: "place is empty" });

      const born: BriefPerson[] = [];
      const died: BriefPerson[] = [];
      let total = 0;
      for (const p of ctx.payload.persons) {
        const bMatch = p.birthPlace && fold(p.birthPlace).includes(needle);
        const dMatch = p.deathPlace && fold(p.deathPlace).includes(needle);
        if (!bMatch && !dMatch) continue;
        total += 1;
        if (bMatch && born.length < MAX_RESULTS) born.push(brief(p));
        else if (dMatch && died.length < MAX_RESULTS) died.push(brief(p));
      }

      return json({
        total,
        truncated: total > born.length + died.length,
        bornThere: born,
        diedThere: died,
      });
    },
  });

  const tools = [
    searchPersons,
    getPersonDossier,
    getRelatives,
    findRelationshipPath,
    getTreeStats,
    listPlaceResidents,
  ];

  // Viewers do not get the tool at all — not a disabled one, not one
  // that returns "you may not". The model cannot offer what it cannot
  // see, so a read-only member never gets talked into expecting an edit
  // that RLS would then refuse.
  if (!canEdit(ctx.role)) return tools;

  const proposeEdit = betaTool({
    name: "propose_edit",
    description:
      "Record a proposed change to the tree. This does NOT save anything: " +
      "it puts a confirmation card in front of the user, who decides. " +
      "Use it when the user asks for a change, and say plainly in your " +
      "reply what you have proposed and that they need to confirm it. " +
      "Never propose a change you have not verified against the tree " +
      "first — look the person up before you describe an edit to them.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: [
            "update_person_fields",
            "add_person",
            "add_relation",
            "add_life_event",
          ],
        },
        summary: {
          type: "string",
          description:
            "One sentence in the user's language saying exactly what " +
            "would change, e.g. 'Set Willem de Groot's death place to Aalten.'",
        },
        personId: {
          type: "string",
          description:
            "For update_person_fields and add_life_event: who is changing.",
        },
        fields: {
          type: "object",
          description:
            "For update_person_fields. Only the fields that change. " +
            "Dates are free text as written on the record (e.g. '12-03-1897', " +
            "'1897', 'ca. 1897').",
          properties: {
            name: { type: "string" },
            firstName: { type: "string" },
            middleName: { type: "string" },
            surname: { type: "string" },
            nickname: { type: "string" },
            gender: { type: "string", enum: ["M", "V", "X"] },
            birthDateRaw: { type: "string" },
            deathDateRaw: { type: "string" },
            birthPlace: { type: "string" },
            deathPlace: { type: "string" },
            alive: { type: ["boolean", "null"] },
            notes: { type: "string" },
          },
          additionalProperties: false,
        },
        anchorPersonId: {
          type: "string",
          description: "For add_person: the existing person to attach to.",
        },
        role: {
          type: "string",
          enum: ["parent", "partner", "child"],
          description: "For add_person: what the new person is TO the anchor.",
        },
        newPersonName: { type: "string", description: "For add_person." },
        newPersonGender: {
          type: "string",
          enum: ["M", "V", "X"],
          description: "For add_person. M=male, V=female, X=unknown.",
        },
        person1Id: {
          type: "string",
          description:
            "For add_relation. For parent_child this MUST be the CHILD.",
        },
        person2Id: {
          type: "string",
          description:
            "For add_relation. For parent_child this MUST be the PARENT.",
        },
        relationKind: {
          type: "string",
          enum: ["partner", "parent_child", "lives_with"],
        },
        eventKind: {
          type: "string",
          enum: [...LIFE_EVENT_KINDS],
          description: "For add_life_event.",
        },
        eventDateRaw: { type: "string", description: "For add_life_event." },
        placeText: { type: "string", description: "For add_life_event." },
        profession: { type: "string", description: "For add_life_event." },
        residence: { type: "string", description: "For add_life_event." },
        info: {
          type: "string",
          description: "For add_life_event: any remaining detail.",
        },
      },
      required: ["kind", "summary"],
      additionalProperties: false,
    },
    run: async (input) => {
      const summary = (input.summary ?? "").trim();
      if (!summary) return json({ error: "summary is required" });

      // Every id is checked against the payload the caller may see, so
      // a hallucinated uuid — or one belonging to another tree — dies
      // here rather than reaching a mutation.
      const need = (id: string | undefined) => {
        if (!id) return { error: "a person id is missing for this kind" };
        return personOr404(ctx, id);
      };

      let proposal: ProposedEdit;

      switch (input.kind) {
        case "update_person_fields": {
          const person = need(input.personId);
          if (isMissing(person)) return json(person);
          const raw = (input.fields ?? {}) as Record<string, unknown>;
          const fields: ProposedPersonFields = {};
          for (const key of [
            "name",
            "firstName",
            "middleName",
            "surname",
            "nickname",
            "birthDateRaw",
            "deathDateRaw",
            "birthPlace",
            "deathPlace",
            "notes",
          ] as const) {
            if (typeof raw[key] === "string") fields[key] = raw[key];
          }
          if (raw.gender === "M" || raw.gender === "V" || raw.gender === "X") {
            fields.gender = raw.gender;
          }
          if (typeof raw.alive === "boolean" || raw.alive === null) {
            fields.alive = raw.alive;
          }
          if (Object.keys(fields).length === 0) {
            return json({ error: "no recognised fields to change" });
          }
          proposal = {
            kind: "update_person_fields",
            personId: person.id,
            personName: person.name,
            fields,
            summary,
          };
          break;
        }
        case "add_person": {
          const anchor = need(input.anchorPersonId);
          if (isMissing(anchor)) return json(anchor);
          const name = (input.newPersonName ?? "").trim();
          if (!name) return json({ error: "newPersonName is required" });
          const role = input.role;
          if (role !== "parent" && role !== "partner" && role !== "child") {
            return json({ error: "role must be parent, partner or child" });
          }
          const gender = input.newPersonGender;
          proposal = {
            kind: "add_person",
            anchorPersonId: anchor.id,
            anchorName: anchor.name,
            role,
            name,
            gender: gender === "M" || gender === "V" ? gender : "X",
            summary,
          };
          break;
        }
        case "add_relation": {
          const one = need(input.person1Id);
          if (isMissing(one)) return json(one);
          const two = need(input.person2Id);
          if (isMissing(two)) return json(two);
          if (one.id === two.id) {
            return json({ error: "a person cannot relate to themselves" });
          }
          const relationKind = input.relationKind;
          if (
            relationKind !== "partner" &&
            relationKind !== "parent_child" &&
            relationKind !== "lives_with"
          ) {
            return json({ error: "relationKind is missing or unrecognised" });
          }
          proposal = {
            kind: "add_relation",
            person1Id: one.id,
            person1Name: one.name,
            person2Id: two.id,
            person2Name: two.name,
            relationKind,
            summary,
          };
          break;
        }
        case "add_life_event": {
          const person = need(input.personId);
          if (isMissing(person)) return json(person);
          const eventKind = input.eventKind;
          if (
            !eventKind ||
            !(LIFE_EVENT_KINDS as readonly string[]).includes(eventKind)
          ) {
            return json({ error: "eventKind is missing or unrecognised" });
          }
          proposal = {
            kind: "add_life_event",
            personId: person.id,
            personName: person.name,
            eventKind: eventKind as LifeEventKind,
            eventDateRaw: (input.eventDateRaw ?? "").trim(),
            placeText: (input.placeText ?? "").trim(),
            profession: (input.profession ?? "").trim(),
            residence: (input.residence ?? "").trim(),
            info: (input.info ?? "").trim(),
            summary,
          };
          break;
        }
        default:
          return json({ error: "unrecognised kind" });
      }

      ctx.proposals.push(proposal);
      return json({
        recorded: true,
        note:
          "Shown to the user as a confirmation card. Nothing is saved " +
          "until they press Confirm. Do not propose the same change twice.",
      });
    },
  });

  return [...tools, proposeEdit];
}

// ── System prompt ────────────────────────────────────────────────────

/**
 * Byte-stable for a given (locale, role, treeName). Nothing volatile
 * goes in here — no timestamps, no focused person, no tree version —
 * because this block carries the cache_control marker and any change
 * anywhere in it re-bills the whole prefix. Per-turn context rides in a
 * <context> block on the last user message instead.
 */
export function buildSystemPrompt(
  locale: Locale,
  role: TreeRole,
  treeName: string
): string {
  const language =
    locale === "nl"
      ? "Dutch (Nederlands). Write naturally, as a Dutch speaker would."
      : "English.";

  const editing = canEdit(role)
    ? `This member may edit the tree. When they ask for a change, first verify the facts with the read tools, then call propose_edit and tell them plainly what you have proposed and that they must press Confirm. You never write anything yourself; propose_edit only puts a card on their screen. If they ask for something you cannot express as one of the four proposal kinds, say so and describe where in the app they can do it by hand.`
    : `This member has read-only access. You have no way to change anything, and no edit tool. If they ask for a change, say that their access is read-only and that an owner or editor would need to make it.`;

  return [
    `You are the research assistant built into a private family-tree app. You are helping a member of the family explore the tree called "${treeName}".`,
    ``,
    `Answer in ${language}`,
    ``,
    `## How you know things`,
    `You have no memory of this family and no knowledge of it beyond what the tools return. Every name, date, place and relationship in your answer must have come from a tool call in this conversation. If the tools do not have it, say that the tree does not record it — do not reason from what is likely, and never fill a gap with a plausible-sounding date. "The tree doesn't say" is a good answer.`,
    `Start from search_persons whenever the user names someone; you need an id before anything else works. When two people share a name, ask which one they mean rather than guessing.`,
    ``,
    `## What the data means`,
    `- Gender is M (male), V (female, Dutch "vrouw") or X (unknown).`,
    `- A person marked alive=true is living. Others are recorded as deceased or unknown.`,
    `- "placeholder" means an N.N. stand-in: someone whose existence is implied by the records but whose name is unknown.`,
    `- Dates come from Dutch civil and church records and are often partial — a bare year, or a year and month. Repeat the precision you were given; do not invent a day.`,
    `- Relationship paths: via=parent means the next person is a parent of the previous one, via=child means a child of them.`,
    ``,
    `## Privacy`,
    `Some people are hidden from this member by the app's privacy settings; those simply are not in your tools' results, and you must not speculate about who might be missing. Medical information is kept behind a separate second-factor gate and is not available to you at all — if asked, say it is only reachable from the person's own page after a security check.`,
    ``,
    `## Editing`,
    editing,
    ``,
    `## Tone`,
    `Write like a knowledgeable relative, not a database. Short paragraphs, no bullet-point dumps unless the user asked for a list, no restating the question back. Give the answer first and the working afterwards, and only if it helps. Genealogy is full of uncertainty — say when a link is thin, when two records disagree, and when a name is a guess by whoever entered it.`,
  ].join("\n");
}
