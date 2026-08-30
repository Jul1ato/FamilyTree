# Modal LAM Pipeline (`familytree-model3d`)

## What This Is

This is the deployed Modal app that generates 3D avatar heads for the Weerzien Phase E viewing tier. The app is triggered by `/api/models/generate` (a POST that mints two signed Supabase upload URLs for the model and preview, plus a callback token).

The pipeline runs entirely on Modal's infrastructure:
1. **Restore** (GFPGAN on T4) — restore damaged or low-quality source photos
2. **Colorize** (DDColor on T4) — convert B&W photos to colour (skipped if already colourful)
3. **Reconstruct** (LAM on T4 + 32GB) — generate the 3D head and animation from the restored photo
4. **Prune + Verify** (CPU in-process) — mute disconnected splat islands and fade the bust vignette, then validate solidity across a yaw sweep; heads failing the quality gate are rejected
5. **Artifacts up** — PUT the pruned OAC ZIP and preview PNG to Supabase using the caller's signed URLs (the app never gives Modal a service key)
6. **Callback** — POST the result (success, metrics, or error) back to `/api/models/<rowId>/callback` with an HMAC token bound to that specific row and attempt

**Security invariant:** Modal never sees a Supabase service-role key. It can write only to the two signed URLs the caller mints, and it can flip only one row (via an HMAC-verified callback). Everything else — person records, tree state, user permissions — lives behind RLS in the app.

## How to Deploy

```bash
./scripts/deploy-model3d.sh
```

The script:
1. Creates a venv at `infra/lam-pipeline/.venv`
2. Installs modal and fastapi[standard]
3. Checks `~/.modal.toml` exists (run `.venv/bin/modal setup` if not)
4. Checks the `familytree-model3d` Modal secret exists (instructions printed if not)
5. Runs `modal deploy modal_pipeline.py`
6. Prints the three env vars the web app needs

**First deploy warning:** GPU image building and HuggingFace weight downloads take 30–90 minutes (one-time only; later deploys reuse cached images unless image definitions change). Watch progress at https://modal.com/apps/familytree-model3d.

## Secret Setup

```bash
.venv/bin/modal secret create familytree-model3d \
  MODEL3D_ENDPOINT_TOKEN="$(openssl rand -hex 32)"
```

This single secret holds the bearer token the `trigger` endpoint validates. Store it also in:
- `.env.local` (repo root, symlinked to `apps/web/.env.local`) as `MODAL_MODEL3D_TOKEN`
- Vercel (production and preview environments, **NOT marked sensitive** — sensitive vars break `vercel pull` in this repo's CI) as `MODAL_MODEL3D_TOKEN`

## Web App Environment Variables

After deploy, set these in `.env.local` and Vercel (all environments, **not marked sensitive**):

| Variable | Source | Notes |
|----------|--------|-------|
| `MODAL_MODEL3D_URL` | The trigger endpoint URL printed by `modal deploy` | Only this one changes per deploy |
| `MODAL_MODEL3D_TOKEN` | The Modal secret value (`openssl rand -hex 32`) | Stable once set |
| `MODEL3D_CALLBACK_SECRET` | `openssl rand -hex 32` | Stable once set; used to sign the callback HMAC |

The token and callback secret are **not sensitive** in Vercel (the app will not work if they are — sensitive env vars are not fetched in CI/CD, breaking `vercel pull` locally).

## Build Traps

The three GPU image definitions in `modal_pipeline.py` (lines 41–146) were ported from the spike code in `docs/plans/reunion-3d-spike-assets/`. Each odd-looking line is a debugging session:

- **chumpy**: `pip install --no-build-isolation chumpy==0.70` (line 63). Chumpy's setup.py does `import pip` internally, which fails inside pip's build isolation. Install it after the main requirements when numpy is already in place.
- **CC/CXX pinned to gcc** (lines 72, 79): Modal's builder exports `CXX=clang++`, but torch's C++ extensions probe for it and fail (clang is not installed). Pinning to gcc is mandatory.
- **LAM repository SHA**: Pinned to `339573649dd93df4cba8093a964e85a80d1b61f3` (line 34 of `modal_pipeline.py`). This is not the latest LAM; it is the revision known to work with the chosen torch/pytorch3d pins and the Blender 4.0.2 setup. Do not upgrade casually — the repo's weight downloads from HuggingFace can flake, and the Aliyun asset mirror has been known to go offline.
- **Per-image torch pins**: Lines 49, 120, 142 pin different torch versions intentionally. LAM needs torch 2.3.0, but GFPGAN and DDColor need 2.1.2. Do not "unify" these without running full smoke tests.
- **Blender script paths rewritten to absolute** (lines 104–108): Blender resolves relative `--python` paths against `$HOME`, not the working directory we pass to the subprocess. It then exits 0 on the resulting OSError, so script failures silently produce no GLB output. Absolute paths are required.

**Never casually rebuild the LAM image.** A cached image is an asset. If you must rebuild (e.g., to pick up a pytorch security patch), expect 30–60 minutes and potential HuggingFace/Aliyun timeouts. Plan accordingly.

## Cost

Rough Modal pricing (T4 ≈ $0.59/hour):

- **Warm generation** (image already in Supabase, models cached): ~$0.05–$0.06/head
- **Cold generation** (first run, weights cached but container starting): ~$0.09–$0.12/head
- **GPU hours**: The full pipeline (restore + colorize + reconstruct + prune) takes ~6–8 minutes per head

The app rate-limits generations to 20 per tree per day to keep costs predictable.

## Debugging

### Logs

```bash
modal app logs familytree-model3d
```

Shows `trigger` POST receipts and orchestrate run logs (stdout/stderr from each stage).

### Reconstructed Artifacts

All intermediate outputs (LAM renders, solidity reports, etc.) persist to the `lam-spike-out` Modal volume for post-mortem analysis:

```bash
# List items in the volume
modal volume list

# Retrieve a specific reconstruction
modal volume get lam-spike-out <stem>
```

Where `<stem>` is the person_id + timestamp (e.g., `abc123def-1630000000`).

### Failed Callbacks

If the callback POST fails 3 times (with backoff), the generation succeeds but the app does not hear about it. The row in `person_models` stalls with `status = 'processing'` and the UI shows "Processing..." indefinitely.

Retrying the generation creates a fresh row and callback, so the original stale row either expires (30 minutes) or must be cleaned up manually:

```bash
supabase db query --linked <<SQL
update person_models
set status = 'failed', error = 'callback_lost'
where tree_id = '...' and person_id = '...' and status = 'processing'
  and updated_at < now() - interval '1 hour';
SQL
```

### Quality Gate Rejections

Heads failing the solidity gate (mean face opacity < 0.99 at 5 yaw angles) are rejected with error code `quality_gate`. The full solidity report is in `metrics.solidity`:

```json
{
  "-43": {"mean": 0.9854, "pctBelow09": 3.2, "samples": 1247},
  "-21": {"mean": 0.9901, "pctBelow09": 1.1, "samples": 1312},
  "0": {"mean": 0.9889, "pctBelow09": 2.8, "samples": 1401},
  "21": {"mean": 0.9923, "pctBelow09": 0.5, "samples": 1389},
  "43": {"mean": 0.9841, "pctBelow09": 3.9, "samples": 1234}
}
```

If all yaws pass (mean ≥ 0.99), the generation succeeds. Use this to understand why a photo was rejected — usually low face contrast, severe lighting, or post-restoration artifacts.
