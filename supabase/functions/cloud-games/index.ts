// Scoutable — cloud games (the Basketettan pilot). Two actions:
//
//   ingest   (the batch bot, from scripts/cloud-games, with x-cloud-games-secret)
//            { baskettvSlug, key, geniusMatchId, match, events, librarySummary?, finalScore?, gameMarks?, onlyUserId? }
//            → one `matches` row per coach in app_config.cloud_games_pilot's
//              recipients, with its plays, video_url = `cloud:<key>`. Matches
//              are owner-only (RLS), so every coach gets a row of their own;
//              the id is cloudMatchId(user, game), so a rerun updates in place.
//              A game without a sync goes in unsynced, for the coach to
//              sync in Details; a coach's own sync, once set, is kept. A new row also gets the job's
//              library_summary (packages/shared/lib/library-summary.ts: what
//              the Games page shows before the game is opened), and so does a
//              row whose sync is still the job's own; a coach's own sync gets
//              its readings from their desktop. Every row gets final_score, and
//              the league's game_marks (packages/shared/lib/game-marks.ts), so
//              a game the job couldn't sync still knows when Q1 started on the
//              clock, which a tip-off set in Details is measured from.
//   read_url (the bot, with the secret) { key } → { url }: a presigned GET of
//            one copy, so the job can search a copy it made before it kept
//            cuts (docs/cloud-games.md).
//   upload_start / upload_parts / upload_complete / upload_abort (the bot, with the secret):
//            a multipart upload of a copy into the private bucket through
//            presigned part URLs, so the job never holds bucket credentials.
//   play_url (any signed-in user) { keys: string[] }
//            → { urls: { [key]: { url, expiresAt } } }, a presigned GET of the
//              private bucket for each key the caller has a match row for.
//
// The match columns come from the job, built with packages/shared's
// importedMatch + matchRowData/eventRowData exactly as a desktop import
// builds them; this function only fills in owner, org, id and video.
//
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (platform), CLOUD_GAMES_SECRET,
// R2_VIDEOS_ENDPOINT, R2_VIDEOS_BUCKET, and R2_VIDEOS_ACCESS_KEY_ID /
// R2_VIDEOS_SECRET_ACCESS_KEY (falling back to presign-upload's R2_ACCESS_KEY_ID /
// R2_SECRET_ACCESS_KEY when the token covers both buckets).

import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";
import {
  cloudMatchId,
  cloudVideoKey,
  cloudVideoUrl,
  isCloudGameKey,
  parseCloudGamesConfig,
} from "../../../packages/shared/lib/cloud-games.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const CLOUD_GAMES_SECRET = Deno.env.get("CLOUD_GAMES_SECRET") ?? "";
const R2_ENDPOINT = (Deno.env.get("R2_VIDEOS_ENDPOINT") ?? "").replace(/\/$/, "");
const R2_BUCKET = Deno.env.get("R2_VIDEOS_BUCKET") ?? "";
const R2_ACCESS_KEY_ID = Deno.env.get("R2_VIDEOS_ACCESS_KEY_ID") || Deno.env.get("R2_ACCESS_KEY_ID") || "";
const R2_SECRET_ACCESS_KEY = Deno.env.get("R2_VIDEOS_SECRET_ACCESS_KEY") || Deno.env.get("R2_SECRET_ACCESS_KEY") || "";
/** This project's key prefix: staging and prod share the bucket. */
const PROJECT_REF = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(SUPABASE_URL)?.[1] ?? "";

/** A signed GET lasts this long; the desktop re-signs an hour before. */
const PLAY_URL_SECONDS = 12 * 3600;
const MAX_KEYS = 50;
const MAX_EVENTS = 3000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, authorization, x-client-info, apikey, x-cloud-games-secret",
};

function err(status: number, token: string, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ error: token, ...extra }), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

const r2 = new AwsClient({ accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, service: "s3", region: "auto" });

function objectUrl(key: string): URL {
  return new URL(`${R2_ENDPOINT}/${R2_BUCKET}/${key}`);
}

/** Only this project's cloud-game copies are ever signed or looked at. */
function ownKey(key: unknown): key is string {
  return typeof key === "string" && isCloudGameKey(key) && !!PROJECT_REF && key.startsWith(`${PROJECT_REF}/`);
}

async function presignGet(key: string): Promise<string> {
  const url = objectUrl(key);
  url.searchParams.set("X-Amz-Expires", String(PLAY_URL_SECONDS));
  const signed = await r2.sign(new Request(url, { method: "GET" }), { aws: { signQuery: true } });
  return signed.url;
}

/** One part URL lasts this long; the job asks for them a batch at a time. */
const PART_URL_SECONDS = 3600;
const MAX_PARTS = 10000;

function s3Code(text: string): string | null {
  return /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? null;
}

async function s3(method: string, url: URL, init: { headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; text: string; code: string | null }> {
  const res = await r2.fetch(url.toString(), { method, headers: init.headers, body: init.body });
  const text = method === "HEAD" ? "" : await res.text();
  // S3 can answer 200 with an <Error> body on a CompleteMultipartUpload that failed late.
  const code = res.ok && !/<Error>/.test(text) ? null : s3Code(text) ?? `http_${res.status}`;
  return { status: res.status, text, code };
}

function withParams(key: string, params: Record<string, string>): URL {
  const url = objectUrl(key);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return url;
}

async function upload(body: Record<string, unknown>): Promise<Response> {
  const key = body.key;
  if (!ownKey(key)) return err(400, "invalid_key");
  const uploadId = typeof body.uploadId === "string" && /^[A-Za-z0-9._~+/=-]{1,512}$/.test(body.uploadId) ? body.uploadId : null;
  switch (body.action) {
    case "upload_start": {
      const r = await s3("POST", withParams(key, { uploads: "" }), { headers: { "Content-Type": "video/mp4" } });
      const id = /<UploadId>([^<]+)<\/UploadId>/.exec(r.text)?.[1]?.trim();
      if (r.code || !id) {
        console.error("[cloud-games] create multipart failed:", r.status, r.code);
        return err(502, "storage_failed");
      }
      return ok({ uploadId: id });
    }
    case "upload_parts": {
      const numbers = Array.isArray(body.partNumbers) ? body.partNumbers : [];
      if (!uploadId || numbers.length === 0 || numbers.length > 100 || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > MAX_PARTS)) {
        return err(400, "invalid_parts");
      }
      const urls = await Promise.all(
        (numbers as number[]).map(async (partNumber) => {
          const url = withParams(key, { partNumber: String(partNumber), uploadId });
          url.searchParams.set("X-Amz-Expires", String(PART_URL_SECONDS));
          const signed = await r2.sign(new Request(url, { method: "PUT" }), { aws: { signQuery: true } });
          return { partNumber, url: signed.url };
        }),
      );
      return ok({ urls });
    }
    case "upload_complete": {
      const parts = Array.isArray(body.parts) ? (body.parts as Array<Record<string, unknown>>) : [];
      const bytes = Number(body.bytes);
      if (!uploadId || parts.length === 0 || parts.length > MAX_PARTS || !Number.isFinite(bytes) || bytes <= 0) return err(400, "invalid_parts");
      if (parts.some((p) => !Number.isInteger(p.partNumber) || typeof p.etag !== "string" || !/^"?[A-Za-z0-9-]{1,80}"?$/.test(p.etag))) return err(400, "invalid_parts");
      const xml = `<CompleteMultipartUpload>${[...parts]
        .sort((a, b) => (a.partNumber as number) - (b.partNumber as number))
        .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`)
        .join("")}</CompleteMultipartUpload>`;
      const r = await s3("POST", withParams(key, { uploadId }), { headers: { "Content-Type": "application/xml" }, body: xml });
      if (r.code && r.code !== "NoSuchUpload") {
        console.error("[cloud-games] complete multipart failed:", r.status, r.code);
        return err(502, "storage_failed", { code: r.code });
      }
      const stored = await objectSize(key);
      if (stored !== bytes) return err(409, "size_mismatch", { stored });
      return ok({ bytes: stored });
    }
    case "upload_abort": {
      if (!uploadId) return err(400, "invalid_parts");
      await s3("DELETE", withParams(key, { uploadId }));
      return ok({ aborted: true });
    }
  }
  return err(400, "unknown_action");
}

async function objectSize(key: string): Promise<number | null> {
  const res = await r2.fetch(objectUrl(key).toString(), { method: "HEAD" });
  if (!res.ok) return null;
  const n = Number(res.headers.get("content-length"));
  return Number.isFinite(n) ? n : null;
}

// ── ingest ────────────────────────────────────────────────────────────────────

/** The match columns the job may set; everything else is this function's. */
const MATCH_FIELDS = ["title", "game_date", "home_team", "away_team", "home_roster", "away_roster", "sync_point", "league_id", "season_id", "stage_id", "source_game_id"] as const;
const EVENT_FIELDS = [
  "event_id", "type", "sub_type", "period", "game_clock_time", "real_world_time", "is_successful", "player", "event_team", "qualifiers",
  "x", "y", "area", "shot_clock", "previous_action", "on_court_home", "on_court_away", "score_home", "score_away",
] as const;

function pick<K extends string>(o: Record<string, unknown>, fields: readonly K[]): Partial<Record<K, unknown>> {
  const out: Partial<Record<K, unknown>> = {};
  for (const f of fields) if (f in o) out[f] = o[f];
  return out;
}

async function isBot(admin: SupabaseClient, email: string | undefined): Promise<boolean> {
  const { data } = await admin.from("app_config").select("value").eq("key", "tipoff_bot_email").maybeSingle();
  const bot = (data?.value ?? "").trim().toLowerCase();
  return !!bot && (email ?? "").toLowerCase() === bot;
}

/** Order-independent JSON: a stored jsonb comes back with its keys in Postgres's order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

async function ingest(admin: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const key = body.key;
  const geniusMatchId = Number(body.geniusMatchId);
  const match = body.match as Record<string, unknown> | undefined;
  const events = body.events as Array<Record<string, unknown>> | undefined;
  const onlyUserId = typeof body.onlyUserId === "string" && body.onlyUserId ? body.onlyUserId.toLowerCase() : null;
  // Shape only; the desktop reads it with parseLibrarySummary and ignores anything else.
  const summary = body.librarySummary as Record<string, unknown> | undefined;
  const librarySummary = summary && typeof summary === "object" && summary.v === 1 && JSON.stringify(summary).length < 2000 ? summary : null;
  const score = body.finalScore as Record<string, unknown> | undefined;
  const finalScore =
    score && Number.isInteger(score.home) && Number.isInteger(score.away) ? { home: score.home as number, away: score.away as number } : null;
  // Shape only, as for the summary: the desktop reads them with resolveGameMarks and the league's facts are the same
  // for every coach, so they go on every copy, synced or not.
  const marks = body.gameMarks as Record<string, unknown> | null | undefined;
  const gameMarks =
    marks &&
    typeof marks === "object" &&
    marks.v === 1 &&
    marks.source === "genius" &&
    marks.periods !== null &&
    typeof marks.periods === "object" &&
    Array.isArray(marks.timeouts) &&
    JSON.stringify(marks).length < 32_000
      ? marks
      : null;
  if (!ownKey(key)) return err(400, "invalid_key");
  if (!Number.isInteger(geniusMatchId) || geniusMatchId <= 0) return err(400, "invalid_game");
  if (!match || typeof match !== "object" || typeof match.title !== "string") return err(400, "invalid_match");
  if (String(match.source_game_id ?? "") !== String(geniusMatchId)) return err(400, "invalid_match");
  if (!Array.isArray(events) || events.length === 0 || events.length > MAX_EVENTS) return err(400, "invalid_events");
  if (events.some((e) => !e || typeof e !== "object" || !Number.isInteger(e.event_id) || typeof e.type !== "string")) return err(400, "invalid_events");
  if (onlyUserId && !UUID_RE.test(onlyUserId)) return err(400, "invalid_user");
  // A game the job couldn't sync goes in without one (the coach syncs it in Details); a sync it sends must be whole.
  const sync = match.sync_point as Record<string, unknown> | null | undefined;
  if (sync != null && (typeof sync.syncVideoTime !== "number" || typeof sync.syncRealWorldTime !== "string" || !sync.syncRealWorldTime)) {
    return err(400, "invalid_sync");
  }

  const { data: cfgRow } = await admin.from("app_config").select("value").eq("key", "cloud_games_pilot").maybeSingle();
  let config;
  try {
    config = parseCloudGamesConfig(cfgRow?.value ?? null);
  } catch (e) {
    return err(409, "config_invalid", { detail: e instanceof Error ? e.message : String(e) });
  }
  if (!config.enabled) return err(409, "disabled");

  // The copy must be there before anyone gets a row pointing at it.
  if ((await objectSize(key)) == null) return err(409, "video_missing");

  const recipients = config.recipients.filter((r) => !onlyUserId || r.userId === onlyUserId);
  const results: Array<Record<string, unknown>> = [];
  for (const r of recipients) {
    // Only a coach or admin of the space may own a game there (enforce_import_space, which the service role skips).
    const { data: member } = await admin.from("org_memberships").select("role").eq("org_id", r.orgId).eq("user_id", r.userId).maybeSingle();
    if (!member || !["admin", "coach"].includes(member.role)) {
      results.push({ userId: r.userId, orgId: r.orgId, skipped: "not_a_coach" });
      continue;
    }
    const id = await cloudMatchId(r.userId, geniusMatchId);
    const { data: existing, error: readError } = await admin.from("matches").select("id, sync_point").eq("id", id).maybeSingle();
    if (readError) {
      results.push({ userId: r.userId, orgId: r.orgId, matchId: id, error: "read_failed" });
      continue;
    }
    const row: Record<string, unknown> = {
      ...pick(match, MATCH_FIELDS),
      id,
      user_id: r.userId,
      org_id: r.orgId,
      video_url: cloudVideoUrl(key),
      source_game_id: String(geniusMatchId),
    };
    // A coach who has synced the game keeps their sync.
    const keptSync = !!existing?.sync_point;
    // The job's readings hold for a row whose sync is the job's own: a new one, or one nobody has changed.
    const jobsSync = !existing?.sync_point || canonical(existing.sync_point) === canonical(match.sync_point);
    if (keptSync || row.sync_point == null) delete row.sync_point;
    if (jobsSync && librarySummary) row.library_summary = librarySummary;
    if (finalScore) row.final_score = finalScore;
    if (gameMarks) row.game_marks = gameMarks;
    const { error: matchError } = await admin.from("matches").upsert(row, { onConflict: "id" });
    if (matchError) {
      console.error("[cloud-games] match upsert failed:", matchError.message);
      results.push({ userId: r.userId, orgId: r.orgId, matchId: id, error: /license_locked/.test(matchError.message) ? "license_locked" : "match_failed" });
      continue;
    }
    const rows = events.map((e) => ({ ...pick(e, EVENT_FIELDS), match_id: id }));
    const { error: eventsError } = await admin.from("play_by_play_events").upsert(rows, { onConflict: "match_id,event_id" });
    if (eventsError) {
      console.error("[cloud-games] events upsert failed:", eventsError.message);
      results.push({ userId: r.userId, orgId: r.orgId, matchId: id, error: "events_failed" });
      continue;
    }
    results.push({ userId: r.userId, orgId: r.orgId, matchId: id, created: !existing, keptSync, events: rows.length });
  }
  return ok({ rows: results });
}

// ── play_url ──────────────────────────────────────────────────────────────────

async function playUrls(admin: SupabaseClient, userId: string, body: Record<string, unknown>): Promise<Response> {
  const keys = body.keys;
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX_KEYS) return err(400, "invalid_keys");
  const wanted = [...new Set(keys.filter(ownKey))];
  if (wanted.length === 0) return ok({ urls: {} });
  // The caller's own rows only: what RLS would show them.
  const { data, error } = await admin
    .from("matches")
    .select("video_url")
    .eq("user_id", userId)
    .in("video_url", wanted.map(cloudVideoUrl));
  if (error) {
    console.error("[cloud-games] lookup failed:", error.message);
    return err(500, "lookup_failed");
  }
  const allowed = new Set((data ?? []).map((r) => cloudVideoKey(r.video_url as string)).filter((k): k is string => !!k));
  const expiresAt = new Date(Date.now() + PLAY_URL_SECONDS * 1000).toISOString();
  const urls: Record<string, { url: string; expiresAt: string }> = {};
  for (const key of wanted) if (allowed.has(key)) urls[key] = { url: await presignGet(key), expiresAt };
  return ok({ urls });
}

// ── routing ───────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return err(405, "method_not_allowed");
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !R2_ENDPOINT || !R2_BUCKET || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !PROJECT_REF) {
    return err(503, "not_configured");
  }
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

  const jwt = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData?.user) return err(401, "not_authenticated");

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return err(400, "invalid_json");
  }

  try {
    if (body.action === "play_url") return await playUrls(admin, userData.user.id, body);
    if (body.action === "ingest" || body.action === "read_url" || (typeof body.action === "string" && body.action.startsWith("upload_"))) {
      const secret = req.headers.get("x-cloud-games-secret") ?? "";
      if (!CLOUD_GAMES_SECRET || !safeEqual(secret, CLOUD_GAMES_SECRET)) return err(403, "forbidden");
      if (!(await isBot(admin, userData.user.email))) return err(403, "forbidden");
      if (body.action === "read_url") {
        if (!ownKey(body.key)) return err(400, "invalid_key");
        if ((await objectSize(body.key)) == null) return err(404, "video_missing");
        return ok({ url: await presignGet(body.key) });
      }
      return body.action === "ingest" ? await ingest(admin, body) : await upload(body);
    }
    return err(400, "unknown_action");
  } catch (e) {
    console.error("[cloud-games] failed:", e instanceof Error ? e.message : String(e));
    return err(500, "internal_error");
  }
});
