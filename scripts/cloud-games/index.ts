/**
 * Cloud games job (the Basketettan pilot): copy a league group's BasketTV
 * replays to the private R2 bucket and put each game into the chosen coaches'
 * libraries, synced, as if they had imported it with the video on disk.
 *
 *   npm run cloud-games -- [--max 4] [--games slug,slug] [--only-user <uuid>] [--tipoff <s>] [--dry-run]
 *   npm run cloud-games -- --share --only-user <uuid> [--games slug,slug]   (a coach added later)
 *
 * Flags fall back to the env vars MAX_GAMES, GAMES, ONLY_USER, TIPOFF, DRY_RUN, SHARE.
 * `--tipoff` is the tip-off in the replay, in seconds, for the one game named
 * in `--games` when the detection can't read that broadcast. Required
 * env: SUPABASE_URL, SUPABASE_ANON_KEY, TIPOFF_BOT_EMAIL, TIPOFF_BOT_PASSWORD,
 * BASKETTV_USERNAME, BASKETTV_PASSWORD, CLOUD_GAMES_SECRET. The copy goes up
 * through part URLs the `cloud-games` function signs, so no bucket keys here.
 * Optional: WORK_DIR (scratch for the replay and the copy, ~12 GB), FFMPEG, FFPROBE.
 *
 * Per game: the Genius fixture (finished, with plays) → the replay downloaded
 * → the tip-off found by the deployed `tipoff-detect` (as the nightly job does,
 * also saved as a shared sync hint) → a stream copy from three minutes before
 * the tip-off, index first (faststart) → uploaded → the `cloud-games` function
 * writes one match per coach. The config (league, group, coaches) is
 * app_config 'cloud_games_pilot'. Nothing here prints a token or a URL: this
 * log is public.
 */
import { execFile } from "node:child_process";
import { mkdirSync, rmSync, statSync, appendFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { gameUrl } from "@scoutable/shared/lib/baskettv";
import {
  cloudGameKey,
  matchBaskettvToGenius,
  parseCloudGamesConfig,
  planCloudShare,
  planTrim,
  selectCloudGames,
  cloudVideoUrl,
  type CloudReadyCopy,
  type CloudBaskettvGame,
  type CloudGameRun,
  type CloudGamesConfig,
} from "@scoutable/shared/lib/cloud-games";
import { fixtureToScheduleGame, playableFixtures, type GeniusFixture } from "@scoutable/shared/lib/genius";
import { getGeniusFixtures } from "@scoutable/shared/lib/genius-client";
import { importedMatch, loadGeniusGame } from "@scoutable/shared/lib/genius-import";
import { eventRowData, matchRowData } from "@scoutable/shared/lib/matches-db";
import { runTipoffDetection, type DetectDeps, type Frame, type OverlayBox } from "@scoutable/shared/lib/tipoff-detect";
import { locateOverlay, readFrames } from "@scoutable/shared/lib/tipoff-detect-client";
import {
  FINGERPRINT_VERSION,
  dhashFromGray9x8,
  fingerprintKey,
  fingerprintOffsetsFor,
  type VideoFingerprint,
} from "@scoutable/shared/lib/video-fingerprint";
import { saveVideoSyncHint } from "@scoutable/shared/lib/video-sync-hints-db";
import { CUT_THRESHOLD, saveVideoCutScan } from "@scoutable/shared/lib/video-cut-scans-db";
import { checkedCuts, scanCuts } from "./cuts.ts";
import { finalScore, librarySummary } from "@scoutable/shared/lib/library-summary";
import { BaskettvError, downloadUrl, login, watch } from "../nightly-tipoff/baskettv-client.ts";
import { grabGray9x8, grabJpeg, grabRange, jpegSize, probe, type Probe } from "../nightly-tipoff/ffmpeg.ts";

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG ?? "ffmpeg";
const FFPROBE = process.env.FFPROBE ?? "ffprobe";
const API = "https://solidsport.com/api/play_v1/";

// ── configuration ─────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && !argv[i + 1]?.startsWith("--") ? argv[i + 1] : undefined;
};
const has = (name: string) => argv.includes(`--${name}`);
const env = (name: string) => process.env[name]?.trim() || undefined;
const list = (s: string | undefined) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

const maxGames = Number(flag("max") ?? env("MAX_GAMES") ?? 4);
const only = list(flag("games") ?? env("GAMES"));
const onlyUser = flag("only-user") ?? env("ONLY_USER");
const dryRun = has("dry-run") || env("DRY_RUN") === "true";
const tipoffOverride = flag("tipoff") ?? env("TIPOFF");
/** Search the named games' copies again and record their cuts (after a change to how cuts are judged), nothing else. */
const recheckCuts = has("recheck-cuts") || env("RECHECK_CUTS") === "true";
/** Write the copies already in the cloud for one newly added coach (--only-user), nothing downloaded or uploaded. */
const share = has("share") || env("SHARE") === "true";
const workDir = env("WORK_DIR") ?? join(process.cwd(), ".cloud-games-work");

function required(name: string): string {
  const v = env(name);
  if (!v) {
    console.error(`missing env ${name}`);
    process.exit(1);
  }
  return v;
}

/** Hide a value from the Actions log even if something downstream prints it. */
function mask(value: string) {
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${value}`);
}

/** Error text safe for a public log: no URLs, bounded length. */
const safeError = (e: unknown) =>
  String((e as Error)?.message ?? e)
    .replace(/https?:\/\/\S+/g, "<url>")
    .slice(0, 300);

// ── BasketTV listing (with groups, which the nightly client drops) ────────────
async function pastGames(channel: string, olderThanTs: number, maxPages = 10): Promise<CloudBaskettvGame[]> {
  const out: CloudBaskettvGame[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const url = new URL("timeline_objects/collections/past_games", API);
    for (const [k, v] of Object.entries({ company: channel, per_page: 100, page, include_games_without_livestreams: true })) url.searchParams.set(k, String(v));
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new BaskettvError("timeline_objects/collections/past_games", res.status);
    const batch = (await res.json()) as CloudBaskettvGame[];
    if (!Array.isArray(batch) || batch.length === 0) break;
    out.push(...batch);
    if (Math.min(...batch.map((g) => g.start_at ?? 0)) < olderThanTs) break;
  }
  return out;
}

// ── download, detect, copy, upload ────────────────────────────────────────────

/** The replay is fetched in byte ranges, several at once: one stream from the CDN runs at a few MB/s. */
const RANGE_BYTES = 32 * 1024 * 1024;
const RANGE_CONCURRENCY = 8;

/** The replay to disk in parallel ranges, each written at its offset and retried on its own. */
async function download(url: string, path: string, log: (s: string) => void): Promise<number> {
  const head = await fetch(url, { headers: { Range: "bytes=0-0" } });
  await head.arrayBuffer().catch(() => undefined);
  const total = Number(/\/(\d+)$/.exec(head.headers.get("content-range") ?? "")?.[1] ?? 0);
  if (head.status !== 206 || !total) throw new Error(`download: no byte ranges (status ${head.status})`);
  const fd = await open(path, "w");
  try {
    await fd.truncate(total);
    const ranges = Array.from({ length: Math.ceil(total / RANGE_BYTES) }, (_, i) => i * RANGE_BYTES);
    let done = 0;
    let nextReport = 0.25;
    const t0 = Date.now();
    await parallel(
      ranges,
      async (start) => {
        const end = Math.min(total, start + RANGE_BYTES) - 1;
        for (let attempt = 1; ; attempt++) {
          try {
            const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
            if (res.status !== 206) throw new Error(`range status ${res.status}`);
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length !== end - start + 1) throw new Error(`short range (${buf.length})`);
            await fd.write(buf, 0, buf.length, start);
            done += buf.length;
            if (done / total >= nextReport) {
              log(`downloaded ${Math.round((done / total) * 100)}% at ${(done / 1e6 / ((Date.now() - t0) / 1000)).toFixed(1)} MB/s`);
              nextReport += 0.25;
            }
            return;
          } catch (e) {
            if (attempt >= 5) throw new Error(`download failed at byte ${start} (${safeError(e)})`);
            await new Promise((r) => setTimeout(r, 1500 * attempt));
          }
        }
      },
      RANGE_CONCURRENCY,
    );
  } finally {
    await fd.close();
  }
  return total;
}

const WHOLE_WIDTH = 640;
const outputWidth = (srcWidth: number, crop?: OverlayBox | null) => (!crop ? WHOLE_WIDTH : srcWidth >= 1280 ? WHOLE_WIDTH : Math.min(1920, Math.round(srcWidth * crop.w * 2)));

async function parallel<T, R>(items: T[], fn: (item: T) => Promise<R>, concurrency = 4): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function fingerprint(source: string, p: Probe): Promise<VideoFingerprint> {
  const offsetsS = fingerprintOffsetsFor(p.durationS);
  const hashes = await parallel(offsetsS, async (t) => dhashFromGray9x8(await grabGray9x8(source, t)));
  return { version: FINGERPRINT_VERSION, durationMs: p.durationMs, offsetsS, hashes, key: await fingerprintKey(p.durationMs, hashes) };
}

function detectDeps(supabase: SupabaseClient, source: string, p: Probe, log: (s: string) => void): DetectDeps {
  const toFrame = (t: number, jpeg: Buffer): Frame => ({ t, jpegBase64: jpeg.toString("base64"), ...jpegSize(jpeg) });
  return {
    grab: (times, o) => parallel(times, async (t) => toFrame(t, await grabJpeg(source, t, { width: outputWidth(p.width, o.crop), crop: o.crop }))),
    grabRange: async (startS, durationS, fps, o) =>
      (await grabRange(source, startS, durationS, fps, { width: outputWidth(p.width, o.crop), crop: o.crop })).map((f) => toFrame(f.t, f.jpeg)),
    read: async (frames, view) => {
      const res = await readFrames(supabase, { frames: frames.map((f) => ({ jpegBase64: f.jpegBase64 })), view, periodLengthS: 600 });
      if (!res.ok) throw new Error(`tipoff-detect: ${res.error}`);
      return res.data.readings;
    },
    locate: async (frames) => {
      const res = await locateOverlay(supabase, { frames: frames.map((f) => ({ jpegBase64: f.jpegBase64 })) });
      return res.ok && res.data.box ? { box: res.data.box, confidence: res.data.confidence } : null;
    },
    log,
  };
}

/** Video keyframes around `atS`, in seconds from the file's start (what ffmpeg's input -ss means). */
async function keyframesNear(path: string, atS: number): Promise<number[]> {
  const { stdout: fmt } = await run(FFPROBE, ["-v", "error", "-show_entries", "format=start_time", "-of", "csv=p=0", path]);
  const start = Number(fmt.trim()) || 0;
  const from = Math.max(0, atS - 30);
  const { stdout } = await run(
    FFPROBE,
    ["-v", "error", "-select_streams", "v:0", "-skip_frame", "nokey", "-read_intervals", `${(start + from).toFixed(3)}%${(start + atS + 1).toFixed(3)}`, "-show_entries", "frame=pts_time", "-of", "csv=p=0", path],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return stdout
    .split("\n")
    .map((l) => Number(l.split(",")[0]) - start)
    .filter((n) => Number.isFinite(n) && n >= 0);
}

/** A stream copy from `startS`, index first so a player can start and seek over HTTP at once. */
async function copyFrom(input: string, startS: number, output: string): Promise<void> {
  await run(
    FFMPEG,
    ["-hide_banner", "-loglevel", "error", "-y", ...(startS > 0 ? ["-ss", startS.toFixed(3)] : []), "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart", "-avoid_negative_ts", "make_zero", output],
    { maxBuffer: 16 * 1024 * 1024 },
  );
}

/** Multipart parts: 64 MiB (a 6 GB copy is ~100 parts), four in flight. */
const PART_BYTES = 64 * 1024 * 1024;
const PART_CONCURRENCY = 4;

async function callFunction<T>(supabase: SupabaseClient, secret: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("cloud-games", { body, headers: { "x-cloud-games-secret": secret } });
  if (error) {
    let token = "request_failed";
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try {
        const j = await ctx.json();
        token = [j?.error, j?.detail, j?.code].filter(Boolean).join(": ") || token;
      } catch {
        // keep the generic token
      }
    }
    throw new Error(`cloud-games ${String(body.action)}: ${token}`);
  }
  return data as T;
}

/**
 * The copy into the private bucket, through part URLs the function signs:
 * the job never holds the bucket's credentials. Each part is retried a few
 * times; a failed upload is aborted so no parts are left behind.
 */
async function upload(supabase: SupabaseClient, secret: string, path: string, key: string, log: (s: string) => void): Promise<number> {
  const bytes = statSync(path).size;
  const count = Math.ceil(bytes / PART_BYTES);
  const { uploadId } = await callFunction<{ uploadId: string }>(supabase, secret, { action: "upload_start", key });
  const fd = await open(path, "r");
  const etags = new Map<number, string>();
  try {
    const numbers = Array.from({ length: count }, (_, i) => i + 1);
    for (let i = 0; i < numbers.length; i += 20) {
      const batch = numbers.slice(i, i + 20);
      const { urls } = await callFunction<{ urls: { partNumber: number; url: string }[] }>(supabase, secret, { action: "upload_parts", key, uploadId, partNumbers: batch });
      for (const u of urls) mask(u.url);
      await parallel(
        urls,
        async ({ partNumber, url }) => {
          const offset = (partNumber - 1) * PART_BYTES;
          const length = Math.min(PART_BYTES, bytes - offset);
          const buf = Buffer.alloc(length);
          await fd.read(buf, 0, length, offset);
          for (let attempt = 1; ; attempt++) {
            try {
              const res = await fetch(url, { method: "PUT", body: buf, headers: { "Content-Length": String(length) } });
              const etag = res.headers.get("etag");
              if (!res.ok || !etag) throw new Error(`part ${partNumber}: status ${res.status}`);
              etags.set(partNumber, etag);
              return;
            } catch (e) {
              if (attempt >= 4) throw e;
              await new Promise((r) => setTimeout(r, 2000 * attempt));
            }
          }
        },
        PART_CONCURRENCY,
      );
      log(`uploaded ${Math.min(i + batch.length, count)}/${count} parts`);
    }
    await callFunction(supabase, secret, {
      action: "upload_complete",
      key,
      uploadId,
      bytes,
      parts: [...etags].map(([partNumber, etag]) => ({ partNumber, etag })),
    });
    return bytes;
  } catch (e) {
    await callFunction(supabase, secret, { action: "upload_abort", key, uploadId }).catch(() => {});
    throw e;
  } finally {
    await fd.close();
  }
}

async function ingest(supabase: SupabaseClient, secret: string, body: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  const data = await callFunction<{ rows?: Array<Record<string, unknown>> }>(supabase, secret, { action: "ingest", ...body });
  return data?.rows ?? [];
}
// ── main ──────────────────────────────────────────────────────────────────────
interface Outcome {
  game: CloudBaskettvGame;
  status: CloudGameRun["status"];
  geniusMatchId?: number;
  key?: string;
  bytes?: number;
  durationS?: number;
  trimStartS?: number;
  tipoffS?: number | null;
  confidence?: number | null;
  rows?: number;
  /** The copy's hard cuts, kept once for every coach (cloud_game_videos.cuts). */
  cuts?: number[];
  error?: string;
  wallS: number;
}

/** Copies made before the job kept their cuts, searched over a signed URL, this many a run. */
const BACKFILL_PER_RUN = 2;

/** The named games' copies searched again and their cuts recorded (--recheck-cuts with --games). */
async function recheckCopies(supabase: SupabaseClient, secret: string, slugs: string[]): Promise<number> {
  const { data, error } = await supabase.rpc("list_cloud_game_videos", { p_slugs: slugs });
  if (error) {
    console.error(`list_cloud_game_videos failed: ${error.message}`);
    return 1;
  }
  let failed = 0;
  for (const v of (data ?? []) as { baskettv_slug: string; status: string; r2_key: string | null }[]) {
    const log = (msg: string) => console.log(`[${v.baskettv_slug}] ${msg}`);
    if (v.status !== "ready" || !v.r2_key) {
      log("not in the libraries, skipped");
      continue;
    }
    try {
      const t = Date.now();
      const { url } = await callFunction<{ url: string }>(supabase, secret, { action: "read_url", key: v.r2_key });
      mask(url);
      const p = await probe(url);
      if (!p) throw new Error("probe_failed");
      const found = await scanCuts(url, p.durationS);
      const cuts = await checkedCuts(url, found);
      const { error: recordError } = await supabase.rpc("record_cloud_video_cuts", { p_slug: v.baskettv_slug, p_cuts: cuts });
      if (recordError) throw new Error(recordError.message);
      log(`cuts: ${cuts.length} kept, ${found.length - cuts.length} dropout(s) left out (${Math.round((Date.now() - t) / 1000)} s)`);
    } catch (e) {
      failed++;
      log(`cuts not rechecked (${safeError(e)})`);
    }
  }
  return failed ? 1 : 0;
}

/**
 * The cuts of copies already in the libraries that nobody has searched (cloud_game_videos.cuts null), read over
 * a presigned GET of the copy: what the desktop's jump warnings and the Games page read (docs/cloud-games.md).
 */
async function backfillCuts(supabase: SupabaseClient, secret: string): Promise<void> {
  const { data, error } = await supabase.rpc("list_cloud_videos_without_cuts", { p_limit: BACKFILL_PER_RUN });
  if (error) {
    console.error(`list_cloud_videos_without_cuts failed: ${error.message}`);
    return;
  }
  for (const v of (data ?? []) as { baskettv_slug: string; r2_key: string; duration_s: number | null }[]) {
    const log = (msg: string) => console.log(`[${v.baskettv_slug}] ${msg}`);
    if (!v.duration_s) {
      log("cuts: no length on record, skipped");
      continue;
    }
    try {
      const t = Date.now();
      const { url } = await callFunction<{ url: string }>(supabase, secret, { action: "read_url", key: v.r2_key });
      mask(url);
      const cuts = await checkedCuts(url, await scanCuts(url, v.duration_s));
      const { error: recordError } = await supabase.rpc("record_cloud_video_cuts", { p_slug: v.baskettv_slug, p_cuts: cuts });
      if (recordError) throw new Error(recordError.message);
      log(`cuts: ${cuts.length} kept for an earlier copy (${Math.round((Date.now() - t) / 1000)} s)`);
    } catch (e) {
      log(`cuts not kept (${safeError(e)})`);
    }
  }
}

type GeniusGameData = Awaited<ReturnType<typeof loadGeniusGame>>;

/** The match as a desktop import builds it, its video the cloud copy and its sync the copy's tip-off (null = unsynced). */
function cloudMatch(config: CloudGamesConfig, geniusMatchId: number, data: GeniusGameData, key: string, syncSeconds: number | null) {
  return importedMatch({
    id: "placeholder",
    sourceGameId: String(geniusMatchId),
    title: `${data.homeName} vs ${data.awayName}`,
    date: data.date,
    homeTeam: { name: data.homeName, color: "" },
    awayTeam: { name: data.awayName, color: "" },
    homeRoster: data.homeRoster,
    awayRoster: data.awayRoster,
    videoUrl: cloudVideoUrl(key),
    events: data.events,
    leagueId: config.leagueId,
    seasonId: config.seasonId,
    stageId: config.stageId,
    syncSeconds,
    tipoffRealWorldTime: data.tipoffRealWorldTime,
    periodMarks: data.periodMarks,
    // A broadcast runs straight through the breaks.
    breaksCut: false,
    breaksCutChoice: false,
    periodSyncs: {},
    existing: null,
  });
}

/**
 * What the `cloud-games` function's ingest takes: the match's columns and plays, what the Games page shows before
 * the game is opened (lib/library-summary.ts), and the league's game marks, kept on every copy so a game the job
 * couldn't sync still knows when Q1 started on the clock (docs/cloud-games.md).
 */
function ingestBody(
  slug: string,
  key: string,
  geniusMatchId: number,
  match: ReturnType<typeof cloudMatch>,
  gameMarks: GeniusGameData["gameMarks"],
  durationS: number | null,
  cuts: number[] | null,
  onlyUserId: string | undefined,
): Record<string, unknown> {
  const { id: _id, user_id: _uid, video_url: _video, ...matchColumns } = matchRowData(match, "placeholder");
  const events = eventRowData(match).map(({ match_id: _m, ...e }) => e);
  const summary =
    durationS != null
      ? librarySummary({ matchId: "placeholder", events: match.events, videoUrl: match.videoUrl, sync: match.syncPoint, durationS, cuts })
      : undefined;
  return {
    baskettvSlug: slug,
    key,
    geniusMatchId,
    match: matchColumns,
    events,
    librarySummary: summary,
    finalScore: finalScore(match.events),
    gameMarks: gameMarks ?? null,
    onlyUserId,
  };
}

/**
 * A share run (--share with --only-user): the copies already in the cloud written into one newly added coach's
 * library, as the job wrote them for the others. Nothing is downloaded or uploaded, so the shared copy and the other
 * coaches' games stay as they are. --games narrows it to those games.
 */
async function shareCopies(supabase: SupabaseClient, secret: string, config: CloudGamesConfig, userId: string, slugs: string[]): Promise<number> {
  if (!config.recipients.some((r) => r.userId.toLowerCase() === userId.toLowerCase())) {
    console.error("--share: that coach isn't in the config's recipients yet (app_config cloud_games_pilot)");
    return 1;
  }
  const { data, error } = await supabase.rpc("list_ready_cloud_copies", { p_slugs: slugs.length ? slugs : null });
  if (error) {
    console.error(`list_ready_cloud_copies failed: ${error.message}`);
    return 1;
  }
  const { shares, missing } = planCloudShare((data ?? []) as CloudReadyCopy[], slugs);
  for (const s of missing) console.log(`[${s}] no ready copy, skipped`);
  console.log(`share: ${shares.length} cop${shares.length === 1 ? "y" : "ies"} for coach ${userId.slice(0, 8)}${dryRun ? " DRY RUN" : ""}`);
  if (shares.length === 0) return missing.length ? 1 : 0;
  const fx = await getGeniusFixtures(supabase, config.competitionId);
  if (!fx.ok) {
    console.error(`genius fixtures failed: ${fx.error}`);
    return 1;
  }
  const byId = new Map(fx.data.fixtures.map((f) => [f.matchId, f]));
  let failed = 0;
  for (const s of shares) {
    const log = (msg: string) => console.log(`[${s.slug}] ${msg}`);
    try {
      const fixture = byId.get(s.geniusMatchId);
      if (!fixture) throw new Error("no_genius_fixture");
      const game = await loadGeniusGame(supabase, config.competitionId, fixtureToScheduleGame(fixture));
      if (game.pbpStatus !== "ok" || game.events.length === 0) throw new Error("no_plays");
      const match = cloudMatch(config, s.geniusMatchId, game, s.key, s.syncSeconds);
      if (dryRun) {
        log(`dry run: would write ${match.events.length} plays, ${s.syncSeconds != null ? "synced" : "not synced"}`);
        continue;
      }
      const rows = await ingest(supabase, secret, ingestBody(s.slug, s.key, s.geniusMatchId, match, game.gameMarks, s.durationS, s.cuts, userId));
      if (rows.length === 0) throw new Error("not_a_recipient");
      for (const r of rows) log(`coach ${String(r.userId).slice(0, 8)}: ${r.error ?? r.skipped ?? (r.created ? "added" : r.keptSync ? "updated, their sync kept" : "updated")}`);
      if (rows.some((r) => r.error || r.skipped)) failed++;
    } catch (e) {
      failed++;
      log(`not shared (${safeError(e)})`);
    }
  }
  console.log(`share: ${shares.length - failed} ${dryRun ? "would be written" : "written"}, ${failed} failed`);
  return failed || missing.length ? 1 : 0;
}

async function main(): Promise<number> {
  const supabaseUrl = required("SUPABASE_URL");
  const anonKey = required("SUPABASE_ANON_KEY");
  const botEmail = required("TIPOFF_BOT_EMAIL");
  const botPassword = required("TIPOFF_BOT_PASSWORD");
  const btvUser = required("BASKETTV_USERNAME");
  const btvPassword = required("BASKETTV_PASSWORD");
  const cloudSecret = required("CLOUD_GAMES_SECRET");
  for (const s of [botPassword, btvPassword, cloudSecret]) mask(s);
  const projectRef = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(supabaseUrl)?.[1];
  if (!projectRef) {
    console.error("SUPABASE_URL is not a supabase.co project URL");
    return 1;
  }

  const supabase = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: true } });
  const signIn = await supabase.auth.signInWithPassword({ email: botEmail, password: botPassword });
  if (signIn.error) {
    console.error(`bot sign-in failed: ${signIn.error.message}`);
    return 1;
  }

  const { data: rawConfig, error: configError } = await supabase.rpc("cloud_games_config");
  if (configError) {
    console.error(`cloud_games_config failed: ${configError.message}`);
    return 1;
  }
  let config: CloudGamesConfig;
  try {
    config = parseCloudGamesConfig(rawConfig);
  } catch (e) {
    console.error(safeError(e));
    return 1;
  }
  console.log(`cloud-games: ${config.channel} / ${config.group}, competition ${config.competitionId}, ${config.recipients.length} coach(es), max ${maxGames}${only.length ? ` games=${only.join(",")}` : ""}${onlyUser ? " (one coach)" : ""}${dryRun ? " DRY RUN" : ""}`);
  const manualTipoff = tipoffOverride != null ? Number(tipoffOverride) : null;
  if (manualTipoff != null && (!Number.isFinite(manualTipoff) || manualTipoff < 0 || only.length !== 1)) {
    console.error("--tipoff takes the tip-off in seconds and exactly one game in --games");
    return 1;
  }
  if (!config.enabled && !dryRun) {
    console.log("switched off (app_config cloud_games_pilot.enabled)");
    summary([], dryRun, config.channel);
    return 0;
  }

  if (share) {
    if (!onlyUser) {
      console.error("--share writes the copies for one coach: give --only-user");
      return 1;
    }
    return shareCopies(supabase, cloudSecret, config, onlyUser, only);
  }

  if (recheckCuts) {
    if (only.length === 0) {
      console.error("--recheck-cuts takes the games to search again in --games");
      return 1;
    }
    return recheckCopies(supabase, cloudSecret, only);
  }

  // What is due.
  const nowTs = Math.floor(Date.now() / 1000);
  const seasonStartTs = Date.parse(`${config.seasonStart}T00:00:00Z`) / 1000;
  let games: CloudBaskettvGame[];
  try {
    games = await pastGames(config.channel, seasonStartTs);
  } catch (e) {
    console.error(`listing failed (${safeError(e)})`);
    return 1;
  }
  const runs = new Map<string, CloudGameRun>();
  const slugs = [...new Set(games.map((g) => g.slug))];
  if (slugs.length) {
    const { data, error } = await supabase.rpc("list_cloud_game_videos", { p_slugs: slugs });
    if (error) {
      console.error(`list_cloud_game_videos failed: ${error.message}`);
      return 1;
    }
    for (const r of (data ?? []) as { baskettv_slug: string; status: CloudGameRun["status"]; attempts: number }[]) runs.set(r.baskettv_slug, { status: r.status, attempts: r.attempts });
  }
  const todo = selectCloudGames(games, { group: config.group, seasonStartTs, nowTs, runs, max: maxGames, only: only.length ? only : undefined });
  console.log(`${games.length} games listed, ${todo.length} to fetch (${[...runs.values()].filter((r) => r.status === "ready").length} ready)`);
  if (todo.length === 0) {
    if (!dryRun) await backfillCuts(supabase, cloudSecret);
    summary([], dryRun, config.channel);
    return 0;
  }

  // Genius: the competition's finished fixtures, once.
  const fx = await getGeniusFixtures(supabase, config.competitionId);
  if (!fx.ok) {
    console.error(`genius fixtures failed: ${fx.error}`);
    return 1;
  }
  const fixtures: GeniusFixture[] = fx.data.fixtures;
  const playable = new Set(playableFixtures(fixtures).map((f) => f.matchId));

  let token: string;
  try {
    token = await login(btvUser, btvPassword);
    mask(token);
  } catch (e) {
    console.error(`BasketTV login failed (${safeError(e)})`);
    return 1;
  }
  mkdirSync(workDir, { recursive: true });
  const outcomes: Outcome[] = [];

  for (const game of todo) {
    const t0 = Date.now();
    const log = (s: string) => console.log(`[${game.slug}] ${s}`);
    const out: Outcome = { game, status: "failed", wallS: 0 };
    const input = join(workDir, `${game.slug}.src.mp4`);
    const output = join(workDir, `${game.slug}.mp4`);
    try {
      const fixture = matchBaskettvToGenius(game, fixtures);
      if (!fixture) throw new Error("no_genius_fixture");
      out.geniusMatchId = fixture.matchId;
      if (!playable.has(fixture.matchId)) {
        out.status = "waiting";
        out.error = "genius_not_final";
        throw null;
      }
      log(`${game.home_team?.name ?? "?"} – ${game.away_team?.name ?? "?"} = Genius ${fixture.matchId}`);

      const w = await watch(config.channel, game.slug);
      if (!w.allow_download) {
        out.status = "waiting";
        out.error = "download_not_open";
        throw null;
      }
      const url = await downloadUrl(config.channel, w.id, token);
      mask(url);
      const bytesIn = await download(url, input, log);
      const p = await probe(input);
      if (!p) throw new Error("probe_failed");
      log(`replay ${(bytesIn / 1e9).toFixed(2)} GB, ${p.durationS.toFixed(0)} s ${p.width}x${p.height}@${p.fps}`);

      // The tip-off, as the nightly job finds it (or as given by hand); also a shared hint for whoever links this file.
      const fp = await fingerprint(input, p);
      let tipoffS: number | null = null;
      if (manualTipoff != null) {
        tipoffS = manualTipoff;
        out.confidence = 1;
        if (!dryRun) await saveVideoSyncHint(supabase, { fp, tipoffVideoTime: tipoffS, method: "confirmed", confidence: 1 }).catch((e) => log(`hint not saved (${safeError(e)})`));
        log(`tip-off: given by hand at ${tipoffS} s`);
      } else {
        const result = await runTipoffDetection(p.durationS, detectDeps(supabase, input, p, log), { strategy: "crop" });
        if (result.outcome === "found") {
          tipoffS = result.estimate.seconds;
          out.confidence = result.estimate.confidence;
          if (!dryRun) await saveVideoSyncHint(supabase, { fp, tipoffVideoTime: tipoffS, method: "auto", confidence: result.estimate.confidence }).catch((e) => log(`hint not saved (${safeError(e)})`));
        }
        log(`tip-off: ${result.outcome}${tipoffS != null ? ` at ${tipoffS} s (confidence ${out.confidence})` : ""}`);
      }
      // Without a tip-off (a broadcast that starts after it) the game still goes in, whole and not synced: the coach
      // sets the tip-off or a basket in Details (docs/cloud-games.md). --tipoff gives one by hand instead.
      if (tipoffS == null) log("no tip-off found: in the libraries to sync by hand");

      const trim = planTrim(tipoffS, tipoffS != null ? await keyframesNear(input, tipoffS - 180) : []);
      out.trimStartS = trim.trimStartS;
      out.tipoffS = trim.syncVideoTime;
      await copyFrom(input, trim.trimStartS, output);
      rmSync(input, { force: true });
      const copy = await probe(output);
      if (!copy) throw new Error("copy_probe_failed");
      out.bytes = statSync(output).size;
      out.durationS = copy.durationS;
      log(`copy from ${trim.trimStartS} s: ${(out.bytes / 1e9).toFixed(2)} GB, ${copy.durationS.toFixed(0)} s`);

      // The match as a desktop import builds it.
      const data = await loadGeniusGame(supabase, config.competitionId, fixtureToScheduleGame(fixture));
      if (data.pbpStatus !== "ok" || data.events.length === 0) {
        out.status = "waiting";
        out.error = "no_plays_yet";
        throw null;
      }
      const key = cloudGameKey(projectRef, config.channel, game.slug);
      out.key = key;
      const match = cloudMatch(config, fixture.matchId, data, key, trim.syncVideoTime);
      const eventCount = match.events.length;

      if (dryRun) {
        out.status = "ready";
        log(`dry run: would upload ${key} and write ${eventCount} plays for ${onlyUser ? 1 : config.recipients.length} coach(es)`);
      } else {
        await upload(supabase, cloudSecret, output, key, log);
        // The copy's jumps, shared before the game goes in (a failure leaves them unknown: the desktop looks later).
        let cuts: number[] | null = null;
        try {
          const t = Date.now();
          cuts = await checkedCuts(output, await scanCuts(output, copy.durationS));
          out.cuts = cuts;
          await saveVideoCutScan(supabase, await fingerprint(output, copy), cuts, CUT_THRESHOLD);
          log(`cuts: ${cuts.length} shared (${Math.round((Date.now() - t) / 1000)} s)`);
        } catch (e) {
          log(`cut search not shared (${safeError(e)})`);
        }
        const rows = await ingest(supabase, cloudSecret, ingestBody(game.slug, key, fixture.matchId, match, data.gameMarks, copy.durationS, cuts, onlyUser));
        for (const r of rows) log(`coach ${String(r.userId).slice(0, 8)}: ${r.error ?? r.skipped ?? (r.created ? "added" : r.keptSync ? "updated, their sync kept" : "updated")}`);
        out.rows = rows.filter((r) => !r.error && !r.skipped).length;
        if (rows.some((r) => r.error)) throw new Error(`ingest: ${rows.filter((r) => r.error).map((r) => r.error).join(", ")}`);
        out.status = "ready";
      }
    } catch (e) {
      if (e !== null) {
        out.status = "failed";
        out.error = e instanceof BaskettvError ? `baskettv_${e.status}` : safeError(e);
      }
    }
    rmSync(input, { force: true });
    rmSync(output, { force: true });
    out.wallS = Math.round((Date.now() - t0) / 1000);
    log(`${out.status}${out.error ? ` (${out.error})` : ""} in ${out.wallS} s`);
    if (!dryRun) {
      const { error } = await supabase.rpc("record_cloud_game_video", {
        p_slug: game.slug,
        p_channel: config.channel,
        p_status: out.status,
        p_game_start_at: new Date(game.start_at * 1000).toISOString(),
        p_home_team: game.home_team?.name ?? null,
        p_away_team: game.away_team?.name ?? null,
        p_genius_match_id: out.geniusMatchId ?? null,
        p_competition_id: config.competitionId,
        p_r2_key: out.status === "ready" ? out.key ?? null : null,
        p_bytes: out.bytes ?? null,
        p_duration_s: out.durationS ?? null,
        p_trim_start_s: out.trimStartS ?? null,
        p_tipoff_video_s: out.tipoffS ?? null,
        p_tipoff_confidence: out.confidence ?? null,
        p_error: out.error ?? null,
      });
      if (error) console.error(`[${game.slug}] record_cloud_game_video failed: ${error.message}`);
      else if (out.status === "ready" && out.cuts) {
        const { error: cutsError } = await supabase.rpc("record_cloud_video_cuts", { p_slug: game.slug, p_cuts: out.cuts });
        if (cutsError) console.error(`[${game.slug}] record_cloud_video_cuts failed: ${cutsError.message}`);
      }
    }
    outcomes.push(out);
  }
  if (!dryRun) await backfillCuts(supabase, cloudSecret);
  summary(outcomes, dryRun, config.channel);
  return outcomes.some((o) => o.status === "failed") ? 1 : 0;
}

function summary(outcomes: Outcome[], dry: boolean, channel: string) {
  const count = (s: CloudGameRun["status"]) => outcomes.filter((o) => o.status === s).length;
  const gb = outcomes.reduce((a, o) => a + (o.bytes ?? 0), 0) / 1e9;
  const head = `${dry ? "Dry run: " : ""}${outcomes.length} game(s): ${count("ready")} ready, ${count("waiting")} waiting, ${count("failed")} failed · ${gb.toFixed(1)} GB copied`;
  const rows = outcomes.map(
    (o) =>
      `| ${new Date(o.game.start_at * 1000).toISOString().slice(0, 10)} | [${o.game.home_team?.name ?? "?"} – ${o.game.away_team?.name ?? "?"}](${gameUrl(channel, o.game.slug)}) | ${o.status} | ${o.geniusMatchId ?? ""} | ${o.tipoffS ?? ""} | ${o.trimStartS ?? ""} | ${o.bytes ? (o.bytes / 1e9).toFixed(2) : ""} | ${o.rows ?? ""} | ${o.wallS} | ${o.error ?? ""} |`,
  );
  const md = ["## Cloud games", "", head, "", "| date | game | status | Genius | tip-off in copy (s) | cut at (s) | GB | coaches | s | note |", "|---|---|---|---|---|---|---|---|---|---|", ...rows].join("\n");
  console.log(`\n${head}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`cloud-games crashed: ${safeError(e)}`);
    process.exit(1);
  },
);
