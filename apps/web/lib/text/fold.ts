// Lowercase + strip diacritics.
//
// "Gróót" and "groot" are the same surname written by two different
// clerks a century apart, and every name comparison in this app has to
// agree about that. The chat's search_persons tool had the first copy;
// the record matcher needs exactly the same rule, because a match score
// that folds differently from the search a user just ran is a match
// score nobody can predict.
//
// NFD splits a precomposed character into its base plus its combining
// marks; the range U+0300–U+036F is those marks. Dutch's own digraph
// (ij) has no combining form and is left alone.

export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}
