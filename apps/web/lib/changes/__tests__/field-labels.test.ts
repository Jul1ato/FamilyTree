import { describe, test, expect } from "vitest";
import { translate, translations, type Locale } from "@/lib/i18n/translations";
import {
  EMPTY_VALUE,
  eventKindLabel,
  fieldLabel,
  formatFieldValue,
  readableDiff,
  relationKindLabel,
} from "../field-labels";

const t = (locale: Locale = "en") =>
  (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);

const en = t("en");
const nl = t("nl");

describe("fieldLabel", () => {
  test("maps database columns onto the drawer's own captions", () => {
    expect(fieldLabel("birth_place", en)).toBe("Birth place");
    expect(fieldLabel("nickname", en)).toBe("Nickname");
    expect(fieldLabel("relationship_type", en)).toBe("Type of relationship");
  });

  test("is translated, not hard-coded English", () => {
    expect(fieldLabel("surname", nl)).toBe("Achternaam");
  });

  // A column added by a future migration must still render something
  // readable rather than vanishing from the diff.
  test("falls back to a de-underscored column name", () => {
    expect(fieldLabel("some_new_column", en)).toBe("Some new column");
  });
});

describe("formatFieldValue", () => {
  test("absent values collapse to a single em-dash", () => {
    expect(formatFieldValue("nickname", null, en)).toBe(EMPTY_VALUE);
    expect(formatFieldValue("nickname", "", en)).toBe(EMPTY_VALUE);
    expect(formatFieldValue("nickname", undefined, en)).toBe(EMPTY_VALUE);
  });

  test("enum codes are never shown raw", () => {
    expect(formatFieldValue("gender", "M", en)).toBe("Male");
    expect(formatFieldValue("gender", "V", nl)).toBe("Vrouw");
    expect(formatFieldValue("relationship_type", "church_married", en)).toBe(
      "Married in church"
    );
  });

  // persons.alive is nullable and the null case means "unknown", which
  // is a different statement from "deceased".
  test("alive is tri-state", () => {
    expect(formatFieldValue("alive", true, en)).toBe("Living");
    expect(formatFieldValue("alive", false, en)).toBe("Deceased");
    expect(formatFieldValue("alive", null, en)).toBe(EMPTY_VALUE);
  });

  test("plain booleans read as yes/no", () => {
    expect(formatFieldValue("is_placeholder", true, en)).toBe("Yes");
    // false is falsy but not empty — it must not become an em-dash.
    expect(formatFieldValue("is_placeholder", false, en)).toBe("No");
  });

  test("numbers and strings pass through", () => {
    expect(formatFieldValue("age_at_event", 42, en)).toBe("42");
    expect(formatFieldValue("profession", "Baker", en)).toBe("Baker");
  });
});

describe("readableDiff", () => {
  test("turns a trigger diff into labelled from/to pairs", () => {
    const rows = readableDiff(
      { nickname: { o: "", n: "Jantje" } },
      en
    );
    expect(rows).toEqual([
      {
        field: "nickname",
        label: "Nickname",
        markerOnly: false,
        from: EMPTY_VALUE,
        to: "Jantje",
      },
    ]);
  });

  // A place lives in two columns — the link and the free-text fallback —
  // and moving between them changes both at once. They share one label, so
  // before these were collapsed the feed printed the same field twice with
  // contradictory halves.
  test("reads a place that became free text as one change, not two", () => {
    const rows = readableDiff(
      { place: { o: "Utrecht", n: null }, place_text: { o: "", n: "Ergens" } },
      en
    );
    expect(rows).toEqual([
      { field: "place", label: "Place", markerOnly: false, from: "Utrecht", to: "Ergens" },
    ]);
  });

  test("says nothing when a free-text place merely became linked", () => {
    // Nothing a reader can see changed: "Utrecht" typed by hand became
    // "Utrecht" the row. The old output claimed it was both added and
    // removed, and in the digest those two lines used the entire budget.
    const rows = readableDiff(
      { end_place: { o: null, n: "Utrecht" }, end_place_text: { o: "Utrecht", n: "" } },
      en
    );
    expect(rows).toEqual([]);
  });

  test("keeps a real end-place change after collapsing", () => {
    const rows = readableDiff(
      { end_place: { o: "Utrecht", n: "Delft" }, end_place_text: { o: "", n: "" } },
      en
    );
    expect(rows).toEqual([
      { field: "end_place", label: "Ended at", markerOnly: false, from: "Utrecht", to: "Delft" },
    ]);
  });

  test("leaves an unpaired place entry alone", () => {
    const rows = readableDiff({ place: { o: "Utrecht", n: "Delft" } }, en);
    expect(rows).toEqual([
      { field: "place", label: "Place", markerOnly: false, from: "Utrecht", to: "Delft" },
    ]);
  });

  test("collapsing one pair does not disturb other fields", () => {
    const rows = readableDiff(
      {
        profession: { o: "", n: "Bakker" },
        place: { o: "Utrecht", n: null },
        place_text: { o: "", n: "Ergens" },
      },
      en
    );
    expect(rows.map((r) => r.field).sort()).toEqual(["place", "profession"]);
  });

  test("marker entries carry no values", () => {
    const [row] = readableDiff({ notes: { changed: true } }, en);
    expect(row.markerOnly).toBe(true);
    expect(row.label).toBe("Notes");
  });

  test("orders fields the way the drawer does, not the way Postgres did", () => {
    const rows = readableDiff(
      {
        alive: { o: true, n: false },
        surname: { o: "Groot", n: "Vries" },
        birth_date: { o: null, n: "1920" },
      },
      en
    );
    expect(rows.map((r) => r.field)).toEqual(["surname", "birth_date", "alive"]);
  });

  test("unmapped fields sort last and stay stable", () => {
    const rows = readableDiff(
      { zzz_unknown: { o: 1, n: 2 }, aaa_unknown: { o: 1, n: 2 }, nickname: { o: "", n: "x" } },
      en
    );
    expect(rows.map((r) => r.field)).toEqual([
      "nickname",
      "aaa_unknown",
      "zzz_unknown",
    ]);
  });

  test("tolerates the null/absent changes a delete or medical row carries", () => {
    expect(readableDiff(null, en)).toEqual([]);
    expect(readableDiff(undefined, en)).toEqual([]);
    expect(readableDiff("not an object", en)).toEqual([]);
    expect(readableDiff([1, 2, 3], en)).toEqual([]);
  });
});

// The feed builds each row's sentence by splitting a translated string
// on {actor}/{person}/{related}/{label} and substituting React nodes for
// them (see `fill` in ChangesList). A translation that drops or renames
// a token silently loses a name from the sentence — TypeScript can't see
// inside the string, so check it here.
describe("sentence templates", () => {
  const tokensOf = (s: string) =>
    new Set(Array.from(s.matchAll(/\{(\w+)\}/g), (m) => m[1]));

  const sentenceKeys = Object.keys(translations.en).filter(
    (k) =>
      k.startsWith("changes") &&
      /\{actor\}/.test(translations.en[k as keyof typeof translations.en])
  );

  test("there are sentence templates to check", () => {
    expect(sentenceKeys.length).toBeGreaterThan(10);
  });

  test("Dutch carries exactly the same tokens as English", () => {
    for (const key of sentenceKeys) {
      const k = key as keyof typeof translations.en;
      expect(
        [...tokensOf(translations.nl[k])].sort(),
        `token mismatch on "${key}"`
      ).toEqual([...tokensOf(translations.en[k])].sort());
    }
  });

  test("only known tokens are used", () => {
    const known = new Set(["actor", "person", "related", "label"]);
    for (const key of sentenceKeys) {
      const k = key as keyof typeof translations.en;
      for (const locale of ["en", "nl"] as const) {
        for (const token of tokensOf(translations[locale][k])) {
          expect(known.has(token), `unknown {${token}} in ${locale}.${key}`).toBe(
            true
          );
        }
      }
    }
  });
});

describe("enum labels", () => {
  test("every event_kind value has a label", () => {
    // Mirrors the event_kind enum after migration 0046.
    const kinds = [
      "baptism", "burial", "cremation", "profession", "residence",
      "marriage_banns", "divorce", "witness_baptism", "alias", "origin",
      "other", "church_wedding", "marriage_witness", "stillborn",
      "death_circumstance",
    ];
    const labels = kinds.map((k) => eventKindLabel(k, en));
    expect(labels.every((l) => l.length > 0)).toBe(true);
    // Only "other" is allowed to share the generic label.
    const generic = labels.filter((l) => l === eventKindLabel("other", en));
    expect(generic).toHaveLength(1);
  });

  test("relation kinds are labelled, including the fallback", () => {
    expect(relationKindLabel("parent_child", en)).toBe("Parent and child");
    expect(relationKindLabel("partner", nl)).toBe("Partners");
    expect(relationKindLabel(null, en)).toBe("Other");
  });
});
