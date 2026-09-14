import polish from "./pl-inline.json";
/** Static translations for screens whose existing copy lives outside the main dictionary. */
export function polishUi(english: string): string {
  return (polish as Record<string, string>)[english] ?? english;
}
