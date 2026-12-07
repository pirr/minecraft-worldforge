#!/usr/bin/env bash
# Write a scenario sheet with the model: from a tale of the list, from your own story, or from a book.
#   pipeline/sheet-job.sh <out.txt> tale <tale index> [mechanics]          tale index: line of pipeline/sheets/tales.txt (./wf tales)
#   pipeline/sheet-job.sh <out.txt> story <story.txt> [mechanics]          your story, up to ~8000 characters
#   pipeline/sheet-job.sh <out.txt> book <book.txt> [mechanics] [episode]  a long text: digest first, then the sheet
#   mechanics: comma list like M6,M17,M2,M4 (else picked at random)
set -uo pipefail
P=$(cd "$(dirname "$0")" && pwd); . "$P/lib/env.sh"
OUT=$1; MODE=$2; SRC=$3; MECH=${4:-}; EP=${5:-}
M=(); [ -n "$MECH" ] && M=(--mech "$MECH")
echo "== $(date '+%F %T') sheet: $MODE $SRC -> $OUT"
wf_lock_model "sheet $(basename "$OUT")"
trap 'wf_unlock_model' EXIT
trap 'exit 143' TERM INT
wf_llm_start || { echo "the model server did not start"; exit 1; }
case $MODE in
  tale)  python3 "$P/sheets/sheetgen.py" 1 --start "$SRC" "${M[@]}" --file "$OUT" ;;
  story) python3 "$P/sheets/sheetgen.py" 1 --story "$SRC" "${M[@]}" --file "$OUT" ;;
  book)  E=(); [ -n "$EP" ] && E=(--episode "$EP")
         python3 "$P/sheets/bookdigest.py" "$SRC" "${E[@]}" >"${OUT%.txt}.digest.txt" && echo "digest: ${OUT%.txt}.digest.txt" &&
         python3 "$P/sheets/sheetgen.py" 1 --story "${OUT%.txt}.digest.txt" "${M[@]}" --file "$OUT" ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
rc=$?
wf_llm_stop
echo "== $(date '+%F %T') done rc=$rc"; exit $rc
