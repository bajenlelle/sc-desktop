import { useCallback, useEffect, useMemo, useState } from "react";
import type { GeniusFixture } from "@scoutable/shared/lib/genius";
import { leagueSeason, type LeagueSeason } from "@scoutable/shared/lib/league-season";
import type { SeasonPayload } from "@scoutable/shared/lib/season-payload";
import { forgetLeague, loadFixtures, loadSeason, peekLeague } from "@/lib/league-data";

/**
 * "none": no competition asked for. "unavailable": the competition has no team
 * statistics, or the genius function predates the season action.
 */
export type LeagueStatus = "none" | "reading" | "ready" | "unavailable" | "failed";

export interface LeagueState {
  status: LeagueStatus;
  payload: SeasonPayload | null;
  fixtures: GeniusFixture[];
  league: LeagueSeason | null;
  retry: () => void;
}

interface Shown {
  for: number | null;
  status: LeagueStatus;
  payload: SeasonPayload | null;
  fixtures: GeniusFixture[];
}

function shownOf(competitionId: number, payload: SeasonPayload | null, fixtures: GeniusFixture[]): Shown {
  const empty = !payload || (payload.games.length === 0 && payload.standings.length === 0);
  return { for: competitionId, status: empty ? "unavailable" : "ready", payload, fixtures };
}

/**
 * A competition's season and fixtures, and the league-wide reading of them (league-season.ts). A league seen
 * before (in memory or on the device, league-data.ts) is drawn in the same render that asks for it, with no
 * skeleton, and read again behind it when old; what lands replaces it only when it differs.
 */
export function useLeague(competitionId: number | null): LeagueState {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Shown>({ for: null, status: "none", payload: null, fixtures: [] });

  useEffect(() => {
    if (competitionId === null) return;
    let cancelled = false;
    const seen = peekLeague(competitionId);
    setState((s) => (s.for === competitionId && s.status !== "failed" ? s : seen ? shownOf(competitionId, seen.season, seen.fixtures) : { for: competitionId, status: "reading", payload: null, fixtures: [] }));
    Promise.all([loadSeason(competitionId), loadFixtures(competitionId)])
      .then(([payload, fixtures]) => {
        if (cancelled) return;
        setState((s) => (s.for === competitionId && s.payload === payload && s.fixtures === fixtures ? s : shownOf(competitionId, payload, fixtures)));
      })
      .catch(() => {
        // Whatever is on screen stays; with nothing on screen, say so.
        if (!cancelled) setState((s) => (s.for === competitionId && s.status !== "reading" ? s : { for: competitionId, status: "failed", payload: null, fixtures: [] }));
      });
    return () => {
      cancelled = true;
    };
  }, [competitionId, attempt]);

  const retry = useCallback(() => {
    if (competitionId !== null) forgetLeague(competitionId);
    setAttempt((a) => a + 1);
  }, [competitionId]);

  // Before the effect has run for a new competition: what memory or the device holds, drawn now.
  const shown = useMemo((): Shown | null => {
    if (competitionId === null) return null;
    if (state.for === competitionId) return state;
    const seen = peekLeague(competitionId);
    return seen ? shownOf(competitionId, seen.season, seen.fixtures) : null;
  }, [competitionId, state]);
  const payload = shown?.payload ?? null;
  const league = useMemo(() => (payload ? leagueSeason(payload) : null), [payload]);
  if (competitionId === null) return { status: "none", payload: null, fixtures: [], league: null, retry };
  if (!shown) return { status: "reading", payload: null, fixtures: [], league: null, retry };
  return { status: shown.status, payload, fixtures: shown.fixtures, league: shown.status === "ready" ? league : null, retry };
}
