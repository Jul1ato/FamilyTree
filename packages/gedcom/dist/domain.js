// Two-pass xref resolution and the GEDCOM → our-schema mapping.
//
// Pass 1 indexes every level-0 record by xref, so forward references (a
// FAM that names a child defined 40,000 lines later) resolve without
// backtracking. Pass 2 walks records and emits persons / edges / events.
//
// The mapping tables are DATA, not control flow, so the whole "what
// becomes what" decision surface is readable in one screen and testable
// without a parser.
import { edgeKey, EVENT_KINDS, isRedactedTag, } from "./types.js";
import { decodeGedcom } from "./encoding.js";
import { nodeToText, tokenize } from "./tokenizer.js";
import { parseGedcomDate } from "./dates.js";
// ─── Mapping tables ───────────────────────────────────────────────────
/** INDI event tags that land on a first-class column. */
const VITAL_TAGS = new Set(["BIRT", "DEAT"]);
/** INDI event tags with a native event_kind. */
const PERSON_EVENT_KINDS = {
    BAPM: "baptism",
    CHR: "baptism",
    CHRA: "baptism",
    BURI: "burial",
    CREM: "cremation",
    OCCU: "profession",
    RESI: "residence",
    NATI: "origin",
};
/**
 * INDI tags GEDCOM defines but our schema has no column for. They become
 * `other` events with the original tag in `specification`, so nothing is
 * lost and the export can put the tag back.
 */
const PERSON_OTHER_EVENT_TAGS = new Set([
    "EMIG",
    "IMMI",
    "CENS",
    "EDUC",
    "GRAD",
    "RELI",
    "WILL",
    "PROB",
    "NATU",
    "ADOP",
    "CONF",
    "FCOM",
    "BARM",
    "BASM",
    "BLES",
    "ORDN",
    "RETI",
    "CAST",
    "DSCR",
    "PROP",
    "TITL",
]);
/** FAM tags with a native relation-attached event_kind. */
const FAMILY_EVENT_KINDS = {
    MARB: "marriage_banns",
};
const FAMILY_OTHER_EVENT_TAGS = new Set(["MARL", "MARC", "MARS", "CENS", "EVEN", "RESI"]);
/**
 * `partner_relationship_type` values (0043). GEDCOM has a tag for exactly
 * two of them (MARR, ENGA); the rest travel as `EVEN` + `TYPE <value>`,
 * which is what lets a partnership survive an export/import round trip.
 */
const PARTNER_RELATIONSHIP_TYPES = new Set([
    "married",
    "church_married",
    "betrothed",
    "partnership",
    "living_together",
    "lat",
    "extramarital",
    "other",
]);
/** Tags handled structurally elsewhere in an INDI record. */
const INDI_STRUCTURAL = new Set(["NAME", "SEX", "FAMC", "FAMS", "NOTE", "SOUR", "CHAN"]);
/** Tags handled structurally elsewhere in a FAM record. */
const FAM_STRUCTURAL = new Set([
    "HUSB",
    "WIFE",
    "CHIL",
    "MARR",
    "ENGA",
    "DIV",
    "DIVF",
    "SEPA",
    "ANUL",
    "NOTE",
    "SOUR",
    "CHAN",
]);
const NAME_LIMIT = 200;
const PART_LIMIT = 100;
const NOTES_LIMIT = 10_000;
const NOTES_TRUNCATE_AT = 9_900;
// ─── Small helpers ────────────────────────────────────────────────────
function child(node, tag) {
    return node.children.find((c) => c.tag === tag);
}
function childValue(node, tag) {
    return child(node, tag)?.value.trim() ?? "";
}
function clip(v, max) {
    return v.length <= max ? v : v.slice(0, max);
}
function noteUnknown(ctx, tag) {
    ctx.unknownTags[tag] = (ctx.unknownTags[tag] ?? 0) + 1;
}
/**
 * Resolve a NOTE child: either inline text (with CONT/CONC already joined
 * by the tokenizer) or a `@N1@` pointer into the note index.
 */
function resolveNote(node, ctx) {
    const v = node.value.trim();
    if (v.startsWith("@") && v.endsWith("@")) {
        const text = ctx.notes.get(v);
        if (text === undefined) {
            ctx.warnings.push({
                code: "xref_dangling",
                line: node.line,
                params: { xref: v, from: "NOTE" },
            });
            return "";
        }
        return text;
    }
    return node.value;
}
function collectNotes(node, ctx, target) {
    const parts = [];
    for (const c of node.children) {
        if (c.tag !== "NOTE")
            continue;
        const text = resolveNote(c, ctx);
        if (text.trim())
            parts.push(text.trim());
    }
    const joined = parts.join("\n\n");
    if (joined.length <= NOTES_LIMIT)
        return joined;
    // Truncate to fit the 0008 CHECK, and say so both in the text and in the
    // report — the untouched original is in the archive bucket.
    ctx.warnings.push({
        code: "notes_truncated",
        line: target.line,
        params: { length: joined.length, limit: NOTES_LIMIT },
    });
    return `${joined.slice(0, NOTES_TRUNCATE_AT)}\n\n[truncated — full text in import archive]`;
}
function readPlace(node) {
    const plac = child(node, "PLAC");
    const v = plac?.value.trim();
    return v ? v : null;
}
function readDate(node, ctx) {
    const d = child(node, "DATE");
    if (!d)
        return null;
    return parseGedcomDate(d.value, ctx.warnings, d.line);
}
function readAge(node) {
    const age = childValue(node, "AGE");
    const m = /(\d{1,3})/.exec(age);
    if (!m)
        return null;
    const n = Number(m[1]);
    return n >= 0 && n <= 150 ? n : null;
}
/**
 * Surname particles, longest first — the exact list migration 0021 used to
 * canonicalize the existing Dutch/French/German surnames in this database.
 * Reused verbatim so a GEDCOM import and an HZB import spell the same
 * family the same way; a mismatch here sorts one family under two letters.
 */
const SURNAME_PARTICLES = [
    "van der",
    "van den",
    "van 't",
    "van de",
    "in 't",
    "in de",
    "bij de",
    "de la",
    "'t",
    "den",
    "der",
    "ten",
    "ter",
    "van",
    "de",
    "du",
    "le",
    "von",
];
/**
 * Split a trailing surname particle off the given-name text.
 * "Jan van" + "Rozen" → given "Jan", prefix "van".
 */
function splitTrailingParticle(given) {
    const lowered = given.toLowerCase();
    for (const particle of SURNAME_PARTICLES) {
        if (lowered === particle)
            return { given: "", prefix: particle };
        if (lowered.endsWith(` ${particle}`)) {
            return { given: given.slice(0, given.length - particle.length - 1).trim(), prefix: particle };
        }
    }
    return { given, prefix: "" };
}
/**
 * GEDCOM gives a name two ways at once: the NAME value in
 * `Given /Surname/ Suffix` form, and optional GIVN/SURN/NICK/SPFX
 * substructures. The substructures win when present because they are
 * unambiguous; the slashed form is the fallback every old file uses.
 *
 * Dutch names make the prefix matter: "Jan van /Rozen/" and
 * "Jan /Rozen/" + "SPFX van" must both end up with surname "van Rozen",
 * or the same family sorts under two letters.
 */
export function parseName(node) {
    const raw = node.value;
    const givn = childValue(node, "GIVN");
    const surn = childValue(node, "SURN");
    const nick = childValue(node, "NICK");
    const spfx = childValue(node, "SPFX");
    let given = givn;
    let surname = surn;
    let usedSlashForm = false;
    if (!given || !surname) {
        // `Given /Surname/ Suffix` — the slashes are the delimiter.
        const slash = /^([^/]*)\/([^/]*)\/?(.*)$/.exec(raw);
        if (slash) {
            if (!given) {
                given = slash[1].trim();
                usedSlashForm = true;
            }
            if (!surname)
                surname = slash[2].trim();
        }
        else if (!given) {
            given = raw.trim();
        }
    }
    // A particle sitting at the end of the given-name text belongs to the
    // surname. Only applied to the slashed form: an explicit GIVN is the
    // exporter telling us where it thinks the boundary is, and overriding
    // that would be guessing against evidence.
    let prefix = spfx;
    if (!prefix && usedSlashForm && surname) {
        const split = splitTrailingParticle(given);
        if (split.prefix) {
            given = split.given;
            prefix = split.prefix;
        }
    }
    if (prefix && surname && !surname.toLowerCase().startsWith(`${prefix.toLowerCase()} `)) {
        surname = `${prefix.toLowerCase()} ${surname}`;
    }
    const givenTokens = given.trim().split(/\s+/).filter(Boolean);
    const firstName = givenTokens[0] ?? "";
    const middleName = givenTokens.slice(1).join(" ");
    // Display name: the same "First Middle Surname" composition the app uses
    // elsewhere, so an imported person reads like a hand-entered one.
    const composed = [firstName, middleName, surname].filter(Boolean).join(" ").trim();
    return {
        name: clip(composed || raw.replace(/\//g, "").trim(), NAME_LIMIT),
        firstName: clip(firstName, PART_LIMIT),
        middleName: clip(middleName, PART_LIMIT),
        surname: clip(surname, PART_LIMIT),
        nickname: clip(nick, PART_LIMIT),
    };
}
function readGender(node) {
    const sex = childValue(node, "SEX").toUpperCase();
    if (sex === "M")
        return "M";
    if (sex === "F")
        return "V";
    return "X";
}
// ─── Record readers ───────────────────────────────────────────────────
function readIndi(rec, order, ctx, events, eventOrder) {
    const xref = rec.xref ?? `@I${order}@`;
    const nameNodes = rec.children.filter((c) => c.tag === "NAME");
    const parts = nameNodes.length
        ? parseName(nameNodes[0])
        : { name: "", firstName: "", middleName: "", surname: "", nickname: "" };
    // 2nd+ NAME is a real alternate name (maiden name, religious name). The
    // schema has one name per person, so the extras become `alias` events —
    // visible in the timeline instead of quietly dropped.
    for (let i = 1; i < nameNodes.length; i++) {
        ctx.warnings.push({
            code: "second_name_aliased",
            line: nameNodes[i].line,
            params: { xref },
        });
        events.push({
            kind: "alias",
            personXref: xref,
            edge: null,
            date: null,
            dateEnd: null,
            place: null,
            specification: "NAME",
            // The NAME value verbatim, slashes and all. Storing the composed
            // display form instead would drop the surname delimiter, and the
            // alias would come back on export as an unsplittable single string.
            info: clip(nameNodes[i].value.trim(), NAME_LIMIT),
            profession: "",
            residence: "",
            ageAtEvent: null,
            order: eventOrder.n++,
        });
    }
    const person = {
        xref,
        ...parts,
        gender: readGender(rec),
        birth: null,
        birthPlace: null,
        death: null,
        deathPlace: null,
        alive: null,
        notes: collectNotes(rec, ctx, rec),
        sourceRefs: [],
        order,
    };
    for (const c of rec.children) {
        // ── vitals ──
        if (VITAL_TAGS.has(c.tag)) {
            const isBirth = c.tag === "BIRT";
            const already = isBirth ? person.birth || person.birthPlace : person.death || person.deathPlace;
            if (already) {
                // A second BIRT is real (baptismal vs civil registration). Keep it
                // as an event rather than overwrite the first.
                ctx.warnings.push({
                    code: "duplicate_vital_event",
                    line: c.line,
                    params: { xref, tag: c.tag },
                });
                events.push(makeOtherEvent(c, xref, ctx, eventOrder));
                continue;
            }
            const date = readDate(c, ctx);
            const place = readPlace(c);
            if (isBirth) {
                person.birth = date;
                person.birthPlace = place;
            }
            else {
                person.death = date;
                person.deathPlace = place;
                // `1 DEAT Y` with no date is the spec's way of asserting death
                // with no detail. Set the flag explicitly — the 0036 trigger only
                // fires on non-empty death data, so nothing else would.
                person.alive = false;
            }
            continue;
        }
        // ── native life events ──
        const kind = PERSON_EVENT_KINDS[c.tag];
        if (kind) {
            events.push({
                kind,
                personXref: xref,
                edge: null,
                date: readDate(c, ctx),
                dateEnd: null,
                place: readPlace(c),
                specification: c.tag,
                info: c.tag === "OCCU" || c.tag === "RESI" ? "" : c.value.trim(),
                profession: c.tag === "OCCU" ? c.value.trim() : "",
                residence: c.tag === "RESI" ? c.value.trim() : "",
                ageAtEvent: readAge(c),
                order: eventOrder.n++,
            });
            continue;
        }
        // ── generic events ──
        if (PERSON_OTHER_EVENT_TAGS.has(c.tag) || c.tag === "EVEN") {
            if (c.tag === "ADOP") {
                // Pedigree semantics (ADOP.FAMC.ADOP = HUSB/WIFE/BOTH) have no
                // home in a flat edge table. The event carries the fact; the
                // detail stays in the archived fragment.
                ctx.warnings.push({ code: "adoption_archived", line: c.line, params: { xref } });
            }
            events.push(makeOtherEvent(c, xref, ctx, eventOrder));
            continue;
        }
        // ── citations ──
        if (c.tag === "SOUR") {
            const target = c.value.trim();
            if (target.startsWith("@")) {
                person.sourceRefs.push({ xref: target, note: flattenCitation(c) });
            }
            else {
                // An inline source: title in the value, no shared record.
                person.sourceRefs.push({ xref: "", note: [target, flattenCitation(c)].filter(Boolean).join(" — ") });
            }
            continue;
        }
        // ── associations ──
        //
        // `1 ASSO @I2@ / 2 RELA godfather` is the only GEDCOM structure that
        // maps to our `other` relation kind. Resolution waits until every INDI
        // is indexed, so a forward reference is not mistaken for a dangling
        // one.
        if (c.tag === "ASSO") {
            const target = c.value.trim();
            if (target.startsWith("@")) {
                ctx.pendingAsso.push({
                    from: xref,
                    to: target,
                    rela: childValue(c, "RELA"),
                    line: c.line,
                });
            }
            continue;
        }
        if (INDI_STRUCTURAL.has(c.tag))
            continue;
        // ── everything else: archived + counted ──
        if (isRedactedTag(c.tag)) {
            // The value never reaches the report; the bucket archive keeps it.
            ctx.warnings.push({
                code: "sensitive_tag_archived",
                line: c.line,
                params: { tag: c.tag, xref },
            });
        }
        noteUnknown(ctx, c.tag);
    }
    return person;
}
/**
 * Build an `other` event from an arbitrary tag. `EVEN` carries its real
 * name in TYPE — and when that TYPE happens to be one of our enum values
 * (because we exported it), it maps straight back, which is what closes
 * the round-trip for kinds GEDCOM has no tag for.
 */
function makeOtherEvent(node, personXref, ctx, eventOrder) {
    let kind = "other";
    let specification = node.tag;
    if (node.tag === "EVEN") {
        const type = childValue(node, "TYPE");
        specification = type || "EVEN";
        if (type && EVENT_KINDS.has(type))
            kind = type;
    }
    return {
        kind,
        personXref,
        edge: null,
        date: readDate(node, ctx),
        dateEnd: null,
        place: readPlace(node),
        specification: clip(specification, 200),
        info: clip(node.value.trim(), 2000),
        profession: "",
        residence: "",
        ageAtEvent: readAge(node),
        order: eventOrder.n++,
    };
}
/** PAGE / QUAY / DATA.TEXT flattened into one note line. */
function flattenCitation(node) {
    const bits = [];
    const page = childValue(node, "PAGE");
    if (page)
        bits.push(page);
    const data = child(node, "DATA");
    if (data) {
        const text = childValue(data, "TEXT");
        if (text)
            bits.push(text);
    }
    const quay = childValue(node, "QUAY");
    if (quay)
        bits.push(`QUAY ${quay}`);
    return clip(bits.join(" — "), 2000);
}
function marriageTypeFor(marr) {
    if (!marr)
        return { type: null, raw: null };
    const t = childValue(marr, "TYPE");
    if (!t)
        return { type: "married", raw: null };
    const lowered = t.toLowerCase();
    if (lowered.includes("relig") || lowered.includes("church") || lowered.includes("kerk")) {
        return { type: "church_married", raw: t };
    }
    if (lowered.includes("partner"))
        return { type: "partnership", raw: t };
    if (lowered.includes("common"))
        return { type: "living_together", raw: t };
    return { type: "married", raw: t };
}
function readFam(rec, ctx, edgeOrder, eventOrder, seenPartnerEdges) {
    const edges = [];
    const events = [];
    const famXref = rec.xref ?? null;
    const spouseXrefs = [];
    for (const tag of ["HUSB", "WIFE"]) {
        for (const c of rec.children.filter((x) => x.tag === tag)) {
            const v = c.value.trim();
            if (!v)
                continue;
            if (!ctx.personByXref.has(v)) {
                ctx.warnings.push({
                    code: "xref_dangling",
                    line: c.line,
                    params: { xref: v, from: tag },
                });
                continue;
            }
            spouseXrefs.push(v);
        }
    }
    const childXrefs = [];
    for (const c of rec.children.filter((x) => x.tag === "CHIL")) {
        const v = c.value.trim();
        if (!v)
            continue;
        if (!ctx.personByXref.has(v)) {
            ctx.warnings.push({
                code: "xref_dangling",
                line: c.line,
                params: { xref: v, from: "CHIL" },
            });
            continue;
        }
        childXrefs.push(v);
    }
    const marr = child(rec, "MARR");
    const enga = child(rec, "ENGA");
    const div = child(rec, "DIV");
    const anul = child(rec, "ANUL");
    // Our own export writes two synthetic EVEN types for facts 5.5.1 has no
    // tag for. Reading them back here is what makes export → import a true
    // round-trip rather than a lossy one.
    const evenTyped = (type) => rec.children.find((c) => c.tag === "EVEN" && childValue(c, "TYPE") === type);
    const livesWithMarker = evenTyped("lives_with");
    const relationEndMarker = evenTyped("relation_end");
    // ── the partner edge ──
    let partnerEdge = null;
    if (spouseXrefs.length >= 2) {
        // Canonical ordering for the symmetric kinds — the DB CHECK requires
        // person1 < person2, and it compares uuids, so we sort by the xref
        // here and the seeder re-sorts by uuid after insert. Sorting twice is
        // deliberate: it makes the in-memory dedupe stable and matches what
        // the DB will store.
        const [a, b] = [spouseXrefs[0], spouseXrefs[1]].sort();
        // lives_with is no longer produced on import — it is a partner edge
        // typed 'living_together' (0069 collapsed the DB's dual
        // representation). The marker is still recognized so an OLD export
        // file continues to import correctly.
        const partnerKind = "partner";
        const key = edgeKey(partnerKind, a, b);
        const { type, raw } = marriageTypeFor(marr);
        const existing = seenPartnerEdges.get(key);
        if (existing) {
            // Remarriage: `relations_tree_unique_edge` allows exactly one row
            // per (tree, p1, p2, kind), and a marry–divorce–remarry couple has
            // two FAM records. The first FAM owns the relation columns; this
            // one's facts survive as relation-attached events.
            ctx.warnings.push({
                code: "remarriage_collision",
                line: rec.line,
                params: { fam: famXref ?? "", p1: a, p2: b },
            });
            if (marr) {
                // `other` + spec MARR, not `church_wedding`: a second civil
                // marriage is not a church ceremony, and inventing that would be
                // a fabricated fact in someone's family history.
                events.push(relationEvent("other", key, marr, ctx, eventOrder, "MARR"));
            }
            if (div) {
                events.push(relationEvent("divorce", key, div, ctx, eventOrder, "DIV"));
                // 0037's doctrine, applied here rather than waiting for a
                // backfill: a relation with a linked divorce event IS ended. The
                // date is filled only if the first FAM did not already provide
                // one, which is the same "earliest divorce wins" rule 0037 uses.
                existing.isEnded = true;
                if (!existing.end) {
                    existing.end = readDate(div, ctx);
                    existing.endPlace = readPlace(div);
                }
            }
            partnerEdge = existing;
        }
        else {
            partnerEdge = {
                kind: partnerKind,
                p1: a,
                p2: b,
                famXref,
                relationshipType: marr ? type : enga ? "betrothed" : null,
                relationshipTypeRaw: raw,
                marriageFlag: !!marr,
                marriage: marr ? readDate(marr, ctx) : null,
                marriagePlace: marr ? readPlace(marr) : null,
                isEnded: false,
                end: null,
                endPlace: null,
                notes: collectNotes(rec, ctx, rec),
                order: edgeOrder.n++,
            };
            // An OLD export file's structural lives_with marker, on a couple
            // with no MARR/ENGA at all — restore the type it stood for. Guarded
            // on null so a real MARR/ENGA on the same FAM is never downgraded.
            if (livesWithMarker && partnerEdge.relationshipType === null) {
                partnerEdge.relationshipType = "living_together";
                partnerEdge.relationshipTypeRaw ??= "lives_with";
            }
            // ── endings ──
            //
            // DIV is written BOTH ways on purpose: the relation columns drive
            // the "divorced" badge, and a relation-attached divorce event is
            // what get_person_events (0045) surfaces in both partners'
            // timelines. HZB-imported trees have both; a GEDCOM tree with only
            // the columns would have a silently poorer timeline.
            if (div) {
                partnerEdge.isEnded = true;
                partnerEdge.end = readDate(div, ctx);
                partnerEdge.endPlace = readPlace(div);
                events.push(relationEvent("divorce", key, div, ctx, eventOrder, "DIV"));
            }
            else if (anul) {
                partnerEdge.isEnded = true;
                partnerEdge.end = readDate(anul, ctx);
                partnerEdge.endPlace = readPlace(anul);
                events.push(relationEvent("other", key, anul, ctx, eventOrder, "ANUL"));
            }
            // DIVF (divorce filed) and SEPA (separation) are NOT dissolutions —
            // a filing can be withdrawn and a separation is not a divorce. They
            // become events; `is_ended` stays untouched, matching the CLI's
            // doctrine that only explicit end markers end a relation.
            for (const tag of ["DIVF", "SEPA"]) {
                const node = child(rec, tag);
                if (!node)
                    continue;
                ctx.warnings.push({
                    code: "divorce_filing_not_ending",
                    line: node.line,
                    params: { tag, fam: famXref ?? "" },
                });
                events.push(relationEvent("other", key, node, ctx, eventOrder, tag));
            }
            if (enga && marr) {
                events.push(relationEvent("other", key, enga, ctx, eventOrder, "ENGA"));
            }
            // The export's last-resort ending marker: a relation that the app
            // ended with no ending event and a type GEDCOM cannot call a
            // divorce. Only honoured when no real ending tag was present, which
            // is exactly the condition under which it was written.
            if (!div && !anul && relationEndMarker) {
                partnerEdge.isEnded = true;
                partnerEdge.end = readDate(relationEndMarker, ctx);
                partnerEdge.endPlace = readPlace(relationEndMarker);
            }
            seenPartnerEdges.set(key, partnerEdge);
            edges.push(partnerEdge);
        }
    }
    else if (spouseXrefs.length === 1 && childXrefs.length === 0) {
        ctx.warnings.push({
            code: "single_spouse_family",
            line: rec.line,
            params: { fam: famXref ?? "" },
        });
    }
    // ── relation-attached events ──
    const partnerKey = partnerEdge ? edgeKey(partnerEdge.kind, partnerEdge.p1, partnerEdge.p2) : null;
    if (partnerKey && partnerEdge) {
        for (const c of rec.children) {
            const kind = FAMILY_EVENT_KINDS[c.tag];
            if (kind) {
                events.push(relationEvent(kind, partnerKey, c, ctx, eventOrder, c.tag));
                continue;
            }
            if (FAMILY_OTHER_EVENT_TAGS.has(c.tag)) {
                let eventKind = "other";
                let spec = c.tag;
                if (c.tag === "EVEN") {
                    const type = childValue(c, "TYPE");
                    spec = type || "EVEN";
                    // The two structural markers are already consumed above; the
                    // relationship-type marker restores a value 5.5.1 cannot name.
                    if (type === "lives_with" || type === "relation_end")
                        continue;
                    if (PARTNER_RELATIONSHIP_TYPES.has(type)) {
                        if (partnerEdge.relationshipType === null) {
                            partnerEdge.relationshipType = type;
                            partnerEdge.relationshipTypeRaw ??= type;
                        }
                        // This EVEN is where the serializer put the start date/place
                        // for a type with no native GEDCOM tag (writeFamilyFacts,
                        // serializer.ts) — restore them the same way MARR/ENGA do,
                        // or a living_together/partnership/etc. edge loses its date
                        // on every export → import cycle.
                        if (partnerEdge.marriage === null) {
                            partnerEdge.marriage = readDate(c, ctx);
                            partnerEdge.marriagePlace = readPlace(c);
                        }
                        continue;
                    }
                    if (EVENT_KINDS.has(type))
                        eventKind = type;
                }
                events.push(relationEvent(eventKind, partnerKey, c, ctx, eventOrder, spec));
                continue;
            }
            if (FAM_STRUCTURAL.has(c.tag) || c.tag === "MARB")
                continue;
            noteUnknown(ctx, c.tag);
        }
    }
    // ── children ──
    for (const kid of childXrefs) {
        for (const parent of spouseXrefs) {
            edges.push({
                kind: "parent_child",
                p1: kid, // schema: person1 is the CHILD
                p2: parent,
                famXref,
                relationshipType: null,
                relationshipTypeRaw: null,
                marriageFlag: false,
                marriage: null,
                marriagePlace: null,
                isEnded: false,
                end: null,
                endPlace: null,
                notes: "",
                order: edgeOrder.n++,
            });
        }
    }
    return { edges, events };
}
function relationEvent(kind, edge, node, ctx, eventOrder, specification) {
    return {
        kind,
        personXref: null,
        edge,
        date: readDate(node, ctx),
        dateEnd: null,
        place: readPlace(node),
        specification: clip(specification, 200),
        info: clip(node.value.trim(), 2000),
        profession: "",
        residence: "",
        ageAtEvent: null,
        order: eventOrder.n++,
    };
}
// ─── Entry point ──────────────────────────────────────────────────────
export function buildDomain(buffer) {
    const decoded = decodeGedcom(buffer);
    const tokenized = tokenize(decoded.text);
    const ctx = {
        warnings: [...decoded.warnings, ...tokenized.warnings],
        unknownTags: {},
        fragments: [],
        notes: new Map(),
        sourceByXref: new Map(),
        personByXref: new Map(),
        pendingAsso: [],
    };
    // ── pass 1: index every level-0 record ──
    const indiRecords = [];
    const famRecords = [];
    const seenXrefs = new Set();
    let header = null;
    for (const rec of tokenized.records) {
        if (rec.xref) {
            if (seenXrefs.has(rec.xref)) {
                ctx.warnings.push({
                    code: "xref_duplicate",
                    line: rec.line,
                    params: { xref: rec.xref, tag: rec.tag },
                });
                // First definition wins — a later one would silently rewrite a
                // person other records already point at.
                continue;
            }
            seenXrefs.add(rec.xref);
        }
        switch (rec.tag) {
            case "HEAD":
                header = rec;
                break;
            case "INDI":
                indiRecords.push(rec);
                break;
            case "FAM":
                famRecords.push(rec);
                break;
            case "NOTE":
                if (rec.xref)
                    ctx.notes.set(rec.xref, rec.value);
                break;
            case "SOUR":
                if (rec.xref) {
                    ctx.sourceByXref.set(rec.xref, {
                        xref: rec.xref,
                        title: clip(childValue(rec, "TITL") || rec.value.trim(), 500),
                        citation: clip([childValue(rec, "AUTH"), childValue(rec, "PUBL"), childValue(rec, "REPO")]
                            .filter(Boolean)
                            .join(" — "), 2000),
                        order: ctx.sourceByXref.size + 1,
                    });
                }
                break;
            default:
                if (rec.tag !== "TRLR")
                    noteUnknown(ctx, rec.tag);
                break;
        }
    }
    // Persons are built before any FAM is touched — that is the whole
    // reason for two passes. A FAM 40,000 lines earlier than the INDI it
    // names resolves without backtracking because `personByXref` is already
    // complete by the time readFam runs.
    const persons = [];
    const events = [];
    const eventOrder = { n: 1 };
    for (let i = 0; i < indiRecords.length; i++) {
        const person = readIndi(indiRecords[i], i + 1, ctx, events, eventOrder);
        persons.push(person);
        ctx.personByXref.set(person.xref, person);
        archiveFragment(ctx, "INDI", indiRecords[i], person.xref);
    }
    // ── pass 2: families ──
    const edges = [];
    const edgeOrder = { n: 1 };
    const seenPartnerEdges = new Map();
    const parentsByChild = new Map();
    for (const rec of famRecords) {
        const result = readFam(rec, ctx, edgeOrder, eventOrder, seenPartnerEdges);
        edges.push(...result.edges);
        events.push(...result.events);
        archiveFragment(ctx, "FAM", rec, rec.xref);
    }
    // ── associations, now that every INDI is indexed ──
    for (const asso of ctx.pendingAsso) {
        if (!ctx.personByXref.has(asso.to)) {
            ctx.warnings.push({
                code: "xref_dangling",
                line: asso.line,
                params: { xref: asso.to, from: "ASSO" },
            });
            continue;
        }
        edges.push({
            kind: "other",
            // Direction is meaningful and preserved: person1 is the record the
            // ASSO was written on. `other` is exempt from the canonical p1<p2
            // CHECK precisely so this survives.
            p1: asso.from,
            p2: asso.to,
            famXref: null,
            relationshipType: null,
            relationshipTypeRaw: asso.rela || null,
            marriageFlag: false,
            marriage: null,
            marriagePlace: null,
            isEnded: false,
            end: null,
            endPlace: null,
            notes: "",
            order: edgeOrder.n++,
        });
    }
    // ── edge dedupe ──
    //
    // `kind='other'` is exempt from the canonical p1<p2 CHECK (0001:164-168),
    // so an ASSO recorded from both sides legally produces two rows the
    // unique index would not catch. Collapse them here, keeping the first.
    const dedupedEdges = [];
    const seenEdgeKeys = new Set();
    for (const e of edges) {
        const key = edgeKey(e.kind, e.p1, e.p2);
        const mirrored = edgeKey(e.kind, e.p2, e.p1);
        if (seenEdgeKeys.has(key))
            continue;
        if (e.kind === "other" && seenEdgeKeys.has(mirrored)) {
            ctx.warnings.push({ code: "asso_duplicate", params: { p1: e.p1, p2: e.p2 } });
            continue;
        }
        seenEdgeKeys.add(key);
        dedupedEdges.push(e);
        if (e.kind === "parent_child") {
            let set = parentsByChild.get(e.p1);
            if (!set) {
                set = new Set();
                parentsByChild.set(e.p1, set);
            }
            set.add(e.p2);
        }
    }
    // ── structural quality warnings ──
    for (const [kid, parents] of parentsByChild) {
        if (parents.size > 2) {
            // Real property of unmerged research data — preserved, never
            // trimmed, but worth telling the user about.
            ctx.warnings.push({
                code: "extra_parents",
                params: { xref: kid, count: parents.size },
            });
        }
    }
    detectCycles(parentsByChild, ctx);
    const sources = Array.from(ctx.sourceByXref.values());
    const version = header ? childValue(child(header, "GEDC") ?? header, "VERS") || null : null;
    if (version && !/^5\.5(\.1)?$/.test(version.trim())) {
        // 7.0 and vendor dialects still parse — the lenient grammar accepts
        // most of them — but the user should know we read it as 5.5.1 and
        // archived whatever did not fit.
        ctx.warnings.push({ code: "version_not_551", params: { version: version.slice(0, 20) } });
    }
    return {
        header: {
            charsetDeclared: decoded.declared,
            charsetDetected: decoded.detected,
            version,
            producer: header ? childValue(header, "SOUR") || null : null,
        },
        persons,
        edges: dedupedEdges,
        events,
        sources,
        fragments: ctx.fragments,
        warnings: ctx.warnings,
        unknownTags: ctx.unknownTags,
    };
}
/**
 * Archive the parts of a record we did not map. Only unmapped children are
 * kept — the byte-perfect whole file already lives in the storage bucket,
 * so duplicating mapped data here would just be dead weight.
 */
function archiveFragment(ctx, recordType, rec, xref) {
    const mapped = recordType === "INDI"
        ? (tag) => INDI_STRUCTURAL.has(tag) ||
            tag === "ASSO" ||
            VITAL_TAGS.has(tag) ||
            tag in PERSON_EVENT_KINDS ||
            PERSON_OTHER_EVENT_TAGS.has(tag) ||
            tag === "EVEN"
        : (tag) => FAM_STRUCTURAL.has(tag) ||
            tag in FAMILY_EVENT_KINDS ||
            FAMILY_OTHER_EVENT_TAGS.has(tag) ||
            tag === "MARB";
    const leftovers = rec.children.filter((c) => !mapped(c.tag));
    if (leftovers.length === 0)
        return;
    ctx.fragments.push({
        recordType,
        xref,
        raw: leftovers.map((c) => nodeToText(c, 1)).join("\n"),
    });
}
/**
 * Depth-first cycle detection over parent_child edges.
 *
 * `would_create_parent_child_cycle` (0014) is an app-action check with no
 * trigger behind it, so a cyclic source file imports cleanly. Policy is
 * import + warn with the chain — the same "preserve what the source says"
 * call we make for >2 parents — rather than dropping an edge and changing
 * someone's research.
 */
function detectCycles(parentsByChild, ctx) {
    const WHITE = 0;
    const GREY = 1;
    const BLACK = 2;
    const color = new Map();
    const reported = new Set();
    for (const start of parentsByChild.keys()) {
        if ((color.get(start) ?? WHITE) !== WHITE)
            continue;
        // Explicit stack — a 13k-person chain would blow the call stack.
        const stack = [];
        const path = [];
        const push = (node) => {
            color.set(node, GREY);
            path.push(node);
            stack.push({ node, iter: (parentsByChild.get(node) ?? new Set()).values() });
        };
        push(start);
        while (stack.length) {
            const top = stack[stack.length - 1];
            const next = top.iter.next();
            if (next.done) {
                color.set(top.node, BLACK);
                path.pop();
                stack.pop();
                continue;
            }
            const parent = next.value;
            const c = color.get(parent) ?? WHITE;
            if (c === GREY) {
                const at = path.indexOf(parent);
                const chain = path.slice(at >= 0 ? at : 0).concat(parent);
                const signature = [...chain].sort().join(">");
                if (!reported.has(signature)) {
                    reported.add(signature);
                    ctx.warnings.push({
                        code: "parent_child_cycle",
                        params: { chain: chain.join(" → ").slice(0, 200), length: chain.length - 1 },
                    });
                }
                continue;
            }
            if (c === WHITE)
                push(parent);
        }
    }
}
