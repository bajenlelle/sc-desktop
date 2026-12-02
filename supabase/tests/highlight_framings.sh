#!/usr/bin/env bash
#
# Checks for highlight framings (20261202110000): the highlight_framings table and its two functions.
#
# The table is reached through find_highlight_framings and save_highlight_framing only: anyone signed in finds the
# framings of a recording by its fingerprint (the recording is the credential, as for video_cut_scans), and saves
# their own. The person, event, window and observation are checked. Nobody reads or writes the table directly, and
# anon calls neither function.
#
# Every statement runs inside BEGIN … ROLLBACK, so nothing is committed.
#
#   SUPABASE_DB_URL=<url> RLS_PREFLIGHT=supabase/migrations/20261202110000_highlight_framings.sql supabase/tests/highlight_framings.sh   # before applying
#   SUPABASE_DB_URL=<url> supabase/tests/highlight_framings.sh                                                                          # after
#
# Runs through psql over SUPABASE_DB_URL (e.g. staging's session pooler). The URL is never printed; its password
# is masked out of any output. VERBOSE=1 prints a failing probe's output.
set -euo pipefail
trap 'echo "highlight_framings.sh: failed at line $LINENO" >&2' ERR

cd "$(dirname "$0")/../.."

if [[ -z "${SUPABASE_DB_URL:-}" ]]; then
  echo "Set SUPABASE_DB_URL (the target's session pooler URL); this script runs through psql." >&2
  exit 1
fi
PSQL="${PSQL_BIN:-$(command -v psql || true)}"
if [[ -z "$PSQL" ]]; then echo "psql was not found (set PSQL_BIN)." >&2; exit 1; fi
MASK="${SUPABASE_DB_URL#*//}"; MASK="${MASK#*:}"; MASK="${MASK%%@*}"   # the password
echo "# Target: psql over SUPABASE_DB_URL (password masked in output)"
mask() { if [[ -n "$MASK" ]]; then local s="$1"; echo "${s//"$MASK"/***}"; else echo "$1"; fi; }

# One probe transaction: the errors (with SQLSTATEs) followed by a `"n": <value>`
# line built from the last row the probe printed.
probe() {  # $1=sql
  local rows errs status
  errs="$(mktemp)"
  rows="$("$PSQL" "$SUPABASE_DB_URL" -X -q -A -t -v ON_ERROR_STOP=1 -f - <<<$'\\set VERBOSITY verbose\n'"$1" 2>"$errs")" && status=0 || status=$?
  cat "$errs"; rm -f "$errs"
  if [[ $status -eq 0 ]]; then
    local n; n="$(grep -v '^$' <<<"$rows" | tail -1 || true)"
    echo "\"n\": ${n:-?}"
  fi
}

PREFLIGHT=""
if [[ -n "${RLS_PREFLIGHT:-}" ]]; then
  PREFLIGHT="$(cat "$RLS_PREFLIGHT")"$'\n;'
  echo "# Preflight: $RLS_PREFLIGHT applied inside every probe (rolled back)"
fi

FAILED=0
run() {  # $1=label  $2=expected  $3=sql as the actor
  # expected: ALLOWED rows=N | DENIED (RLS / privilege) | ERR:<sqlstate>
  local out got st actor="${ACTOR:-$W}" role="${ROLE:-authenticated}" claims
  if [[ "$role" == "anon" ]]; then claims='{"role":"anon"}'; else claims="{\"sub\":\"$actor\",\"role\":\"$role\"}"; fi
  out="$(probe "BEGIN; $PREFLIGHT $SEED SELECT set_config(\$\$request.jwt.claims\$\$, \$\$$claims\$\$, true); SET LOCAL ROLE $role; $3; ROLLBACK;" || true)"
  out="$(mask "$out")"
  if grep -q "42501\|violates row-level security\|permission denied" <<<"$out"; then
    got="DENIED"
  elif grep -q 'ERROR:' <<<"$out"; then
    got="ERR:$(grep -oE 'ERROR: +[0-9A-Z]{5}' <<<"$out" | head -1 | grep -oE '[0-9A-Z]{5}$' || true)"
  else
    got="ALLOWED rows=$(grep -o '"n": *[0-9]*' <<<"$out" | head -1 | grep -o '[0-9]*' || echo '?')"
  fi
  case "$got" in "$2"*) st="PASS";; *) st="FAIL"; FAILED=1;; esac
  printf "  %-58s expect=%-22s got=%-22s %s\n" "$1" "$2" "$got" "$st"
  if [[ "$st" == "FAIL" && -n "${VERBOSE:-}" ]]; then echo "$out" | sed 's/^/      /' | head -20; fi
}

d() { printf '$$%s$$' "$1"; }   # dollar-quote a literal

W="00000000-0000-4000-8000-0000001d7001"    # the player who framed
V="00000000-0000-4000-8000-0000001d7002"    # someone else with the same recording
KEY="$(printf 'f%.0s' {1..64})"
H="'{0123456789abcdef,fedcba9876543210,0f0f0f0f0f0f0f0f}'::text[]"
OBS='{"frames":[{"image":1,"x":0.5,"cameraCut":false}],"releaseImage":null,"rimX":null,"madeImage":null,"identity":"sure","note":""}'
SEED="INSERT INTO auth.users (id, email, created_at, raw_user_meta_data) VALUES
    ($(d $W), $(d probe-hlframe-w@example.invalid), now(), $(d '{"full_name":"Probe W"}')::jsonb),
    ($(d $V), $(d probe-hlframe-v@example.invalid), now(), $(d '{"full_name":"Probe V"}')::jsonb);
  INSERT INTO highlight_framings (fingerprint_key, duration_ms, frame_hashes, person_id, event_id, window_start, window_end, observation, framed_by)
  VALUES ($(d $KEY), 7200000, ARRAY[x'0123456789abcdef', x'fedcba9876543210', x'0f0f0f0f0f0f0f0f']::bit(64)[], $(d 4242), 7, 100, 103, $(d "$OBS")::jsonb, $(d $W));"

# Each prints one `n`: the rows it wrote or read.
save()  { echo "SELECT count(*) AS n FROM (SELECT save_highlight_framing($(d $KEY), 7200000, $H, $(d "$1"), $2, $3, $4, $(d "$5")::jsonb)) x"; }   # $1=person $2=event $3=start $4=end $5=observation
find()  { echo "SELECT count(*) AS n FROM find_highlight_framings(7200000, $H, $(d "$1"))"; }   # $1=person

echo "# W=$W (framed it)  V=$V (someone else)"
echo "== through the functions"
run "the player saves a framing"                         "ALLOWED rows=1" "$(save 4242 8 200 203 "$OBS")"
run "…and saving the same play again replaces it"        "ALLOWED rows=1" "$(save 4242 7 100 104 "$OBS"); SELECT count(*) AS n FROM find_highlight_framings(7200000, $H, $(d 4242))"
ACTOR=$V run "someone with the same recording finds it"  "ALLOWED rows=1" "$(find 4242)"
ACTOR=$V run "…but not another player's"                 "ALLOWED rows=0" "$(find 9999)"

echo "== the checks"
run "an observation without frames is refused"           "ERR:P0001"      "$(save 4242 9 100 103 '{"note":"x"}')"
run "a window longer than 30 s is refused"               "ERR:P0001"      "$(save 4242 9 100 140 "$OBS")"
run "a person id that isn't a number is refused"         "ERR:P0001"      "$(save abc 9 100 103 "$OBS")"

echo "== nobody touches the table"
run "the player can't read the table"                    "DENIED"         "SELECT count(*) AS n FROM highlight_framings"
run "…nor write it"                                      "DENIED"         "INSERT INTO highlight_framings (fingerprint_key, duration_ms, frame_hashes, person_id, event_id, window_start, window_end, observation, framed_by) VALUES ($(d $KEY), 1, '{}', $(d 1), 1, 0, 1, '{}'::jsonb, $(d $W))"
ROLE=anon run "anon can't find"                          "DENIED"         "$(find 4242)"
ROLE=anon run "…nor save"                                "DENIED"         "$(save 4242 9 100 103 "$OBS")"

if [[ $FAILED -ne 0 ]]; then echo "FAILED"; exit 1; fi
echo "All probes passed."
