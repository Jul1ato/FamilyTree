import { describe, test, expect } from "vitest";
import {
  REVERTIBLE_PERSON_FIELDS,
  alreadyReverted,
  overruledByInvariants,
  revertConflicts,
  revertibleKeys,
  spliceRevert,
  type PersonPlaceNames,
  type PersonRevertSource,
} from "../revert";

/** What change_log_clip (0047) produces for anything over 200 chars. */
const clipped = "x".repeat(200) + "…";

/**
 * A person as `persons` hands them back. Note the deliberately packed
 * Haza raw dates: several tests below exist only to prove a revert
 * doesn't quietly rewrite the ones it wasn't asked to touch.
 */
function person(overrides: Partial<PersonRevertSource> = {}): PersonRevertSource {
  return {
    name: "Jan de Groot",
    first_name: "Jan",
    middle_name: "de",
    surname: "Groot",
    nickname: "",
    gender: "M",
    birth_date: "1920-03-15",
    birth_date_raw: "32922434",
    death_date: null,
    death_date_raw: null,
    alive: true,
    notes: "Found in the parish register.",
    is_placeholder: false,
    ...overrides,
  };
}

const noPlaces: PersonPlaceNames = { birthPlace: null, deathPlace: null };

describe("revertibleKeys", () => {
  test("keeps the person columns whose old value the log actually holds", () => {
    const keys = revertibleKeys({
      nickname: { o: "", n: "Jantje" },
      birth_date: { o: "1920", n: "1920-03-15" },
      birth_place: { o: null, n: "Amsterdam" },
      alive: { o: null, n: true },
      is_placeholder: { o: true, n: false },
      gender: { o: "V", n: "M" },
    });
    expect(keys.sort()).toEqual(
      [
        "alive",
        "birth_date",
        "birth_place",
        "gender",
        "is_placeholder",
        "nickname",
      ].sort()
    );
  });

  // notes and avatar_path are logged as {"changed": true} — the old text
  // was never stored, so there is nothing to put back.
  test("drops marker-only fields", () => {
    expect(revertibleKeys({ notes: { changed: true } })).toEqual([]);
    expect(revertibleKeys({ avatar_path: { changed: true } })).toEqual([]);
  });

  test("drops columns the write path has no field for", () => {
    expect(
      revertibleKeys({
        privacy: { o: "public", n: "private" },
        some_future_column: { o: 1, n: 2 },
        marriage_flag: { o: false, n: true },
      })
    ).toEqual([]);
  });

  // A log row is data, and data can be wrong. Nothing here coerces.
  test("fails closed on old values of the wrong type", () => {
    expect(revertibleKeys({ gender: { o: "F", n: "M" } })).toEqual([]);
    expect(revertibleKeys({ alive: { o: "yes", n: false } })).toEqual([]);
    expect(revertibleKeys({ is_placeholder: { o: null, n: true } })).toEqual([]);
    expect(revertibleKeys({ nickname: { o: 42, n: "Jantje" } })).toEqual([]);
    expect(revertibleKeys({ nickname: { n: "Jantje" } })).toEqual([]);
  });

  test("tolerates anything that isn't a diff object", () => {
    expect(revertibleKeys(null)).toEqual([]);
    expect(revertibleKeys(undefined)).toEqual([]);
    expect(revertibleKeys("nope")).toEqual([]);
    expect(revertibleKeys([{ o: 1, n: 2 }])).toEqual([]);
  });

  test("every mapped column names a real PersonEdits field", () => {
    const edits = spliceRevert(person(), noPlaces, {});
    for (const editKey of Object.values(REVERTIBLE_PERSON_FIELDS)) {
      expect(Object.prototype.hasOwnProperty.call(edits, editKey)).toBe(true);
    }
  });
});

describe("spliceRevert", () => {
  test("produces every required field, in the drawer's camelCase", () => {
    const edits = spliceRevert(person(), noPlaces, {});
    expect(Object.keys(edits).sort()).toEqual(
      [
        "alive",
        "birthDateRaw",
        "birthPlace",
        "deathDateRaw",
        "deathPlace",
        "firstName",
        "gender",
        "isPlaceholder",
        "middleName",
        "name",
        "nickname",
        "notes",
        "surname",
      ].sort()
    );
    // hidden is the schema's only optional field, and a revert must
    // never be a privacy change.
    expect("hidden" in edits).toBe(false);
  });

  test("restores the old value of each diffed field", () => {
    const edits = spliceRevert(person({ nickname: "Jantje" }), noPlaces, {
      nickname: { o: "", n: "Jantje" },
    });
    expect(edits.nickname).toBe("");
    expect(edits.name).toBe("Jan de Groot");
  });

  test("a null old value comes back as an empty string, not \"null\"", () => {
    const edits = spliceRevert(person({ death_date: "1990" }), noPlaces, {
      death_date: { o: null, n: "1990" },
    });
    expect(edits.deathDateRaw).toBe("");
  });

  // The whole reason dates are handled by hand: the log stores the
  // decoded date, the write path takes the raw one, and an untouched
  // field must keep whatever packing it already had.
  test("leaves an untouched date's packed raw encoding alone", () => {
    const edits = spliceRevert(person(), noPlaces, {
      nickname: { o: "", n: "Jantje" },
    });
    expect(edits.birthDateRaw).toBe("32922434");
  });

  test("writes the decoded ISO value back into the raw field it reverts", () => {
    const edits = spliceRevert(person({ birth_date: "1920-03-15" }), noPlaces, {
      birth_date: { o: "1920", n: "1920-03-15" },
    });
    expect(edits.birthDateRaw).toBe("1920");
  });

  test("places travel as names, and untouched ones keep the current name", () => {
    const edits = spliceRevert(
      person(),
      { birthPlace: "Rotterdam", deathPlace: "Delft" },
      { birth_place: { o: "Amsterdam", n: "Rotterdam" } }
    );
    expect(edits.birthPlace).toBe("Amsterdam");
    expect(edits.deathPlace).toBe("Delft");
  });

  test("alive stays tri-state — null is a value, not a gap", () => {
    const edits = spliceRevert(person({ alive: false }), noPlaces, {
      alive: { o: null, n: false },
    });
    expect(edits.alive).toBeNull();
  });

  // Reverting a save that recorded a death restores the date and the
  // status together; the 0036 BEFORE trigger would otherwise force
  // alive=false back on straight away.
  test("restores a death date and the alive flag from the same diff", () => {
    const edits = spliceRevert(
      person({ death_date: "1990-01-02", death_date_raw: "1990-01-02", alive: false }),
      noPlaces,
      {
        death_date: { o: null, n: "1990-01-02" },
        alive: { o: true, n: false },
      }
    );
    expect(edits.deathDateRaw).toBe("");
    expect(edits.alive).toBe(true);
  });

  test("carries notes through untouched when the save also edited them", () => {
    const edits = spliceRevert(person({ nickname: "Jantje" }), noPlaces, {
      nickname: { o: "", n: "Jantje" },
      notes: { changed: true },
    });
    expect(edits.notes).toBe("Found in the parish register.");
    expect(edits.nickname).toBe("");
  });

  test("ignores fields it refused in revertibleKeys", () => {
    const edits = spliceRevert(person(), noPlaces, {
      gender: { o: "F", n: "M" },
      privacy: { o: "public", n: "private" },
    });
    expect(edits.gender).toBe("M");
  });

  test("a gender the enum doesn't know degrades to X rather than throwing", () => {
    const edits = spliceRevert(person({ gender: null }), noPlaces, {});
    expect(edits.gender).toBe("X");
  });
});

describe("revertConflicts", () => {
  test("no conflict when the row still says what the change left it saying", () => {
    expect(
      revertConflicts(person({ nickname: "Jantje" }), noPlaces, {
        nickname: { o: "", n: "Jantje" },
      })
    ).toEqual([]);
  });

  test("flags a field somebody edited again afterwards", () => {
    expect(
      revertConflicts(person({ nickname: "Jan-Willem" }), noPlaces, {
        nickname: { o: "", n: "Jantje" },
      })
    ).toEqual(["nickname"]);
  });

  test("empty string and null are the same absence", () => {
    expect(
      revertConflicts(person({ nickname: "" }), noPlaces, {
        nickname: { o: "Jantje", n: null },
      })
    ).toEqual([]);
  });

  test("dates compare decoded, never against the packed raw form", () => {
    expect(
      revertConflicts(
        person({ birth_date: "1920-03-15", birth_date_raw: "32922434" }),
        noPlaces,
        { birth_date: { o: "1920", n: "1920-03-15" } }
      )
    ).toEqual([]);
  });

  // Places compare case-SENSITIVELY, and the change log is the reason.
  // The trigger logs the resolved name of the row a person points at, and
  // drops the entry entirely when both sides resolve to the same name. So
  // a current value of "amsterdam" against a logged "Amsterdam" cannot be
  // the same row read two ways — it means somebody has since moved this
  // person onto a differently-spelled row, which is exactly a competing
  // edit. Folding case here would hide that, and would also make the Undo
  // button report such an edit as already undone and refuse to run.
  test("a differently-cased place is a competing edit, not the same value", () => {
    expect(
      revertConflicts(person(), { birthPlace: "amsterdam", deathPlace: null }, {
        birth_place: { o: null, n: "Amsterdam" },
      })
    ).toEqual(["birth_place"]);
  });

  test("an identically-spelled place is not a conflict", () => {
    expect(
      revertConflicts(person(), { birthPlace: "Amsterdam", deathPlace: null }, {
        birth_place: { o: null, n: "Amsterdam" },
      })
    ).toEqual([]);
  });

  test("alive tells null apart from false", () => {
    expect(
      revertConflicts(person({ alive: null }), noPlaces, {
        alive: { o: true, n: false },
      })
    ).toEqual(["alive"]);
    expect(
      revertConflicts(person({ alive: false }), noPlaces, {
        alive: { o: true, n: false },
      })
    ).toEqual([]);
  });

  test("reports every moved field, not just the first", () => {
    expect(
      revertConflicts(person({ nickname: "Jan-Willem", surname: "Groot-Jansen" }), noPlaces, {
        nickname: { o: "", n: "Jantje" },
        surname: { o: "Groot", n: "de Groot" },
      }).sort()
    ).toEqual(["nickname", "surname"]);
  });

  test("says nothing about fields it can't revert in the first place", () => {
    expect(
      revertConflicts(person(), noPlaces, { notes: { changed: true } })
    ).toEqual([]);
  });

  // A → B → A. The field is already where the revert would put it, so
  // refusing with "someone edited this again" is both wrong and
  // unactionable — reloading will never change the answer.
  test("a change that was already undone is not a conflict", () => {
    expect(
      revertConflicts(person({ nickname: "" }), noPlaces, {
        nickname: { o: "", n: "Jantje" },
      })
    ).toEqual([]);
  });
});

describe("alreadyReverted", () => {
  test("names the fields already sitting at their old value", () => {
    expect(
      alreadyReverted(person({ nickname: "" }), noPlaces, {
        nickname: { o: "", n: "Jantje" },
      })
    ).toEqual(["nickname"]);
  });

  test("stays empty while the change is still in force", () => {
    expect(
      alreadyReverted(person({ nickname: "Jantje" }), noPlaces, {
        nickname: { o: "", n: "Jantje" },
      })
    ).toEqual([]);
  });

  test("reports partially — some fields undone, some not", () => {
    expect(
      alreadyReverted(person({ nickname: "", surname: "de Groot" }), noPlaces, {
        nickname: { o: "", n: "Jantje" },
        surname: { o: "Groot", n: "de Groot" },
      })
    ).toEqual(["nickname"]);
  });
});

describe("clipped values", () => {
  // change_log_clip cuts anything over 200 chars and appends an ellipsis.
  // places allow 500, so a long place name reaches the log already cut —
  // restoring it would shorten real data, and comparing against it would
  // invent a conflict.
  test("a clipped old value makes the field non-revertible", () => {
    expect(revertibleKeys({ birth_place: { o: clipped, n: "Delft" } })).toEqual([]);
  });

  test("a clipped new value does too — the conflict check would lie", () => {
    expect(revertibleKeys({ birth_place: { o: "Delft", n: clipped } })).toEqual([]);
  });

  test("the rest of the diff still reverts", () => {
    const changes = {
      birth_place: { o: clipped, n: "Delft" },
      nickname: { o: "", n: "Jantje" },
    };
    expect(revertibleKeys(changes)).toEqual(["nickname"]);
    const edits = spliceRevert(
      person({ nickname: "Jantje" }),
      { birthPlace: "Delft", deathPlace: null },
      changes
    );
    expect(edits.nickname).toBe("");
    expect(edits.birthPlace).toBe("Delft");
  });

  test("a merely long value under the threshold is untouched", () => {
    const long = "x".repeat(200);
    expect(revertibleKeys({ name: { o: long, n: "Short" } })).toEqual(["name"]);
  });
});

describe("unresolvable place entries", () => {
  // 0047:361-367 keeps a place diff whose two ids BOTH failed to resolve,
  // rather than dropping the row's only entry. That means "changed, and
  // we can't say to what" — replaying it as "it was empty" would null a
  // live foreign key.
  test("a place diff with nothing on either side is refused", () => {
    expect(revertibleKeys({ birth_place: { o: null, n: null } })).toEqual([]);
    expect(revertibleKeys({ death_place: { o: null, n: null } })).toEqual([]);
  });

  test("one resolved side is still enough to work with", () => {
    expect(revertibleKeys({ birth_place: { o: null, n: "Delft" } })).toEqual([
      "birth_place",
    ]);
    expect(revertibleKeys({ birth_place: { o: "Delft", n: null } })).toEqual([
      "birth_place",
    ]);
  });

  test("the same shape on a non-place field is ordinary", () => {
    expect(revertibleKeys({ nickname: { o: null, n: null } })).toEqual(["nickname"]);
  });
});

describe("overruledByInvariants", () => {
  // updatePerson forces alive=false whenever a death date is present, and
  // the 0036 trigger enforces it underneath — so this revert is a no-op
  // that would also leave no trace in the feed.
  test("alive=true is overruled while a death date remains", () => {
    const edits = spliceRevert(
      person({ alive: false, death_date_raw: "1990-01-02", death_date: "1990-01-02" }),
      noPlaces,
      { alive: { o: true, n: false } }
    );
    expect(overruledByInvariants(edits)).toEqual(["alive"]);
  });

  test("nothing is overruled once the death date goes with it", () => {
    const edits = spliceRevert(
      person({ alive: false, death_date_raw: "1990-01-02", death_date: "1990-01-02" }),
      noPlaces,
      {
        alive: { o: true, n: false },
        death_date: { o: null, n: "1990-01-02" },
      }
    );
    expect(overruledByInvariants(edits)).toEqual([]);
  });

  test("reverting to deceased is never overruled", () => {
    const edits = spliceRevert(person({ alive: true }), noPlaces, {
      alive: { o: false, n: true },
    });
    expect(overruledByInvariants(edits)).toEqual([]);
  });

  test("whitespace in the raw date doesn't count as a death date", () => {
    const edits = spliceRevert(person({ alive: false, death_date_raw: "  " }), noPlaces, {
      alive: { o: true, n: false },
    });
    expect(overruledByInvariants(edits)).toEqual([]);
  });
});
