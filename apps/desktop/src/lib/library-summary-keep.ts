/**
 * Keeps what the Games page reads about a game current, at the moment it
 * changes, so the page finds it ready (docs/game-view.md, "The Games page"):
 * its final score (from its plays) and its readings (lib/library-summary.ts:
 * jumps left, quarters overlapping, plays past the end, for its video and the
 * coach's sync).
 *
 * The readings need the video's length and cuts. A cloud copy's are kept
 * once for every coach who has it (lib/cloud-video-facts.ts); a file on this
 * computer has its length from the webview's metadata and its cuts from a
 * search finished here (localCuts). Nothing here reads a video's frames or
 * starts a search.
 *
 * Called where things change: a saved sync (lib/matches-db.ts updateSyncPoint),
 * an import, a finished cut search (watchCutSearches), the game view, and the
 * Games page's fallback for games no desktop has kept yet.
 */
import { isCloudVideo } from "@scoutable/shared/lib/cloud-games";
import { finalScore, librarySummary, type FinalScore, type LibrarySummary } from "@scoutable/shared/lib/library-summary";
import type { GameMarks } from "@scoutable/shared/types/game-marks";
import type { StoredMatch } from "@/types/match";
import { cloudVideoFacts, type VideoFacts } from "@/lib/cloud-video-facts";
import { getMatch, saveGameReadings } from "@/lib/matches-db";
import { resolveVideoInput } from "@/lib/stream";
import { createClient } from "@/lib/supabase/client";
import { localCuts, onCutsFound } from "@/lib/video-cut-scan";
import { probeVideoDuration } from "@/lib/video-probe";

/** A video's length and cuts, as far as they are known without reading it. */
export async function videoFacts(videoUrl: string): Promise<VideoFacts> {
  if (isCloudVideo(videoUrl)) {
    const facts = await cloudVideoFacts(videoUrl);
    if (facts?.durationS) return facts;
    // Nothing on record (a copy from before the job kept its facts): its length through its signed URL.
    const durationS = await resolveVideoInput(videoUrl).then((url) => probeVideoDuration(url)).catch(() => null);
    return { durationS, cuts: facts?.cuts ?? null };
  }
  return { durationS: await probeVideoDuration(videoUrl), cuts: localCuts(videoUrl) };
}

/** The Games page's rows follow a kept game without reloading (pages/matches.tsx). */
export const READINGS_EVENT = "game-readings";
export interface ReadingsDetail {
  matchId: string;
  librarySummary: LibrarySummary;
  finalScore: FinalScore | null;
}

/** What a summary says, without when it was worked out: two that say the same need no save. */
const says = (s: LibrarySummary | null | undefined) => (s ? JSON.stringify([s.key, s.durationS, s.cutsKey ?? null, s.issues]) : "");
const sameScore = (a: FinalScore | null | undefined, b: FinalScore | null | undefined) => (a?.home ?? null) === (b?.home ?? null) && (a?.away ?? null) === (b?.away ?? null);

/**
 * Works out a game's score and readings and keeps whatever differs from what is stored. `match` carries its
 * plays; `known` gives what the caller already has (the game view's length and cuts, its game marks).
 */
export async function keepGameReadings(
  match: StoredMatch,
  known: { durationS?: number | null; cuts?: readonly number[] | null; marks?: GameMarks | null } = {},
): Promise<ReadingsDetail | null> {
  if (match.isDemo) return null;
  let durationS = known.durationS ?? null;
  let cuts = known.cuts ?? null;
  if (match.videoUrl && match.syncPoint && (known.durationS === undefined || known.cuts === undefined)) {
    const facts = await videoFacts(match.videoUrl).catch(() => ({ durationS: null, cuts: null }));
    if (known.durationS === undefined) durationS = facts.durationS;
    if (known.cuts === undefined) cuts = facts.cuts;
  }
  const summary = librarySummary({
    matchId: match.id,
    events: match.events,
    videoUrl: match.videoUrl,
    sync: match.syncPoint,
    marks: known.marks ?? match.gameMarks,
    durationS,
    cuts,
  });
  const score = finalScore(match.events);
  const patch: { librarySummary?: LibrarySummary; finalScore?: FinalScore | null } = {};
  if (says(summary) !== says(match.librarySummary)) patch.librarySummary = summary;
  // No plays in hand (a light row) says nothing about the score.
  if (match.events.length > 0 && !sameScore(score, match.finalScore)) patch.finalScore = score;
  if (Object.keys(patch).length === 0) return null;
  await saveGameReadings(match.id, patch);
  const detail: ReadingsDetail = { matchId: match.id, librarySummary: summary, finalScore: patch.finalScore !== undefined ? patch.finalScore : (match.finalScore ?? null) };
  window.dispatchEvent(new CustomEvent<ReadingsDetail>(READINGS_EVENT, { detail }));
  return detail;
}

/** The same for a game by its id: its row and plays read first. Quiet when it can't be read. */
export async function keepGameReadingsById(matchId: string): Promise<void> {
  try {
    const match = await getMatch(matchId);
    if (match) await keepGameReadings(match);
  } catch (e) {
    console.warn("[games] readings not kept", matchId, e);
  }
}

let watching = false;

/** Once per app: when a file's cut search finishes, the coach's games with that file get their jumps. */
export function watchCutSearches(): void {
  if (watching) return;
  watching = true;
  onCutsFound((path) => {
    void (async () => {
      const sb = createClient();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return;
      const { data } = await sb.from("matches").select("id").eq("user_id", user.id).eq("video_url", path);
      for (const row of (data ?? []) as { id: string }[]) await keepGameReadingsById(row.id);
    })();
  });
}
