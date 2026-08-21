// Dutch-aware splitting and joining of person display names.
//
// The drawer's edit form keeps four name fields: the full display name
// ("Volledige naam") plus three parts — voornamen, tussenvoegsel,
// achternaam. Grandpa's workflow is to type the full name first and
// tidy the parts after; the helpers here make that workflow lossless:
// typing the full name can pre-fill the parts, and editing a part can
// recompose the full name, with the caller deciding (via
// nameMatchesParts) whether the two representations were in sync to
// begin with. Rows where they deliberately differ — HZB imports carry
// alias annotations like "van Boetbergen (Boet)" in the surname and a
// roepnaam in voornamen — must never be auto-synchronized.
//
// The particle list mirrors SURNAME_PARTICLES in packages/gedcom
// (domain.ts). It is duplicated rather than imported so the client
// bundle doesn't pull in the whole GEDCOM package for a form helper;
// the list is tiny and essentially frozen. Multi-word particles first,
// so "van der" wins over "van" at the same position.
const NAME_PARTICLES = [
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

export interface NameParts {
  firstName: string;
  middleName: string;
  surname: string;
}

function tokenize(s: string): string[] {
  return s.trim().split(/\s+/).filter(Boolean);
}

// Longest particle starting at tokens[i], matched case-insensitively
// ("Van Dam" splits like "van Dam"), or 0 when none matches.
function particleLengthAt(tokens: string[], i: number): number {
  let best = 0;
  for (const particle of NAME_PARTICLES) {
    const words = particle.split(" ");
    if (words.length <= best) continue;
    if (i + words.length > tokens.length) continue;
    if (words.every((w, k) => tokens[i + k].toLowerCase() === w)) {
      best = words.length;
    }
  }
  return best;
}

// Split a full display name into voornamen / tussenvoegsel / achternaam.
//
// The earliest particle run wins: everything before it is voornamen, the
// run itself is the tussenvoegsel (original casing kept), everything
// after is the achternaam. Without a particle the last token is the
// achternaam and the rest voornamen — the Dutch-typical reading of
// "Twan Ferdinand Nieuwets". A single token is a voornaam, matching how
// half-typed names grow. Whitespace is collapsed throughout, so a stray
// double space can't leak into any field.
export function splitFullName(full: string): NameParts {
  const tokens = tokenize(full);
  if (tokens.length === 0) return { firstName: "", middleName: "", surname: "" };
  if (tokens.length === 1) return { firstName: tokens[0], middleName: "", surname: "" };
  for (let i = 0; i < tokens.length; i++) {
    const len = particleLengthAt(tokens, i);
    if (len === 0) continue;
    return {
      firstName: tokens.slice(0, i).join(" "),
      middleName: tokens.slice(i, i + len).join(" "),
      surname: tokens.slice(i + len).join(" "),
    };
  }
  return {
    firstName: tokens.slice(0, -1).join(" "),
    middleName: "",
    surname: tokens[tokens.length - 1],
  };
}

export function composeFullName(parts: NameParts): string {
  return [parts.firstName, parts.middleName, parts.surname]
    .map((p) => p.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ");
}

// Whether the display name says the same thing as the parts, modulo
// whitespace. This is the sync gate: only when it holds may an edit on
// one side rewrite the other, so a deliberately different display name
// (aliases, roepnamen, source spellings) survives any part edit.
export function nameMatchesParts(name: string, parts: NameParts): boolean {
  return name.trim().replace(/\s+/g, " ") === composeFullName(parts);
}
