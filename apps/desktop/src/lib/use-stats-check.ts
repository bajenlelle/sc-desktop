import { useCallback, useEffect, useState } from "react";
import { copyStatsCheck, sameFeedCheck, type FeedCheck } from "@scoutable/shared/lib/feed-check";
import { geniusGameId } from "@scoutable/shared/lib/game-marks-fill";
import { homeCompetitor, normalizeGeniusActions } from "@scoutable/shared/lib/genius";
import { getGeniusMatch } from "@scoutable/shared/lib/genius-client";
import { refreshGameStats } from "@scoutable/shared/lib/genius-import";
import { trackEvent } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import { saveGameReadings } from "@/lib/matches-db";
import { seasonOf } from "@/lib/stats-card-data";
import { createClient } from "@/lib/supabase/client";
import { useLeagues } from "@/lib/use-leagues";
import type { StoredMatch } from "@/types/match";

/** What the league's feed said about a game on this run of the app, by game: read once a run at most. */
const readThisSession = new Map<string, FeedCheck>();

/**
 * Whether the league's stats for a game look whole (lib/feed-check.ts), for the
 * game view's banner. A copy whose stored check passed is taken at its word; one
 * never checked (imported before the check) or whose stats were incomplete is
 * asked about once per run of the app, through the genius function's cache, so
 * the coach hears when the table has since finished the feed. What it learns is
 * kept with the copy, so the Games page says the same.
 *
 * `update` is "Update game": the plays again from the league, in place, then
 * `onUpdated` so the page reads the game afresh. Only on the coach's own copy
 * (`own`): another coach's, opened from a playlist they shared, is warned about
 * and left alone.
 */
export function useStatsCheck(
  match: StoredMatch,
  onUpdated: () => void,
): { check: FeedCheck | null; updating: boolean; update: () => Promise<void>; own: boolean } {
  const leagues = useLeagues();
  const { user } = useAuth();
  // Another coach's copy, opened from a playlist they shared: it can be read and warned about, not changed.
  const own = !match.ownerId || match.ownerId === user?.id;
  const competitionId = seasonOf(match, leagues)?.competitionId ?? null;
  const gameId = geniusGameId(match);
  const stored = match.statsCheck ?? null;
  const [read, setRead] = useState<FeedCheck | null>(() => readThisSession.get(match.id) ?? null);
  const [updating, setUpdating] = useState(false);
  const ask = !match.isDemo && gameId !== null && competitionId !== null && !stored?.ok;

  useEffect(() => {
    if (!ask || readThisSession.has(match.id)) return;
    let cancelled = false;
    void (async () => {
      const res = await getGeniusMatch(createClient(), competitionId!, Number(gameId));
      if (!res.ok) return;
      const live = normalizeGeniusActions(res.data.actions, homeCompetitor(res.data.fixture)?.teamId ?? 0);
      const check = copyStatsCheck(res.data.feedCheck, live, match.events);
      if (!check) return; // An older function: nothing known.
      readThisSession.set(match.id, check);
      if (own && !sameFeedCheck(check, stored)) {
        await saveGameReadings(match.id, { statsCheck: check });
        if (!check.ok) trackEvent("stats_check_flagged", { kinds: check.issues.map((i) => i.kind).join(",") });
      }
      if (!cancelled) setRead(check);
    })();
    return () => {
      cancelled = true;
    };
    // Keyed by the game and its plays; the read itself is remembered per run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match.id, match.events.length, ask, competitionId, own]);

  const update = useCallback(async () => {
    if (!own || competitionId === null || gameId === null || updating) return;
    setUpdating(true);
    try {
      const { statsCheck } = await refreshGameStats(createClient(), match, competitionId);
      if (statsCheck) readThisSession.set(match.id, statsCheck);
      else readThisSession.delete(match.id);
      setRead(statsCheck);
      trackEvent("stats_updated", { ok: statsCheck?.ok ?? null });
      onUpdated();
    } finally {
      setUpdating(false);
    }
  }, [own, competitionId, gameId, updating, match, onUpdated]);

  return { check: read ?? stored, updating, update, own };
}
