# Vondsten, second half: verifying what the tree already claims

**Status: planned, nothing built.** Written 2026-08-28, after a wrong birth
date sat in the tree undetected and was settled by a civil record found by
hand.

## First, what already exists

Migration 0067 shipped a nightly Open Archives engine. It is not a gap. It
scans deceased persons against `match.json`, stores scored `record_hints`,
and surfaces them as Vondsten badges. Current state in prod:

| | |
| --- | --- |
| eligible deceased | 7 877 |
| already scanned | 1 493 (19%) |
| hints found | 2 148 |
| hints reviewed by anyone | **0** |

So the *discovery* half is built and is already producing more than anyone
has looked at. **Nothing below should add more undifferentiated finds.**

## What the existing engine structurally cannot do

`match.json` is a deliberately minimal endpoint, and 0067's own comment says
so: *"verified live — carrying NO event date, only an eventplace array."*
Confirmed again today. A `match.json` doc is:

```json
{"uri": "...", "eventtype": "Geboorte", "eventplace": ["Aalsmeer"],
 "sourcetype": "BS Geboorte", "archive": "Noord-Hollands Archief"}
```

No date. No name. No relationship. Which means three hard limits:

1. **It can never detect a disagreement.** With no dates in the response,
   "the archive says something different from us" is not expressible. This is
   not a scoring weakness — the information is absent.
2. **It cannot reach 3 133 people** — 40% of eligible deceased — because the
   query *requires* a birth year and they have none.
3. **Common names collapse.** "Dirk de Groot" returns 7 064 hits; the
   `FLOOD_THRESHOLD` logic correctly caps such hits at score 25, which is the
   right call and also means they stay useless.

Dick de Groot is the worked example of all three. His birth date was wrong in
the tree by one day for years. He had **zero** hints — never scanned — and
even a successful scan could not have flagged the error, because match.json
would not have carried a date to compare.

## What `search.json` adds

Same host, same no-key access, different primitive:

```json
{"personname": "Maria Bastiana Karolina Oliemans", "eventtype": "Geboorte",
 "eventdate": {"day": 1, "month": 2, "year": 1888},
 "eventplace": ["Aalsmeer"], "relationtype": "Kind"}
```

Two new fields, and each unlocks one of the limits above.

### `eventdate` → a verification pass

Every dated claim in the tree becomes checkable against a primary source:

| claim | rows with a full d-m-y |
| --- | --- |
| birth dates | 3 840 |
| death dates | 2 859 |
| marriage dates | 2 481 |
| **total** | **≈ 9 180** |

A discrepancy is a far better find than a discovery: it is *specific*
("your 21 September should be 22 September, per akte 36"), it is *rare*
enough not to flood, and it is exactly the class of error nobody goes
looking for because the data already looks complete.

### `relationtype` → search by the rarest relative

`relationtype` is Vader / Moeder / Kind / Bruid / Overledene. A parent
appears on every child's birth certificate, so searching the **rarest name in
the family** and reading roles maps a whole household in one query.

Measured today: `Dirk de Groot` → 7 064 hits, useless. `Maria Bastiana
Karolina Oliemans` → **18 hits**, containing her own birth, her marriage, her
death, *and* her children's births with her as Moeder. That single query
independently confirmed the 1910-06-15 marriage already in the tree and
produced Dick's birth certificate.

This reaches the 3 133 people with no birth year — you do not need *their*
year if you can find them as a child on a certificate naming their parents.

## Privacy: the one genuinely new exposure

0067 is explicit: *"only a name and a birth year ever leave the app"* and the
stored summary holds *"never anything about a third party."* Relative-based
search **sends a different person's name to the provider**, which the current
rules do not contemplate.

This must be deliberate, not incidental:

- Only ever use a relative who is **themselves eligible** — `alive = false`,
  not hidden, not a placeholder. The same fail-closed test 0067 already
  applies, applied to the relative too.
- Never send a living person's name. A living parent is exactly the case
  where this would be a leak, and it is also the case where the records are
  closed anyway (birth 100 yr / marriage 75 / death 50).
- Store only the fields about *our* person in `summary`. Sibling names
  arriving in the response are third-party data and must be dropped, not
  persisted "for context".

## Shape: a third pass in the existing engine, not a new system

Reuse everything that already works — the cron, the tombstone
`unique (person_id, provider, external_id)` that makes dismissal permanent,
the review dialog, the scoring module, `ReviewPlan`/`applyReviewPlan`.

The one schema change is a **kind** on the hint:

```sql
alter table record_hints
  add column kind text not null default 'record'
    check (kind in ('record', 'discrepancy'));

-- what we hold, what the archive holds, and which field disagrees
alter table record_hints add column conflict jsonb;
```

A `discrepancy` hint carries `{field, ours, theirs, akte, archive}` and
renders as a sentence, not a search result: *"De akte zegt 22 september 1917;
de stamboom zegt 21 september."*

### Governance: report, never auto-apply

**Nothing in this pass writes to the tree.** Not even a "high confidence"
tier. That follows the repo's data-preservation absolute and 0067's own
stance ("Nothing here writes to the tree — a hint is a pointer"), and it is
right for a second reason: today's correction was only safe because a human
checked that the father's age, the mother's full name, and the municipality
all corroborated before the date was trusted. A scorer cannot do that
judgement, and a wrong "correction" applied at scale to 9 180 dates would be
far worse than the errors it fixes.

Accepting a discrepancy goes through the existing review path, under the
accepting member's session, and writes a citation — exactly as Dick's
correction did by hand.

### Sequencing, given 2 148 hints nobody has read

Do **not** run this over the whole tree first. The backlog is already the
bottleneck, and 9 180 more items would bury it.

1. **Prove the matcher on known-good data.** Run against the ~200 people
   whose dates are best-attested and measure the false-positive rate. A
   discrepancy pass is only worth having if a flagged conflict is almost
   always real.
2. **One branch.** The de Groot / Oliemans line, where today's find already
   gives a verified ground truth to check the output against.
3. **Widen only when the false-positive rate is known**, and put
   discrepancies in their own filter so they never queue behind the 2 148.

## Also worth doing regardless

The nightly scan has covered 19% of eligible persons. Whatever happens with
this plan, that cursor finishing is what would have found Dick's record at
all — worth checking why it has stalled before building anything new.
