/**
 * The Games page's background check (lib/library-summary.ts): games whose
 * summary is missing, or was worked out for another video or sync, or didn't
 * know the recording's cuts a day ago, are worked out again while the page is
 * open, newest first, two at a time, and kept with the game. Each reads the
 * game's plays, the recording's length and its cuts as far as they are known
 * (lookUpVideo: never a search of its own; the game view starts those). A
 * game it can't read is left for the next visit.
 */
import { useEffect, useRef } from "react";
import { librarySummary, needsCheck, type LibrarySummary } from "@scoutable/shared/lib/library-summary";
import type { GameMarks } from "@scoutable/shared/types/game-marks";
import type { StoredMatch } from "@/types/match";
import { listEventsForMatches, saveLibrarySummary } from "@/lib/matches-db";
import { probeVideoDuration } from "@/lib/video-probe";
import { resolveVideoInput } from "@/lib/stream";
import { knownCuts, lookUpVideo } from "@/lib/video-cut-scan";
import type { VideoFileStatus } from "@/lib/video-probe";

const AT_ONCE = 2;

/** A game kept without its recording's cuts, whose search this run has finished since (an import's). */
const cutsArrived = (m: StoredMatch) => m.librarySummary?.issues.jumps === null && knownCuts(m.videoUrl) !== null;

async function check(match: StoredMatch): Promise<LibrarySummary> {
  const events = (await listEventsForMatches([match.id]))[match.id] ?? [];
  let durationS: number | null = null;
  let cuts: number[] | null = null;
  if (match.videoUrl && match.syncPoint) {
    try {
      ({ durationS, cuts } = await lookUpVideo(match.videoUrl));
    } catch {
      // Unreadable by ffmpeg here (or offline): the length as the webview reads it, cuts unknown.
      durationS = await probeVideoDuration(await resolveVideoInput(match.videoUrl)).catch(() => null);
    }
  }
  return librarySummary({
    matchId: match.id,
    events,
    videoUrl: match.videoUrl,
    sync: match.syncPoint,
    marks: match.gameMarks,
    durationS,
    cuts,
  });
}

/**
 * Checks the games that need it; `onChecked` gets each summary as it is kept.
 * Games whose video file is missing wait until it is found again.
 */
export function useLibraryCheck(
  matches: readonly StoredMatch[],
  videoStatus: ReadonlyMap<string, VideoFileStatus>,
  probed: boolean,
  onChecked: (matchId: string, summary: LibrarySummary) => void,
) {
  // Queued this visit (done, failed or waiting): not again until the page opens again.
  const seen = useRef(new Set<string>());
  const queue = useRef<StoredMatch[]>([]);
  const running = useRef(0);
  const alive = useRef(true);
  const report = useRef(onChecked);
  report.current = onChecked;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      queue.current = [];
    };
  }, []);

  // Newest first: the list's own order.
  const due = probed
    ? matches.filter((m) => !m.archivedAt && !seen.current.has(m.id) && (videoStatus.get(m.id) ?? "ok") === "ok" && (needsCheck(m) || cutsArrived(m)))
    : [];
  const dueKey = due.map((m) => m.id).join(",");

  useEffect(() => {
    if (!dueKey) return;
    for (const m of due) {
      seen.current.add(m.id);
      queue.current.push(m);
    }
    const work = async () => {
      running.current++;
      try {
        while (alive.current && queue.current.length > 0) {
          const match = queue.current.shift()!;
          try {
            const summary = await check(match);
            if (!alive.current) return;
            await saveLibrarySummary(match.id, summary);
            report.current(match.id, summary);
          } catch (e) {
            console.warn("[games] check failed", match.id, e);
          }
        }
      } finally {
        running.current--;
      }
    };
    const more = Math.min(AT_ONCE - running.current, queue.current.length);
    for (let i = 0; i < more; i++) void work();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the games due are fully represented by dueKey
  }, [dueKey]);
}

/** What a summary says, without when it was worked out: two that say the same need no save. */
const says = (s: LibrarySummary | null | undefined) => (s ? JSON.stringify([s.key, s.score, s.durationS, s.issues]) : "");

/**
 * The game view keeps the game's summary as it sees it (lib/library-summary.ts): once the video's length is
 * known and its cuts are found (or the search is over without them), and again whenever the sync changes
 * what it says. Saved a moment after the view settles, and only when it differs from what is kept.
 */
export function useKeepLibrarySummary({
  match,
  marks,
  duration,
  footage,
  cuts,
  scanning,
}: {
  match: StoredMatch;
  marks: GameMarks | null | undefined;
  duration: number | null;
  footage: boolean;
  cuts: readonly number[] | null;
  scanning: boolean;
}) {
  const saved = useRef(says(match.librarySummary));
  useEffect(() => {
    if (!footage || duration === null || scanning || match.isDemo) return;
    const summary = librarySummary({
      matchId: match.id,
      events: match.events,
      videoUrl: match.videoUrl,
      sync: match.syncPoint,
      marks,
      durationS: duration,
      cuts,
    });
    if (says(summary) === saved.current) return;
    const timer = window.setTimeout(() => {
      saved.current = says(summary);
      void saveLibrarySummary(match.id, summary);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [match.id, match.events, match.videoUrl, match.syncPoint, match.isDemo, marks, duration, footage, cuts, scanning]);
}
