#!/usr/bin/env bash
#
# Checks for the share-notification digest (20261203100000_share_notification_digest.sql).
#
# A share (direct or to a team) queues one row per recipient and playlist; a
# direct and a team share of the same playlist collapse into one row. The
# 1-minute cron sends a recipient one notice once their newest row is 2
# minutes old (or the oldest 10 minutes): one playlist → `playlist_shared`,
# several → one `playlists_shared` email and one push. A playlist the
# recipient was told about in the last 7 days, or that was unshared since, is
# skipped. The switch app_config.share_digest_enabled = 'false' sends at
# once, as before. Nobody but the service role reads the queue or calls the
# sender and helpers.
#
# Every statement runs inside BEGIN … ROLLBACK, so nothing is committed, and
# pg_net only sends committed requests: a probe's emails and pushes are counted
# as rows in net.http_request_queue and never leave. notify_email_fn_url points
# at a dead host inside every probe as a second guard.
#
#   RLS_PREFLIGHT=supabase/migrations/20261203100000_share_notification_digest.sql supabase/tests/share_notifications.sh   # before applying
#   supabase/tests/share_notifications.sh                                                                                 # after
#
# Runs against the linked project through the CLI, unless SUPABASE_DB_URL is
# set: then every probe runs through psql (e.g. staging through the session
# pooler). The URL is never printed; its password is masked out of any
# output. VERBOSE=1 prints a failing probe's output.
set -euo pipefail
trap 'echo "share_notifications.sh: failed at line $LINENO" >&2' ERR
cd "$(dirname "$0")/../.."

pick_supabase() {
  local c
  for c in "${SUPABASE_BIN:-}" \
           $(find "$HOME/.npm/_npx" -path '*/node_modules/.bin/supabase' 2>/dev/null) \
           "$(command -v supabase || true)"; do
    [[ -n "$c" && -x "$c" ]] || continue
    if "$c" db query --help </dev/null 2>&1 | grep -q "Execute a SQL query"; then
      echo "$c"; return 0
    fi
  done
  return 1
}

MODE=cli
MASK=""
if [[ -n "${SUPABASE_DB_URL:-}" ]]; then
  MODE=psql
  PSQL="${PSQL_BIN:-$(command -v psql || true)}"
  if [[ -z "$PSQL" ]]; then echo "SUPABASE_DB_URL is set but psql was not found (set PSQL_BIN)." >&2; exit 1; fi
  MASK="${SUPABASE_DB_URL#*//}"; MASK="${MASK#*:}"; MASK="${MASK%%@*}"   # the password
  echo "# Target: psql over SUPABASE_DB_URL (password masked in output)"
else
  BIN="$(pick_supabase || true)"
  if [[ -z "$BIN" ]]; then
    echo "No supabase CLI with 'db query' found. Update it or set SUPABASE_BIN." >&2
    exit 1
  fi
fi
mask() { if [[ -n "$MASK" ]]; then local s="$1"; echo "${s//"$MASK"/***}"; else echo "$1"; fi; }

# One probe transaction. Prints something the classifier in run() reads the
# same way for both transports: the CLI's JSON, or for psql the errors (with
# SQLSTATEs, so "P0001: token" and "42501" appear as in the CLI's output)
# followed by a `"n": <value>` line built from the last row the probe printed.
probe() {  # $1=sql
  if [[ "$MODE" == psql ]]; then
    local rows errs status
    errs="$(mktemp)"
    rows="$("$PSQL" "$SUPABASE_DB_URL" -X -q -A -t -v ON_ERROR_STOP=1 -f - <<<$'\\set VERBOSITY verbose\n'"$1" 2>"$errs")" && status=0 || status=$?
    cat "$errs"; rm -f "$errs"
    if [[ $status -eq 0 ]]; then
      local n; n="$(grep -v '^$' <<<"$rows" | tail -1 || true)"
      echo "\"n\": ${n:-?}"
    fi
  else
    "$BIN" db query --linked "$1" </dev/null 2>&1 || true
  fi
}

PREFLIGHT=""
if [[ -n "${RLS_PREFLIGHT:-}" ]]; then
  PREFLIGHT="$(cat "$RLS_PREFLIGHT")"$'\n;'
  echo "# Preflight: $RLS_PREFLIGHT applied inside every probe (rolled back)"
fi

FAILED=0
run() {  # $1=label  $2=expected  $3=sql as the actor  [$4=privileged setup sql, ending in ;]
  # expected: ALLOWED | ALLOWED rows=N | DENIED (RLS/grant) | RAISES:<token> (guard) | BLOCKED (either)
  local out got st actor="${ACTOR:-$W}" role="${ROLE:-authenticated}" claims
  if [[ "$role" == "anon" ]]; then claims='{"role":"anon"}'; else claims="{\"sub\":\"$actor\",\"role\":\"$role\"}"; fi
  out="$(probe "BEGIN; $PREFLIGHT $SEED ${4:-} SELECT set_config(\$\$request.jwt.claims\$\$, \$\$$claims\$\$, true); SET LOCAL ROLE $role; $3; ROLLBACK;" || true)"
  out="$(mask "$out")"
  if grep -q "42501\|violates row-level security\|permission denied" <<<"$out"; then
    got="DENIED"
  elif grep -qE 'P0001: [a-z_]+' <<<"$out"; then
    got="RAISES:$(grep -oE 'P0001: [a-z_]+' <<<"$out" | head -1 | sed 's/P0001: //')"
  elif grep -q '"_tag":"Error"\|ERROR:' <<<"$out"; then
    got="ERR:$(grep -o 'ERROR: *[0-9A-Z]*' <<<"$out" | head -1 || true)"
  else
    got="ALLOWED rows=$(grep -o '"n": *[0-9]*' <<<"$out" | head -1 | grep -o '[0-9]*' || echo '?')"
  fi
  case "$2:$got" in
    BLOCKED:DENIED*|BLOCKED:RAISES:*) st="PASS";;
    *) case "$got" in "$2"*) st="PASS";; *) st="FAIL"; FAILED=1;; esac;;
  esac
  printf "  %-70s expect=%-28s got=%-30s %s\n" "$1" "$2" "$got" "$st"
  if [[ "$st" == "FAIL" && -n "${VERBOSE:-}" ]]; then echo "$out" | sed 's/^/      /' | head -20; fi
}

d() { printf '$$%s$$' "$1"; }   # dollar-quote a literal

# Throwaway accounts that sign up inside every probe: coach Co, players P1-P3
# (P3 has no team), all in one club K with one team T. Co owns playlists L1-L3.
CO="00000000-0000-4000-8000-0000000f0a00"
P1="00000000-0000-4000-8000-0000000f0a01"
P2="00000000-0000-4000-8000-0000000f0a02"
P3="00000000-0000-4000-8000-0000000f0a03"
K="00000000-0000-4000-8000-0000000f0b01"
T="00000000-0000-4000-8000-0000000f0c01"
L1="00000000-0000-4000-8000-0000000f0d01"
L2="00000000-0000-4000-8000-0000000f0d02"
L3="00000000-0000-4000-8000-0000000f0d03"
E1=probe-share-p1@example.invalid

# Every playlist counts as shipped inside the probe (rolled back), so shares
# notify at insert like a real one with uploaded clips.
SEED="INSERT INTO app_config (key, value) VALUES ('share_digest_enabled', 'true'), ('notify_email_fn_url', 'https://probe.invalid')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  CREATE OR REPLACE FUNCTION _playlist_has_shipped_clips(p_playlist_id uuid) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER SET search_path = public AS \$f\$ SELECT true \$f\$;
  INSERT INTO auth.users (id, email, created_at, email_confirmed_at, raw_user_meta_data) VALUES
    ($(d $CO), $(d probe-share-co@example.invalid), now(), now(), $(d '{"full_name":"Probe Coach"}')::jsonb),
    ($(d $P1), $(d $E1), now(), now(), $(d '{"full_name":"Probe P1"}')::jsonb),
    ($(d $P2), $(d probe-share-p2@example.invalid), now(), now(), $(d '{"full_name":"Probe P2"}')::jsonb),
    ($(d $P3), $(d probe-share-p3@example.invalid), now(), now(), $(d '{"full_name":"Probe P3"}')::jsonb);
  UPDATE profiles SET full_name = 'Probe Coach' WHERE id = $(d $CO);
  INSERT INTO organizations (id, name, plan_tier) VALUES ($(d $K), $(d 'Probe club'), $(d pro));
  INSERT INTO org_memberships (user_id, org_id, role) VALUES
    ($(d $CO), $(d $K), 'coach'), ($(d $P1), $(d $K), 'player'), ($(d $P2), $(d $K), 'player'), ($(d $P3), $(d $K), 'player');
  INSERT INTO teams (id, org_id, name) VALUES ($(d $T), $(d $K), $(d 'Probe team'));
  INSERT INTO team_members (team_id, user_id, role) VALUES
    ($(d $T), $(d $CO), 'coach'), ($(d $T), $(d $P1), 'player'), ($(d $T), $(d $P2), 'player');
  INSERT INTO playlists (id, user_id, name, org_id) VALUES
    ($(d $L1), $(d $CO), $(d 'P1 makes'), $(d $K)), ($(d $L2), $(d $CO), $(d 'P2 makes'), $(d $K)), ($(d $L3), $(d $CO), $(d 'Team D'), $(d $K));
  DELETE FROM share_notifications WHERE recipient_id NOT IN ($(d $P1), $(d $P2), $(d $P3));
  INSERT INTO push_tokens (token, user_id, platform) VALUES ($(d probe-share-token), $(d $P1), 'ios');"

direct() { printf "INSERT INTO playlist_user_shares (playlist_id, user_id, shared_by) VALUES (%s, %s, %s);" "$(d "$1")" "$(d "$2")" "$(d $CO)"; }
team()   { printf "INSERT INTO playlist_shares (playlist_id, team_id) VALUES (%s, %s);" "$(d "$1")" "$(d $T)"; }
AGE="UPDATE share_notifications SET queued_at = now() - interval '3 minutes';"
SEND="SELECT send_queued_share_notifications();"
OFF="UPDATE app_config SET value = 'false' WHERE key = 'share_digest_enabled';"

# Requests queued for pg_net: emails with template $1 to P1 (optionally a
# condition on its message m), and pushes to P1.
emails() {  # emails template [condition on m]
  printf "SELECT count(*) AS n FROM net.http_request_queue q,
      LATERAL (SELECT CASE WHEN q.url = 'https://probe.invalid/send-email' THEN convert_from(q.body, 'UTF8')::jsonb END AS b) j,
      LATERAL jsonb_array_elements(COALESCE(j.b->'batch', jsonb_build_array(j.b))) m
    WHERE q.url = 'https://probe.invalid/send-email' AND j.b->>'template' = %s AND m->>'to' = %s AND (%s)" \
    "$(d "$1")" "$(d $E1)" "${2:-true}"
}
pushes() {  # pushes [condition on b]
  printf "SELECT count(*) AS n FROM net.http_request_queue q,
      LATERAL (SELECT CASE WHEN q.url = 'https://probe.invalid/send-push' THEN convert_from(q.body, 'UTF8')::jsonb END AS b) j
    WHERE q.url = 'https://probe.invalid/send-push' AND j.b->>'user_id' = %s AND (%s)" "$(d $P1)" "${1:-true}"
}
rows() {  # rows condition → P1's queue rows matching
  printf "SELECT count(*) AS n FROM share_notifications WHERE recipient_id = %s AND (%s)" "$(d $P1)" "$1"
}
W=$P1
SVC="RESET ROLE;"

echo "# Co=$CO coach  P1/P2 in team  P3 outside"
echo
echo "## Queueing"
run "a direct share queues one row, sends nothing yet"                     "ALLOWED rows=1"  "$SVC $(direct $L1 $P1) SELECT (($(rows "sent_at IS NULL AND is_direct")) = 1 AND ($(emails playlist_shared)) = 0)::int AS n"
run "a team share queues each member but the creator"                      "ALLOWED rows=2"  "$SVC $(team $L3) SELECT count(*) AS n FROM share_notifications WHERE playlist_id = $(d $L3)"
run "direct + team of one playlist is one row, direct wins"                "ALLOWED rows=1"  "$SVC $(direct $L1 $P1) $(team $L1) $(rows "playlist_id = $(d $L1)") AND is_direct AND team_id IS NULL"
run "team then direct of one playlist is one row, direct wins"             "ALLOWED rows=1"  "$SVC $(team $L1) $(direct $L1 $P1) $(rows "playlist_id = $(d $L1)") AND is_direct AND sharer_id = $(d $CO)"
run "a self-share queues nothing"                                           "ALLOWED rows=0"  "$SVC INSERT INTO playlist_user_shares (playlist_id, user_id, shared_by) VALUES ($(d $L1), $(d $P1), $(d $P1)); $(rows true)"
run "a pending share (no clips yet) queues nothing"                         "ALLOWED rows=0"  "$SVC CREATE OR REPLACE FUNCTION _playlist_has_shipped_clips(p_playlist_id uuid) RETURNS boolean LANGUAGE sql AS \$f\$ SELECT false \$f\$; $(direct $L1 $P1) $(rows true)"
run "the share still goes through when queueing fails"                      "ALLOWED rows=1"  "$SVC ALTER TABLE share_notifications RENAME TO share_notifications_probe_gone; $(direct $L1 $P1) SELECT count(*) AS n FROM playlist_user_shares WHERE user_id = $(d $P1)"

echo
echo "## Sending"
run "hold: a 1-minute-old row isn't sent"                                   "ALLOWED rows=0"  "$SVC $(direct $L1 $P1) UPDATE share_notifications SET queued_at = now() - interval '1 minute'; SELECT send_queued_share_notifications() AS n"
run "hold: a newer row keeps an older one waiting"                          "ALLOWED rows=0"  "$SVC $(direct $L1 $P1) $AGE $(direct $L2 $P1) $SEND $(rows "sent_at IS NOT NULL")"
run "cap: 10 minutes after the first it goes anyway"                        "ALLOWED rows=2"  "$SVC $(direct $L1 $P1) UPDATE share_notifications SET queued_at = now() - interval '11 minutes'; $(direct $L2 $P1) $SEND $(rows "sent_at IS NOT NULL")"
run "one playlist: one playlist_shared email, direct copy"                  "ALLOWED rows=1"  "$SVC $(direct $L1 $P1) $AGE $SEND $(emails playlist_shared "m->'data'->>'is_direct' = 'true' AND m->'data'->>'playlist_name' = 'P1 makes' AND m->'data'->>'sharer_name' = 'Probe Coach' AND m->'data'->>'playlist_url' LIKE '%/my-playlists?p=$L1'")"
run "one playlist by team: team copy"                                       "ALLOWED rows=1"  "$SVC $(team $L3) $AGE $SEND $(emails playlist_shared "NOT (m->'data' ? 'is_direct') AND m->'data'->>'team_name' = 'Probe team'")"
run "one playlist: one push with its playlistId"                            "ALLOWED rows=1"  "$SVC $(direct $L1 $P1) $AGE $SEND $(pushes "b->'data'->>'playlistId' = $(d $L1)")"
run "three playlists: one playlists_shared email"                           "ALLOWED rows=1"  "$SVC $(direct $L1 $P1) $(direct $L3 $P1) $(team $L2) $AGE $SEND $(emails playlists_shared "(m->'data'->>'count')::int = 3 AND jsonb_array_length(m->'data'->'playlist_names') = 3 AND m->'data'->>'sharer_name' = 'Probe Coach' AND NOT (m->'data' ? 'team_name')")"
run "three playlists: no playlist_shared email"                             "ALLOWED rows=0"  "$SVC $(direct $L1 $P1) $(direct $L3 $P1) $(team $L2) $AGE $SEND $(emails playlist_shared)"
run "three playlists: one push, no playlistId"                              "ALLOWED rows=1"  "$SVC $(direct $L1 $P1) $(direct $L3 $P1) $(team $L2) $AGE $SEND $(pushes "NOT (b->'data' ? 'playlistId') AND b->>'title' = 'Probe Coach shared 3 playlists'")"
run "all through one team: team copy in the digest"                         "ALLOWED rows=1"  "$SVC $(team $L1) $(team $L2) $(team $L3) $AGE $SEND $(emails playlists_shared "m->'data'->>'team_name' = 'Probe team'")"
run "names stop at 6"                                                       "ALLOWED rows=1"  "$SVC INSERT INTO playlists (user_id, name, org_id) SELECT $(d $CO), 'Extra ' || g, $(d $K) FROM generate_series(1, 7) g; INSERT INTO playlist_user_shares (playlist_id, user_id, shared_by) SELECT id, $(d $P1), $(d $CO) FROM playlists WHERE name LIKE 'Extra %' AND user_id = $(d $CO); $AGE $SEND $(emails playlists_shared "(m->'data'->>'count')::int = 7 AND jsonb_array_length(m->'data'->'playlist_names') = 6")"
run "the rows are marked sent"                                              "ALLOWED rows=2"  "$SVC $(direct $L1 $P1) $(direct $L2 $P1) $AGE $SEND $(rows "sent_at IS NOT NULL")"
run "a second run sends nothing more"                                       "ALLOWED rows=1"  "$SVC $(direct $L1 $P1) $(direct $L2 $P1) $AGE $SEND $SEND $(emails playlists_shared)"
run "every recipient goes in one batch request"                             "ALLOWED rows=1"  "$SVC $(team $L1) $(team $L2) $AGE $SEND SELECT count(*) AS n FROM net.http_request_queue WHERE url = 'https://probe.invalid/send-email'"

echo
echo "## The Hammarby case: direct round, then the team round"
HAM="$(direct $L1 $P1) $(direct $L3 $P1) $(direct $L2 $P2) $(direct $L3 $P2) $AGE $SEND $(team $L1) $(team $L2) $(team $L3) $AGE $SEND"
run "P1 gets 2 emails in all, not 5"                                        "ALLOWED rows=2"  "$SVC $HAM SELECT ($(emails playlist_shared)) + ($(emails playlists_shared)) AS n"
run "the second is P2's playlist alone"                                     "ALLOWED rows=1"  "$SVC $HAM $(emails playlist_shared "m->'data'->>'playlist_name' = 'P2 makes'")"
run "the repeats are skipped as already_notified"                           "ALLOWED rows=2"  "$SVC $HAM $(rows "skipped_reason = 'already_notified'")"

echo
echo "## Skips"
run "unshared before sending: skipped, nothing sent"                        "ALLOWED rows=1"  "$SVC $(direct $L1 $P1) $AGE DELETE FROM playlist_user_shares WHERE user_id = $(d $P1); $SEND SELECT (($(rows "skipped_reason = 'unshared'")) = 1 AND ($(emails playlist_shared)) = 0)::int AS n"
run "left the team before sending: skipped"                                 "ALLOWED rows=1"  "$SVC $(team $L3) $AGE DELETE FROM team_members WHERE user_id = $(d $P1); $SEND $(rows "skipped_reason = 'unshared'")"
run "told 8 days ago: told again"                                           "ALLOWED rows=1"  "$SVC $(direct $L1 $P1) $AGE $SEND UPDATE share_notifications SET sent_at = now() - interval '8 days'; DELETE FROM playlist_user_shares; $(direct $L1 $P1) $AGE $SEND $(rows "sent_at > now() - interval '1 minute'")"
run "a failing recipient is marked error, the others still go"              "ALLOWED rows=1"  "$SVC $(team $L3) $AGE CREATE OR REPLACE FUNCTION _send_push_notification(p_user_id uuid, p_title text, p_body text, p_data jsonb) RETURNS void LANGUAGE plpgsql AS \$f\$ BEGIN IF p_user_id = $(d $P1)::uuid THEN RAISE EXCEPTION 'probe_bad_row'; END IF; END \$f\$; $SEND SELECT (($(rows "skipped_reason = 'error'")) = 1 AND (SELECT count(*) FROM share_notifications WHERE recipient_id = $(d $P2) AND sent_at IS NOT NULL) = 1)::int AS n"

echo
echo "## Switch off: sends at once, as before"
run "off: a direct share emails at once"                                    "ALLOWED rows=1"  "$SVC $OFF $(direct $L1 $P1) $(emails playlist_shared "m->'data'->>'is_direct' = 'true'")"
run "off: a team share emails at once"                                      "ALLOWED rows=1"  "$SVC $OFF $(team $L3) $(emails playlist_shared "m->'data'->>'team_name' = 'Probe team'")"
run "off: the rows are marked sent, the cron sends nothing more"            "ALLOWED rows=1"  "$SVC $OFF $(direct $L1 $P1) $AGE $SEND $(emails playlist_shared)"

echo
echo "## Who may call what"
ROLE=anon run "anon can't run the sender"                                   "DENIED"  "SELECT send_queued_share_notifications()"
run "authenticated can't run the sender"                                    "DENIED"  "SELECT send_queued_share_notifications()"
run "authenticated can't call deliver"                                      "DENIED"  "SELECT _deliver_share_notifications(NULL, true)"
run "authenticated can't queue"                                             "DENIED"  "SELECT _queue_share_notification($(d $P1)::uuid, $(d $L1)::uuid, $(d $CO)::uuid, NULL, true)"
run "authenticated can't read the queue"                                    "DENIED"  "SELECT count(*) AS n FROM share_notifications"

echo
if [[ $FAILED -ne 0 ]]; then echo "Some probes FAILED"; exit 1; fi
echo "All probes passed"
