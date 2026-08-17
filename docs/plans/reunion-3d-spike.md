# Weerzien Phase E — the two-day 3D spike

**Status: attempted 2026-08-17, and it did not reach Day 1.** Two
prerequisites are missing, either of which alone stops the spike. Neither
is a reason to redesign Phase E — the design below still stands. See
"Why Day 1 never started" before spending anything else here.

Nothing was built, and nothing needs to be un-built: the two days are not
yet spent. That is the spike working as intended.

No Phase E build-out commit may land until the four gates below are filled
in. That is not a formality: `person_models`, migration 0069, the
`person-models` bucket, `/api/models/[...path]`, the E2 curation picker and
`ModelStage` are all pure cost-of-carry — an RLS surface, a signed-URL
proxy and a runtime dependency to maintain — with no consumer at all until
a gate that is *pre-authorized to return "discard"*. The plan's own words:
"Nothing speculative ships in 0068."

Everything on this page is transcribed from §9 of the plan of record. It is
the instrument, not the verdict.

## Why Day 1 never started

Checked 2026-08-17 against production (`De Groot Familie Stamboom`) and
this machine.

**1. The archive holds no photograph of anyone who has died.**

| Measure | Value |
|---|---|
| `person_photos` rows | **0** |
| `storage.objects`, all buckets | **4**, all in `person-avatars` |
| Persons with `avatar_path` | 3 |
| Deceased persons with `avatar_path` | **0** |
| Persons / deceased persons in the tree | 13 340 / 8 197 |

Day 1 says "best van Rozen portrait". There is no van Rozen portrait.
There is no portrait of any of the 8 197 deceased people in the archive.
Gate (a) is a family looking at a face and saying whether it is theirs;
with no face in the system, the gate cannot be run, passed or failed.

This is bigger than Phase E. Weerzien's whole visual ladder above Layer 0
takes a photograph as its input: Phase C animates one, Phase D colourises
one, Phase E reconstructs from one. All three shipped, and on today's data
all three are inert — every deceased person falls through to
`LivingPortrait`'s drawn absence (the initials in a frame). That fallback
is working exactly as designed; it is simply the only thing anyone can
currently see.

**2. There is no route to a GPU from here.**

| Path | State |
|---|---|
| Local inference | M4 Max, `arm64`. LAM pins `device, dtype = "cuda", torch.float32`; there is no MPS or CPU path in the repo. |
| Local cog build for Replicate | No Docker on this machine — `cog` cannot build. |
| Replicate / fal hosted LAM | Not published by anyone on either. Custom deployment is the only option, which needs the Docker above. |
| `REPLICATE_API_TOKEN` | Not set in `.env.local`. (`reunionProviders()` already reads it for Phase D, so colourisation has never run locally either.) |
| Official demo `3DAIGC/LAM` | Runs on `cpu-basic` with `@spaces.GPU` commented out. Verified by calling `/core_fn` with **the Space's own bundled example** — `event: error`, immediately. The public demo is dead, not slow. |

**3. What the field evidence says while we wait.** Not a substitute for
gate (a), but it sharpens what Day 1 is testing. LAM is trained on
**VFHQ** — 15 204 clips, 3M frames, *interview footage*: modern, colour,
sharp, lit, frontal, alive. A sepia studio portrait from 1890 is the
far tail of that distribution, and the paper's limitations section does
not discuss historical photographs at all. The plan's stated worry was
right, and Tier B (restoration preconditioning) is therefore likely to be
load-bearing rather than optional — plan on Day 2, do not hope to skip it.

## What has to be true before this page is opened again

1. **Photographs of deceased people exist in the archive.** Enough for a
   fair test: ideally 2–4 portraits of one well-documented person, since
   Day 2's anchor competition needs candidates. The HZB import carried no
   images, so this is a fresh upload, not a re-import.
2. **One working GPU path.** Cheapest first: duplicate `3DAIGC/LAM` to a
   paid GPU Space (hours, not weeks, and disposable), or install Docker
   and deploy the cog to Replicate — which Phase D's colourisation would
   also finally be able to use.

Prerequisite 1 gates prerequisite 2: buying GPU time before there is a
family face to test is spending money to look at strangers.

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

| # | Gate | Threshold | Result (2026-08-17) | Verdict |
|---|---|---|---|---|
| a | **Likeness** | The family says "that's him", not "a game character". Likeness beats novelty, or the phase dies here. | Not run — no photograph of any deceased person exists to reconstruct from. | **Blocked** |
| b | **Frame rate** | ≥ 30 fps on a mid-range laptop. | Not measured. Authors report 562.9 fps (A100) and 110+ fps on a Xiaomi 14 phone; Gaussian splats are cheap to draw. | Unlikely to bind |
| c | **Generation cost** | Pennies per person. | Not measured. One forward pass, seconds of GPU, once per person forever. | Unlikely to bind |
| d | **Artifact weight** | ≤ ~50 MB, interactive in < 5 s on home broadband. | Not measured. | Open |

Only gate (a) was ever the real risk, and it is the one that could not be
run. (b) and (c) are provisional readings of published numbers, recorded
so a future session does not re-derive them — they are not passes.

Gate (a) is not a tiebreaker for the other three. A 60 fps, two-cent,
8 MB head that reads as a stranger fails the spike outright.

## Outcomes — all three pre-authorized

| Outcome | Meaning | What ships |
|---|---|---|
| **Pass** | All four gates met. | Build E2–E4 + migration 0069: `person_models`, the `person-models` bucket, `/api/models/[...path]`, the curation picker, `ModelStage`, and `'model3d'` added to the `reunion_face` CHECK. |
| **Partial** | Likeness holds, animation is weak. | The keepsake tier: a static rotatable "3D keepsake" viewer — E3 without E4's audio drive. No new promise about speaking. |
| **Fail** | Likeness does not hold. | Nothing. Discard the spike; the D-ID talking photo remains the flagship face. The two days are the whole loss. |
| **Blocked** *(where we are, 2026-08-17)* | The gate could not be run. | Nothing, and nothing is decided. Phase E is neither alive nor dead — it is unstarted, pending the two prerequisites above. Do not read this as a fail and do not build against it. |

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
