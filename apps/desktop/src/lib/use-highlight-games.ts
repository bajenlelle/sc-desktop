/**
 * The games the Highlights pages cut from: the space's own games with their plays, which of their videos are on
 * this computer, and who the account is as a player (`my_players`). Kept per space for the session, so going from
 * the list to a highlight and back shows them at once; every mount reads them again behind what's shown.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { myGames, playersInGames, type GamePlayer, type MyGame } from "@scoutable/shared/lib/highlight-games";
import { getMyPlayer, setMyPlayer, type MyPlayer } from "@scoutable/shared/lib/my-player-db";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { trackEvent } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import { listEventsForMatches, listMatchesLight } from "@/lib/matches-db";
import { Sentry } from "@/lib/sentry";
import { createClient } from "@/lib/supabase/client";
import { probeMatches } from "@/lib/video-probe";

export interface HighlightGames {
  games: StoredMatch[];
  /** Games whose video file isn't on this computer (or can't be read). */
  missingVideo: Set<string>;
  player: MyPlayer | null;
}

const loaded = new Map<string, HighlightGames>();

async function load(orgId: string): Promise<HighlightGames> {
  const [list, player] = await Promise.all([listMatchesLight(orgId, { ownOnly: true }), getMyPlayer(createClient())]);
  const active = list.filter((m) => !m.archivedAt && !m.isDemo);
  const events = await listEventsForMatches(active.map((m) => m.id));
  const games = active.map((m) => ({ ...m, events: events[m.id] ?? [] }));
  const status = await probeMatches(games);
  return { games, missingVideo: new Set([...status].filter(([, s]) => s !== "ok").map(([id]) => id)), player };
}

export function useHighlightGames() {
  const { activeOrgId } = useAuth();
  const [data, setData] = useState<HighlightGames | null>(() => (activeOrgId ? (loaded.get(activeOrgId) ?? null) : null));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!activeOrgId) return;
    let cancelled = false;
    setData(loaded.get(activeOrgId) ?? null);
    setFailed(false);
    load(activeOrgId)
      .then((next) => {
        loaded.set(activeOrgId, next);
        if (!cancelled) setData(next);
      })
      .catch((err) => {
        Sentry.captureException(err, { tags: { feature: "highlights", step: "load" } });
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrgId]);

  const players: GamePlayer[] = useMemo(() => playersInGames(data?.games ?? []), [data]);
  const mine: MyGame[] = useMemo(() => (data?.player ? myGames(data.games, data.player.personId) : []), [data]);

  const choosePlayer = useCallback(
    async (p: GamePlayer) => {
      const next: MyPlayer = { personId: p.personId, name: p.name, number: p.number };
      const changed = !!data?.player && data.player.personId !== p.personId;
      await setMyPlayer(createClient(), next);
      setData((d) => {
        if (!d) return d;
        const updated = { ...d, player: next };
        if (activeOrgId) loaded.set(activeOrgId, updated);
        return updated;
      });
      trackEvent("highlight_player_set", { changed });
    },
    [data, activeOrgId],
  );

  return { loading: !data && !failed, failed, games: data?.games ?? [], missingVideo: data?.missingVideo ?? new Set<string>(), player: data?.player ?? null, players, mine, choosePlayer };
}
