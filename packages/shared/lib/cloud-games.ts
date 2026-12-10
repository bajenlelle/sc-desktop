/**
 * Cloud games (the Basketettan pilot): league games whose video lives in our
 * private R2 bucket, put into coaches' libraries by a server job instead of
 * imported by hand. The job (scripts/cloud-games) copies a BasketTV replay,
 * the `cloud-games` edge function writes one match row per coach (matches are
 * owner-only), and the desktop plays and cuts the video through a short-lived
 * signed URL.
 *
 * A cloud game's `matches.video_url` is `cloud:<key>`, never a signed URL:
 * the desktop writes `videoUrl` back on every save, so only the key may be
 * stored. Released desktops that predate the pilot see a path they can't find.
 *
 * No imports: the edge function (Deno) imports this file directly.
 */

export const CLOUD_VIDEO_PREFIX = "cloud:";

/** True for a stored cloud video (`cloud:<key>`). */
export function isCloudVideo(url: string | null | undefined): url is string {
  return typeof url === "string" && url.startsWith(CLOUD_VIDEO_PREFIX) && url.length > CLOUD_VIDEO_PREFIX.length;
}

/** The bucket key of a stored cloud video, or null for anything else. */
export function cloudVideoKey(url: string | null | undefined): string | null {
  return isCloudVideo(url) ? url.slice(CLOUD_VIDEO_PREFIX.length) : null;
}

export function cloudVideoUrl(key: string): string {
  return `${CLOUD_VIDEO_PREFIX}${key}`;
}

/** Keys the job writes and the function signs: `<project ref>/cloud-games/<channel>/<slug>.mp4`. */
const KEY_RE = /^[a-z0-9]{10,40}\/cloud-games\/[a-z0-9-]{1,60}\/[a-z0-9]{4,20}\.mp4$/;

export function cloudGameKey(projectRef: string, channel: string, slug: string): string {
  return `${projectRef}/cloud-games/${channel}/${slug}.mp4`;
}

export function isCloudGameKey(key: string): boolean {
  return KEY_RE.test(key);
}

// ── configuration (app_config.cloud_games_pilot) ──────────────────────────────

export interface CloudGamesRecipient {
  orgId: string;
  userId: string;
}

export interface CloudGamesConfig {
  enabled: boolean;
  /** BasketTV league channel, e.g. "basketettan-herr". */
  channel: string;
  /** BasketTV group slug the games must carry, e.g. "norra-basketettan-herr". */
  group: string;
  /** Genius competition id of the season (50039 = Basketettan Herr 2026/27). */
  competitionId: number;
  /** The match rows' league, season and stage, as the desktop's import writes them. */
  leagueId: string;
  seasonId: string;
  stageId: string;
  /** YYYY-MM-DD: older games are never fetched. */
  seasonStart: string;
  recipients: CloudGamesRecipient[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The config as stored, checked field by field; throws with the first bad field. */
export function parseCloudGamesConfig(raw: unknown): CloudGamesConfig {
  const o = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown> | null;
  if (!o || typeof o !== "object") throw new Error("cloud_games_pilot: not an object");
  const str = (k: string) => {
    const v = o[k];
    if (typeof v !== "string" || !v.trim()) throw new Error(`cloud_games_pilot: ${k} missing`);
    return v.trim();
  };
  const competitionId = Number(o.competitionId);
  if (!Number.isInteger(competitionId) || competitionId <= 0) throw new Error("cloud_games_pilot: competitionId missing");
  const seasonStart = str("seasonStart");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(seasonStart)) throw new Error("cloud_games_pilot: seasonStart must be YYYY-MM-DD");
  if (!Array.isArray(o.recipients)) throw new Error("cloud_games_pilot: recipients missing");
  const seen = new Set<string>();
  const recipients = o.recipients.map((r: unknown, i: number) => {
    const x = r as Record<string, unknown>;
    if (typeof x?.orgId !== "string" || !UUID_RE.test(x.orgId)) throw new Error(`cloud_games_pilot: recipients[${i}].orgId`);
    if (typeof x?.userId !== "string" || !UUID_RE.test(x.userId)) throw new Error(`cloud_games_pilot: recipients[${i}].userId`);
    const k = `${x.orgId}/${x.userId}`;
    if (seen.has(k)) throw new Error(`cloud_games_pilot: recipients[${i}] repeated`);
    seen.add(k);
    return { orgId: x.orgId.toLowerCase(), userId: x.userId.toLowerCase() };
  });
  return {
    enabled: o.enabled === true,
    channel: str("channel"),
    group: str("group"),
    competitionId,
    leagueId: str("leagueId"),
    seasonId: str("seasonId"),
    stageId: str("stageId"),
    seasonStart,
    recipients,
  };
}

// ── which BasketTV games to fetch ─────────────────────────────────────────────

/** The fields of a BasketTV `past_games` item the job reads. */
export interface CloudBaskettvGame {
  slug: string;
  start_at: number;
  end_at: number | null;
  is_replay: boolean;
  home_team: { name: string } | null;
  away_team: { name: string } | null;
  groups?: Array<{ slug: string }> | null;
}

/** What the job knows of a game from earlier runs. */
export interface CloudGameRun {
  status: "ready" | "waiting" | "failed";
  attempts: number;
}

/** A failed game is tried this many times in all; a waiting one (Genius not final yet) for a day. */
export const CLOUD_MAX_ATTEMPTS = 3;
export const CLOUD_WAIT_S = 24 * 3600;

/**
 * Games to fetch this run: replays of the group from the season, over, not
 * done, failures with tries left; newest first, at most `max`. With `only`,
 * exactly those slugs (redone even when ready), in that order.
 */
export function selectCloudGames(
  games: CloudBaskettvGame[],
  opts: { group: string; seasonStartTs: number; nowTs: number; runs: Map<string, CloudGameRun>; max: number; only?: string[] },
): CloudBaskettvGame[] {
  const bySlug = new Map<string, CloudBaskettvGame>();
  for (const g of games) if (!bySlug.has(g.slug)) bySlug.set(g.slug, g);
  if (opts.only?.length) {
    return opts.only.map((s) => bySlug.get(s)).filter((g): g is CloudBaskettvGame => !!g).slice(0, opts.max);
  }
  const due = (g: CloudBaskettvGame) => {
    if (!g.is_replay || g.start_at < opts.seasonStartTs) return false;
    if (g.end_at != null && g.end_at > opts.nowTs) return false;
    if (!(g.groups ?? []).some((x) => x.slug === opts.group)) return false;
    const run = opts.runs.get(g.slug);
    if (!run) return true;
    if (run.status === "ready") return false;
    if (run.status === "waiting") return opts.nowTs - g.start_at < CLOUD_WAIT_S + 6 * 3600;
    return run.attempts < CLOUD_MAX_ATTEMPTS;
  };
  return [...bySlug.values()]
    .filter(due)
    .sort((a, b) => b.start_at - a.start_at)
    .slice(0, opts.max);
}

// ── BasketTV game → Genius fixture ────────────────────────────────────────────

/** The fields of a Genius fixture the match needs (structurally GeniusFixture). */
export interface CloudFixture {
  matchId: number;
  /** Bare UTC, "YYYY-MM-DD HH:MM:SS". */
  matchTimeUTC: string;
  competitors: Array<{ teamName: string; isHomeCompetitor: number }>;
}

/** A team name reduced to what both feeds agree on: lower case, no accents, no club-form words. */
export function normalizeTeamName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !["kfum", "ik", "bbk", "bk", "basket", "basketball", "club", "bskt", "if", "ungdomsklubb"].includes(w))
    // "Blackebergs" and "Blackeberg" are the same club.
    .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w))
    .join(" ");
}

/** Two names for the same team, after normalizeTeamName ("KFUM Blackebergs IK" and "Blackeberg Basket"). */
export function sameTeam(a: string, b: string): boolean {
  const x = normalizeTeamName(a);
  const y = normalizeTeamName(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `);
}

/** The game's start may differ between the feeds (BasketTV's is the broadcast's). */
export const FIXTURE_WINDOW_S = 3 * 3600;

function fixtureTs(f: CloudFixture): number {
  return Date.parse(`${f.matchTimeUTC.replace(" ", "T")}Z`) / 1000;
}

/**
 * The Genius fixture of a BasketTV game: both teams the same (home and away
 * may be swapped), the closest start within three hours. Null when none, or
 * when two fit equally (never guess).
 */
export function matchBaskettvToGenius<F extends CloudFixture>(game: CloudBaskettvGame, fixtures: F[]): F | null {
  const home = game.home_team?.name ?? "";
  const away = game.away_team?.name ?? "";
  const fits = fixtures
    .filter((f) => {
      const names = f.competitors.map((c) => c.teamName);
      if (names.length !== 2) return false;
      const straight = sameTeam(home, names[0]) && sameTeam(away, names[1]);
      const swapped = sameTeam(home, names[1]) && sameTeam(away, names[0]);
      return (straight || swapped) && Math.abs(fixtureTs(f) - game.start_at) <= FIXTURE_WINDOW_S;
    })
    .map((f) => ({ f, d: Math.abs(fixtureTs(f) - game.start_at) }))
    .sort((a, b) => a.d - b.d);
  if (fits.length === 0) return null;
  if (fits.length > 1 && fits[1].d === fits[0].d) return null;
  return fits[0].f;
}

// ── ids and trimming ──────────────────────────────────────────────────────────

/** Namespace of the pilot's match ids (a fixed random UUID). */
const CLOUD_MATCH_NAMESPACE = "6f1c7a52-3d0e-4b8e-9a51-2c4d8e0b7f13";

function uuidBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, "");
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * A coach's match id for a Genius game: a UUID v5 of (user, game), so every
 * run of the job upserts the same row and two coaches never share one.
 */
export async function cloudMatchId(userId: string, geniusMatchId: number | string): Promise<string> {
  const name = new TextEncoder().encode(`${userId.toLowerCase()}:${geniusMatchId}`);
  const ns = uuidBytes(CLOUD_MATCH_NAMESPACE);
  const buf = new Uint8Array(ns.length + name.length);
  buf.set(ns);
  buf.set(name, ns.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", buf)).slice(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const h = [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** How much of the pre-game a copy keeps before the tip-off. */
export const PREGAME_LEAD_S = 180;

/**
 * Where the copy starts and where the tip-off lands in it. A stream copy can
 * only start on a keyframe, so the cut is the last keyframe at or before
 * `tipoff - lead`; without a tip-off nothing is cut and no sync is set.
 */
export function planTrim(tipoffS: number | null, keyframesS: number[], leadS = PREGAME_LEAD_S): { trimStartS: number; syncVideoTime: number | null } {
  if (tipoffS == null || !Number.isFinite(tipoffS) || tipoffS < 0) return { trimStartS: 0, syncVideoTime: null };
  const target = tipoffS - leadS;
  let cut = 0;
  for (const k of keyframesS) if (k <= target && k > cut) cut = k;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return { trimStartS: round(cut), syncVideoTime: round(tipoffS - cut) };
}

/** A copy already in the cloud, as `list_ready_cloud_copies` gives it to a share run. */
export interface CloudReadyCopy {
  baskettv_slug: string;
  r2_key: string | null;
  genius_match_id: number | string | null;
  game_start_at: string | null;
  duration_s: number | null;
  tipoff_video_s: number | null;
  cuts: number[] | null;
}

/** One copy a share run writes for a coach: the copy's own sync (null = goes in to be synced by hand). */
export interface CloudShare {
  slug: string;
  key: string;
  geniusMatchId: number;
  syncSeconds: number | null;
  durationS: number | null;
  cuts: number[] | null;
}

/**
 * What a share run (scripts/cloud-games --share) writes for a newly added coach: every ready copy, or the named
 * ones, oldest first, with the sync the job gave it. Nothing is downloaded or uploaded, so the shared copy and the
 * other coaches' games stay exactly as they are. `missing` = named games with no ready copy.
 */
export function planCloudShare(copies: CloudReadyCopy[], only?: string[]): { shares: CloudShare[]; missing: string[] } {
  const shares: CloudShare[] = [];
  const byStart = [...copies].sort((a, b) => (a.game_start_at ?? "").localeCompare(b.game_start_at ?? ""));
  for (const c of byStart) {
    const geniusMatchId = Number(c.genius_match_id);
    if (!c.r2_key || !Number.isInteger(geniusMatchId) || geniusMatchId <= 0) continue;
    if (only?.length && !only.includes(c.baskettv_slug)) continue;
    const tip = c.tipoff_video_s;
    shares.push({
      slug: c.baskettv_slug,
      key: c.r2_key,
      geniusMatchId,
      syncSeconds: tip != null && Number.isFinite(tip) && tip >= 0 ? tip : null,
      durationS: c.duration_s != null && c.duration_s > 0 ? c.duration_s : null,
      cuts: c.cuts ?? null,
    });
  }
  const found = new Set(shares.map((s) => s.slug));
  return { shares, missing: (only ?? []).filter((s) => !found.has(s)) };
}
