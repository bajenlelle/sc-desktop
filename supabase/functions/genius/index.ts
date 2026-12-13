// Scoutable — Genius Sports proxy Edge Function
// Called from the desktop importer via supabase.functions.invoke (JWT verified
// by the platform since verify_jwt defaults to true). The only place the
// GENIUS_API_KEY exists: Genius requires all Warehouse calls to go through a
// backend with caching (20k calls/month quota), so every response is cached in
// genius_fixture_cache / genius_match_cache and repeat requests cost nothing
// upstream. Three actions:
//   { action: "fixtures", competitionId, staleOk? } → fixture list, 6h TTL;
//                                                    with staleOk a stale list
//                                                    is served at once and
//                                                    refreshed behind the
//                                                    response
//   { action: "match", competitionId, matchId }    → actions + players and a
//                                                    feedCheck (feed-check.ts),
//                                                    cached forever, except a
//                                                    feed that fails the check
//                                                    is fetched again (30 min
//                                                    apart for 12 h, then 6 h,
//                                                    up to 14 days after the
//                                                    game): tables finish or
//                                                    mend a feed afterwards
//   { action: "season", competitionId }            → every game's per-team
//                                                    totals and the standings
//                                                    (season-payload.ts), 12h
//                                                    TTL (30 days once every
//                                                    fixture is played); a
//                                                    stale one is served at
//                                                    once and rebuilt behind
//                                                    the response
//   { action: "competitions" }                     → raw competition list,
//                                                    platform-admin only; the
//                                                    once-a-season maintenance
//                                                    tool for finding the new
//                                                    season's competition ids
//   { action: "sync_teams" }                       → rebuild the league team
//                                                    catalogue from every
//                                                    catalogued season,
//                                                    platform-admin only
//   { action: "player_games", personId }           → one player's current-season
//                                                    games and box-score lines
//                                                    (hosted pages, no Warehouse
//                                                    quota), any signed-in user
//   { action: "sync_rosters", competitionId? }     → league players + photos
//                                                    (one competition, or every
//                                                    current season), platform-
//                                                    admin only; repeat until
//                                                    photosPending is 0

import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { correctKnownFeedErrors } from "./feed-corrections.ts";
import {
  PHOTO_SIZES,
  photoHash,
  photoKey,
  photoUrls,
  rosterShirt,
  trimPerson,
  type PersonRow,
} from "../../../packages/shared/lib/genius-roster.ts";
import { seasonPayload } from "../../../packages/shared/lib/season-payload.ts";
import {
  hostedBoxScoreUrl,
  hostedPlayerStatsUrl,
  parseHostedBoxScore,
  parseHostedPlayerStats,
  type HostedSeasonPlayer,
} from "../../../packages/shared/lib/hosted-stats.ts";
import { leagueRanks } from "../../../packages/shared/lib/player-ranks.ts";
import { checkGeniusFeed } from "../../../packages/shared/lib/feed-check.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GENIUS_API_KEY = Deno.env.get("GENIUS_API_KEY") ?? "";
// Weekly season audit (cron-only, shared-secret auth — see runSeasonAudit).
const AUDIT_SECRET = Deno.env.get("SEASON_AUDIT_SECRET") ?? "";
const GITHUB_ISSUES_TOKEN = Deno.env.get("GITHUB_ISSUES_TOKEN") ?? "";
const GITHUB_REPO = Deno.env.get("GITHUB_ISSUES_REPO") ?? "bajenlelle/sc-desktop";
// Media bucket (the same secrets presign-upload signs with) for player photos.
const R2_ENDPOINT = Deno.env.get("R2_ENDPOINT") ?? "";
const R2_ACCESS_KEY_ID = Deno.env.get("R2_ACCESS_KEY_ID") ?? "";
const R2_SECRET_ACCESS_KEY = Deno.env.get("R2_SECRET_ACCESS_KEY") ?? "";
const R2_BUCKET = Deno.env.get("R2_BUCKET") ?? "";

const GENIUS_BASE = "https://api.wh.geniussports.com/v1/basketball";
const FIXTURES_TTL_MS = 6 * 60 * 60 * 1000;
// A cached match feed that fails feed-check.ts is fetched again at most every
// 30 minutes for the first 12 hours after the game (when tables finish a feed),
// then every 6 hours until it is 14 days old; after that the cache keeps it as
// is. Worst case, a feed that never passes costs ~80 refetches (~240 calls).
const FEED_RECHECK_MS = 30 * 60 * 1000;
const FEED_RECHECK_LATE_MS = 6 * 60 * 60 * 1000;
const FEED_RECHECK_EARLY_WINDOW_MS = 12 * 60 * 60 * 1000;
const FEED_RECHECK_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const SEASON_TTL_MS = 12 * 60 * 60 * 1000;
// A season whose every fixture is played won't change: keep it a month.
const SEASON_DONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PAGE_LIMIT = 500; // Warehouse max per page
// The federation's public season page (player averages): kept per competition, refreshed after this.
const PLAYER_STATS_TTL_MS = 6 * 60 * 60 * 1000;
const PLAYER_STATS_MAX_BYTES = 3_000_000;
const PLAYER_STATS_TIMEOUT_MS = 25_000;
// A game's public box score: fetched once the game is COMPLETE, then kept.
const BOX_SCORE_TIMEOUT_MS = 10_000;
const BOX_SCORE_MAX_BYTES = 1_500_000;
const BOX_SCORE_CONCURRENCY = 6;

// The league catalogue, and the single source of what this function will
// fetch. Clients read it through the `leagues` action instead of bundling
// their own copy, so adding next season is one record here plus a deploy —
// no desktop release, and no window where a client offers a season the
// allowlist rejects.
//
// SBF publishes the new competitions at different times (the 2026/27
// Basketettan ids only appeared weeks after the SBL and Superettan ones), so
// a league stuck on an old season here usually means upstream hasn't created
// it yet. Find new ids with the platform-admin `competitions` action.
type CatalogSeason = { id: string; label: string; competitionId: number };
type CatalogLeague = {
  id: string;
  name: string;
  country: string;
  gender: "men" | "women";
  /** Newest first — seasons[0] is the current season. */
  seasons: CatalogSeason[];
};

const CATALOG: CatalogLeague[] = [
  {
    id: "sbl-herr",
    name: "SBL Herr",
    country: "SE",
    gender: "men",
    seasons: [
      { id: "2026-27", label: "2026/27", competitionId: 48974 },
      { id: "2025-26", label: "2025/26", competitionId: 41539 },
    ],
  },
  {
    id: "sbl-dam",
    name: "SBL Dam",
    country: "SE",
    gender: "women",
    seasons: [
      { id: "2026-27", label: "2026/27", competitionId: 49288 },
      { id: "2025-26", label: "2025/26", competitionId: 42013 },
    ],
  },
  {
    id: "superettan-herr",
    name: "Superettan Herr",
    country: "SE",
    gender: "men",
    seasons: [
      { id: "2026-27", label: "2026/27", competitionId: 49176 },
      { id: "2025-26", label: "2025/26", competitionId: 42132 },
    ],
  },
  {
    id: "basketettan-herr",
    name: "Basketettan Herr",
    country: "SE",
    gender: "men",
    seasons: [
      { id: "2026-27", label: "2026/27", competitionId: 50039 },
      { id: "2025-26", label: "2025/26", competitionId: 42251 },
    ],
  },
  {
    id: "basketettan-dam",
    name: "Basketettan Dam",
    country: "SE",
    gender: "women",
    seasons: [
      { id: "2026-27", label: "2026/27", competitionId: 50038 },
      { id: "2025-26", label: "2025/26", competitionId: 42250 },
    ],
  },
];

// Derived, never hand-maintained: the two can't drift apart.
const COMPETITIONS = new Set<number>(
  CATALOG.flatMap((l) => l.seasons.map((s) => s.competitionId)),
);

/** Actions that address no single competition, so they skip the id guard. */
const COMPETITION_FREE_ACTIONS = new Set(["competitions", "leagues", "sync_teams", "sync_rosters", "player_games"]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, authorization, x-client-info, apikey, x-audit-secret",
};

function err(status: number, token: string): Response {
  return new Response(JSON.stringify({ error: token }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;

/** One Warehouse GET, unwrapped to the data array/object. Throws on failure. */
async function genius(path: string): Promise<Json[] | Json> {
  const res = await fetch(`${GENIUS_BASE}${path}`, {
    headers: { "x-api-key": GENIUS_API_KEY, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`genius ${path} → ${res.status}`);
  const body = await res.json();
  return body?.response?.data ?? [];
}

/** Paginate a Warehouse list endpoint until a short page. */
async function geniusAll(path: string): Promise<Json[]> {
  const all: Json[] = [];
  for (let offset = 0; ; offset += PAGE_LIMIT) {
    const sep = path.includes("?") ? "&" : "?";
    const page = (await genius(`${path}${sep}limit=${PAGE_LIMIT}&offset=${offset}`)) as Json[];
    all.push(...page);
    if (page.length < PAGE_LIMIT) return all;
  }
}

// ---------------------------------------------------------------------------
// Weekly season audit
//
// Rolling a league to the next season is manual, and SBF publishes the new
// competitions at unpredictable times — Basketettan 2026/27 appeared weeks
// after the SBL and Superettan ones. Until someone noticed, that league simply
// showed no games. This turns "nobody looked" into a GitHub issue.
// ---------------------------------------------------------------------------

/**
 * Strip the gendered prefix SBF puts on competition names and normalise the
 * rest, so the same league matches across seasons.
 */
function normaliseCompetitionName(name: string): string {
  return name
    .replace(/^\s*(herrar|damer)\s*-\s*/i, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * File one issue for the findings, or none if an unresolved one is already
 * open. Without the dedupe this would open a fresh issue every Monday until
 * someone got round to it.
 */
async function fileAuditIssue(findings: string[]): Promise<string> {
  if (!GITHUB_ISSUES_TOKEN) return "skipped_no_token";

  const gh = (path: string, init?: RequestInit) =>
    fetch(`https://api.github.com${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${GITHUB_ISSUES_TOKEN}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
    });

  const openRes = await gh(
    `/repos/${GITHUB_REPO}/issues?state=open&labels=season-audit&per_page=1`,
  );
  if (openRes.ok) {
    const open = await openRes.json();
    if (Array.isArray(open) && open.length > 0) return `deduped_#${open[0].number}`;
  }

  const body = [
    "The weekly league-catalogue audit found something that needs a human.",
    "",
    ...findings,
    "",
    "---",
    "Fix by editing `CATALOG` in `supabase/functions/genius/index.ts` and deploying",
    "the function (`npx supabase functions deploy genius`). Clients read the",
    "catalogue from there, so no desktop release is needed.",
    "",
    "Find new competition ids with the platform-admin `competitions` action.",
  ].join("\n");

  const res = await gh(`/repos/${GITHUB_REPO}/issues`, {
    method: "POST",
    body: JSON.stringify({
      title: "League catalogue is out of date",
      body,
      labels: ["bug", "season-audit"],
    }),
  });
  if (!res.ok) {
    console.error("[genius] audit issue failed:", res.status, await res.text());
    return `file_failed_${res.status}`;
  }
  return `filed_#${(await res.json()).number}`;
}

/** Compare the catalogue against upstream; file an issue if it has drifted. */
async function runSeasonAudit(): Promise<Json> {
  const upstream = (await geniusAll("/competitions")) as Json[];
  const byId = new Map<number, Json>();
  for (const c of upstream) {
    const id = Number(c.competitionId);
    if (Number.isFinite(id)) byId.set(id, c);
  }

  const findings: string[] = [];

  for (const league of CATALOG) {
    const current = league.seasons[0];

    // Anchor on what upstream calls an id we already hold, never on our own
    // display name: SBF renamed this same league between seasons
    // ("Basketettan Herr" → "Herrar - Basketettan Herr"), so matching on our
    // name would quietly stop finding it — the exact miss this audit exists
    // to catch.
    const anchor = byId.get(current.competitionId);
    if (!anchor) {
      findings.push(
        `- **${league.name}**: configured competition \`${current.competitionId}\` ` +
          `(${current.label}) is not in the upstream competition list at all.`,
      );
      continue;
    }

    const key = normaliseCompetitionName(String(anchor.competitionName ?? ""));
    const configured = new Set(league.seasons.map((s) => s.competitionId));
    for (const c of upstream) {
      const id = Number(c.competitionId);
      if (configured.has(id)) continue;
      if (normaliseCompetitionName(String(c.competitionName ?? "")) !== key) continue;
      // Season strings are "2026-2027", so they order lexicographically.
      if (String(c.season ?? "") <= String(anchor.season ?? "")) continue;
      findings.push(
        `- **${league.name}**: upstream has season \`${c.season}\` as competition ` +
          `\`${id}\`, which we don't carry. Newest configured is ${current.label} ` +
          `(\`${current.competitionId}\`).`,
      );
    }

    // An empty current season means a wrong id, or upstream pulled the data.
    const fixtures = (await geniusAll(
      `/competitions/${current.competitionId}/matches`,
    )) as Json[];
    if (fixtures.length === 0) {
      findings.push(
        `- **${league.name}** ${current.label}: competition ` +
          `\`${current.competitionId}\` returns no fixtures.`,
      );
    }
  }

  if (findings.length === 0) return { status: "ok", findings: [] };
  return { status: "findings", findings, issue: await fileAuditIssue(findings) };
}

// ---------------------------------------------------------------------------
// Fixtures and the league team catalogue
//
// league_teams is the list users pick "their team" from. It is built from the
// competitors of every catalogued league-season. Genius hands a team a new id
// each season; sync_league_teams links them to one stable team through the
// club id. It runs after every fresh fixture fetch, in the weekly audit, and
// through the platform-admin `sync_teams` action (the one-off backfill).

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

/** Runs after the response is sent where the runtime supports it; never lets it reject. */
function background(p: Promise<unknown>): void {
  const safe = p.catch((e) => console.error("[genius] background task failed:", e instanceof Error ? e.message : String(e)));
  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime) EdgeRuntime.waitUntil(safe);
}

/** How long a background refresh holds its claim on a stale row; one that fails is tried again after it. */
const REFRESH_CLAIM_MS = 2 * 60 * 1000;

/**
 * Claims the refresh of a stale cache row for the one reader that should do it: moves `fetched_at` so the row
 * reads fresh for REFRESH_CLAIM_MS, only if nobody moved it since `seenAt`. Others serve the stale row meanwhile,
 * so readers arriving together spend the upstream quota once. A successful refresh writes the real `fetched_at`.
 */
async function claimRefresh(
  admin: SupabaseClient,
  table: "genius_fixture_cache" | "genius_season_cache",
  competitionId: number,
  seenAt: string,
  ttlMs: number,
): Promise<boolean> {
  const until = new Date(Date.now() - ttlMs + REFRESH_CLAIM_MS).toISOString();
  const { data, error } = await admin
    .from(table)
    .update({ fetched_at: until })
    .eq("competition_id", competitionId)
    .eq("fetched_at", seenAt)
    .select("competition_id");
  if (error) {
    console.error(`[genius] ${table} refresh claim failed:`, error.message);
    return false;
  }
  return (data?.length ?? 0) > 0;
}

/**
 * A competition's fixtures from the cache, refreshed from upstream when older than the TTL. With `staleOk`
 * (pages that show a league: Teams, a team, a report) a stale list is served at once and refreshed behind the
 * response; without it (the importer, which needs last night's game) the caller waits for the fresh list.
 */
async function loadFixtures(
  admin: SupabaseClient,
  competitionId: number,
  opts: { staleOk?: boolean } = {},
): Promise<{ fixtures: Json[]; fresh: boolean }> {
  const { data: cached } = await admin
    .from("genius_fixture_cache")
    .select("payload, fetched_at")
    .eq("competition_id", competitionId)
    .maybeSingle();

  // A claimed row (its refresh running behind another reader's response) reads as just under the TTL. A caller
  // that can't take a stale list (the importer, a season rebuild) doesn't trust that band and reads upstream.
  const age = cached ? Date.now() - new Date(cached.fetched_at).getTime() : Infinity;
  const stale = age > (opts.staleOk ? FIXTURES_TTL_MS : FIXTURES_TTL_MS - REFRESH_CLAIM_MS);
  if (!stale) return { fixtures: (cached!.payload as Json[]) ?? [], fresh: false };
  if (cached && opts.staleOk) {
    background(
      (async () => {
        if (!(await claimRefresh(admin, "genius_fixture_cache", competitionId, cached.fetched_at, FIXTURES_TTL_MS))) return;
        const { fixtures, fresh } = await refreshFixtures(admin, competitionId, cached);
        if (fresh) await syncTeams(admin, competitionId, fixtures);
      })(),
    );
    return { fixtures: (cached.payload as Json[]) ?? [], fresh: false };
  }
  return refreshFixtures(admin, competitionId, cached);
}

/** Reads the fixture list upstream and caches it; the cached one over an upstream error, when there is one. */
async function refreshFixtures(
  admin: SupabaseClient,
  competitionId: number,
  cached: { payload: unknown } | null,
): Promise<{ fixtures: Json[]; fresh: boolean }> {
  try {
    const fixtures = await geniusAll(`/competitions/${competitionId}/matches`);
    const { error: upsertError } = await admin
      .from("genius_fixture_cache")
      .upsert(
        { competition_id: competitionId, payload: fixtures, fetched_at: new Date().toISOString() },
        { onConflict: "competition_id" },
      );
    if (upsertError) console.error("[genius] fixture cache upsert failed:", upsertError.message);
    fixtureLookups.delete(competitionId);
    return { fixtures, fresh: true };
  } catch (e) {
    // Serve stale data over an error when we have it.
    if (!cached) throw e;
    console.error("[genius] fixture refresh failed, serving stale:", e instanceof Error ? e.message : String(e));
    return { fixtures: (cached.payload as Json[]) ?? [], fresh: false };
  }
}

/**
 * A competition's season (season-payload.ts) from the cache. A stale one is served at once and rebuilt behind
 * the response (a season some hours old reads the same), so only a competition never read waits for upstream.
 * A rebuild reads every page of the per-team game statistics, the standings and the fixture list (its own 6 h
 * cache): about three calls.
 */
async function loadSeason(admin: SupabaseClient, competitionId: number): Promise<Json> {
  const { data: cached, error: readError } = await admin
    .from("genius_season_cache")
    .select("payload, fetched_at")
    .eq("competition_id", competitionId)
    .maybeSingle();
  // Without the cache (the table missing, the database down) every open would spend quota: fail instead.
  if (readError) throw new Error(`season cache read failed: ${readError.message}`);
  if (!cached) return rebuildSeason(admin, competitionId);
  const ttl = (cached.payload as Json | undefined)?.complete ? SEASON_DONE_TTL_MS : SEASON_TTL_MS;
  if (Date.now() - new Date(cached.fetched_at).getTime() > ttl) {
    background(
      (async () => {
        if (await claimRefresh(admin, "genius_season_cache", competitionId, cached.fetched_at, ttl)) await rebuildSeason(admin, competitionId);
      })(),
    );
  }
  return cached.payload as Json;
}

/** Builds a competition's season from upstream and caches it. */
async function rebuildSeason(admin: SupabaseClient, competitionId: number): Promise<Json> {
  const [{ fixtures, fresh }, rows, standings] = await Promise.all([
    loadFixtures(admin, competitionId),
    geniusAll(`/statistics/teammatch/competitions/${competitionId}`),
    geniusAll(`/competitions/${competitionId}/standings`),
  ]);
  const fetchedAt = new Date().toISOString();
  const payload = seasonPayload(rows, fixtures, standings, fetchedAt);
  const { error: upsertError } = await admin
    .from("genius_season_cache")
    .upsert({ competition_id: competitionId, payload, fetched_at: fetchedAt }, { onConflict: "competition_id" });
  if (upsertError) console.error("[genius] season cache upsert failed:", upsertError.message);
  // A fresh fixture list keeps the league team catalogue current, as the fixtures action does.
  if (fresh) background(syncTeams(admin, competitionId, fixtures));
  return payload;
}

/**
 * The match action's existence check reads a competition's whole cached fixture list (up to 1.7 MB). A season's
 * games are read one after another (a team's lineups read a dozen), so the list is kept a minute per isolate.
 * A match it doesn't hold reads the list afresh before it is refused: a refresh may have just added it.
 */
const FIXTURE_LOOKUP_MS = 60_000;
const FIXTURE_LOOKUP_KEEP = 4;
const fixtureLookups = new Map<number, { at: number; byId: Promise<Map<number, Json>> }>();

async function cachedFixture(admin: SupabaseClient, competitionId: number, matchId: number): Promise<Json | undefined> {
  const read = () => {
    const byId = (async () => {
      const { data } = await admin.from("genius_fixture_cache").select("payload").eq("competition_id", competitionId).maybeSingle();
      return new Map(((data?.payload as Json[]) ?? []).map((m) => [Number(m.matchId), m] as [number, Json]));
    })();
    fixtureLookups.delete(competitionId);
    fixtureLookups.set(competitionId, { at: Date.now(), byId });
    while (fixtureLookups.size > FIXTURE_LOOKUP_KEEP) fixtureLookups.delete(fixtureLookups.keys().next().value!);
    byId.catch(() => {
      if (fixtureLookups.get(competitionId)?.byId === byId) fixtureLookups.delete(competitionId);
    });
    return byId;
  };
  const hit = fixtureLookups.get(competitionId);
  if (hit && Date.now() - hit.at <= FIXTURE_LOOKUP_MS) {
    const found = (await hit.byId).get(matchId);
    if (found) return found;
  }
  return (await read()).get(matchId);
}

/**
 * Every player's season line in a competition, from the federation's public
 * statistics page (hosted-stats.ts parses it; it costs no Warehouse quota),
 * kept per competition in genius_player_stats_cache so a page is read at
 * most once per PLAYER_STATS_TTL_MS for everyone. A failed refresh serves
 * the stale copy.
 */
async function loadPlayerStats(admin: SupabaseClient, competitionId: number): Promise<Record<string, HostedSeasonPlayer>> {
  const { data: cached, error: readError } = await admin
    .from("genius_player_stats_cache")
    .select("players, fetched_at")
    .eq("competition_id", competitionId)
    .maybeSingle();
  if (readError) throw new Error(`player stats cache read failed: ${readError.message}`);
  if (cached && Date.now() - new Date(cached.fetched_at).getTime() <= PLAYER_STATS_TTL_MS) {
    return cached.players as Record<string, HostedSeasonPlayer>;
  }
  try {
    const res = await fetch(hostedPlayerStatsUrl(competitionId), { signal: AbortSignal.timeout(PLAYER_STATS_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`hosted page ${res.status}`);
    const html = await res.text();
    if (html.length > PLAYER_STATS_MAX_BYTES) throw new Error("hosted page too large");
    const players = Object.fromEntries(parseHostedPlayerStats(html));
    const fetchedAt = new Date().toISOString();
    const { error: upsertError } = await admin
      .from("genius_player_stats_cache")
      .upsert({ competition_id: competitionId, players, fetched_at: fetchedAt }, { onConflict: "competition_id" });
    if (upsertError) console.error("[genius] player stats cache upsert failed:", upsertError.message);
    return players;
  } catch (e) {
    if (!cached) throw e;
    console.error("[genius] player stats refresh failed, serving stale:", e instanceof Error ? e.message : String(e));
    return cached.players as Record<string, HostedSeasonPlayer>;
  }
}

/** One player's line in a box score, as cached and returned by player_games. */
type BoxEntry = { teamId: string | null; number: string | null; line: Json };

/**
 * Finished games' box scores (every player of both teams) from
 * genius_box_score_cache, fetching the public page for the ones not cached
 * yet. A game whose page fails is left out, so the caller shows its line as
 * unknown and the next visit tries again.
 */
async function loadBoxScores(
  admin: SupabaseClient,
  competitionId: number,
  matchIds: number[],
): Promise<Map<number, Record<string, BoxEntry>>> {
  const out = new Map<number, Record<string, BoxEntry>>();
  if (matchIds.length === 0) return out;
  const { data: cached, error } = await admin
    .from("genius_box_score_cache")
    .select("match_id, players")
    .in("match_id", matchIds);
  if (error) throw new Error(`box score cache read failed: ${error.message}`);
  for (const row of cached ?? []) out.set(Number(row.match_id), row.players as Record<string, BoxEntry>);

  const missing = matchIds.filter((id) => !out.has(id));
  for (let i = 0; i < missing.length; i += BOX_SCORE_CONCURRENCY) {
    await Promise.all(
      missing.slice(i, i + BOX_SCORE_CONCURRENCY).map(async (matchId) => {
        try {
          const res = await fetch(hostedBoxScoreUrl(competitionId, matchId), {
            signal: AbortSignal.timeout(BOX_SCORE_TIMEOUT_MS),
          });
          if (!res.ok) throw new Error(`hosted box score ${res.status}`);
          const html = await res.text();
          if (html.length > BOX_SCORE_MAX_BYTES) throw new Error("hosted box score too large");
          const players: Record<string, BoxEntry> = {};
          for (const team of parseHostedBoxScore(html)) {
            for (const p of team.players) {
              if (p.personId) players[p.personId] = { teamId: team.teamId, number: p.number, line: p.line };
            }
          }
          out.set(matchId, players);
          const { error: upsertError } = await admin.from("genius_box_score_cache").upsert(
            { match_id: matchId, competition_id: competitionId, players, fetched_at: new Date().toISOString() },
            { onConflict: "match_id" },
          );
          if (upsertError) console.error("[genius] box score cache upsert failed:", upsertError.message);
        } catch (e) {
          console.error(`[genius] box score ${matchId} failed:`, e instanceof Error ? e.message : String(e));
        }
      }),
    );
  }
  return out;
}

/** Each competitor once, in the shape sync_league_teams takes. */
function competitorsOf(fixtures: Json[]): Json[] {
  const byId = new Map<string, Json>();
  for (const m of fixtures) {
    for (const c of m.competitors ?? []) {
      const id = c.teamId != null ? String(c.teamId) : "";
      if (!id || byId.has(id)) continue;
      byId.set(id, {
        id,
        name: c.teamName ?? "",
        clubId: c.clubId != null ? String(c.clubId) : null,
        clubName: c.clubName ?? null,
        logoUrl: c.images?.logo?.S1?.url ?? null,
      });
    }
  }
  return [...byId.values()];
}

/** Upsert one league-season's teams. Returns how many were written. */
async function syncTeams(admin: SupabaseClient, competitionId: number, fixtures: Json[]): Promise<number> {
  const league = CATALOG.find((l) => l.seasons.some((s) => s.competitionId === competitionId));
  const season = league?.seasons.find((s) => s.competitionId === competitionId);
  if (!league || !season) return 0;
  const teams = competitorsOf(fixtures);
  if (teams.length === 0) return 0;
  const { data, error } = await admin.rpc("sync_league_teams", {
    p_source: "genius",
    p_league_id: league.id,
    p_league_name: league.name,
    p_season_id: season.id,
    p_gender: league.gender,
    p_teams: teams,
  });
  if (error) throw new Error(`sync_league_teams failed: ${error.message}`);
  return Number(data ?? 0);
}

/** Every catalogued season, oldest first, so a team's ids link forward in time. */
async function syncAllTeams(admin: SupabaseClient): Promise<Json> {
  const order = CATALOG.flatMap((league) => league.seasons.map((season) => ({ league, season })))
    .sort((a, b) => a.season.id.localeCompare(b.season.id));
  const synced: Json[] = [];
  for (const { league, season } of order) {
    const { fixtures } = await loadFixtures(admin, season.competitionId);
    synced.push({ league: league.id, season: season.id, teams: await syncTeams(admin, season.competitionId, fixtures) });
  }
  return { synced };
}

// ---------------------------------------------------------------------------
// League players (rosters + photos)
//
// One /competitions/{c}/teams/{t}/persons call per team gives the whole roster
// with photo URLs, so a league-season costs ~15 calls. Rows land in
// league_players / league_player_teams; photos are copied into the media
// bucket so reports don't depend on Genius's image host. A photo is copied
// once per Genius image hash; a run stops copying at its deadline and reports
// photosPending, and the next run (weekly cron, or the admin action again)
// picks up the rest. Player data is always saved in full.
//
// Two budgets per invocation: wall clock, and a photo count. The count is the
// one that bites: on staging (2026-11-18) one call copied 199 photos fine,
// while ~400 in one call hit WORKER_RESOURCE_LIMIT (HTTP 546).

/** Copy budget per invocation, well inside the edge runtime's wall-clock limit. */
const ROSTER_DEADLINE_MS = 100_000;
/** Photos (×4 sizes) one invocation copies at most, across every competition it syncs. */
const PHOTOS_PER_RUN = 150;
const PHOTO_CONCURRENCY = 6;

let r2Client: AwsClient | null = null;
function r2(): AwsClient | null {
  if (!R2_ENDPOINT || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) return null;
  r2Client ??= new AwsClient({
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  });
  return r2Client;
}

/** Download every size of one photo and put it in the bucket. Throws on any failure. */
async function copyPhoto(client: AwsClient, personId: string, hash: string, urls: Partial<Record<string, string>>) {
  for (const size of PHOTO_SIZES) {
    const src = urls[size];
    if (!src) throw new Error(`photo ${personId}: no ${size}`);
    const res = await fetch(src);
    if (!res.ok) throw new Error(`photo ${personId} ${size}: GET ${res.status}`);
    const body = new Uint8Array(await res.arrayBuffer());
    const key = photoKey("genius", personId, hash, size);
    const put = await client.fetch(`${R2_ENDPOINT}/${R2_BUCKET}/${key}`, {
      method: "PUT",
      body,
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "public, max-age=31536000, immutable",
        // R2 accepts unsigned bodies; skips hashing every image (CPU is this function's limit).
        "X-Amz-Content-Sha256": "UNSIGNED-PAYLOAD",
      },
    });
    if (!put.ok) throw new Error(`photo ${personId} ${size}: PUT ${put.status}`);
  }
}

interface RosterResult {
  league: string;
  season: string;
  teams: number;
  players: number;
  withPhoto: number;
  photosCopied: number;
  photosPending: number;
  photosFailed: number;
}

/** Sync one league-season's rosters, copying photos until `deadline` (epoch ms). */
async function syncRoster(
  admin: SupabaseClient,
  competitionId: number,
  deadline: number,
  budget: { photos: number },
): Promise<RosterResult> {
  const league = CATALOG.find((l) => l.seasons.some((s) => s.competitionId === competitionId));
  const season = league?.seasons.find((s) => s.competitionId === competitionId);
  if (!league || !season) throw new Error(`unknown competition ${competitionId}`);

  const { fixtures } = await loadFixtures(admin, competitionId);
  const teamIds = competitorsOf(fixtures).map((t) => t.id as string);
  const { data: sources } = await admin
    .from("league_team_sources")
    .select("source_team_id, league_team_id")
    .eq("source", "genius")
    .in("source_team_id", teamIds.length ? teamIds : ["-"]);
  const leagueTeamOf = new Map((sources ?? []).map((s) => [s.source_team_id as string, s.league_team_id as string]));

  const people = new Map<string, { row: PersonRow; urls: Partial<Record<string, string>>; hash: string | null }>();
  const memberships: Json[] = [];
  const now = new Date().toISOString();
  for (const teamId of teamIds) {
    const roster = await geniusAll(`/competitions/${competitionId}/teams/${teamId}/persons`);
    for (const p of roster) {
      const row = trimPerson(p);
      if (!row) continue;
      const urls = photoUrls(p);
      people.set(row.source_person_id, { row, urls, hash: photoHash(urls.S1) });
      memberships.push({
        source: "genius",
        source_person_id: row.source_person_id,
        source_team_id: teamId,
        league_team_id: leagueTeamOf.get(teamId) ?? null,
        league_id: league.id,
        season_id: season.id,
        shirt_number: rosterShirt(p),
        updated_at: now,
      });
    }
  }

  const ids = [...people.keys()];
  if (ids.length > 0) {
    // Photo columns are left out, so an upsert never clears a copied photo.
    const { error: pErr } = await admin
      .from("league_players")
      .upsert(ids.map((id) => ({ ...people.get(id)!.row, fetched_at: now, updated_at: now })), {
        onConflict: "source,source_person_id",
      });
    if (pErr) throw new Error(`league_players upsert failed: ${pErr.message}`);
    const { error: mErr } = await admin
      .from("league_player_teams")
      .upsert(memberships, { onConflict: "source,source_person_id,source_team_id" });
    if (mErr) throw new Error(`league_player_teams upsert failed: ${mErr.message}`);
  }

  // Which photos still need copying: a hash we haven't copied yet.
  const copied = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin
      .from("league_players")
      .select("source_person_id, photo_source, photo_key")
      .eq("source", "genius")
      .in("source_person_id", ids.slice(i, i + 200));
    for (const r of data ?? []) copied.set(r.source_person_id as string, r.photo_key ? (r.photo_source as string) : null);
  }
  const todo = ids.filter((id) => {
    const h = people.get(id)!.hash;
    return h !== null && copied.get(id) !== h;
  });

  const result: RosterResult = {
    league: league.id,
    season: season.id,
    teams: teamIds.length,
    players: ids.length,
    withPhoto: ids.filter((id) => people.get(id)!.hash !== null).length,
    photosCopied: 0,
    photosPending: todo.length,
    photosFailed: 0,
  };

  const client = r2();
  if (!client) {
    if (todo.length) console.error("[genius] R2 secrets missing — player photos not copied");
    return result;
  }

  let next = 0;
  const worker = async () => {
    while (next < todo.length && Date.now() < deadline && budget.photos > 0) {
      budget.photos--;
      const id = todo[next++];
      const { hash, urls } = people.get(id)!;
      try {
        await copyPhoto(client, id, hash!, urls);
        const { error } = await admin
          .from("league_players")
          .update({ photo_key: photoKey("genius", id, hash!, "S1"), photo_source: hash, updated_at: new Date().toISOString() })
          .eq("source", "genius")
          .eq("source_person_id", id);
        if (error) throw new Error(error.message);
        result.photosCopied++;
      } catch (e) {
        result.photosFailed++;
        console.error("[genius] photo copy failed:", e instanceof Error ? e.message : String(e));
      }
      result.photosPending--;
    }
  };
  await Promise.all(Array.from({ length: PHOTO_CONCURRENCY }, worker));
  // A failed copy is retried next run, so it still counts as pending.
  result.photosPending += result.photosFailed;
  return result;
}

/** Rosters of the given competitions (default: every league's current season), one at a time. */
async function syncRosters(admin: SupabaseClient, competitionIds?: number[]): Promise<Json> {
  const deadline = Date.now() + ROSTER_DEADLINE_MS;
  const budget = { photos: PHOTOS_PER_RUN };
  const ids = competitionIds ?? CATALOG.map((l) => l.seasons[0].competitionId);
  const synced: Json[] = [];
  for (const id of ids) {
    try {
      synced.push(await syncRoster(admin, id, deadline, budget));
    } catch (e) {
      console.error("[genius] roster sync failed:", id, e instanceof Error ? e.message : String(e));
      synced.push({ competitionId: id, error: "roster_sync_failed" });
    }
  }
  return { synced };
}

/** Raw fixture → the trimmed shape clients receive (~10× smaller). */
function trimFixture(m: Json): Json {
  return {
    matchId: m.matchId,
    matchTimeUTC: m.matchTimeUTC ?? "",
    matchStatus: m.matchStatus ?? "",
    matchType: m.matchType ?? "",
    statsSource: m.statsSource ?? "",
    venueName: m.venue?.venueName ?? "",
    // The group a league is played in (Basketettan: Norra, Södra): the team page's tables.
    phaseName: m.phaseName ?? "",
    poolNumber: m.poolNumber ?? null,
    competitors: (m.competitors ?? []).map((c: Json) => ({
      teamId: c.teamId,
      teamName: c.teamName ?? "",
      scoreString: c.scoreString ?? "",
      isHomeCompetitor: c.isHomeCompetitor ?? 0,
      logoUrl: c.images?.logo?.S1?.url ?? "",
    })),
  };
}

/** Raw action → only the fields the app reads (halves the payload). */
function trimAction(a: Json): Json {
  return {
    actionNumber: a.actionNumber,
    actionType: a.actionType ?? "",
    subType: a.subType ?? "",
    period: a.period ?? 0,
    periodType: a.periodType ?? "",
    clock: a.clock ?? "",
    shotClock: a.shotClock ?? "",
    timeActual: a.timeActual ?? "",
    success: a.success ?? 0,
    personId: a.personId ?? 0,
    shirtNumber: a.shirtNumber ?? "",
    firstName: a.firstName ?? "",
    familyName: a.familyName ?? "",
    teamId: a.teamId ?? 0,
    teamName: a.teamName ?? "",
    qualifiers: a.qualifiers ?? "",
    previousAction: a.previousAction ?? 0,
    x: a.x ?? 0,
    y: a.y ?? 0,
    area: a.area ?? "",
    playersTeam1: a.playersTeam1 ?? "",
    playersTeam2: a.playersTeam2 ?? "",
    score1: a.score1 ?? "",
    score2: a.score2 ?? "",
  };
}

function trimPlayer(p: Json): Json {
  return {
    personId: p.personId,
    firstName: p.firstName ?? "",
    familyName: p.familyName ?? "",
    shirtNumber: p.shirtNumber ?? "",
    teamId: p.teamId ?? 0,
    isPlayer: p.isPlayer ?? 0,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") return err(405, "method_not_allowed");

  // Fail closed: without the key we must refuse rather than proxy nothing.
  if (!GENIUS_API_KEY) {
    console.error("[genius] GENIUS_API_KEY is not configured — refusing all requests");
    return err(500, "server_misconfigured");
  }

  // Cron carries a shared secret, not a user session — pg_cron has no JWT to
  // offer. Handled before the auth check below, which it could never pass.
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  const auditSecret = req.headers.get("x-audit-secret");
  if (auditSecret !== null) {
    if (!AUDIT_SECRET || auditSecret !== AUDIT_SECRET) return err(401, "bad_audit_secret");
    let audit: Json;
    try {
      audit = await runSeasonAudit();
    } catch (e) {
      console.error("[genius] season audit failed:", e instanceof Error ? e.message : String(e));
      return err(502, "upstream_failed");
    }
    // Same weekly run keeps the team catalogue current, so a new season's
    // teams appear before anyone imports from it. Its failure never hides the audit.
    let teams: Json;
    try {
      teams = await syncAllTeams(admin);
    } catch (e) {
      console.error("[genius] team sync failed:", e instanceof Error ? e.message : String(e));
      teams = { error: "team_sync_failed" };
    }
    // Then the current seasons' players and photos, after teams so new
    // league_team_sources rows exist to link to.
    let rosters: Json;
    try {
      rosters = await syncRosters(admin);
    } catch (e) {
      console.error("[genius] roster sync failed:", e instanceof Error ? e.message : String(e));
      rosters = { error: "roster_sync_failed" };
    }
    return ok({ ...audit, teams, rosters });
  }

  const jwt = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";

  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData?.user) return err(401, "not_authenticated");

  let payload: { action?: string; competitionId?: number; matchId?: number; personId?: string | number; staleOk?: boolean };
  try {
    payload = await req.json();
  } catch {
    return err(400, "invalid_json");
  }

  const competitionId = Number(payload.competitionId);
  if (!COMPETITION_FREE_ACTIONS.has(payload.action ?? "") && !COMPETITIONS.has(competitionId)) {
    return err(400, "unknown_competition");
  }

  try {
    // Annual maintenance: list every competition the key can see, to find the
    // new season's ids (a Genius competition IS a league-season). Raw objects
    // on purpose — this is a discovery tool, trimming would hide the fields
    // you're looking for. Admin-gated: it always costs upstream quota.
    if (payload.action === "competitions" || payload.action === "sync_teams" || payload.action === "sync_rosters") {
      const { data: prof } = await admin
        .from("profiles")
        .select("is_platform_admin")
        .eq("id", userData.user.id)
        .maybeSingle();
      if (!prof?.is_platform_admin) return err(403, "not_platform_admin");
      if (payload.action === "sync_teams") return ok(await syncAllTeams(admin));
      if (payload.action === "sync_rosters") {
        if (payload.competitionId != null && !COMPETITIONS.has(competitionId)) return err(400, "unknown_competition");
        return ok(await syncRosters(admin, payload.competitionId != null ? [competitionId] : undefined));
      }
      const competitions = await geniusAll("/competitions");
      return ok({ competitions });
    }

    // The catalogue clients render their picker from. Cheap and static: no
    // upstream call, so it costs no Genius quota and can't fail because the
    // Warehouse is down.
    if (payload.action === "leagues") {
      return ok({ leagues: CATALOG });
    }

    if (payload.action === "fixtures") {
      const { fixtures, fresh } = await loadFixtures(admin, competitionId, { staleOk: payload.staleOk === true });
      if (fresh) background(syncTeams(admin, competitionId, fixtures));
      return ok({ fixtures: fixtures.map(trimFixture) });
    }

    // The Stats view's season context: what a game is compared with. Any
    // signed-in user; the catalogue check above guards the competition.
    if (payload.action === "season") {
      return ok(await loadSeason(admin, competitionId));
    }

    // One player's season averages (mobile My highlights). Any signed-in
    // user; the catalogue check above guards the competition. Only that one
    // player's line goes back, never the whole league's.
    if (payload.action === "player_season") {
      const personId = String(payload.personId ?? "");
      if (!/^[0-9]{1,12}$/.test(personId)) return err(400, "invalid_person");
      const players = await loadPlayerStats(admin, competitionId);
      return ok({ player: players[personId] ?? null });
    }

    // A player's own season (the web's "Your games"): the current season's
    // finished games of every team the player is listed on, each with only
    // that player's box-score line. Any signed-in user; the competitions come
    // from the catalogue, so nothing outside it is ever fetched. Costs no
    // Warehouse quota beyond the fixtures' usual 6 h refresh.
    if (payload.action === "player_games") {
      const personId = String(payload.personId ?? "");
      if (!/^[0-9]{1,12}$/.test(personId)) return err(400, "invalid_person");
      const { data: stints, error: stintError } = await admin
        .from("league_player_teams")
        .select("source_team_id, league_id, season_id, shirt_number")
        .eq("source", "genius")
        .eq("source_person_id", personId);
      if (stintError) throw new Error(`league_player_teams read failed: ${stintError.message}`);

      const seasons: Json[] = [];
      const lines: Record<string, BoxEntry | null> = {};
      for (const league of CATALOG) {
        const current = league.seasons[0];
        const teamIds = (stints ?? [])
          .filter((s) => s.league_id === league.id && s.season_id === current.id)
          .map((s) => String(s.source_team_id));
        if (teamIds.length === 0) continue;
        const { fixtures } = await loadFixtures(admin, current.competitionId);
        const played = fixtures.filter(
          (m) =>
            m.matchStatus === "COMPLETE" &&
            (m.competitors ?? []).some((c: Json) => teamIds.includes(String(c.teamId))),
        );
        const boxes = await loadBoxScores(admin, current.competitionId, played.map((m) => Number(m.matchId)));
        // null = the box score is there and the player isn't in it; no key =
        // the page couldn't be read this time (shown as unknown).
        for (const m of played) {
          const box = boxes.get(Number(m.matchId));
          if (box) lines[String(m.matchId)] = box[personId] ?? null;
        }
        // Where the player stands in the league, from the cached season page
        // (no Warehouse quota). A failed read only drops the ranks.
        let ranks: Json = {};
        let season: Json | null = null;
        try {
          const players = await loadPlayerStats(admin, current.competitionId);
          ranks = leagueRanks(Object.values(players), personId);
          const mine = players[personId];
          if (mine) {
            const l = mine.line;
            season = { gp: l.gp, gs: l.gs, mpg: l.mpg, ppg: l.ppg, rpg: l.rpg, apg: l.apg, spg: l.spg, bpg: l.bpg };
          }
        } catch (e) {
          console.error("[genius] player ranks failed:", e instanceof Error ? e.message : String(e));
        }
        seasons.push({
          leagueId: league.id,
          leagueName: league.name,
          seasonId: current.id,
          competitionId: current.competitionId,
          teamIds,
          fixtures: played.map(trimFixture),
          ranks,
          season,
        });
      }
      return ok({ seasons, lines });
    }

    if (payload.action === "match") {
      const matchId = Number(payload.matchId);
      if (!Number.isFinite(matchId) || matchId <= 0) return err(400, "invalid_match");

      // The fixture row doubles as the existence/authorization check: only
      // matches of allowlisted competitions can ever be fetched.
      const fixtureRaw = await cachedFixture(admin, competitionId, matchId);
      if (!fixtureRaw) return err(404, "match_not_available");

      const fixture = trimFixture(fixtureRaw);
      const { data: cached } = await admin
        .from("genius_match_cache")
        .select("actions, players, pbp_status, fetched_at")
        .eq("genius_match_id", matchId)
        .maybeSingle();

      // Every answer says whether the feed looks whole (feed-check.ts), against
      // the fixture's fresh official score. Costs no quota.
      const answer = (actions: Json[], players: unknown, pbpStatus: string) => {
        const corrected = correctKnownFeedErrors(matchId, actions);
        return ok({
          fixture,
          actions: corrected,
          players,
          pbpStatus,
          feedCheck: checkGeniusFeed(corrected as never, fixture as never),
        });
      };

      // A cached feed is kept for good, except one that fails the check while
      // the game is recent: the scorer's table often finishes or mends the
      // feed after a stats program crash, so fetch it again, at most every
      // FEED_RECHECK_MS. Older games keep what they have.
      if (cached) {
        const actions = cached.actions as Json[];
        const sinceGame = Date.now() - Date.parse(`${String(fixture.matchTimeUTC).replace(" ", "T")}Z`);
        const every = sinceGame < FEED_RECHECK_EARLY_WINDOW_MS ? FEED_RECHECK_MS : FEED_RECHECK_LATE_MS;
        const recheck =
          cached.pbp_status === "ok" &&
          Date.now() - Date.parse(cached.fetched_at) > every &&
          sinceGame < FEED_RECHECK_WINDOW_MS &&
          !checkGeniusFeed(correctKnownFeedErrors(matchId, actions) as never, fixture as never).ok;
        if (!recheck) return answer(actions, cached.players, cached.pbp_status);
        try {
          const fresh = await fetchMatchFeed(admin, matchId, competitionId);
          return answer(fresh.actions, fresh.players, fresh.pbpStatus);
        } catch (e) {
          console.error("[genius] feed recheck failed:", e instanceof Error ? e.message : String(e));
          return answer(actions, cached.players, cached.pbp_status);
        }
      }

      const fresh = await fetchMatchFeed(admin, matchId, competitionId);
      return answer(fresh.actions, fresh.players, fresh.pbpStatus);
    }

    return err(400, "unknown_action");
  } catch (e) {
    console.error("[genius] upstream failed:", e instanceof Error ? e.message : String(e));
    return err(502, "upstream_failed");
  }
});

/** A match's actions and players from the Warehouse (~3 calls), written to genius_match_cache. */
async function fetchMatchFeed(
  admin: SupabaseClient,
  matchId: number,
  competitionId: number,
): Promise<{ actions: Json[]; players: Json[]; pbpStatus: "ok" | "empty" }> {
  const [actions, players] = await Promise.all([
    geniusAll(`/matches/${matchId}/actions`),
    geniusAll(`/matches/${matchId}/players`),
  ]);
  const trimmedActions = actions.map(trimAction);
  const trimmedPlayers = players.map(trimPlayer);
  // 'empty' is a negative cache — a permanently PBP-less match (empty
  // statsSource upstream) must not cost quota on every retry.
  const pbpStatus = trimmedActions.length > 0 ? "ok" : "empty";

  // Concurrent imports of the same match may both reach here; the upsert
  // makes the double-fetch harmless (last write wins, identical data).
  const { error: upsertError } = await admin.from("genius_match_cache").upsert(
    {
      genius_match_id: matchId,
      competition_id: competitionId,
      actions: trimmedActions,
      players: trimmedPlayers,
      pbp_status: pbpStatus,
      fetched_at: new Date().toISOString(),
    },
    { onConflict: "genius_match_id" },
  );
  if (upsertError) console.error("[genius] match cache upsert failed:", upsertError.message);
  return { actions: trimmedActions, players: trimmedPlayers, pbpStatus };
}
