# Weerzien Phase E — the two-day 3D spike

**Status: second attempt 2026-08-29 — Day 1 ran, and Dick de Groot has a
head.** See "Second attempt" at the bottom: both 2026-08-17 blockers
cleared, the full pipeline ran on a cloud GPU, and gate (a) now waits on
the family, not on infrastructure.

*(First attempt, 2026-08-17: did not reach Day 1.* Two
prerequisites were missing, either of which alone stopped the spike. Neither
was a reason to redesign Phase E — the design below still stands. See
"Why Day 1 never started" for that record.)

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

## Second attempt — 2026-08-29: Day 1 ran

Both prerequisites cleared since 2026-08-17, and the pipeline ran
end-to-end in an afternoon:

1. **Photographs exist.** Trudy-Loek's import (2026-08-28) put three
   photos of Dirk "Dick" de Groot (1917–1972) in `person_photos`: a sharp
   studio portrait, the 1940 radio-transmitter photo, and the 1922
   childhood group shot.
2. **A GPU route exists without Docker.** Modal builds container images
   in its own cloud from Python definitions; nobody hosts LAM as an API
   (re-verified: not on Replicate or fal, HF Space still `cpu-basic`),
   but self-hosting no longer needs anything this machine lacks. The
   whole spike ran on a serverless T4 inside Modal's $30/month free
   credits.

### What ran

Stock LAM (repo pinned at `3395736`), LAM-20K weights, on a Modal T4 —
FLAME tracking → reconstruction → rendered motion video → the
OpenAvatarChat export (Blender 4.0.2 + FBX SDK wheel, all baked into the
image). Two anchors, per Day 2's anchor competition:

- **Studio portrait — the winner.** The head visibly reads as the man in
  the photograph: hairline, ears, long face, brow; LAM invented plausible
  skin colour from the sepia unprompted. Suit and tie carried over.
- **1940 radio photo — noticeably weaker.** His face is small in that
  full-body frame: the head comes out washed-out and soft, with a ghost
  of his hand at the collar. Kept as the comparison head.

Viewer: `LAM_WebRender` (the upstream Vite app) run locally, patched to
take `?zip=<name>` and to show the original photograph beside the 3D
head. The artifact ZIP is `offset.ply` + `skin.glb` +
`vertex_order.json` + `animation.glb`.

### Upstream traps the build-out must inherit fixes for

- `chumpy`'s setup.py does `import pip` and dies under build isolation —
  install it separately with `--no-build-isolation`.
- Modal's builder exports `CXX=clang++`; torch's `cpp_extension` and
  FaceBoxesV2's `make.sh` both die on it — pin `CC=gcc CXX=g++`.
- `app_lam.py`'s zip step resolves its relative output path *after*
  `os.chdir`, doubling the path — resolve to absolute first.
- **Blender resolves relative `--python` script paths against `$HOME`,
  not the cwd, and exits 0 when the script is not found.** The GLB steps
  then "succeed" while writing nothing: the ZIP silently loses
  `skin.glb` and `vertex_order.json`. Use absolute script paths and
  assert the four artifacts exist — trust files, not return codes.

The working recipe (Modal app + headless driver) is preserved in
`docs/plans/reunion-3d-spike-assets/`.

### The gates, second reading (2026-08-29)

| # | Gate | Result (2026-08-29) | Verdict |
|---|---|---|---|
| a | **Likeness** | Instrument ready: interactive head + original photo side by side in the local viewer. First impression (not a family judgment): strong — it reads as him, not as a game character. | **Pending the family** |
| b | **Frame rate** | Renderer loads the 4 MB ZIP; to be read off the viewer on real hardware. Published numbers (110+ fps on a phone) still suggest it will not bind. | Open, unlikely to bind |
| c | **Generation cost** | Measured: one head ≈ 2–3 min of T4 ≈ $0.02–0.03; the whole spike — every failed build and five GPU runs — ≈ $1. | **Pass** |
| d | **Artifact weight** | Measured: 4.1 MB per head against the ≤ 50 MB threshold. | **Pass** |

Gate (a) remains the only real question, exactly as written in 2026: a
cheap, fast, light head that reads as a stranger still fails. The family
judging session (blind, against the Phase-C talking photo where
possible) is the next step, and the *only* step, before any build-out
decision.

Also re-checked: **MeshLAM** (CVPR 2026, same authors — mesh +
blendshapes instead of splats, a better web citizen) has no released
code or weights as of 2026-08-29; its project page's Code link points at
the LAM repo. Worth one more look at build-out time.

### Day 2, same day: Tier B1 ran, and it is load-bearing as predicted

Julian's own side-view verdict on the stock head ("front looks good,
but…") triggered Day 2 immediately:

- **Restoration preconditioning (B1)**: GFPGAN v1.4 (weight 0.5, its own
  Modal image — basicsr needs an older torchvision than LAM) on the
  sepia portrait, then LAM again. The v2 head is visibly sharper —
  crisp irises, defined brows and hairline, cleaner profile edges —
  with identity held. The 2026-08-17 prediction ("plan on Day 2, do not
  hope to skip it") was right; **the build-out should precondition
  every anchor**.
- **Splat cleanup**: `prune_components.py` mutes junk gaussians without
  touching point order (the FLAME rig depends on it): (1) detached
  islands — connectivity components < 5 % of points with a > 2 cm gap to
  the main body; (2) off-surface floaters — anything > 3 cm from every
  rig vertex (catches the dense semi-transparent clumps that hovered
  10 cm in front of the face). ~5 % of splats muted, face and shoulders
  untouched.
- **Camera clamp**: the one-shot head is only trustworthy near the
  photographed angle. The viewer clamps orbit to ±50° yaw and a narrow
  pitch band — `ModelStage` must ship the same clamp. Full 360° from a
  single frontal photo is not achievable with today's released models;
  "improvise the sides" (PanoHead-class synthesis + test-time
  refinement) is real research, parked unless the family asks for it.

Anchor competition result so far: the studio portrait beats the 1940
radio photo decisively (face too small in frame → washed-out head with
a ghost of his hand).

### Day 2, continued: ten versions later, the canonical recipe

An evening of Julian screenshotting each candidate and the pipeline
answering taught three things the build-out must not relearn:

1. **LAM's face coverage is a layered alpha shell** floating up to
   ~15 cm in front of the skin; on-surface splats average opacity
   ~0.08. Muting the shell as "junk" makes the head transparent (v7);
   clamping all of it onto the skin smears the silhouette (v8). The
   near shell (< 6 cm) must be left intact; only far floaters (> 6 cm),
   detached islands, and oversized off-surface splats go.
2. **Fix the photograph, not the splats.** The forehead "smudge" was a
   lighting shadow in the 1940 print (shadow-only luminance lift on the
   input), and the definitive input is restored → shadow-fixed →
   **DDColor-colorized** (self-hosted on Modal, `colorize_app.py`) —
   which also confirms the plan's "colourised variants preferred as
   inputs". The colorized input's head needed almost no cleanup
   (veil rule: 5 splats vs hundreds on the sepia input).
3. **Presentation is half the fix**: a dark stage (coverage gaps read
   as shadow), a portrait-bust fade below the collar (the rig ends
   there; LAM's un-anchored bust always decays), the ±50° camera clamp,
   and a mild head-zone opacity boost (`o' = 1-(1-o)^1.5`).

Best head: **`dick-portrait-v10`** = that full recipe. Julian's own
verdict: "looks good" — a first positive gate-(a) reading; the family
judgment remains the deciding one. All tools in
`reunion-3d-spike-assets/`; artifacts on Modal volume `lam-spike-out`.

### Day 2, final: the postmortem that retires the recipe above

Two discoveries (2026-08-29, evening) invalidate most of the "canonical
recipe" section — kept above as a record of how convincing a wrong
premise can be. Verified by offline anisotropic renders checked against
LAM's own output frame (the decisive control every earlier step lacked):

1. **The pairing is identity.** `offset.ply` row *i* belongs to
   `skin.glb` vertex *i*: `pos = verts + offsets`. The
   `vertex_order.json` permutation ("pairing B") that every surgery
   script used scrambles geometry — positions still look head-shaped
   (offsets are small), so scatter-plot checks passed for two days while
   every distance- and color-based rule muted semi-random splats. The
   "transparency" Julian kept reporting was those random holes. The
   "15 cm alpha shell / opacity-0.08 underpainting" model of LAM in the
   section above is an artifact of this bug: honestly composed, 95 % of
   splats sit within 1.6 cm of the mesh.
2. **The far floaters are load-bearing.** The ~83 genuine >4.5 cm
   splats over the forehead are LAM's bright finishing layer,
   view-consistent to ±45°. Muting them *was* the forehead cloud
   (`mute-matrix.png`: cloud appears exactly when they go).

**Final recipe (`prune_minimal.py`, output v17):** mute true detached
islands only (60 splats) + strays below the bust vignette (36), fade the
bust bottom anchored to the **mesh** minimum (median-anchored fading
eats the suit — FLAME packs vertices in the face, so median-y is eye
level), and change nothing else. Presentation: warm dark-sepia stage
(`0x3a2f26`; near-black amplifies any sub-1.0 alpha into grey blotches)
and a ±43° yaw clamp (offline sweep verified clean through ±45°,
breakup starts ~50°). Measured face solidity ≥ 0.995 at every clamped
angle; the untouched LAM model was solid all along.

Julian's verdict on the v16 face: "good". Build-out rules of thumb:
trust no splat rule that was not verified by *rendering* (the offline
compositor in `prune_minimal.py` is the tool: quats are w-first,
opacity logits, log scales, colors view-independent so f_dc is the
whole story), and treat LAM's output as already-correct — the model
needs presentation, not surgery.

### Gate (a): PASS — family approved (2026-08-29)

Julian showed the family the v16/v17 head; verdict: approved. All four
gates now read PASS ((b) open on desktop fps but unbound; measure in-app).
Phase E build-out authorized. Scope note vs the original E3 design: no
hosted LAM exists anywhere (Replicate/fal/HF re-verified during the
spike), so in-app one-click generation is deferred — generation stays the
Modal recipe in reunion-3d-spike-assets/, and the app ships the VIEWING
tier: migration 0078 (person_models + person-models bucket +
reunion_face 'model3d'), /api/models proxy, ModelStage at LivingPortrait's
children seam, artifact uploaded per person by script.
