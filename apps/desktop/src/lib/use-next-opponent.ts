import { useEffect, useState } from "react";
import type { ReportGame } from "@scoutable/shared/lib/report-draft";
import { nextOpponent } from "@/lib/team-report";
import { useLeagues } from "@/lib/use-leagues";
import { useSpaceTeam } from "@/lib/use-my-team-ids";

export type NextOpponent = { competitionId: number; teamId: number; name: string; game: ReportGame };

/**
 * The space's next opponent and the game (lib/team-report.ts, nextOpponent, over the cached league reads),
 * read once `enabled`: undefined while it is read, null when the space has no team or no game to come.
 */
export function useNextOpponent(enabled = true): NextOpponent | null | undefined {
  const spaceTeamId = useSpaceTeam()?.id ?? null;
  const leagues = useLeagues();
  const [next, setNext] = useState<{ for: string; value: NextOpponent | null } | null>(null);
  useEffect(() => {
    if (!enabled || !spaceTeamId || leagues.length === 0 || next?.for === spaceTeamId) return;
    let cancelled = false;
    nextOpponent(spaceTeamId, leagues)
      .then((value) => !cancelled && setNext({ for: spaceTeamId, value }))
      .catch(() => !cancelled && setNext({ for: spaceTeamId, value: null }));
    return () => {
      cancelled = true;
    };
  }, [enabled, spaceTeamId, leagues, next?.for]);
  if (!spaceTeamId) return null;
  return next?.for === spaceTeamId ? next.value : undefined;
}
