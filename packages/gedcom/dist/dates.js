// The GEDCOM date grammar.
//
//   DATE_VALUE   := DATE | DATE_PERIOD | DATE_RANGE | DATE_APPROX
//                 | INT DATE (PHRASE) | (PHRASE)
//   DATE_PERIOD  := FROM DATE [TO DATE] | TO DATE
//   DATE_RANGE   := BEF DATE | AFT DATE | BET DATE AND DATE
//   DATE_APPROX  := ABT DATE | CAL DATE | EST DATE
//   DATE         := [CALENDAR_ESCAPE] [DAY] [MONTH] YEAR
//   YEAR         := NUMBER | NUMBER/DD          -- dual year, 1749/50
//
// Contract, and it is the whole point of this module: `raw` is returned
// byte-for-byte as it appeared, always. `decoded` is a best-effort ISO
// anchor for sorting and display, and null is a perfectly good answer. We
// never rewrite a date we did not fully understand, because a family
// historian's "BET 1712 AND 1715" is information and "1712" is a lie.
const MONTHS = {
    JAN: 1,
    FEB: 2,
    MAR: 3,
    APR: 4,
    MAY: 5,
    JUN: 6,
    JUL: 7,
    AUG: 8,
    SEP: 9,
    OCT: 10,
    NOV: 11,
    DEC: 12,
};
const MONTH_NAMES = [
    "JAN",
    "FEB",
    "MAR",
    "APR",
    "MAY",
    "JUN",
    "JUL",
    "AUG",
    "SEP",
    "OCT",
    "NOV",
    "DEC",
];
const MIN_YEAR = 1;
const MAX_YEAR = 2100;
/** Decode a single `[DD] [MON] YYYY` token run. Returns null if unsure. */
function decodeSimpleDate(input) {
    const tokens = input.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0)
        return null;
    let day = null;
    let month = null;
    let year = null;
    for (const tokenRaw of tokens) {
        const token = tokenRaw.toUpperCase().replace(/[.,]$/, "");
        if (!token)
            continue;
        const m = MONTHS[token];
        if (m !== undefined) {
            if (month !== null)
                return null; // two months — not a date we know
            month = m;
            continue;
        }
        // Dual year: 1749/50 — the Julian/Gregorian new-year overlap. The
        // first number is the one every other system stores.
        const dual = /^(\d{3,4})\/(\d{1,4})$/.exec(token);
        if (dual) {
            if (year !== null)
                return null;
            year = Number(dual[1]);
            continue;
        }
        if (/^\d{1,4}$/.test(token)) {
            const n = Number(token);
            // A 1–2 digit number before the month is the day; a 3–4 digit
            // number, or one after the month with no day yet, is the year.
            if (token.length <= 2 && day === null && year === null) {
                day = n;
            }
            else if (year === null) {
                year = n;
            }
            else if (day === null && token.length <= 2) {
                day = n;
            }
            else {
                return null;
            }
            continue;
        }
        // Anything else (BCE markers, foreign month names, free text) means
        // this is not a Gregorian date we can safely reduce.
        return null;
    }
    if (year === null || year < MIN_YEAR || year > MAX_YEAR)
        return null;
    const y = String(year).padStart(4, "0");
    if (month === null)
        return day === null ? y : null;
    const mm = String(month).padStart(2, "0");
    if (day === null)
        return `${y}-${mm}`;
    if (day < 1 || day > 31)
        return null;
    return `${y}-${mm}-${String(day).padStart(2, "0")}`;
}
/**
 * Parse a DATE line value.
 *
 * `warnings` is appended to rather than returned so a caller can attribute
 * every warning to the line it came from.
 */
export function parseGedcomDate(raw, warnings, line) {
    const original = raw;
    let s = raw.trim();
    if (!s)
        return { raw: original, decoded: null, qualifier: null };
    let qualifier = null;
    // INT <date> (<phrase>) — an interpreted date. The date part is
    // authoritative, the phrase is the researcher's note.
    const int = /^INT\s+(.*?)\s*(\([^)]*\))?\s*$/i.exec(s);
    if (int && /^INT\b/i.test(s)) {
        qualifier = "int";
        s = int[1].trim();
    }
    // A bare phrase — "(about the time of the flood)". Legal, and carries no
    // machine-readable date at all.
    if (/^\(.*\)$/.test(s)) {
        warnings?.push({
            code: "date_phrase_only",
            line,
            params: { snippet: s.slice(0, 40) },
        });
        return { raw: original, decoded: null, qualifier: "phrase" };
    }
    // Calendar escapes: @#DJULIAN@, @#DHEBREW@, @#DFRENCH R@, @#DROMAN@.
    // Converting a Julian or Hebrew date to a Gregorian ISO string requires
    // a calendar library and a decision about which conversion rule applies
    // in which century — both out of scope. We keep the raw and decline to
    // decode, which is the honest answer.
    const escape = /@#D([^@]*)@/i.exec(s);
    if (escape) {
        const cal = escape[1].trim().toUpperCase();
        s = s.replace(/@#D[^@]*@/i, " ").trim();
        if (cal !== "GREGORIAN") {
            warnings?.push({ code: "date_calendar_escape", line, params: { calendar: cal } });
            return { raw: original, decoded: null, qualifier };
        }
    }
    let decodedEnd = null;
    const between = /^BET\s+(.+?)\s+AND\s+(.+)$/i.exec(s);
    if (between) {
        const from = decodeSimpleDate(between[1]);
        decodedEnd = decodeSimpleDate(between[2]);
        if (from === null) {
            warnings?.push({ code: "date_unparsed", line, params: { snippet: s.slice(0, 40) } });
        }
        return { raw: original, decoded: from, qualifier: "bet", decodedEnd };
    }
    const period = /^FROM\s+(.+?)(?:\s+TO\s+(.+))?$/i.exec(s);
    if (period) {
        const from = decodeSimpleDate(period[1]);
        decodedEnd = period[2] ? decodeSimpleDate(period[2]) : null;
        if (from === null) {
            warnings?.push({ code: "date_unparsed", line, params: { snippet: s.slice(0, 40) } });
        }
        return { raw: original, decoded: from, qualifier: "from", decodedEnd };
    }
    const prefixed = /^(ABT|CAL|EST|BEF|AFT|TO)\s+(.+)$/i.exec(s);
    if (prefixed) {
        qualifier = prefixed[1].toLowerCase();
        s = prefixed[2];
    }
    const decoded = decodeSimpleDate(s);
    if (decoded === null) {
        warnings?.push({ code: "date_unparsed", line, params: { snippet: s.slice(0, 40) } });
    }
    return { raw: original, decoded, qualifier };
}
// ─── Emission (export side) ───────────────────────────────────────────
/**
 * Turn a stored date back into GEDCOM syntax.
 *
 * Priority order, and each step is a deliberate fidelity choice:
 *   1. `raw` that is already valid GEDCOM → emitted verbatim. A file that
 *      came in through our importer leaves byte-identical.
 *   2. ISO / DD-MM-YYYY → the canonical `D MON YYYY` forms.
 *   3. A Haza packed integer → decoded, with ABT when the source flagged
 *      the date approximate. That precision bit exists nowhere else in the
 *      system: the SQL decoder discards it, so this is the one place the
 *      app ever surfaces "this date was a guess".
 *   4. Anything else → a date phrase `(…)`, which is legal 5.5.1 and
 *      lossless. Never dropped, never guessed at.
 */
export function emitGedcomDate(raw, decoded) {
    const r = (raw ?? "").trim();
    if (r && isValidGedcomDateSyntax(r))
        return r;
    const fromHaza = r ? hazaToGedcom(r) : null;
    if (fromHaza)
        return fromHaza;
    const iso = isoToGedcom(r) ?? isoToGedcom((decoded ?? "").trim());
    if (iso)
        return iso;
    const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(r);
    if (dmy) {
        const month = MONTH_NAMES[Number(dmy[2]) - 1];
        if (month)
            return `${Number(dmy[1])} ${month} ${dmy[3]}`;
    }
    if (r)
        return `(${r.replace(/[()]/g, "")})`;
    return null;
}
function isoToGedcom(v) {
    const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (full) {
        const month = MONTH_NAMES[Number(full[2]) - 1];
        if (month)
            return `${Number(full[3])} ${month} ${Number(full[1])}`;
    }
    const ym = /^(\d{4})-(\d{2})$/.exec(v);
    if (ym) {
        const month = MONTH_NAMES[Number(ym[2]) - 1];
        if (month)
            return `${month} ${Number(ym[1])}`;
    }
    const y = /^(\d{4})$/.exec(v);
    if (y)
        return String(Number(y[1]));
    return null;
}
/**
 * Haza-Data packed 32-bit date (see packages/hzb-parser/src/dates.ts):
 *   bits 14..31 year, 10..13 month, 5..9 day, 0..4 precision.
 * `flag & 16` marks the date approximate.
 */
function hazaToGedcom(v) {
    if (!/^\d+$/.test(v))
        return null;
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n <= 0)
        return null;
    // A bare 4-digit year is a year, not a packed value — `1890 >> 14` is 0.
    if (v.length <= 4)
        return null;
    const year = n >>> 14;
    const month = (n >>> 10) & 0xf;
    const day = (n >>> 5) & 0x1f;
    const approximate = (n & 16) !== 0; // precision bits are 0..4, so `& 16` is the flag
    if (year < MIN_YEAR || year > MAX_YEAR)
        return null;
    let out;
    if (month >= 1 && month <= 12) {
        const mon = MONTH_NAMES[month - 1];
        out = day >= 1 && day <= 31 ? `${day} ${mon} ${year}` : `${mon} ${year}`;
    }
    else {
        out = String(year);
    }
    return approximate ? `ABT ${out}` : out;
}
/**
 * Conservative syntax check for pass-through. Deliberately strict: a value
 * that only *might* be legal is better emitted as a phrase than as a date
 * another program will reject or, worse, misread.
 */
export function isValidGedcomDateSyntax(v) {
    const s = v.trim();
    if (!s || s.length > 200)
        return false;
    if (/^\(.*\)$/.test(s))
        return true;
    const simple = String.raw `(?:\d{1,2}\s+)?(?:${MONTH_NAMES.join("|")})?\s*\d{1,4}(?:\/\d{1,4})?`;
    const dateWithCal = String.raw `(?:@#D[A-Z ]+@\s*)?${simple}`;
    const patterns = [
        String.raw `^${dateWithCal}$`,
        String.raw `^(?:ABT|CAL|EST|BEF|AFT|TO)\s+${dateWithCal}$`,
        String.raw `^BET\s+${dateWithCal}\s+AND\s+${dateWithCal}$`,
        String.raw `^FROM\s+${dateWithCal}(?:\s+TO\s+${dateWithCal})?$`,
        String.raw `^INT\s+${dateWithCal}(?:\s+\([^)]*\))?$`,
    ];
    return patterns.some((p) => new RegExp(p, "i").test(s));
}
