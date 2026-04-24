// Haza-Data date encoding.
//
// Dates in PERSOON.PERIODE / PERIODETOT and RELATIE.PERIODE are stored
// as packed 32-bit integers. Reverse-engineered against known birthdays
// (Julian 2009-06-26, Hugo 2007-06-17, Maya 2014-06-19) and validated
// across 12,892 values in the sample file (0 invalid months, 0 invalid
// days, year distribution 15c–21c matches a Dutch family tree).
//
//   bits 14..31 : year          (raw >> 14)
//   bits 10..13 : month 1–12    ((raw >> 10) & 0xF),  0 = unknown
//   bits  5.. 9 : day   1–31    ((raw >>  5) & 0x1F), 0 = unknown
//   bits  0.. 4 : precision flag — observed values:
//                   0           no date
//                   2           exact day-level
//                   4, 6        rare day-level variants
//                   16,18,20,22 approximate (flag & 16) — seen with year-
//                               only entries on 15th-c. ancestors
//
// Emit ISO YYYY-MM-DD when month+day are known, YYYY-MM when only the
// day is unknown, YYYY when only the year is known, null when the year
// is implausible.
const MIN_YEAR = 1;
const MAX_YEAR = 2100;
export function parseHazaDate(raw) {
    const trimmed = raw.trim();
    if (!trimmed)
        return { raw, decoded: null };
    // Already-decoded "DD-MM-YYYY" (seen in CHANGED timestamps).
    const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(trimmed);
    if (dmy) {
        const [, d, m, y] = dmy;
        return { raw, decoded: `${y}-${m}-${d}` };
    }
    // Bare 4-digit year.
    const yOnly = /^(\d{4})$/.exec(trimmed);
    if (yOnly)
        return { raw, decoded: yOnly[1] };
    // Haza-packed integer.
    if (/^\d+$/.test(trimmed)) {
        const n = Number(trimmed);
        if (!Number.isSafeInteger(n) || n <= 0)
            return { raw, decoded: null };
        const year = n >>> 14;
        const month = (n >>> 10) & 0xF;
        const day = (n >>> 5) & 0x1F;
        if (year < MIN_YEAR || year > MAX_YEAR)
            return { raw, decoded: null };
        const yStr = String(year).padStart(4, "0");
        if (month >= 1 && month <= 12) {
            const mStr = String(month).padStart(2, "0");
            if (day >= 1 && day <= 31) {
                const dStr = String(day).padStart(2, "0");
                return { raw, decoded: `${yStr}-${mStr}-${dStr}` };
            }
            return { raw, decoded: `${yStr}-${mStr}` };
        }
        return { raw, decoded: yStr };
    }
    // Colon-separated form documented in the header but not seen in the
    // sample file; leave undecoded rather than guess.
    return { raw, decoded: null };
}
