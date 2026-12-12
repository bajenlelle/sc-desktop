import { useCallback, useEffect, useState } from "react";
import { gameMarksStale, resolveGameMarks } from "@scoutable/shared/lib/game-marks";
import { geniusGameId } from "@scoutable/shared/lib/game-marks-fill";
import type { GameMarks } from "@scoutable/shared/types/game-marks";
import { trackEvent } from "@/lib/analytics";
import { fillGameMarks } from "@/lib/matches-db";
import { seasonOf } from "@/lib/stats-card-data";
import { useLeagues } from "@/lib/use-leagues";
import type { StoredMatch } from "@/types/match";

/**
 * Marks read on this run of the app, by game: a game whose marks couldn't be
 * stored (not the owner's, or a database the migration hasn't reached) isn't
 * read again every time its view opens.
 */
const readThisSession = new Map<string, GameMarks>();
/** Reads that failed, by game. One more try per run of the app, then the game goes without. */
const failures = new Map<string, number>();
const MAX_FAILURES = 2;

/** One read of a game's marks from the feed, remembered for this run of the app (or counted as a failure). */
async function readMarks(match: StoredMatch, competitionId: number | null) {
  const fill = await fillGameMarks(match, competitionId);
  if (fill.outcome === "failed") failures.set(match.id, (failures.get(match.id) ?? 0) + 1);
  else if (fill.marks) readThisSession.set(match.id, fill.marks);
  if (fill.outcome !== "fresh") {
    trackEvent("game_marks_filled", {
      outcome: fill.outcome,
      timeouts: fill.marks?.timeouts.length ?? 0,
      ...(fill.error ? { error: fill.error } : {}),
    });
  }
  return fill;
}

/**
 * A game's timeouts and period bounds: for the game view, and for Details,
 * where a tip-off is measured from Q1's start on the clock. Stored marks are
 * used as they are; a game that has none (or was imported again since) is
 * read from the league feed once, when its page opens, and never as a sweep
 * (lib/game-marks-fill.ts says why). `reading` is true while that read is
 * out; a game the feed can't answer for simply has no timeouts. `readNow`
 * asks once more, whatever happened before, and answers with the marks (null
 * when the feed can't give them): for a save that can't go without them.
 * `canRead` says whether the feed could answer for the game at all.
 * `match` may be null while the page is still reading the game.
 */
export function useGameMarks(match: StoredMatch | null): {
  marks: GameMarks | null;
  reading: boolean;
  /** Whether the league feed can answer for this game at all (a Genius game of a known season). */
  canRead: boolean;
  readNow: () => Promise<GameMarks | null>;
} {
  const leagues = useLeagues();
  const competitionId = match ? (seasonOf(match, leagues)?.competitionId ?? null) : null;
  const [read, setRead] = useState<{ matchId: string; marks: GameMarks } | null>(null);
  const [reading, setReading] = useState(false);

  const stale = match ? gameMarksStale(match.gameMarks, match.events) : false;
  const canRead = !!match && geniusGameId(match) !== null && competitionId !== null;
  const id = match?.id ?? null;

  useEffect(() => {
    if (!match || !stale || !canRead || readThisSession.has(match.id) || (failures.get(match.id) ?? 0) >= MAX_FAILURES) return;
    let cancelled = false;
    setReading(true);
    void readMarks(match, competitionId).then((fill) => {
      if (cancelled) return;
      setReading(false);
      if (fill.marks && fill.outcome !== "failed") setRead({ matchId: match.id, marks: fill.marks });
    });
    return () => {
      cancelled = true;
    };
    // The read is keyed by the game and its plays, not by the match object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, stale, canRead, competitionId]);

  const readNow = useCallback(async () => {
    if (!match) return null;
    if (!stale) return resolveGameMarks(match);
    const known = readThisSession.get(match.id);
    if (known) return known;
    if (!canRead) return null;
    const fill = await readMarks(match, competitionId);
    if (!fill.marks || fill.outcome === "failed") return null;
    setRead({ matchId: match.id, marks: fill.marks });
    return fill.marks;
  }, [match, stale, canRead, competitionId]);

  if (!match) return { marks: null, reading: false, canRead, readNow };
  const fresh = read?.matchId === match.id ? read.marks : (readThisSession.get(match.id) ?? null);
  const marks = stale ? (fresh ?? resolveGameMarks(match)) : resolveGameMarks(match);
  return { marks, reading: reading && !fresh, canRead, readNow };
}
