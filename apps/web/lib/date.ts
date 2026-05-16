// Display formatters for the ISO-shaped date strings produced by
// decode_haza_date (migration 0018) and the TS parser. Input can be
// YYYY-MM-DD, YYYY-MM, YYYY, or legacy DD-MM-YYYY. Anything else
// (empty, null, undecoded Haza packed integer, partial ISO) returns
// null so the UI just omits the field.

export const DUTCH_MONTHS = [
  "jan", "feb", "mrt", "apr", "mei", "jun",
  "jul", "aug", "sep", "okt", "nov", "dec",
] as const;

export type DateParts = { y: number; m: number | null; d: number | null };

export function parseDateParts(input: string | null | undefined): DateParts | null {
  if (!input) return null;
  const s = input.trim();
  if (!s) return null;

  let ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (ymd) {
    const [, y, m, d] = ymd;
    return valid(+y, +m, +d);
  }

  let ym = /^(\d{4})-(\d{2})$/.exec(s);
  if (ym) {
    const [, y, m] = ym;
    return valid(+y, +m, null);
  }

  let y = /^(\d{4})$/.exec(s);
  if (y) return valid(+y[1], null, null);

  const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(s);
  if (dmy) {
    const [, d, m, yy] = dmy;
    return valid(+yy, +m, +d);
  }

  return null;
}

function valid(y: number, m: number | null, d: number | null): DateParts | null {
  if (!Number.isInteger(y) || y < 1 || y > 9999) return null;
  // Invalid month? Drop month+day, keep year — matches the decoder's
  // "year only" fallback for precision-flagged year-only entries.
  if (m !== null && (m < 1 || m > 12)) return { y, m: null, d: null };
  if (d !== null && (d < 1 || d > 31)) return { y, m, d: null };
  return { y, m, d };
}

export function formatDateEuropean(input: string | null | undefined): string | null {
  const p = parseDateParts(input);
  if (!p) return null;
  if (p.m === null) return String(p.y);
  const month = DUTCH_MONTHS[p.m - 1];
  if (p.d === null) return `${month} ${p.y}`;
  return `${String(p.d).padStart(2, "0")} ${month} ${p.y}`;
}

export function yearOf(input: string | null | undefined): string | null {
  const p = parseDateParts(input);
  return p ? String(p.y) : null;
}
