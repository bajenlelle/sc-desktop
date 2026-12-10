#!/usr/bin/env bash
#
# Checks for club logos (20261212100000_org_logos): organizations.logo_url.
#
# Only platform admins set a club's logo (set_org_logo_for_platform,
# create_org_for_platform's p_logo_url) or write the org-logos bucket, and only
# from the league CDN or that bucket. get_my_orgs returns the logo to members;
# the invite preview shows it to anyone with the code; admin_org_crest_candidates
# (the teams a club's members picked) is for platform admins only.
#
# Every statement runs inside BEGIN … ROLLBACK, so nothing is committed.
#
#   SUPABASE_DB_URL=<url> RLS_PREFLIGHT=supabase/migrations/20261212100000_org_logos.sql supabase/tests/org_logos.sh   # before applying
#   SUPABASE_DB_URL=<url> supabase/tests/org_logos.sh                                                                 # after
#
# Runs through psql over SUPABASE_DB_URL (e.g. staging's session pooler). The
# URL is never printed; its password is masked out of any output. VERBOSE=1
# prints a failing probe's output.
set -euo pipefail
trap 'echo "org_logos.sh: failed at line $LINENO" >&2' ERR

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
run() {  # $1=label  $2=expected  $3=sql as the actor  [$4=privileged setup sql, ending in ;]
  # expected: ALLOWED | ALLOWED rows=N | DENIED (RLS/grant) | RAISES:<token> (guard) | BLOCKED (either)
  local out got st actor="${ACTOR:-$A}" role="${ROLE:-authenticated}" claims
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

A="00000000-0000-4000-8000-0000001a10a1"   # platform admin
M="00000000-0000-4000-8000-0000001a10a2"   # a club admin, member of K
K="00000000-0000-4000-8000-0000001a10b1"   # the club
T="00000000-0000-4000-8000-0000001a10c1"   # a league team
GENIUS="https://images.statsengine.playbyplay.api.geniussports.com/abc123L1.png"
STORE="https://edalihizooqdxeekaklf.supabase.co/storage/v1/object/public/org-logos/$K/logo?v=1"
SEED="INSERT INTO auth.users (id, email, created_at, raw_user_meta_data) VALUES
    ($(d $A), $(d probe-logo-a@example.invalid), now(), $(d '{"full_name":"Probe A"}')::jsonb),
    ($(d $M), $(d probe-logo-m@example.invalid), now(), $(d '{"full_name":"Probe M"}')::jsonb);
  UPDATE profiles SET is_platform_admin = true WHERE id = $(d $A);
  INSERT INTO organizations (id, name, plan_tier) VALUES ($(d $K), $(d 'Probe logo club'), $(d franchise));
  INSERT INTO org_memberships (user_id, org_id, role) VALUES ($(d $M), $(d $K), $(d admin));
  INSERT INTO league_teams (id, name, league_id, league_name, season_id, logo_url)
    VALUES ($(d $T), $(d 'Probe Team'), $(d probe-league), $(d 'Probe League'), $(d 2026-27), $(d $GENIUS));
  INSERT INTO space_team_choices (user_id, org_id, league_team_id) VALUES ($(d $M), $(d $K), $(d $T));"
LOGO="SELECT count(*) FROM organizations WHERE id = $(d $K) AND logo_url"
OBJ="INSERT INTO storage.objects (bucket_id, name) VALUES ($(d org-logos), $(d $K/logo))"

echo "# Platform admin"
ACTOR=$A run "sets a league crest"                            "ALLOWED rows=1" "SELECT set_org_logo_for_platform($(d $K), $(d $GENIUS)); $LOGO = $(d $GENIUS)"
ACTOR=$A run "sets an uploaded image"                         "ALLOWED rows=1" "SELECT set_org_logo_for_platform($(d $K), $(d $STORE)); $LOGO = $(d $STORE)"
ACTOR=$A run "clears it"                                      "ALLOWED rows=1" "SELECT set_org_logo_for_platform($(d $K), NULL); $LOGO IS NULL"
ACTOR=$A run "a logo from anywhere else is refused"           "RAISES:invalid_logo_url" "SELECT set_org_logo_for_platform($(d $K), $(d https://evil.example/x.png))"
ACTOR=$A run "another bucket is refused"                      "RAISES:invalid_logo_url" "SELECT set_org_logo_for_platform($(d $K), $(d https://edalihizooqdxeekaklf.supabase.co/storage/v1/object/public/avatars/x))"
ACTOR=$A run "an unknown club"                                "RAISES:org_not_found" "SELECT set_org_logo_for_platform(gen_random_uuid(), NULL)"
ACTOR=$A run "creates a club with a logo"                     "ALLOWED rows=1" "WITH n AS (SELECT create_org_for_platform($(d 'Probe new'), p_logo_url => $(d $GENIUS)) AS id) SELECT count(*) FROM get_all_orgs_with_counts() g JOIN n ON g.id = n.id WHERE g.logo_url = $(d $GENIUS)"
ACTOR=$A run "creates a club without one (old call)"          "ALLOWED rows=1" "WITH n AS (SELECT create_org_for_platform($(d 'Probe new'), false, $(d franchise)) AS id) SELECT count(*) FROM get_all_orgs_with_counts() g JOIN n ON g.id = n.id WHERE g.logo_url IS NULL"
ACTOR=$A run "uploads to the bucket"                          "ALLOWED rows=1" "WITH i AS ($OBJ RETURNING 1) SELECT count(*) FROM i"
ACTOR=$A run "sees the members' picks for a club"             "ALLOWED rows=1" "SELECT count(*) FROM admin_org_crest_candidates() WHERE org_id = $(d $K) AND picks = 1 AND logo_url = $(d $GENIUS)"
ACTOR=$A run "a club with a logo has no picks"                "ALLOWED rows=0" "SELECT count(*) FROM admin_org_crest_candidates() WHERE org_id = $(d $K)" "UPDATE organizations SET logo_url = $(d $GENIUS) WHERE id = $(d $K);"

echo "# A club's own admin"
ACTOR=$M run "can't set its logo"                             "RAISES:not_platform_admin" "SELECT set_org_logo_for_platform($(d $K), $(d $GENIUS))"
# RLS lets no member update organizations: the UPDATE changes no row rather than raising.
ACTOR=$M run "can't write logo_url directly"                  "ALLOWED rows=0" "UPDATE organizations SET logo_url = $(d $GENIUS) WHERE id = $(d $K); $LOGO = $(d $GENIUS)"
ACTOR=$M run "can't create a club with a logo"                "RAISES:not_platform_admin" "SELECT create_org_for_platform($(d x), p_logo_url => $(d $GENIUS))"
ACTOR=$M run "can't upload to the bucket"                     "DENIED" "$OBJ"
ACTOR=$M run "can't list the picks"                           "RAISES:not_platform_admin" "SELECT count(*) FROM admin_org_crest_candidates()"
ACTOR=$M run "reads the logo through get_my_orgs"             "ALLOWED rows=1" "SELECT count(*) FROM get_my_orgs() WHERE org_id = $(d $K) AND logo_url = $(d $GENIUS)" "UPDATE organizations SET logo_url = $(d $GENIUS) WHERE id = $(d $K);"
ACTOR=$M run "and through get_my_secondary_orgs"              "ALLOWED rows=1" "SELECT count(*) FROM get_my_secondary_orgs() WHERE org_id = $(d $K) AND logo_url = $(d $GENIUS)" "UPDATE organizations SET logo_url = $(d $GENIUS) WHERE id = $(d $K);"
ACTOR=$M run "the URL check is internal"                      "DENIED" "SELECT _org_logo_url_ok(NULL)"

echo "# anon"
ROLE=anon run "can't set a logo"                               "DENIED" "SELECT set_org_logo_for_platform($(d $K), NULL)"
ROLE=anon run "can't read get_my_orgs"                         "DENIED" "SELECT count(*) FROM get_my_orgs()"
ROLE=anon run "the invite preview carries the logo"            "ALLOWED rows=1" "SELECT CASE WHEN get_invite_preview($(d PROBELOGO1))->>'org_logo_url' = $(d $GENIUS) THEN 1 ELSE 0 END" "UPDATE organizations SET logo_url = $(d $GENIUS) WHERE id = $(d $K); INSERT INTO org_invites (org_id, code, role, created_by) VALUES ($(d $K), $(d PROBELOGO1), $(d player), $(d $M));"

if [[ $FAILED -eq 0 ]]; then echo "ALL PASS"; else echo "FAILURES"; exit 1; fi
