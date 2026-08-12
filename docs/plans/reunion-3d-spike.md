# Weerzien Phase E — the two-day 3D spike

**Status: not started. Results columns are empty on purpose.**

No Phase E build-out commit may land until the four gates below are filled
in. That is not a formality: `person_models`, migration 0069, the
`person-models` bucket, `/api/models/[...path]`, the E2 curation picker and
`ModelStage` are all pure cost-of-carry — an RLS surface, a signed-URL
proxy and a runtime dependency to maintain — with no consumer at all until
a gate that is *pre-authorized to return "discard"*. The plan's own words:
"Nothing speculative ships in 0068."

Everything on this page is transcribed from §9 of the plan of record. It is
the instrument, not the verdict.

## Why this is staged rather than built

Consumer photo→3D apps (Luma, Meshy, TRELLIS-class) prove image-to-3D
works, and their lesson — more photos, better model — is a design input
here, not a caveat. Two deltas make it a spike rather than a feature:

1. **The head must be animatable.** Rigged, audio-drivable. Photogrammetry
   outputs a static mesh; a static mesh cannot speak.
2. **Likeness must hold from few, old, non-simultaneous photos.** The apps
   that work assume many fresh shots of one subject in one session. An
   archive has three sepia portraits taken forty years apart, if that.

The spike turns both into cheap evidence before anything is spent on weeks
of build-out.

## Before Day 1: re-survey the field

This area moves monthly. Re-check the candidates below at phase start
rather than trusting this list — it was written 2026-08-12.

| Tier | Candidate | Why it is on the list |
|---|---|---|
| A — single-anchor animatable head | **LAM** (`aigc3d/LAM`, SIGGRAPH 2025, open source) | One image → animatable Gaussian head. Ships a WebGL interactive-avatar SDK and an Audio2Expression model. The only proven class that is simultaneously rigged *and* browser-real-time. |
| A — fallback | GAGAvatar (NeurIPS 2024) | Same problem, different bet, if LAM's likeness collapses on sepia. |
| B — likeness boosters | Face restoration (CodeFormer/GFPGAN-class on Replicate); anchor competition; test-time identity refinement | The "more pictures" lever, in three concrete forms. See below. |
| C — photogrammetry | — | **Ruled out for heads.** Needs dozens of same-session overlapping photos of a static subject; archives never have that of the deceased. Noted as a possible future *heirloom/object* keepsake feature, out of scope. |

## Day 1 — Tier A, stock

Best van Rozen portrait through stock LAM, their demo or cog untouched. No
preprocessing, no tuning. Rough WebGL embed in a scratch page — a route
that is never linked, or a plain HTML file; this is not integration work.

The question Day 1 answers is only: *does an off-the-shelf model produce
anything recognisable from a real photograph out of this archive?*

## Day 2 — Tier B, the multi-photo lever

Three forms, in rough order of cheapness:

1. **Restoration preconditioning.** A face-restoration pass before
   reconstruction, to sharpen a blurred, scratched or sepia input.
   Restoration invents detail — but the whole 3D head is already declared
   imagination, so honest-seams covers it. If adopted, it raises Phase D's
   colourisation quality for free.
2. **Anchor competition.** Generate candidate heads from the 2–4 strongest
   portraits and let the family pick the winner. Likeness is a family
   judgment, not a metric, and this is the cheapest way to say so.
3. **Test-time identity refinement.** Optimize the Tier-A head's texture
   and geometry against the *remaining* photos where pose and lighting can
   be estimated. This is the research-y sliver; it earns its keep here or
   it does not get built.

Then: **a family judging session.** Blind A/B against the Phase-C talking
photo. Not a demo — a comparison, with the family not told which is which.

## The gates

All four must pass. Fill the result column during the spike; leave it blank
until then.

| # | Gate | Threshold | Result | Verdict |
|---|---|---|---|---|
| a | **Likeness** | The family says "that's him", not "a game character". Likeness beats novelty, or the phase dies here. | | |
| b | **Frame rate** | ≥ 30 fps on a mid-range laptop. | | |
| c | **Generation cost** | Pennies per person. | | |
| d | **Artifact weight** | ≤ ~50 MB, interactive in < 5 s on home broadband. | | |

Gate (a) is not a tiebreaker for the other three. A 60 fps, two-cent,
8 MB head that reads as a stranger fails the spike outright.

## Outcomes — all three pre-authorized

| Outcome | Meaning | What ships |
|---|---|---|
| **Pass** | All four gates met. | Build E2–E4 + migration 0069: `person_models`, the `person-models` bucket, `/api/models/[...path]`, the curation picker, `ModelStage`, and `'model3d'` added to the `reunion_face` CHECK. |
| **Partial** | Likeness holds, animation is weak. | The keepsake tier: a static rotatable "3D keepsake" viewer — E3 without E4's audio drive. No new promise about speaking. |
| **Fail** | Likeness does not hold. | Nothing. Discard the spike; the D-ID talking photo remains the flagship face. The two days are the whole loss. |

## What the build-out would inherit (for scoping, not for building now)

- **Photo set is family-curated, not ML-selected.** One anchor portrait —
  which is also the age at which the family meets them — defaulting to
  `avatarPath` else the first gallery photo, plus up to 6 supporting
  photos, with a hint to prefer same-era shots. `source_photo_ids` are
  stored with the artifact, so every future model upgrade is a one-click
  regeneration against the same curated set. Colourised variants (Phase D)
  are preferred as inputs where they exist.
- **Generation is async and row-durable**, not Redis-durable: minutes-long
  predictions mean no `Prefer: wait`. The `person_models` row is what makes
  generation survive a closed tab.
- **Audio drive has a floor.** Option (a) is LAM's Audio2Expression client
  side (ONNX web runtime) if it holds real-time; option (b) is a WebAudio
  `AnalyserNode` on the Phase-B TTS audio driving mouth amplitude over the
  Layer-0 idle drift. Option (b) always works and needs no extra model —
  ship it as the floor even if (a) passes.
- **Failure is non-fatal by construction.** Load failure, fps collapse,
  WebGL context loss all flip the same `faceLive=false` and the still
  portrait underneath carries the scene — the identical contract Phase C
  already keeps (`useAvatarStream.ts`, and `LivingPortrait`'s `children`
  slot is the mount point it lands in).
- **Honesty.** Every angle the camera never saw is AI-imagined. The
  interstitial says exactly that while 3D mode is on, and the settings copy
  names Replicate and the photo hand-off — the same consent contract
  colourisation already keeps.

## Effort honesty

Spike: 2 days, capped. Build-out after a pass: ~1–2 weeks. That week is
spent only on evidence that already exists in the table above.
