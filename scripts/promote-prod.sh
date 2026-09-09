#!/usr/bin/env bash
#
# Send the commit you tested on staging to app.stamboom.xyz —
# where the family is.
#
# WHY THIS REBUILDS RATHER THAN PROMOTING THE ARTIFACT
#
# `vercel promote` re-points production at an existing build without
# rebuilding it. That sounds like the stronger guarantee, and for a single
# environment it is. It is wrong here: NEXT_PUBLIC_* variables are baked
# into the bundle at build time, and the test build is compiled against
# the test environment. Promoting that artifact would ship test
# configuration — eventually, a test database — to real customers.
#
# So the unit that gets promoted is the COMMIT, not the bundle. This
# script refuses to run unless the commit currently serving
# staging is exactly HEAD, then rebuilds it against production
# configuration. `vercel promote` still has a job here: rolling
# production BACK to a previous production build, which is safe precisely
# because that build was already compiled with production config.

set -euo pipefail

cd "$(dirname "$0")/.."
# The name promote-prod.sh reads the tested commit from. Must match the
# FIRST entry of TEST_DOMAINS in deploy-test.sh — that is the one
# guaranteed to have been aliased, because it needs no external DNS.
TEST_DOMAIN="familytree-test.vercel.app"
PROD_DOMAIN="app.stamboom.xyz"
TEAM="team_rp035OvokIFb0NNHEv4cImfB"
AUTH_JSON="$HOME/Library/Application Support/com.vercel.cli/auth.json"

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

TOKEN="${VERCEL_TOKEN:-}"
if [ -z "$TOKEN" ] && [ -f "$AUTH_JSON" ]; then
  TOKEN="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['token'])" "$AUTH_JSON")"
fi
[ -n "$TOKEN" ] || fail "No Vercel token. Run 'npx vercel login', or export VERCEL_TOKEN."

# ── 1. HEAD must be a real, committed thing ─────────────────────────────

if [ -n "$(git status --porcelain)" ]; then
  git status --short
  fail "Working tree is not clean. Whatever you are about to ship is not
what is in the commit."
fi

SHA="$(git rev-parse HEAD)"
SHORT="$(git rev-parse --short HEAD)"

# ── 2. …and it must be the thing you actually tried ─────────────────────
#
# Asks Vercel which deployment staging currently serves, and
# which commit that deployment was built from. This is the whole gate.

bold "→ Checking what is on ${TEST_DOMAIN}"
TESTED="$(python3 - "$TOKEN" "$TEAM" "$TEST_DOMAIN" <<'PY'
import json, sys, urllib.request, urllib.error
token, team, domain = sys.argv[1], sys.argv[2], sys.argv[3]

def get(url):
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())

try:
    alias = get(f"https://api.vercel.com/v4/aliases/{domain}?teamId={team}")
    dep_id = alias.get("deploymentId") or (alias.get("deployment") or {}).get("id")
    if not dep_id:
        print("NONE"); raise SystemExit
    dep = get(f"https://api.vercel.com/v13/deployments/{dep_id}?teamId={team}")
    meta = dep.get("meta") or {}
    print(meta.get("githubCommitSha") or meta.get("gitCommitSha") or "UNKNOWN")
except urllib.error.HTTPError:
    print("NONE")
PY
)"

case "$TESTED" in
  NONE)
    fail "Nothing is deployed to ${TEST_DOMAIN} yet.
Run ./scripts/deploy-test.sh first." ;;
  UNKNOWN)
    fail "The deployment on ${TEST_DOMAIN} carries no commit SHA, so there is
no way to prove it matches HEAD. Re-run ./scripts/deploy-test.sh." ;;
esac

if [ "$TESTED" != "$SHA" ]; then
  echo
  echo "  on ${TEST_DOMAIN}:  ${TESTED:0:7}  $(git log -1 --pretty=%s "$TESTED" 2>/dev/null || echo '(commit not found locally)')"
  echo "  at HEAD:            ${SHORT}  $(git log -1 --pretty=%s)"
  echo
  fail "These are different commits. Production only ever gets something that
has been sitting on ${TEST_DOMAIN}. Run ./scripts/deploy-test.sh, try it,
then come back."
fi

echo "  ${SHORT} — matches HEAD ✓"
echo

# ── 3. Say it out loud ──────────────────────────────────────────────────

CURRENT="$(npx vercel ls family-tree --prod 2>/dev/null | grep -o 'https://[^ ]*vercel.app' | head -1 || true)"
bold "About to replace ${PROD_DOMAIN} — the one the family uses."
echo "  new:      ${SHORT}  $(git log -1 --pretty=%s)"
[ -n "$CURRENT" ] && echo "  current:  ${CURRENT}"
echo
printf 'Type the short SHA (%s) to continue: ' "$SHORT"
read -r CONFIRM
[ "$CONFIRM" = "$SHORT" ] || fail "Not confirmed. Nothing changed."
echo

# ── 4. Rebuild against production configuration ─────────────────────────

bold "→ Building for production"
# Scraped, not read off the last line — see the note in deploy-test.sh.
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT
npx vercel deploy --prod --yes 2>&1 | tee "$LOG"
PROD_URL="$(grep -oE 'https://[a-zA-Z0-9.-]+\.vercel\.app' "$LOG" | tail -1)"
[ -n "$PROD_URL" ] || fail "Could not find a deployment URL in the vercel output."

# autoAssignCustomDomains is on, so a production deploy can sweep up every
# project domain. test.stamboom.xyz is pinned to a branch name to prevent
# that — this re-checks rather than trusting it, because the failure is
# silent and the consequence is that test and production become the same
# thing without anyone noticing.
STILL="$(python3 - "$TOKEN" "$TEAM" "$TEST_DOMAIN" <<'PY'
import json, sys, urllib.request, urllib.error
token, team, domain = sys.argv[1], sys.argv[2], sys.argv[3]
try:
    req = urllib.request.Request(f"https://api.vercel.com/v4/aliases/{domain}?teamId={team}",
                                 headers={"Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req) as r:
        a = json.loads(r.read())
    print(a.get("deploymentId") or (a.get("deployment") or {}).get("id") or "NONE")
except urllib.error.HTTPError:
    print("NONE")
PY
)"

echo
bold "✓ ${PROD_DOMAIN} is now running ${SHORT}"
echo "  build:  ${PROD_URL}"
echo "  test:   ${TEST_DOMAIN} still on deployment ${STILL}"
echo
echo "If it goes wrong, roll production back to the previous build:"
echo "  npx vercel ls family-tree --prod        # find the last good one"
echo "  npx vercel promote <that-url>           # instant, no rebuild"
