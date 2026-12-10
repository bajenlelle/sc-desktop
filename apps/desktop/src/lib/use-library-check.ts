/**
 * The two places a page keeps a game's readings (lib/library-summary-keep.ts):
 *
 * - The Games page's fallback (`useLibraryCheck`): games no desktop has kept
 *   yet, or whose sync a desktop without this code changed (`needsCheck`).
 *   Once per game: what it works out is saved with the game. Their plays are
 *   read four games to a query, a cloud copy's facts for every cloud game in
 *   one call; no video's frames are read. Games whose file is missing wait
 *   until it is found again.
 * - The game view (`useKeepLibrarySummary`): what it sees, once the video's
 *   length is known and its cut search is over.
 */
import { useEffect, useRef } from "react";
import { cutsKey, needsCheck } from "@scoutable/shared/lib/library-summary";
import type { GameMarks } from "@scoutable/shared/types/game-marks";
import type { StoredMatch } from "@/types/match";
import { keepGameReadings } from "@/lib/library-summary-keep";
import { cloudVideoFacts } from "@/lib/cloud-video-facts";
import { isCloudVideo } from "@scoutable/shared/lib/cloud-games";
import { listEventsForMatches } from "@/lib/matches-db";
import type { VideoFileStatus } from "@/lib/video-probe";

/** Games whose plays one query reads. */
const BATCH = 4;

/** A synced cloud game: its copy's cuts are on record for everyone and may have come in, or changed, since it was kept. */
const cloudGame = (m: StoredMatch) => !!m.videoUrl && isCloudVideo(m.videoUrl) && !!m.syncPoint;

/**
 * Whether the game should be worked out now: never kept, kept for another sync, or kept with other cuts than
 * its copy has on record now (the job searched it since, or judged a cut again).
 */
async function worthKeeping(m: StoredMatch): Promise<boolean> {
  if (needsCheck(m)) return true;
  const cuts = (await cloudVideoFacts(m.videoUrl!))?.cuts;
  return !!cuts && cutsKey(cuts) !== (m.librarySummary?.cutsKey ?? null);
}

export function useLibraryCheck(matches: readonly StoredMatch[], videoStatus: ReadonlyMap<string, VideoFileStatus>, probed: boolean) {
  // Queued this visit (done, failed or waiting): not again until the page opens again.
  const seen = useRef(new Set<string>());
  const queue = useRef<StoredMatch[]>([]);
  const running = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      queue.current = [];
    };
  }, []);

  // Newest first: the list's own order.
  const due = probed
    ? matches.filter((m) => !m.archivedAt && !seen.current.has(m.id) && (videoStatus.get(m.id) ?? "ok") === "ok" && (needsCheck(m) || cloudGame(m)))
    : [];
  const dueKey = due.map((m) => m.id).join(",");

  useEffect(() => {
    if (!dueKey) return;
    for (const m of due) {
      seen.current.add(m.id);
      queue.current.push(m);
    }
    if (running.current) return;
    running.current = true;
    void (async () => {
      try {
        while (alive.current && queue.current.length > 0) {
          const taken = queue.current.splice(0, BATCH);
          // A cloud copy's facts for the whole batch in one call; games with nothing new are left as they are.
          const worth = await Promise.all(taken.map(worthKeeping));
          const batch = taken.filter((_, i) => worth[i]);
          if (batch.length === 0) continue;
          let plays: Record<string, StoredMatch["events"]>;
          try {
            plays = await listEventsForMatches(batch.map((m) => m.id));
          } catch (e) {
            console.warn("[games] plays not read", e);
            continue;
          }
          // The batch's games side by side: a cloud copy's facts go out as one call.
          await Promise.all(
            batch.map((m) =>
              keepGameReadings({ ...m, events: plays[m.id] ?? [] }).catch((e) => console.warn("[games] check failed", m.id, e)),
            ),
          );
        }
      } finally {
        running.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the games due are fully represented by dueKey
  }, [dueKey]);
}

/**
 * The game view keeps the game's readings as it sees them: once the video's length is known and its cut search
 * is over (or the search has nothing), and again whenever the sync changes what they say. A moment after the
 * view settles; keepGameReadings saves only what differs.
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
  // What this view has kept, so a save it made isn't made again while its copy of the game is older.
  const kept = useRef<Pick<StoredMatch, "librarySummary" | "finalScore">>({});
  useEffect(() => {
    if (!footage || duration === null || scanning || match.isDemo) return;
    const timer = window.setTimeout(() => {
      void keepGameReadings(
        { ...match, librarySummary: kept.current.librarySummary ?? match.librarySummary, finalScore: kept.current.finalScore ?? match.finalScore },
        { durationS: duration, cuts, marks },
      ).then((d) => {
        if (d) kept.current = { librarySummary: d.librarySummary, finalScore: d.finalScore };
      });
    }, 1500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the game's parts that its readings depend on
  }, [match.id, match.events, match.videoUrl, match.syncPoint, match.isDemo, marks, duration, footage, cuts, scanning]);
}
