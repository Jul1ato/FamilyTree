// Domain → deterministic GEDCOM 5.5.1 text.
//
// Two properties this module owes the rest of the system:
//
//   DETERMINISM. The same tree exports byte-identical every time. Xrefs
//   come from content order, families from sorted member xrefs, nothing
//   from a hash-map iteration or a timestamp. That is what makes
//   "download twice and diff" a usable verification step.
//
//   HONESTY. Anything that cannot be expressed is either archived and
//   re-emitted, or reported to the caller so the export page can say so
//   out loud. Nothing is quietly dropped.
import { emitGedcomDate } from "./dates.js";
import { buildFamilies } from "./fam-builder.js";
import { edgeKey } from "./types.js";
/** 5.5.1's limit. Values longer than this are split with CONC. */
const MAX_LINE_BYTES = 255;
/** Event kinds with a native INDI tag, and the tag to emit. */
const PERSON_EVENT_TAG = {
    baptism: "BAPM",
    burial: "BURI",
    cremation: "CREM",
    profession: "OCCU",
    residence: "RESI",
    origin: "NATI",
};
/**
 * Tags we are willing to emit straight from `specification`. A person
 * event that came in as `1 EMIG` is stored as `other` + spec `EMIG` and
 * must go back out as `1 EMIG`, or the round trip loses the tag.
 */
const EMITTABLE_TAGS = new Set([
    "BAPM",
    "CHR",
    "CHRA",
    "BURI",
    "CREM",
    "OCCU",
    "RESI",
    "NATI",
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
    "MARB",
    "MARL",
    "MARC",
    "MARS",
    "DIVF",
    "SEPA",
    "ANUL",
    "ENGA",
]);
// ─── Line emission ────────────────────────────────────────────────────
const utf8 = new TextEncoder();
function byteLength(s) {
    return utf8.encode(s).length;
}
/**
 * Escape a literal `@`. Pointers (`@I1@`) are written through a different
 * path and never reach this function.
 */
function escapeValue(v) {
    return v.includes("@") ? v.replace(/@/g, "@@") : v;
}
class Writer {
    lines = [];
    /** A structural line: no value, or a pointer value that must not be escaped. */
    raw(level, tag, value) {
        this.lines.push(value ? `${level} ${tag} ${value}` : `${level} ${tag}`);
    }
    record(level, xref, tag) {
        this.lines.push(`${level} ${xref} ${tag}`);
    }
    /**
     * A line with free text. Newlines become CONT, over-long runs become
     * CONC — and CONC joins with NO separator, so the split point must fall
     * between whole code points or a name comes back mangled.
     */
    text(level, tag, value) {
        const escaped = escapeValue(value);
        const paragraphs = escaped.split("\n");
        paragraphs.forEach((para, pIdx) => {
            const lineTag = pIdx === 0 ? tag : "CONT";
            const lineLevel = pIdx === 0 ? level : level + 1;
            const prefix = `${lineLevel} ${lineTag} `;
            const budget = MAX_LINE_BYTES - byteLength(prefix);
            const chunks = splitByBytes(para, budget);
            if (chunks.length === 0) {
                this.lines.push(`${lineLevel} ${lineTag}`);
                return;
            }
            this.lines.push(`${prefix}${chunks[0]}`);
            for (let i = 1; i < chunks.length; i++) {
                this.lines.push(`${lineLevel + 1} CONC ${chunks[i]}`);
            }
        });
    }
    /** Append pre-rendered text (archived fragments) verbatim. */
    verbatim(block) {
        for (const l of block.split("\n")) {
            if (l.trim())
                this.lines.push(l);
        }
    }
    toString() {
        // CRLF is what 5.5.1 specifies and what the strictest readers expect.
        return this.lines.join("\r\n") + "\r\n";
    }
}
/** Split a string into runs of at most `budget` UTF-8 bytes, never mid-code-point. */
function splitByBytes(s, budget) {
    if (s === "")
        return [];
    const safeBudget = Math.max(budget, 16);
    if (byteLength(s) <= safeBudget)
        return [s];
    const out = [];
    let current = "";
    let currentBytes = 0;
    // Iterating the string yields whole code points, so a surrogate pair is
    // never severed — which is exactly the bug that turns an emoji or a rare
    // CJK name into two replacement characters.
    for (const ch of s) {
        const chBytes = byteLength(ch);
        if (currentBytes + chBytes > safeBudget) {
            out.push(current);
            current = ch;
            currentBytes = chBytes;
        }
        else {
            current += ch;
            currentBytes += chBytes;
        }
    }
    if (current)
        out.push(current);
    return out;
}
// ─── Dates and places ─────────────────────────────────────────────────
function writeDateAndPlace(w, level, date, place) {
    const emitted = date ? emitGedcomDate(date.raw, date.decoded) : null;
    if (emitted)
        w.text(level, "DATE", emitted);
    if (place)
        w.text(level, "PLAC", place);
}
// ─── Entry point ──────────────────────────────────────────────────────
export function serializeGedcom(domain, options = {}) {
    const w = new Writer();
    const warnings = [];
    // Persons keep their incoming order, which the reader guarantees is
    // `source_id asc nulls last, id` — content-derived, not row-derived.
    const persons = [...domain.persons].sort((a, b) => a.order - b.order);
    const xrefFor = new Map();
    persons.forEach((p, i) => xrefFor.set(p.xref, `@I${i + 1}@`));
    const sources = [...domain.sources].sort((a, b) => a.order - b.order);
    const sourceXrefFor = new Map();
    sources.forEach((s, i) => sourceXrefFor.set(s.xref, `@S${i + 1}@`));
    const built = buildFamilies(persons, domain.edges);
    warnings.push(...built.warnings);
    const eventsByPerson = new Map();
    const eventsByEdge = new Map();
    for (const e of domain.events) {
        if (e.personXref) {
            const list = eventsByPerson.get(e.personXref) ?? [];
            list.push(e);
            eventsByPerson.set(e.personXref, list);
        }
        else if (e.edge) {
            const list = eventsByEdge.get(e.edge) ?? [];
            list.push(e);
            eventsByEdge.set(e.edge, list);
        }
    }
    for (const list of eventsByPerson.values())
        list.sort((a, b) => a.order - b.order);
    for (const list of eventsByEdge.values())
        list.sort((a, b) => a.order - b.order);
    // `kind='other'` edges are ASSO links. They must be written inside the
    // INDI record that owns them (5.5.1 has no standalone association
    // record), and direction is meaningful — person1 is the record the link
    // was recorded on — so they are grouped by p1, not canonicalized.
    const assoByPerson = new Map();
    for (const e of domain.edges) {
        if (e.kind !== "other")
            continue;
        const list = assoByPerson.get(e.p1) ?? [];
        list.push(e);
        assoByPerson.set(e.p1, list);
    }
    for (const list of assoByPerson.values())
        list.sort((a, b) => a.order - b.order);
    const fragmentsFor = new Map();
    for (const f of options.fragments ?? domain.fragments) {
        if (!f.xref)
            continue;
        const list = fragmentsFor.get(`${f.recordType}|${f.xref}`) ?? [];
        list.push(f.raw);
        fragmentsFor.set(`${f.recordType}|${f.xref}`, list);
    }
    // ── header ──
    w.raw(0, "HEAD");
    w.raw(1, "SOUR", "FAMILYTREE_APP");
    w.text(2, "NAME", "Family Tree");
    w.raw(1, "DEST", "ANY");
    if (options.exportDate)
        w.raw(1, "DATE", options.exportDate);
    w.raw(1, "SUBM", "@U1@");
    if (options.fileName)
        w.text(1, "FILE", options.fileName);
    w.raw(1, "GEDC");
    w.raw(2, "VERS", "5.5.1");
    w.raw(2, "FORM", "LINEAGE-LINKED");
    w.raw(1, "CHAR", "UTF-8");
    w.record(0, "@U1@", "SUBM");
    w.text(1, "NAME", options.submitterName || "Family Tree");
    // ── persons ──
    let eventCount = 0;
    for (const p of persons) {
        const xref = xrefFor.get(p.xref);
        w.record(0, xref, "INDI");
        // NAME: the slashed form plus the parts, so readers that use either
        // one agree. Slashes inside a name part would break the delimiter, so
        // they are stripped from the composed value only — the parts keep
        // whatever the database holds.
        const surnameForSlash = p.surname.replace(/\//g, " ").trim();
        const givenForSlash = [p.firstName, p.middleName].filter(Boolean).join(" ").replace(/\//g, " ");
        w.text(1, "NAME", `${givenForSlash} /${surnameForSlash}/`.trim());
        if (givenForSlash.trim())
            w.text(2, "GIVN", givenForSlash.trim());
        if (surnameForSlash)
            w.text(2, "SURN", surnameForSlash);
        if (p.nickname)
            w.text(2, "NICK", p.nickname);
        w.raw(1, "SEX", p.gender === "M" ? "M" : p.gender === "V" ? "F" : "U");
        if (p.birth || p.birthPlace) {
            w.raw(1, "BIRT");
            writeDateAndPlace(w, 2, p.birth, p.birthPlace);
        }
        if (p.death || p.deathPlace) {
            w.raw(1, "DEAT");
            writeDateAndPlace(w, 2, p.death, p.deathPlace);
        }
        else if (p.alive === false) {
            // The spec's way of asserting death with no detail. Without this a
            // deceased person with no death date exports as though still living.
            w.raw(1, "DEAT", "Y");
        }
        for (const e of eventsByPerson.get(p.xref) ?? []) {
            eventCount++;
            writePersonEvent(w, e);
        }
        for (const famXref of built.famc.get(p.xref) ?? [])
            w.raw(1, "FAMC", famXref);
        for (const famXref of built.fams.get(p.xref) ?? [])
            w.raw(1, "FAMS", famXref);
        for (const asso of assoByPerson.get(p.xref) ?? []) {
            const target = xrefFor.get(asso.p2);
            if (!target)
                continue;
            w.raw(1, "ASSO", target);
            w.text(2, "RELA", asso.relationshipTypeRaw || "other");
        }
        for (const ref of p.sourceRefs) {
            const target = ref.xref ? sourceXrefFor.get(ref.xref) : undefined;
            if (target) {
                w.raw(1, "SOUR", target);
                if (ref.note)
                    w.text(2, "PAGE", ref.note);
            }
            else if (ref.note) {
                w.text(1, "SOUR", ref.note);
            }
        }
        if (p.notes)
            w.text(1, "NOTE", p.notes);
        for (const frag of fragmentsFor.get(`INDI|${p.xref}`) ?? [])
            w.verbatim(frag);
    }
    // ── families ──
    for (const fam of built.families) {
        w.record(0, fam.xref, "FAM");
        if (fam.husb)
            w.raw(1, "HUSB", xrefFor.get(fam.husb));
        if (fam.wife)
            w.raw(1, "WIFE", xrefFor.get(fam.wife));
        for (const c of fam.children)
            w.raw(1, "CHIL", xrefFor.get(c));
        const edge = fam.edge;
        if (edge) {
            eventCount += writeFamilyFacts(w, edge, eventsByEdge.get(edgeKey(edge.kind, edge.p1, edge.p2)) ?? []);
            if (edge.notes)
                w.text(1, "NOTE", edge.notes);
            if (edge.famXref) {
                for (const frag of fragmentsFor.get(`FAM|${edge.famXref}`) ?? [])
                    w.verbatim(frag);
            }
        }
    }
    // ── sources ──
    for (const s of sources) {
        w.record(0, sourceXrefFor.get(s.xref), "SOUR");
        if (s.title)
            w.text(1, "TITL", s.title);
        if (s.citation)
            w.text(1, "PUBL", s.citation);
    }
    w.raw(0, "TRLR");
    return {
        text: w.toString(),
        warnings,
        counts: {
            persons: persons.length,
            families: built.families.length,
            sources: sources.length,
            events: eventCount,
        },
    };
}
// ─── Person events ────────────────────────────────────────────────────
function writePersonEvent(w, e) {
    // `alias` came from a 2nd NAME line and goes back as one — the only
    // faithful representation, and it round-trips exactly.
    if (e.kind === "alias" && e.specification === "NAME") {
        w.text(1, "NAME", e.info);
        return;
    }
    const spec = e.specification.trim().toUpperCase();
    let tag = PERSON_EVENT_TAG[e.kind];
    // Prefer the original tag when we kept one and it is legal to emit —
    // a CHR that came in as CHR should not silently become BAPM.
    if (EMITTABLE_TAGS.has(spec))
        tag = spec;
    if (tag) {
        const value = e.kind === "profession" ? e.profession : e.kind === "residence" ? e.residence : e.info;
        if (value)
            w.text(1, tag, value);
        else
            w.raw(1, tag);
        writeDateAndPlace(w, 2, e.date, e.place);
        if (e.ageAtEvent !== null)
            w.raw(2, "AGE", String(e.ageAtEvent));
        return;
    }
    // No native tag: EVEN + TYPE is the spec's own escape hatch, and putting
    // our enum value in TYPE is what lets the importer map it straight back.
    w.raw(1, "EVEN", undefined);
    w.text(2, "TYPE", e.specification || e.kind);
    if (e.info)
        w.text(2, "NOTE", e.info);
    writeDateAndPlace(w, 2, e.date, e.place);
    if (e.ageAtEvent !== null)
        w.raw(2, "AGE", String(e.ageAtEvent));
}
// ─── Family facts, including the ending-dedupe rule ────────────────────
/**
 * Emit a family's marriage and ending facts.
 *
 * The ending rule exists because our schema records an ending in two
 * places that are not always both populated: relation columns
 * (`is_ended` / `end_date_raw`, which is all the in-app "mark as divorced"
 * action writes) and a relation-attached `divorce` life_event (which is
 * what an HZB import produces, and what the timeline reads). Emitting from
 * both would double every divorce; emitting from one would lose the other.
 *
 * So: events are primary, relation columns are the fallback, and the
 * fallback only fires when no ending event produced anything.
 */
function writeFamilyFacts(w, edge, events) {
    let count = 0;
    // ── marriage ──
    const type = edge.relationshipType;
    if (edge.marriageFlag || type === "married" || type === "church_married") {
        w.raw(1, "MARR");
        if (type === "church_married")
            w.text(2, "TYPE", "Religious");
        else if (edge.relationshipTypeRaw)
            w.text(2, "TYPE", edge.relationshipTypeRaw);
        writeDateAndPlace(w, 2, edge.marriage, edge.marriagePlace);
    }
    else if (type === "betrothed") {
        w.raw(1, "ENGA");
        writeDateAndPlace(w, 2, edge.marriage, edge.marriagePlace);
    }
    else if (type) {
        // partnership / living_together / lat / extramarital / other — no
        // 5.5.1 tag exists, so the value travels in EVEN.TYPE and the importer
        // restores it verbatim.
        w.raw(1, "EVEN");
        w.text(2, "TYPE", type);
        writeDateAndPlace(w, 2, edge.marriage, edge.marriagePlace);
    }
    else if (edge.marriage || edge.marriagePlace) {
        // A date with no type at all still belongs in the file.
        w.raw(1, "MARR");
        writeDateAndPlace(w, 2, edge.marriage, edge.marriagePlace);
    }
    // kind='lives_with' rows are converted to kind='partner' with
    // relationship_type='living_together' by migration 0069; every current
    // DB row already has the type, so the `else if (type)` branch above
    // already wrote `EVEN TYPE living_together` with date/place and no
    // second marker is needed. This only covers an un-migrated install
    // whose lives_with row somehow has no type at all — write the type
    // directly rather than the old structural "lives_with" marker, so a
    // fresh export never reintroduces the retired vocabulary.
    if (edge.kind === "lives_with" && !type) {
        w.raw(1, "EVEN");
        w.text(2, "TYPE", "living_together");
        writeDateAndPlace(w, 2, edge.marriage, edge.marriagePlace);
    }
    // ── endings, step 1 + 2: from events ──
    let endingEmitted = false;
    for (const e of events) {
        if (e.kind === "divorce") {
            w.raw(1, "DIV");
            writeDateAndPlace(w, 2, e.date, e.place);
            endingEmitted = true;
            count++;
        }
        else if (e.kind === "other" && e.specification.toUpperCase() === "ANUL") {
            w.raw(1, "ANUL");
            writeDateAndPlace(w, 2, e.date, e.place);
            endingEmitted = true;
            count++;
        }
    }
    // ── endings, step 3: relation columns, only if nothing above fired ──
    if (!endingEmitted && edge.isEnded) {
        const marriageLike = type === "married" || type === "church_married" || edge.marriageFlag;
        if (marriageLike) {
            w.raw(1, "DIV");
            writeDateAndPlace(w, 2, edge.end, edge.endPlace);
        }
        else {
            // Ending a partnership is not a divorce; saying so would put a
            // marriage into the file that never happened.
            w.raw(1, "EVEN");
            w.text(2, "TYPE", "relation_end");
            writeDateAndPlace(w, 2, edge.end, edge.endPlace);
        }
    }
    // ── remaining relation events ──
    for (const e of events) {
        if (e.kind === "divorce")
            continue;
        if (e.kind === "other" && e.specification.toUpperCase() === "ANUL")
            continue;
        count++;
        const spec = e.specification.trim().toUpperCase();
        if (e.kind === "marriage_banns" || spec === "MARB") {
            w.raw(1, "MARB");
            writeDateAndPlace(w, 2, e.date, e.place);
            continue;
        }
        // Deliberately NOT a second `1 MARR`: the FAM's marriage lives on the
        // edge, and a reader takes the first MARR it finds. A repeat here
        // would either be ignored (losing the event) or, on our own re-import,
        // promoted onto an edge that had no marriage — quietly turning a
        // ceremony record into the marriage itself.
        if (EMITTABLE_TAGS.has(spec)) {
            w.raw(1, spec);
            writeDateAndPlace(w, 2, e.date, e.place);
            if (e.info)
                w.text(2, "NOTE", e.info);
            continue;
        }
        w.raw(1, "EVEN");
        w.text(2, "TYPE", e.specification || e.kind);
        if (e.info)
            w.text(2, "NOTE", e.info);
        writeDateAndPlace(w, 2, e.date, e.place);
    }
    return count;
}
