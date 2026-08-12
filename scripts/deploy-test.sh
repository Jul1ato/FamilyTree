#!/usr/bin/env bash
#
# Put the current commit on test.stamboom.xyz.
#
# This is the only way code should reach anywhere. Production is never
# deployed to directly — it is reached by scripts/promote-prod.sh, which
# refuses to run unless the commit it is promoting is the one this script
# last put on test.
#
# The working tree must be clean. That is not fussiness: the deployment
# records the commit SHA, promote-prod.sh compares against it, and a dirty
# tree means the SHA describes something other than what was actually
# built and tested.

set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"

# Staging answers on two names, and the order matters: the first one that
# aliases successfully is the one promote-prod.sh will read the tested
# commit from.
#
# familytree-test.vercel.app is first because it always works — Vercel
# owns that zone, so there is no DNS to get wrong and no certificate to
# wait for. test.stamboom.xyz is the nicer name and is tried too, but its
# zone is served by Cloudflare (the domain is registered at Namecheap and
# its nameservers point at Cloudflare, so Namecheap's DNS panel has no
# effect on it) and it needs a CNAME record adding before Vercel can
# issue it a certificate. Until then this script says so and carries on
# rather than failing a build that is perfectly good.
TEST_DOMAINS=(familytree-test.vercel.app test.stamboom.xyz)
TEST_DOMAIN="${TEST_DOMAINS[0]}"

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

# ── 1. The tree must describe what we are about to build ────────────────

if [ -n "$(git status --porcelain)" ]; then
  git status --short
  fail "Working tree is not clean. Commit or stash first — the deployment is
tagged with HEAD, and promote-prod.sh trusts that tag."
fi

SHA="$(git rev-parse HEAD)"
SHORT="$(git rev-parse --short HEAD)"
SUBJECT="$(git log -1 --pretty=%s)"

bold "→ Deploying ${SHORT} to ${TEST_DOMAIN}"
echo "  ${SUBJECT}"
echo

# ── 2. Gates that are cheaper here than on the far side of a deploy ─────

cd "$ROOT/apps/web"
bold "→ Typecheck"
npx tsc --noEmit
bold "→ Lint"
npx eslint components lib app
bold "→ Tests"
npx vitest run --reporter=dot
cd "$ROOT"
echo

# ── 3. Build and publish ────────────────────────────────────────────────
#
# A preview deployment, which means it is built with the PREVIEW
# environment — its own NEXT_PUBLIC_SITE_URL, and (once the staging
# database exists) its own Supabase project. Production env vars are never
# read here, which is exactly why this is safe to break.

bold "→ Building"
# Scraped rather than read off the last line: the CLI prints a plain URL
# in a terminal and a JSON envelope when it thinks it is being scripted,
# so "the last line" is sometimes just a closing brace. The deployment
# URL is the one thing both shapes contain. Inspect links live on
# vercel.com, so matching *.vercel.app cannot pick one up by mistake.
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT
npx vercel deploy --yes 2>&1 | tee "$LOG"
URL="$(grep -oE 'https://[a-zA-Z0-9.-]+\.vercel\.app' "$LOG" | tail -1)"
[ -n "$URL" ] || fail "Could not find a deployment URL in the vercel output."

LIVE=()
for DOMAIN in "${TEST_DOMAINS[@]}"; do
  bold "→ Aliasing to ${DOMAIN}"
  if npx vercel alias set "$URL" "$DOMAIN" >/dev/null 2>&1; then
    LIVE+=("$DOMAIN")
  else
    echo "  skipped — ${DOMAIN} is not ready (see below)"
    UNREADY=1
  fi
done

[ ${#LIVE[@]} -gt 0 ] || fail "No staging domain could be aliased. The build is fine and is
reachable at ${URL}, but something is wrong with the project's domains."

echo
bold "✓ ${SHORT} is on staging"
for DOMAIN in "${LIVE[@]}"; do echo "  https://${DOMAIN}"; done
echo "  build:   ${URL}"
echo "  commit:  ${SHA}"

if [ -n "${UNREADY:-}" ]; then
  cat <<EOF

  Note: test.stamboom.xyz could not be aliased. Vercel cannot issue it a
  certificate until the zone has this record. The zone is served by
  CLOUDFLARE — the domain is registered at Namecheap, but its nameservers
  point at Cloudflare, so records added in Namecheap's panel do nothing.

    Type:   CNAME
    Name:   test
    Target: 4c7f80d36e30b673.vercel-dns-017.com
    Proxy:  DNS only (grey cloud — orange breaks certificate issuance)
EOF
fi

echo
echo "Try it. When you are confident, promote the SAME commit:"
echo "  ./scripts/promote-prod.sh"
