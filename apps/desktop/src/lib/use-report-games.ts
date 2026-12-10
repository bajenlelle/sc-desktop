import { useEffect, useState } from "react";
import { reportGameFacts, type ReportGameFacts, type ReportListItem } from "@scoutable/shared/lib/scouting-report-list";
import { loadFixtures } from "@/lib/league-data";

/**
 * Each listed report's game as the league's fixtures have it (the opponent's crest, and the result once it
 * is played), by playlist id. Read after the list has drawn, one cached fixture read per competition
 * (lib/league-data.ts); a competition that can't be read leaves its reports without.
 */
export function useReportGames(items: readonly ReportListItem[]): ReadonlyMap<string, ReportGameFacts> {
  const [facts, setFacts] = useState<ReadonlyMap<string, ReportGameFacts>>(new Map());
  const key = items
    .filter((i) => i.team && i.game)
    .map((i) => `${i.playlistId}:${i.team!.competitionId}:${i.team!.teamId}:${i.game!.id}`)
    .join(",");
  useEffect(() => {
    const withGame = items.filter((i) => i.team && i.game);
    if (withGame.length === 0) return;
    let current = true;
    const competitions = [...new Set(withGame.map((i) => i.team!.competitionId))];
    void Promise.all(
      competitions.map((c) =>
        loadFixtures(c)
          .then((fixtures) => ({ c, fixtures }))
          .catch(() => ({ c, fixtures: [] })),
      ),
    ).then((lists) => {
      if (!current) return;
      const byCompetition = new Map(lists.map((l) => [l.c, l.fixtures]));
      const next = new Map<string, ReportGameFacts>();
      for (const i of withGame) {
        const f = reportGameFacts(byCompetition.get(i.team!.competitionId) ?? [], i.game!, i.team!.teamId);
        if (f) next.set(i.playlistId, f);
      }
      setFacts(next);
    });
    return () => {
      current = false;
    };
    // The key holds everything read from the items.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return facts;
}
