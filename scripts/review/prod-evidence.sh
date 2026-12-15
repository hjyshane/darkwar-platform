#!/bin/bash
# Mac twin of prod-evidence.ps1: run scripts/review/sql/*.sql against
# PRODUCTION, one at a time, saving each result as JSON. Read-only queries.
#
#   bash ~/darkwar-platform/scripts/review/prod-evidence.sh
#
# Needs this checkout `supabase link`ed (docs/runbooks/mac-setup.md). The
# Windows main checkout is the usual place to run it; one run is enough.

WORKDIR="${WORKDIR:-$HOME/darkwar-platform}"
OUT_DIR="${OUT_DIR:-${DW_DATA_DIR:-$HOME/dw-data}/review/$(date +%Y-%m-%d)}"
PAUSE="${PAUSE:-3}"
HERE="$(cd "$(dirname "$0")" && pwd)"

command -v supabase >/dev/null 2>&1 || { echo "FAIL: supabase CLI not on PATH"; exit 1; }
help=$(supabase db query --help 2>&1)
if echo "$help" | grep -q -- '--linked'; then target=--linked
elif echo "$help" | grep -q -- '--remote'; then target=--remote
else echo "FAIL: this supabase CLI has no db query --linked or --remote"; exit 1; fi

mkdir -p "$OUT_DIR"
supabase migration list "$target" --workdir "$WORKDIR" >"$OUT_DIR/00_migration_list.txt" 2>&1
echo "00_migration_list.txt written"

failed=0
for f in "$HERE"/sql/*.sql; do
  name=$(basename "$f" .sql)
  # stdout only, so CLI progress on stderr cannot corrupt the JSON.
  if supabase db query "$target" --workdir "$WORKDIR" --output-format json -f "$f" >"$OUT_DIR/$name.json"; then
    echo "ok   $name.sql -> $(wc -c <"$OUT_DIR/$name.json" | tr -d ' ') bytes"
  else
    failed=$((failed + 1))
    echo "FAIL $name.sql - see the error above"
  fi
  sleep "$PAUSE"
done

echo
echo "$failed failed; output in $OUT_DIR"
[ "$failed" -eq 0 ]
