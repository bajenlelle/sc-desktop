#!/usr/bin/env bash
#
# Checks for highlight projects (20261202100000): the highlight_projects table.
#
# A project is its owner's alone, like a filter preset: one person's own in one space (user_id + org_id).
# The owner makes, lists, saves (the revision going up) and deletes theirs, in a space they belong to. The
# title (1 to 120 characters) and the content (an object with v = 1 and an array of at most 200 items) are
# checked. Nobody else sees or changes a project, and anon never touches the table.
#
# Every statement runs inside BEGIN … ROLLBACK, so nothing is committed.
#
#   SUPABASE_DB_URL=<url> RLS_PREFLIGHT=supabase/migrations/20261202100000_highlight_projects.sql supabase/tests/highlight_projects.sh   # before applying
#   SUPABASE_DB_URL=<url> supabase/tests/highlight_projects.sh                                                                          # after
#
# Runs through psql over SUPABASE_DB_URL (e.g. staging's session pooler), because
# `db query --db-url` sends one prepared statement at a time and can't hold a
# BEGIN … ROLLBACK. The URL is never printed; its password is masked out of any
# output. VERBOSE=1 prints a failing probe's output.
set -euo pipefail
trap 'echo "highlight_projects.sh: failed at line $LINENO" >&2' ERR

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

# Throwaway accounts that sign up inside every probe, so handle_new_user gives
# each a personal space. The probe's own project, so it doesn't lean on anything already saved.
W="00000000-0000-4000-8000-0000001c7001"    # the player
V="00000000-0000-4000-8000-0000001c7002"    # someone else
personal() { echo "(SELECT o.id FROM org_memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $(d "$1") AND o.is_personal LIMIT 1)"; }
PW="$(personal $W)"
PV="$(personal $V)"
P="00000000-0000-4000-8000-0000001c70a1"    # W's "Probe recap", in W's personal space
DOC='{"v":1,"items":[]}'

# The spaces are also kept in transaction settings: the actor's role can't look up a space it isn't
# a member of, so a probe naming W's space as V reads the id from here, not from `personal`.
SEED="INSERT INTO auth.users (id, email, created_at, raw_user_meta_data) VALUES
    ($(d $W), $(d probe-hlproj-w@example.invalid), now(), $(d '{"full_name":"Probe W"}')::jsonb),
    ($(d $V), $(d probe-hlproj-v@example.invalid), now(), $(d '{"full_name":"Probe V"}')::jsonb);
  INSERT INTO highlight_projects (id, user_id, org_id, title, content) VALUES
    ($(d $P), $(d $W), $PW, $(d 'Probe recap'), $(d "$DOC")::jsonb);
  SELECT set_config($(d probe.pw), $PW::text, true), set_config($(d probe.pv), $PV::text, true);"
SPW="current_setting($(d probe.pw))::uuid"   # W's space
SPV="current_setting($(d probe.pv))::uuid"   # V's space

# Each prints one `n`: the rows it wrote or read.
make()   { echo "WITH x AS (INSERT INTO highlight_projects (user_id, org_id, title, content) VALUES ($(d "$1"), $2, $(d "$3"), $(d "$4")::jsonb) RETURNING 1) SELECT count(*) AS n FROM x"; }   # $1=user  $2=space  $3=title  $4=content
save()   { echo "WITH x AS (UPDATE highlight_projects SET content = $(d '{"v":1,"items":[{"kind":"card","id":"c","seconds":2,"card":{"type":"end","line":"x"}}]}')::jsonb, revision = revision + 1 WHERE id = $(d $P) AND revision = $1 RETURNING 1) SELECT count(*) AS n FROM x"; }   # $1=the revision the save started from
remove() { echo "WITH x AS (DELETE FROM highlight_projects WHERE id = $(d $P) RETURNING 1) SELECT count(*) AS n FROM x"; }
items()  { python3 -c "import json,sys; print(json.dumps({'v':1,'items':[{'kind':'card','id':str(i),'seconds':1,'card':{'type':'end','line':'x'}} for i in range(int(sys.argv[1]))]}))" "$1"; }

echo "# W=$W (the player)  V=$V (someone else)"
echo "== the player's own projects"
run "the player makes a project in their space"          "ALLOWED rows=1" "$(make $W "$SPW" 'Probe mix' "$DOC")"
run "…and lists theirs"                                  "ALLOWED rows=1" "SELECT count(*) AS n FROM highlight_projects WHERE org_id = $SPW"
run "…saves from the revision they have"                 "ALLOWED rows=1" "$(save 1)"
run "…but not over a newer one (a second computer)"      "ALLOWED rows=0" "$(save 7)"
run "…deletes theirs"                                    "ALLOWED rows=1" "$(remove)"

echo "== the checks"
run "a blank title is refused"                           "ERR:23514"      "$(make $W "$SPW" '   ' "$DOC")"
run "content as an array is refused"                     "ERR:23514"      "$(make $W "$SPW" 'Probe array' '[1]')"
run "content of version 2 is refused"                    "ERR:23514"      "$(make $W "$SPW" 'Probe v2' '{"v":2,"items":[]}')"
run "content without items is refused"                   "ERR:23514"      "$(make $W "$SPW" 'Probe empty' '{"v":1}')"
run "200 items are allowed"                              "ALLOWED rows=1" "$(make $W "$SPW" 'Probe 200' "$(items 200)")"
run "201 items are refused"                              "ERR:23514"      "$(make $W "$SPW" 'Probe 201' "$(items 201)")"

echo "== everyone else"
ACTOR=$V run "someone else can't see the player's project"      "ALLOWED rows=0" "SELECT count(*) AS n FROM highlight_projects WHERE id = $(d $P)"
ACTOR=$V run "…nor save over it"                                "ALLOWED rows=0" "$(save 1)"
ACTOR=$V run "…nor delete it"                                   "ALLOWED rows=0" "$(remove)"
ACTOR=$V run "…nor make one as the player (in their own space)" "DENIED"         "$(make $W "$SPV" 'Probe forged' "$DOC")"
ACTOR=$V run "…nor make one of their own in the player's space" "DENIED"         "$(make $V "$SPW" 'Probe intruder' "$DOC")"
ROLE=anon run "anon can't read"                                 "DENIED"         "SELECT count(*) AS n FROM highlight_projects"

if [[ $FAILED -ne 0 ]]; then echo "FAILED"; exit 1; fi
echo "All probes passed."
