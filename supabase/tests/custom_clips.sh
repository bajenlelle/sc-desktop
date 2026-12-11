#!/usr/bin/env bash
#
# Checks for custom clips (20261215100000): a coach's own clips of a stretch
# of a game (custom_clips), in playlists (playlist_clips item_type 'custom'),
# labelled (clip_label_assignments.custom_clip_id) and watched
# (custom_clip_views).
#
# A clip is its coach's own, and only on a game of theirs. Someone a playlist
# holding it is shared with reads it and marks it watched; they can't change
# it, put it in a playlist of their own or label it. Nobody else sees it, and
# anon never does. The table's checks hold the range, the name and the people,
# and a custom playlist row is exactly one shape. The reorder finds a custom
# row by its item_id.
#
# Every statement runs inside BEGIN … ROLLBACK, so nothing is committed.
#
#   SUPABASE_DB_URL=<url> RLS_PREFLIGHT=supabase/migrations/20261215100000_custom_clips.sql supabase/tests/custom_clips.sh   # before applying
#   SUPABASE_DB_URL=<url> supabase/tests/custom_clips.sh                                                                     # after
#
# Runs through psql over SUPABASE_DB_URL (e.g. staging's session pooler), because
# `db query --db-url` sends one prepared statement at a time and can't hold a
# BEGIN … ROLLBACK. The URL is never printed; its password is masked out of any
# output. VERBOSE=1 prints a failing probe's output.
set -euo pipefail
trap 'echo "custom_clips.sh: failed at line $LINENO" >&2' ERR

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

W="00000000-0000-4000-8000-00000c0c1001"    # the coach
V="00000000-0000-4000-8000-00000c0c1002"    # a player W shares a playlist with
S="00000000-0000-4000-8000-00000c0c1003"    # someone else
K="00000000-0000-4000-8000-00000c0c1b01"    # the club
G=ccl-probe-game                            # W's game, in the club
GS=ccl-probe-s                              # S's own game
PL="00000000-0000-4000-8000-00000c0c1d01"   # W's club playlist, shared with V
VP="00000000-0000-4000-8000-00000c0c1d02"   # V's own playlist
C="00000000-0000-4000-8000-00000c0c1a01"    # W's clip, in PL
C2="00000000-0000-4000-8000-00000c0c1a02"   # W's clip in no playlist
LB="00000000-0000-4000-8000-00000c0c1e01"   # W's label in the club
LV="00000000-0000-4000-8000-00000c0c1e02"   # V's label in the club
NT=$(d sweden-national-men)
personal() { echo "(SELECT o.id FROM org_memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $(d "$1") AND o.is_personal LIMIT 1)"; }

SEED="INSERT INTO auth.users (id, email, created_at, raw_user_meta_data) VALUES
    ($(d $W), $(d probe-ccl-w@example.invalid), now(), $(d '{"full_name":"Probe W"}')::jsonb),
    ($(d $V), $(d probe-ccl-v@example.invalid), now(), $(d '{"full_name":"Probe V"}')::jsonb),
    ($(d $S), $(d probe-ccl-s@example.invalid), now(), $(d '{"full_name":"Probe S"}')::jsonb);
  INSERT INTO organizations (id, name, plan_tier) VALUES ($(d $K), $(d 'Probe club'), $(d pro));
  INSERT INTO org_memberships (user_id, org_id, role) VALUES ($(d $W), $(d $K), $(d coach)), ($(d $V), $(d $K), $(d player));
  INSERT INTO import_log (user_id, org_id, match_id, league_id, game_key) VALUES
    ($(d $W), $(d $K), $(d $G), $NT, $(d ccl-src)), ($(d $S), $(personal $S), $(d $GS), $NT, $(d ccl-src-s));
  INSERT INTO matches (id, user_id, org_id, title, league_id, source_game_id) VALUES
    ($(d $G), $(d $W), $(d $K), $(d 'Probe game'), $NT, $(d ccl-src)),
    ($(d $GS), $(d $S), $(personal $S), $(d 'Probe S game'), $NT, $(d ccl-src-s));
  INSERT INTO play_by_play_events (match_id, event_id, type, period) VALUES ($(d $G), 101, '2pt', 1);
  INSERT INTO playlists (id, user_id, org_id, name) VALUES ($(d $PL), $(d $W), $(d $K), $(d 'Probe list')), ($(d $VP), $(d $V), $(d $K), $(d 'Probe V list'));
  INSERT INTO playlist_user_shares (playlist_id, user_id, shared_by) VALUES ($(d $PL), $(d $V), $(d $W));
  INSERT INTO custom_clips (id, user_id, org_id, match_id, start_s, end_s, anchor_event_id, anchor_at, name) VALUES
    ($(d $C), $(d $W), $(d $K), $(d $G), 100, 120, 101, 110, $(d 'Probe press break')),
    ($(d $C2), $(d $W), $(d $K), $(d $G), 200, 215, NULL, NULL, NULL);
  INSERT INTO playlist_clips (playlist_id, item_type, item_id, custom_clip_id, match_id, event_id, position) VALUES
    ($(d $PL), 'custom', $(d $C), $(d $C), $(d $G), NULL, 0);
  INSERT INTO playlist_clips (playlist_id, match_id, event_id, position) VALUES ($(d $PL), $(d $G), 101, 1);
  INSERT INTO labels (id, user_id, org_id, name, color) VALUES ($(d $LB), $(d $W), $(d $K), $(d 'Probe press'), $(d red)), ($(d $LV), $(d $V), $(d $K), $(d 'Probe mine'), $(d blue));"

# Each prints one `n`: the rows it wrote or read.
clip()  { echo "WITH x AS (INSERT INTO custom_clips (user_id, org_id, match_id, start_s, end_s, anchor_event_id, anchor_at, name, players) VALUES ($(d "$1"), $(d $K), $(d "$2"), $3, $4, ${5:-NULL}, ${6:-NULL}, ${7:-NULL}, ${8:-$(d '[]')}::jsonb) RETURNING 1) SELECT count(*) AS n FROM x"; }   # $1=user $2=game $3=start $4=end [$5 anchor $6 anchor_at $7 name $8 players]
row()   { echo "WITH x AS (INSERT INTO playlist_clips (playlist_id, item_type, item_id, custom_clip_id, match_id, event_id, position) VALUES ($(d "$1"), 'custom', $(d "$2"), $(d "$3"), $(d $G), ${4:-NULL}, 9) RETURNING 1) SELECT count(*) AS n FROM x"; }   # $1=playlist $2=item_id $3=clip [$4 event_id]
label() { echo "WITH x AS (INSERT INTO clip_label_assignments (user_id, org_id, match_id, event_id, custom_clip_id, label_id) VALUES ($(d "$1"), $(d $K), $(d $G), ${4:-NULL}, ${3:-NULL}, $(d "$2")) RETURNING 1) SELECT count(*) AS n FROM x"; }   # $1=user $2=label $3=clip (quoted) [$4 event_id]
seen()  { echo "WITH x AS (INSERT INTO custom_clip_views (user_id, playlist_id, custom_clip_id) VALUES ($(d "$1"), $(d "$2"), $(d "$3")) RETURNING 1) SELECT count(*) AS n FROM x"; }   # $1=user $2=playlist $3=clip

echo "# W=$W (coach)  V=$V (player, shared)  S=$S (someone else)"
echo "== the coach's own clips"
run "the coach saves a clip on a game of theirs"                 "ALLOWED rows=1" "$(clip $W $G 30 52 101 40 "$(d 'Probe')")"
run "…not on someone else's game"                               "DENIED"         "$(clip $W $GS 30 52)"
run "…not as someone else"                                      "DENIED"         "$(clip $V $G 30 52)"
run "…lists theirs"                                             "ALLOWED rows=2" "SELECT count(*) AS n FROM custom_clips WHERE match_id = $(d $G)"
run "…changes one"                                              "ALLOWED rows=1" "WITH x AS (UPDATE custom_clips SET end_s = 125 WHERE id = $(d $C) RETURNING 1) SELECT count(*) AS n FROM x"
run "…puts one in their playlist"                               "ALLOWED rows=1" "$(row $PL $C2 $C2)"
run "…labels one"                                               "ALLOWED rows=1" "$(label $W $LB "$(d $C)")"
run "…reorders: the custom row is found by item_id"             "ALLOWED rows=1" "SELECT reorder_playlist_items($(d $PL), jsonb_build_array(jsonb_build_object('item_type', 'custom', 'item_id', $(d $C), 'position', 5, 'group_id', NULL))); SELECT count(*) AS n FROM playlist_clips WHERE custom_clip_id = $(d $C) AND position = 5"
run "plays are as before: a play goes in a playlist"            "ALLOWED rows=1" "DELETE FROM playlist_clips WHERE playlist_id = $(d $PL) AND event_id = 101; WITH x AS (INSERT INTO playlist_clips (playlist_id, match_id, event_id, position) VALUES ($(d $PL), $(d $G), 101, 1) RETURNING 1) SELECT count(*) AS n FROM x"
run "…and takes a label"                                        "ALLOWED rows=1" "$(label $W $LB NULL 101)"
run "deleting a clip takes its playlist row with it"            "ALLOWED rows=0" "DELETE FROM custom_clips WHERE id = $(d $C); SELECT count(*) AS n FROM playlist_clips WHERE item_id = $(d $C)"

echo "== the checks"
run "an end before the start is refused"                        "ERR:23514"      "$(clip $W $G 52 30)"
run "over ten minutes is refused"                               "ERR:23514"      "$(clip $W $G 0 601)"
run "a blank name is refused"                                   "ERR:23514"      "$(clip $W $G 30 52 NULL NULL "$(d '')")"
run "an anchor without its second is refused"                   "ERR:23514"      "$(clip $W $G 30 52 101 NULL)"
run "people that aren't a list are refused"                     "ERR:23514"      "$(clip $W $G 30 52 NULL NULL NULL "$(d '{}')")"
run "a custom row with an event is refused"                     "ERR:23514"      "$(row $PL $C2 $C2 101)"
run "a custom row whose item_id isn't its clip is refused"      "ERR:23514"      "$(row $PL $C $C2)"
run "a label on neither a play nor a clip is refused"           "ERR:23514"      "$(label $W $LB NULL)"
run "a label on both is refused"                                "ERR:23514"      "$(label $W $LB "$(d $C2)" 101)"

echo "== the player the playlist is shared with"
ACTOR=$V run "reads the clip in the playlist"                   "ALLOWED rows=1" "SELECT count(*) AS n FROM custom_clips WHERE id = $(d $C)"
ACTOR=$V run "…and its row in the playlist"                     "ALLOWED rows=1" "SELECT count(*) AS n FROM playlist_clips WHERE playlist_id = $(d $PL) AND item_type = 'custom'"
ACTOR=$V run "…not the coach's clip in no playlist"             "ALLOWED rows=0" "SELECT count(*) AS n FROM custom_clips WHERE id = $(d $C2)"
ACTOR=$V run "…marks it watched"                                "ALLOWED rows=1" "$(seen $V $PL $C)"
ACTOR=$V run "…can't change it"                                 "ALLOWED rows=0" "WITH x AS (UPDATE custom_clips SET name = 'x' WHERE id = $(d $C) RETURNING 1) SELECT count(*) AS n FROM x"
ACTOR=$V run "…nor put it in a playlist of their own"           "DENIED"         "$(row $VP $C $C)"
ACTOR=$V run "…nor label it"                                    "DENIED"         "$(label $V $LV "$(d $C)")"
ACTOR=$V run "…nor mark a clip watched that isn't shared"       "DENIED"         "$(seen $V $PL $C2)"
# A game the playlist holds only custom clips of (its play row taken out): the player reads the game (its name,
# sync and marks, for the row's words), never its plays (20261216100000_custom_clips_players).
as_player="SELECT set_config(\$\$request.jwt.claims\$\$, \$\${\"sub\":\"$V\",\"role\":\"authenticated\"}\$\$, true); SET LOCAL ROLE authenticated"
ACTOR=$V run "…reads the game of a clip with no play of it shared" "ALLOWED rows=1" "RESET ROLE; DELETE FROM playlist_clips WHERE playlist_id = $(d $PL) AND event_id IS NOT NULL; $as_player; SELECT count(*) AS n FROM matches WHERE id = $(d $G)"
ACTOR=$V run "…but none of its plays"                           "ALLOWED rows=0" "RESET ROLE; DELETE FROM playlist_clips WHERE playlist_id = $(d $PL) AND event_id IS NOT NULL; $as_player; SELECT count(*) AS n FROM play_by_play_events WHERE match_id = $(d $G)"
run "the coach sees who watched"                                "ALLOWED rows=1" "INSERT INTO custom_clip_views (user_id, playlist_id, custom_clip_id) SELECT $(d $V), $(d $PL), $(d $C) WHERE false; RESET ROLE; INSERT INTO custom_clip_views (user_id, playlist_id, custom_clip_id) VALUES ($(d $V), $(d $PL), $(d $C)); SELECT set_config(\$\$request.jwt.claims\$\$, \$\${\"sub\":\"$W\",\"role\":\"authenticated\"}\$\$, true); SET LOCAL ROLE authenticated; SELECT count(*) AS n FROM custom_clip_views WHERE playlist_id = $(d $PL)"

echo "== everyone else"
ACTOR=$S run "someone else can't see the clip"                  "ALLOWED rows=0" "SELECT count(*) AS n FROM custom_clips"
ACTOR=$S run "…nor mark it watched"                             "DENIED"         "$(seen $S $PL $C)"
ROLE=anon run "anon can't read clips"                           "DENIED"         "SELECT count(*) AS n FROM custom_clips"
ROLE=anon run "anon can't read watched marks"                   "DENIED"         "SELECT count(*) AS n FROM custom_clip_views"

if [[ $FAILED -ne 0 ]]; then echo "FAILED"; exit 1; fi
echo "All probes passed."
