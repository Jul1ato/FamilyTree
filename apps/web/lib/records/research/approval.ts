import { z } from "zod";
import {
  PersonEditsSchema,
  LIFE_EVENT_KIND_ENUM,
} from "@/lib/validation/schemas";

const Fields = PersonEditsSchema.omit({ hidden: true, isPlaceholder: true })
  .partial()
  .strict();
const Source = z.object({
  title: z.string().trim().min(1).max(500),
  citation: z.string().max(10000),
  url: z
    .string()
    .max(2048)
    .refine((s) => !s || /^https?:\/\//i.test(s)),
});
const Ref = z.string().min(1).max(100);
const Relation = z.object({
  kind: z.enum(["parent_child", "partner"]),
  person1Ref: Ref,
  person2Ref: Ref,
  note: z.string().max(10000),
  marriageDateRaw: z.string().max(50),
  marriagePlace: z.string().max(200),
});
const Event = z.object({
  personRef: Ref,
  eventKind: LIFE_EVENT_KIND_ENUM,
  eventDateRaw: z.string().max(50),
  placeText: z.string().max(200),
  profession: z.string().max(200),
  residence: z.string().max(200),
  info: z.string().max(2000),
});
export const ApprovalInput = z.object({
  plan: z.object({
    persons: z
      .array(
        z.object({
          ref: Ref,
          fieldUpdates: Fields,
          candidates: z
            .array(
              z.object({
                personId: z.string().uuid(),
                snapshot: z.object({
                  updatedAt: z.string().datetime({ offset: true }),
                }),
              }),
            )
            .max(30),
        }),
      )
      .max(80),
    relations: z.array(Relation).max(160),
    events: z.array(Event).max(160),
    provenance: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("scan"), scanId: z.string().uuid() }),
      z.object({
        kind: z.literal("provider"),
        provider: z.string().max(40),
        externalId: z.string().max(300),
        url: z.string().max(2048),
      }),
    ]),
  }),
  selections: z.object({
    persons: z.record(
      Ref,
      z.object({
        decision: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("match"), personId: z.string().uuid() }),
          z.object({ kind: z.literal("create") }),
          z.object({ kind: z.literal("skip") }),
        ]),
        overwrite: z.array(z.string()).max(15),
      }),
    ),
    relations: z.array(z.number().int().min(0)).max(160),
    events: z.array(z.number().int().min(0)).max(160),
    source: Source,
  }),
  draftId: z.string().uuid().optional(),
  hintId: z.string().uuid().optional(),
});
export function approvalPayload(input: z.infer<typeof ApprovalInput>) {
  const { plan, selections } = input;
  if (new Set(plan.persons.map((p) => p.ref)).size !== plan.persons.length)
    throw new Error("duplicate_ref");
  const persons = plan.persons.flatMap((p) => {
    const choice = selections.persons[p.ref];
    if (!choice || choice.decision.kind === "skip") return [];
    const candidate =
      choice.decision.kind === "match"
        ? p.candidates.find(
            (c) =>
              c.personId === (choice.decision as { personId: string }).personId,
          )
        : undefined;
    if (choice.decision.kind === "match" && !candidate)
      throw new Error("invalid_candidate");
    if (choice.overwrite.some((k) => !(k in p.fieldUpdates)))
      throw new Error("invalid_overwrite");
    return [
      {
        ref: p.ref,
        kind: choice.decision.kind,
        id: candidate?.personId ?? null,
        expectedUpdatedAt: candidate?.snapshot.updatedAt ?? null,
        fields: p.fieldUpdates,
        overwrite: choice.overwrite,
      },
    ];
  });
  if (!persons.length) throw new Error("nothing_selected");
  const refs = new Set(persons.map((p) => p.ref));
  const relations = [...new Set(selections.relations)].map((i) => {
    const r = plan.relations[i];
    if (!r || !refs.has(r.person1Ref) || !refs.has(r.person2Ref))
      throw new Error("invalid_dependency");
    return r;
  });
  const events = [...new Set(selections.events)].map((i) => {
    const e = plan.events[i];
    if (!e || !refs.has(e.personRef)) throw new Error("invalid_dependency");
    return e;
  });
  return {
    hintId: input.hintId ?? null,
    sourceExternalId:
      plan.provenance.kind === "provider" ? plan.provenance.externalId : null,
    persons,
    relations,
    events,
    source: selections.source,
    scanId: plan.provenance.kind === "scan" ? plan.provenance.scanId : null,
  };
}
