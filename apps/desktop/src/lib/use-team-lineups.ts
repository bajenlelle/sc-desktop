import { useEffect, useMemo, useRef, useState } from "react";
import { homeCompetitor, normalizeGeniusActions } from "@scoutable/shared/lib/genius";
import { seasonLineups, type SeasonGame, type SeasonLineups } from "@scoutable/shared/lib/season-lineups";
import type { TeamGameRow } from "@scoutable/shared/lib/team-schedule";
import type { PlayByPlayEvent } from "@scoutable/shared/types/match";
import type { LineupPeople, LineupPerson } from "@/components/game/stats/lineup-parts";
import { readMatch } from "@/lib/league-data";

/** Reads out at once; the next starts as one lands, so a slow game holds up no other. Newest first. */
const READS = 4;
/** Games kept in memory; a game played is the same game forever, so only room limits it. */
const KEEP = 80;

interface ReadGame {
  events: PlayByPlayEvent[];
  people: Array<[number, LineupPerson]>;
}

// Module scope: a team's page is visited again and again while scouting, and
// every Teams page shares one league. A failed read is forgotten so Try again asks afresh.
const games = new Map<number, Promise<ReadGame | null>>();

/** A league game's plays from the `genius` function (its cache, else the league's feed once); null when it has none. */
function readGame(competitionId: number, matchId: number): Promise<ReadGame | null> {
  const hit = games.get(matchId);
  if (hit) {
    games.delete(matchId);
    games.set(matchId, hit);
    return hit;
  }
  const read = (async () => {
    const res = await readMatch(competitionId, matchId);
    if (!res.ok) throw new Error(`match: ${res.error}`);
    const { fixture, actions, players, pbpStatus } = res.data;
    if (pbpStatus === "empty" || actions.length === 0) return null;
    const homeTeamId = homeCompetitor(fixture)?.teamId ?? 0;
    return {
      events: normalizeGeniusActions(actions, homeTeamId),
      people: players
        .filter((p) => p.isPlayer !== 0)
        .map((p): [number, LineupPerson] => [
          p.personId,
          { number: p.shirtNumber ?? "", name: `${p.firstName ?? ""} ${p.familyName ?? ""}`.trim(), family: p.familyName || p.firstName || "" },
        ]),
    };
  })();
  games.set(matchId, read);
  read.catch(() => {
    if (games.get(matchId) === read) games.delete(matchId);
  });
  while (games.size > KEEP) games.delete(games.keys().next().value!);
  return read;
}

export interface TeamLineups {
  /** none: no played game with play-by-play; reading: some are still out; ready: every game landed or failed. */
  status: "none" | "reading" | "ready";
  /** Games read so far, and how many there are. */
  read: number;
  of: number;
  /** Games whose plays couldn't be read. */
  failed: number;
  /** Reads the failed games again. */
  retry: () => void;
  /** The season, once every game is in; null before. */
  season: SeasonLineups | null;
  /** Names and numbers of everyone in the games. */
  people: LineupPeople;
}

/**
 * A team's season of lineups (docs/teams.md, "Lineups"): the play-by-play of
 * every game it has played in this competition, four reads out at a time, newest
 * first, through the `genius` function, added up by `seasonLineups` once all
 * are in. A read for a team the page has left never lands.
 */
export function useTeamLineups(competitionId: number | null, rows: readonly TeamGameRow[], key: string): TeamLineups {
  const played = useMemo(
    () => rows.filter((r) => r.status === "played" && r.importable).sort((a, b) => b.at.localeCompare(a.at) || b.matchId - a.matchId),
    [rows],
  );
  const ids = played.map((r) => r.matchId).join(",");
  const [state, setState] = useState<{ key: string; landed: Map<number, ReadGame | null>; failed: Set<number> }>({
    key: "",
    landed: new Map(),
    failed: new Set(),
  });
  const [attempt, setAttempt] = useState(0);
  const keyNow = useRef(key);
  keyNow.current = key;

  useEffect(() => {
    if (!competitionId || !ids) return;
    let cancelled = false;
    const live = () => !cancelled && keyNow.current === key;
    setState((s) => (s.key === key ? { ...s, failed: new Set() } : { key, landed: new Map(), failed: new Set() }));
    const todo = ids.split(",").map(Number);
    // What landed since the last frame, merged into state once a frame (games already read land together).
    let landedNow: Array<[number, ReadGame | null | "failed"]> = [];
    let frame = 0;
    const flush = () => {
      frame = 0;
      if (!live() || landedNow.length === 0) return;
      const batch = landedNow;
      landedNow = [];
      setState((s) => {
        const landed = new Map(s.landed);
        const failed = new Set(s.failed);
        for (const [id, game] of batch) {
          if (game === "failed") failed.add(id);
          else landed.set(id, game);
        }
        return { key, landed, failed };
      });
    };
    const land = (id: number, game: ReadGame | null | "failed") => {
      landedNow.push([id, game]);
      if (!frame) frame = requestAnimationFrame(flush);
    };
    let next = 0;
    const reader = async () => {
      while (next < todo.length && live()) {
        const id = todo[next++];
        try {
          land(id, await readGame(competitionId, id));
        } catch {
          land(id, "failed");
        }
      }
    };
    for (let i = 0; i < Math.min(READS, todo.length); i++) void reader();
    return () => {
      cancelled = true;
      if (frame) cancelAnimationFrame(frame);
    };
  }, [competitionId, ids, key, attempt]);

  const mine = state.key === key ? state : { landed: new Map<number, ReadGame | null>(), failed: new Set<number>() };
  const of = played.length;
  const read = mine.landed.size;
  const done = of > 0 && read + mine.failed.size >= of;

  const season = useMemo(() => {
    if (!done) return null;
    const list: SeasonGame[] = [];
    for (const r of played) {
      const g = mine.landed.get(r.matchId);
      if (g) list.push({ gameId: String(r.matchId), side: r.home ? 1 : 2, events: g.events });
    }
    return seasonLineups(list);
  }, [done, played, mine.landed]);

  const people = useMemo(() => {
    const out = new Map<number, LineupPerson>();
    for (const g of mine.landed.values()) for (const [id, p] of g?.people ?? []) out.set(id, p);
    return out;
  }, [mine.landed]);

  return {
    status: of === 0 ? "none" : done ? "ready" : "reading",
    read,
    of,
    failed: mine.failed.size,
    retry: () => setAttempt((a) => a + 1),
    season,
    people,
  };
}
