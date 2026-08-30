#!/usr/bin/env bash
#
# Deploy the Modal pipeline (infra/lam-pipeline/modal_pipeline.py) that
# generates 3D heads for Weerzien Phase E.
#
# This gated fastapi_endpoint triggers the orchestrate function, which
# runs restore → colorize → LAM reconstruct → prune+verify → signed
# uploads to Supabase.

set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# ── 1. Prepare the LAM pipeline environment ─────────────────────────────

cd "$ROOT/infra/lam-pipeline"

if [[ ! -d .venv ]]; then
  bold "→ Creating venv"
  # Prefer a 3.12/3.11 interpreter: this machine's `python3` is 3.14,
  # whose ensurepip is broken in this install and which is newer than
  # modal's tested range anyway.
  PY=python3
  for cand in python3.12 python3.11 python3.10; do
    if command -v "$cand" >/dev/null 2>&1; then PY="$cand"; break; fi
  done
  "$PY" -m venv .venv
fi

bold "→ Installing dependencies"
.venv/bin/pip install --quiet --upgrade modal "fastapi[standard]"

# ── 2. Check Modal setup ────────────────────────────────────────────────

if [[ ! -f ~/.modal.toml ]]; then
  cat <<'EOF'

!! Modal is not set up. Run:
   .venv/bin/modal setup

   This will open your browser to authenticate and create ~/.modal.toml

EOF
  exit 1
fi

# ── 3. Check the Modal secret ──────────────────────────────────────────

if ! .venv/bin/modal secret list | grep -q familytree-model3d; then
  cat <<'EOF'

!! The Modal secret 'familytree-model3d' does not exist. Create it:

   .venv/bin/modal secret create familytree-model3d \
     MODEL3D_ENDPOINT_TOKEN="$(openssl rand -hex 32)"

   This token will be displayed once — copy it to the app's .env.local:
   MODAL_MODEL3D_TOKEN=<token>

   And separately to Vercel for MODAL_MODEL3D_TOKEN on all environments.

EOF
  exit 1
fi

# ── 4. Deploy ───────────────────────────────────────────────────────────

cat <<'EOF'

  → Deploying familytree-model3d

  WARNING: On the FIRST deploy, Modal builds the GPU images and downloads
  HuggingFace weights (LAM-20K) and Aliyun assets. This takes 30–90 minutes.
  Later deploys reuse cached images unless image definitions changed.

  Monitor progress at: https://modal.com/apps/familytree-model3d

EOF

.venv/bin/modal deploy modal_pipeline.py || fail "Deploy failed"

# ── 5. Print the next steps ────────────────────────────────────────────

echo
bold "✓ Deploy complete"
echo
bold "→ Set these three env vars in .env.local (repo root):"
echo "   MODAL_MODEL3D_URL=<the 'trigger' endpoint URL printed above>"
echo "   MODAL_MODEL3D_TOKEN=<the token from the Modal secret>"
echo "   MODEL3D_CALLBACK_SECRET=<mint once with openssl rand -hex 32, then NEVER rotate casually>"
echo
bold "→ Also set MODAL_MODEL3D_TOKEN and MODEL3D_CALLBACK_SECRET in Vercel:"
echo "   vercel env add MODAL_MODEL3D_TOKEN (all environments, not sensitive)"
echo "   vercel env add MODEL3D_CALLBACK_SECRET (all environments, not sensitive)"
echo
echo "The MODAL_MODEL3D_URL is the only one that varies per deploy. The token"
echo "and callback secret should be stable once set."
echo
bold "→ Smoke test the endpoint:"
echo "   curl -X POST https://<account>--familytree-model3d-<rand>.modal.run/trigger \\"
echo "     -H 'Authorization: Bearer <token>' \\"
echo "     -H 'Content-Type: application/json' \\"
echo "     -d '{...payload...}'"
