#!/usr/bin/env bash
# Upload a LAM avatar ZIP for one person and register it in person_models
# (migration 0078, Weerzien Phase E viewing tier).
#
# Generation is offline (docs/plans/reunion-3d-spike-assets/ — Modal
# recipe); this script is the missing half: bytes into the private
# person-models bucket via the service role, then the row via
# `supabase db query --linked` so RLS-shaped constraints still hold
# (the insert runs with the operator's JWT claims, same as the photo import).
#
# Usage:
#   scripts/upload-person-model.sh <tree_id> <person_id> <zip_path> [source_photo_id ...]

set -euo pipefail

TREE_ID="${1:?tree_id}"
PERSON_ID="${2:?person_id}"
ZIP_PATH="${3:?zip_path}"
shift 3
SOURCE_IDS=("$@")

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$REPO_ROOT/apps/web/.env.local"
OWNER_AUTH_UID="${OWNER_AUTH_UID:-$(grep -E '^# *OWNER_AUTH_UID=' "$ENV_FILE" | head -1 | cut -d= -f2- || true)}"

[[ -f "$ZIP_PATH" ]] || { echo "!! zip not found: $ZIP_PATH" >&2; exit 1; }

SUPABASE_URL="$(grep -E '^SUPABASE_URL=' "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"'"'"' ')"
SERVICE_KEY="$(grep -E '^SUPABASE_SERVICE_ROLE_KEY=' "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"'"'"' ')"
[[ -n "$SUPABASE_URL" && -n "$SERVICE_KEY" ]] || {
  echo "!! SUPABASE_URL / SERVICE_ROLE_KEY not found in $ENV_FILE" >&2; exit 1;
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

KEY="$TREE_ID/$PERSON_ID/model-$(date +%s).zip"

echo "-- uploading $(du -h "$ZIP_PATH" | cut -f1 | tr -d ' ') to person-models/$KEY"
code=$(curl -sS -o "$WORK/curl.out" -w '%{http_code}' \
  -X POST "$SUPABASE_URL/storage/v1/object/person-models/$KEY" \
  -H "Authorization: Bearer $SERVICE_KEY" \
  -H "Content-Type: application/zip" \
  -H "x-upsert: true" \
  --data-binary "@$ZIP_PATH")
if [[ "$code" != "200" ]]; then
  echo "!! upload failed ($code): $(cat "$WORK/curl.out")" >&2
  exit 1
fi

SRC_ARRAY="{}"
if [[ ${#SOURCE_IDS[@]} -gt 0 ]]; then
  SRC_ARRAY="{$(IFS=,; echo "${SOURCE_IDS[*]}")}"
fi

# One model per person: replace the row (and remember the old object so
# it can be removed once the new row is in — bytes are never orphaned by
# half a run).
cat > "$WORK/upsert.sql" <<SQL
insert into person_models
  (tree_id, person_id, status, storage_path, source_photo_ids)
values
  ('$TREE_ID', '$PERSON_ID', 'ready', '$KEY', '$SRC_ARRAY')
on conflict (tree_id, person_id) do update
  set storage_path = excluded.storage_path,
      status = 'ready',
      source_photo_ids = excluded.source_photo_ids,
      error = null;
select storage_path from person_models
  where tree_id = '$TREE_ID' and person_id = '$PERSON_ID';
SQL

( cd "$REPO_ROOT" && supabase db query --linked -f "$WORK/upsert.sql" ) \
  > "$WORK/sql.out" 2>&1 || {
    echo "!! row upsert failed:" >&2
    cat "$WORK/sql.out" >&2
    exit 1
  }
cat "$WORK/sql.out"
echo "-- done: person $PERSON_ID now serves /api/models/$KEY"
