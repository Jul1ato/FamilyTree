// "Janszen" and "Jansen" are one family, spelled by two clerks.
//
// Edit distance alone does not reach the whole problem. "Meijer" and
// "Meyer" are two edits apart on a six-letter word, and so are "Philips"
// and "Filips" — beyond the budget that length can safely be given,
// because widening it to two would also start matching genuinely
// different short surnames. Sound is a second, independent axis: those
// pairs are pronounced identically, and coding the pronunciation reaches
// them without touching the spelling budget at all.
//
// The cost is that a phonetic key is coarse. Kölner Phonetik drops
// vowels after the first position, so "Bakker" and "Bekker" — two real
// and different surnames — share the key 147, and "Jansen" and "Hansen"
// both come out 0686. That is not a bug to be patched out; it is what
// coding sound costs, and it is why the ranker treats an equal key as a
// hint worth about two thirds of a literal hit rather than as identity.
// A phonetic match surfaces a candidate. It never outranks the person
// whose name the user actually typed.
//
// The algorithm is the Kölner Phonetik (Postel, 1969), not Soundex.
// Soundex was built for English surnames in a US census and gets Dutch
// wrong in exactly the places Dutch is hardest: it keeps the first
// letter verbatim (so "Christiaan" and "Kristiaan" can never agree), it
// has no rule for the -sz-/-ss-/-z- patronymic tail that Dutch archives
// are full of, and it truncates to four characters, which throws away
// the end of "van Wijngaarden". Kölner Phonetik was designed for Dutch's
// closest neighbour, shares its digraphs (sch, ij/y, oe, ph), codes the
// whole word, and drops the first letter into the same table as the
// rest.
//
// The key is a digit string. Two names with the same key sounded the
// same to the rule set; that is a strong hint, never a fact, so callers
// score it rather than treat it as identity.

/**
 * True for the letters that make a following C sound like a K.
 * Kept as a set rather than a regex because the rules below consult it
 * from several directions (next letter, previous letter) and a regex
 * would need re-anchoring at each site.
 */
const C_AS_K_FOLLOWERS = new Set(["A", "H", "K", "O", "Q", "U", "X"]);
/** At the start of a word, C also sounds like K before L and R. */
const C_AS_K_FOLLOWERS_INITIAL = new Set([
  ...C_AS_K_FOLLOWERS,
  "L",
  "R",
]);
/** After these, C has already been absorbed into an S sound ("Bosch"). */
const C_AFTER_S = new Set(["S", "Z"]);
/** After these, X is just the S half of an already-coded K ("Boxma"). */
const X_AFTER_K = new Set(["C", "K", "Q"]);

/**
 * Codes for one word. Returns digits as a string; "" for a word with no
 * codeable letters (a lone "H", say, or a token of punctuation).
 *
 * Not exported: the public entry point handles the multi-word names that
 * every Dutch surname with a tussenvoegsel produces.
 */
function codeWord(word: string): string {
  // Uppercase ASCII only. The caller folds diacritics away first, so
  // what arrives here is already "ijssel", never "IJssél"; uppercasing
  // is just to write the rule table in the conventional letters.
  const s = word.toUpperCase();
  const out: number[] = [];

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = i + 1 < s.length ? s[i + 1] : "";
    // The previous *letter*, not the previous code: "SCH" needs to know
    // that C follows S even though H contributes nothing.
    const prev = i > 0 ? s[i - 1] : "";

    switch (ch) {
      case "A":
      case "E":
      case "I":
      case "J":
      case "O":
      case "U":
      case "Y":
        out.push(0);
        break;

      // H is silent for coding purposes — it only ever modifies the
      // letter before it (PH, SCH, TH), which those cases read directly.
      case "H":
        break;

      case "B":
        out.push(1);
        break;

      case "P":
        out.push(next === "H" ? 3 : 1);
        break;

      case "D":
      case "T":
        // "Stadszicht": the D in front of a sibilant is spoken as one.
        out.push(next === "C" || next === "S" || next === "Z" ? 8 : 2);
        break;

      case "F":
      case "V":
      case "W":
        out.push(3);
        break;

      case "G":
      case "K":
      case "Q":
        out.push(4);
        break;

      case "C": {
        const hard =
          i === 0
            ? C_AS_K_FOLLOWERS_INITIAL.has(next)
            : !C_AFTER_S.has(prev) && C_AS_K_FOLLOWERS.has(next);
        out.push(hard ? 4 : 8);
        break;
      }

      case "X":
        if (X_AFTER_K.has(prev)) {
          out.push(8);
        } else {
          // A bare X is two sounds, and both have to land in the key or
          // "Xanten" and "Santen" would collapse into each other.
          out.push(4, 8);
        }
        break;

      case "L":
        out.push(5);
        break;

      case "M":
      case "N":
        out.push(6);
        break;

      case "R":
        out.push(7);
        break;

      case "S":
      case "Z":
        out.push(8);
        break;

      // Digits, apostrophes, anything else: not a sound, no code.
      default:
        break;
    }
  }

  // Two passes, in this order and not the other way round.
  //
  // First collapse runs of the same code — that is what makes "Janssen"
  // and "Jansen" agree. Then drop the zeros, except a leading one: a
  // zero means "some vowel was here", which matters only for telling a
  // word that starts on a vowel from one that starts on a consonant.
  // Collapsing first is what lets "Janszen" (…8,8,0…) reach the same key
  // as "Jansen" (…8,0…) — deleting zeros first would leave 8,8 vs 8 and
  // the duplicate pass would then be comparing different neighbours.
  const collapsed: number[] = [];
  for (const code of out) {
    if (collapsed.length === 0 || collapsed[collapsed.length - 1] !== code) {
      collapsed.push(code);
    }
  }

  let key = "";
  for (let i = 0; i < collapsed.length; i++) {
    if (collapsed[i] === 0 && i > 0) continue;
    key += String(collapsed[i]);
  }
  return key;
}

/**
 * Phonetic key for one already-folded name token.
 *
 * Feed this single tokens ("groot"), not whole names ("Jan de Groot") —
 * the search index tokenises first so that a query for a surname can
 * match a surname wherever it sits in the full name.
 */
export function phoneticKey(token: string): string {
  if (!token) return "";
  return codeWord(token);
}

/**
 * How many consonant sounds a key actually carries.
 *
 * Zero is "a vowel was here", and vowels are the part this algorithm
 * throws away, so they identify nothing. Everything else is a consonant
 * the name was actually built out of.
 */
function consonantCount(key: string): number {
  let n = 0;
  for (const ch of key) if (ch !== "0") n++;
  return n;
}

/**
 * Is this key distinctive enough to conclude anything from?
 *
 * Two consonants, minimum. Below that the vowel-dropping bites hardest:
 * "Jan" codes to 06 and so does "Anna", because both are a vowel, an N,
 * and vowels the algorithm refuses to hear. One consonant is a syllable
 * shape, not a name, and matching on it turns every short first name in
 * the tree into a hit for every other one.
 *
 * "Meijer" survives this at 67 — two consonants in a two-character key —
 * which is why the rule counts sounds rather than characters.
 */
export function isDistinctiveKey(key: string): boolean {
  return consonantCount(key) >= 2;
}

/**
 * True when two phonetic keys are close enough to be worth a nudge, but
 * not equal.
 *
 * The case this exists for is the Dutch patronymic abbreviation: "Jansz"
 * keys to 068 where "Jansen" keys to 0686, because the clerk stopped
 * writing halfway through "Janszoon". One key being a prefix of the
 * other is weak evidence — weak enough that the caller scores it well
 * below an equal key — but throwing it away loses a whole century of
 * baptism registers.
 *
 * The gate is stricter than for an equal key, because a prefix is the
 * weaker claim of the two: the shorter key needs both three digits and
 * two consonants before a prefix relationship between them says
 * anything.
 */
export function phoneticPrefix(a: string, b: string): boolean {
  if (!a || !b || a === b) return false;
  const shorter = a.length < b.length ? a : b;
  const longer = a.length < b.length ? b : a;
  if (shorter.length < 3 || !isDistinctiveKey(shorter)) return false;
  return longer.startsWith(shorter);
}
