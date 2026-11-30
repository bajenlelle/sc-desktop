#!/usr/bin/env bash
#
# Checks for my club play counts (20261201200000): the my_club_play_counts() function.
#
# A club member gets a league player's play counts over the club's games: made baskets, steals (a steal that
# becomes the same player's basket within 10 s counts once, as the basket), blocks. A game two coaches imported
# counts once; sample and archived games, plays without a wall-clock time and Profixio plays don't count.
# Someone outside the club is refused, and so is anon.
#
# The probe packs the five numbers into one `n`: plays*10000 + games*1000 + baskets*100 + steals*10 + blocks.
#
# Every statement runs inside BEGIN … ROLLBACK, so nothing is committed.
#
#   SUPABASE_DB_URL=<url> RLS_PREFLIGHT=supabase/migrations/20261201200000_my_club_play_counts.sql supabase/tests/my_club_play_counts.sh   # before applying
#   SUPABASE_DB_URL=<url> supabase/tests/my_club_play_counts.sh                                                                           # after
#
# Runs through psql over SUPABASE_DB_URL (e.g. staging's session pooler). The URL is never printed; its
# password is masked out of any output. VERBOSE=1 prints a failing probe's output.
set -euo pipefail
trap 'echo "my_club_play_counts.sh: failed at line $LINENO" >&2' ERR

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
  case "$got" in "$2") st="PASS";; *) st="FAIL"; FAILED=1;; esac
  printf "  %-58s expect=%-22s got=%-22s %s\n" "$1" "$2" "$got" "$st"
  if [[ "$st" == "FAIL" && -n "${VERBOSE:-}" ]]; then echo "$out" | sed 's/^/      /' | head -20; fi
}

d() { printf '$$%s$$' "$1"; }   # dollar-quote a literal

W="00000000-0000-4000-8000-0000001c7001"    # the player, a member of K
C="00000000-0000-4000-8000-0000001c7002"    # the coach who imported the games
V="00000000-0000-4000-8000-0000001c7003"    # someone outside the club
C2="00000000-0000-4000-8000-0000001c7004"   # a second coach, who imported the same game again
K="00000000-0000-4000-8000-0000001c7101"    # the club
K2="00000000-0000-4000-8000-0000001c7102"   # another club (C coaches it too)
G1=mcpc-probe-g1     # K, source probe-mcpc-a
G2=mcpc-probe-g2     # K, the same source game, imported again by C2
GA=mcpc-probe-ga     # K, archived
GD=mcpc-probe-gd     # K, a sample game
GX=mcpc-probe-gx     # K2
ME=1234567           # the league player's person id
MATE=7654321         # a teammate
NT=$(d sweden-national-men)

# One game's plays for $ME, as rows for match $1 (wall clock from 18:00:00):
#   made 2pt · missed 3pt · steal → own made 2pt 5 s later (one play) · steal → teammate's basket (a steal) ·
#   block · a made 2pt without a wall-clock time (left out) · a Profixio row with the same id (left out)
plays() {
  local m t="2026-11-01 18:00:"
  m="$(d "$1")"
  local me="jsonb_build_object('playerId', $ME)" mate="jsonb_build_object('playerId', $MATE)"
  local px="jsonb_build_object('playerId', $ME, 'source', 'profixio')"
  printf '%s' "($m, 1, '2pt', 1, 1, '${t}00+00', $me),
    ($m, 2, '3pt', 1, 0, '${t}10+00', $me),
    ($m, 3, 'steal', 1, NULL, '${t}20+00', $me),
    ($m, 4, '2pt', 1, 1, '${t}25+00', $me),
    ($m, 5, 'steal', 1, NULL, '${t}40+00', $me),
    ($m, 6, '2pt', 1, 1, '${t}44+00', $mate),
    ($m, 7, 'block', 1, NULL, '${t}50+00', $me),
    ($m, 8, '2pt', 2, 1, NULL, $me),
    ($m, 9, '2pt', 2, 1, '${t}55+00', $px)"
}

SEED="INSERT INTO auth.users (id, email, created_at, raw_user_meta_data) VALUES
    ($(d $W), $(d probe-mcpc-w@example.invalid), now(), $(d '{"full_name":"Probe W"}')::jsonb),
    ($(d $C), $(d probe-mcpc-c@example.invalid), now(), $(d '{"full_name":"Probe C"}')::jsonb),
    ($(d $V), $(d probe-mcpc-v@example.invalid), now(), $(d '{"full_name":"Probe V"}')::jsonb),
    ($(d $C2), $(d probe-mcpc-c2@example.invalid), now(), $(d '{"full_name":"Probe C2"}')::jsonb);
  INSERT INTO organizations (id, name, plan_tier) VALUES ($(d $K), $(d 'Probe club'), $(d pro)), ($(d $K2), $(d 'Probe club 2'), $(d pro));
  INSERT INTO org_memberships (user_id, org_id, role) VALUES
    ($(d $W), $(d $K), $(d player)), ($(d $C), $(d $K), $(d coach)), ($(d $C), $(d $K2), $(d coach)), ($(d $C2), $(d $K), $(d coach));
  INSERT INTO import_log (user_id, org_id, match_id, league_id, game_key) VALUES
    ($(d $C), $(d $K), $(d $G1), $NT, $(d probe-mcpc-a)), ($(d $C2), $(d $K), $(d $G2), $NT, $(d probe-mcpc-a)),
    ($(d $C), $(d $K), $(d $GA), $NT, $(d probe-mcpc-b)), ($(d $C), $(d $K2), $(d $GX), $NT, $(d probe-mcpc-c));
  INSERT INTO matches (id, user_id, org_id, title, league_id, source_game_id) VALUES
    ($(d $G1), $(d $C), $(d $K), $(d 'Probe 1'), $NT, $(d probe-mcpc-a)),
    ($(d $G2), $(d $C2), $(d $K), $(d 'Probe 1 again'), $NT, $(d probe-mcpc-a)),
    ($(d $GA), $(d $C), $(d $K), $(d 'Probe archived'), $NT, $(d probe-mcpc-b)),
    ($(d $GX), $(d $C), $(d $K2), $(d 'Probe other club'), $NT, $(d probe-mcpc-c));
  UPDATE matches SET archived_at = now() WHERE id = $(d $GA);
  INSERT INTO matches (id, user_id, org_id, title, league_id, is_demo) VALUES ($(d $GD), $(d $C), $(d $K), $(d 'Sample game'), $NT, true);
  INSERT INTO play_by_play_events (match_id, event_id, type, period, is_successful, real_world_time, player) VALUES
    $(plays $G1), $(plays $G2), $(plays $GA), $(plays $GD), $(plays $GX);"

counts() {  # $1=org $2=person
  echo "SELECT plays * 10000 + games * 1000 + baskets * 100 + steals * 10 + blocks AS n FROM my_club_play_counts($(d "$1"), $(d "$2"))"
}

echo "# W=$W (player in K)  C=$C (coach)  V=$V (outsider)"
echo "== a member of the club"
# 4 plays in 1 game: baskets 2 (the steal → own basket is one of them), steals 1, blocks 1
run "the player gets their counts (4 plays, 1 game, 2/1/1)"   "ALLOWED rows=41211" "$(counts $K $ME)"
ACTOR=$C run "the coach gets the same"                         "ALLOWED rows=41211" "$(counts $K $ME)"
run "a teammate's counts (1 basket)"                           "ALLOWED rows=11100" "$(counts $K $MATE)"
run "a player with no plays gets zeros"                        "ALLOWED rows=0"     "$(counts $K 999)"
run "a person id that isn't a number is refused"               "ERR:22023"          "$(counts $K abc)"

echo "== everyone else"
run "the player can't count another club's games"              "DENIED"             "$(counts $K2 $ME)"
ACTOR=$V run "someone outside the club is refused"             "DENIED"             "$(counts $K $ME)"
ROLE=anon run "anon can't call it"                             "DENIED"             "$(counts $K $ME)"
run "the player still can't read the club's plays directly"   "ALLOWED rows=0"     "SELECT count(*) AS n FROM play_by_play_events WHERE match_id = $(d $G1)"

if [[ $FAILED -ne 0 ]]; then echo "FAILED"; exit 1; fi
echo "All probes passed."
