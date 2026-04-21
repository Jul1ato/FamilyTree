// Haza-Data date encoding.
//
// Observed in PERSOON.GEBOORTE / OVERLIJDEN and RELATIE.PERIODE:
//   - Large integers like 31919586, 29336386, 4687:2225 (with colons)
//   - Also "4086:601", "3846:240" — the colon variants appear in the
//     XMEMO or extended memo columns.
//
// The exact encoding is not yet reverse-engineered. Rather than guess and
// corrupt data, we store the raw string in `raw` and set `decoded: null`
// when we can't safely decode. Downstream consumers get something they
// can still display, and we can iterate on the decoder without re-parsing
// the source file.
//
// This stub leaves a single clear extension point: implement
// `decodeHazaDate` once the encoding is confirmed against known dates
// (e.g. a known person's birth year from other genealogy sources).

export interface HazaDate {
  raw: string;
  decoded: string | null; // ISO YYYY-MM-DD or YYYY or null
}

export function parseHazaDate(raw: string): HazaDate {
  const trimmed = raw.trim();
  if (!trimmed) return { raw, decoded: null };

  // Heuristic 1: already-decoded "DD-MM-YYYY" format sometimes appears
  // (seen in CHANGED timestamps).
  const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(trimmed);
  if (dmy) {
    const [, d, m, y] = dmy;
    return { raw, decoded: `${y}-${m}-${d}` };
  }

  // Heuristic 2: bare 4-digit year.
  const y = /^(\d{4})$/.exec(trimmed);
  if (y) return { raw, decoded: y[1] };

  // Packed integer or colon-separated — defer decoding.
  return { raw, decoded: null };
}
