import type { GeniusFixture } from "@scoutable/shared/lib/genius";
import { getGeniusFixtures, getGeniusMatch, getGeniusSeason, type GeniusMatchData, type GeniusResult } from "@scoutable/shared/lib/genius-client";
import { keepIfSame } from "@scoutable/shared/lib/keep-if-same";
import { readLeagueData, writeLeagueData } from "@scoutable/shared/lib/league-data-cache";
import type { SeasonPayload } from "@scoutable/shared/lib/season-payload";
import { createClient } from "@/lib/supabase/client";

/**
 * A competition's season and fixture list, as the game's Stats view, the Teams pages and reports read them
 * (docs/teams.md, "What it reads and when"). In memory and on the device (league-data-cache.ts): a league seen
 * before is there at once, after a restart too, and is read again when older than TTL_MS. A read that fails
 * keeps what was there; with nothing there, it fails and the next call asks again. The `genius` function caches
 * both and serves its copy at once, refreshing it behind.
 */
const TTL_MS = 30 * 60 * 1000;

interface Entry<T> {
  /** When the value was read (or the read began). */
  at: number;
  value: Promise<T>;
  /** The value once known, for drawing without waiting; kept while a newer read is out. */
  known?: { v: T };
}

const seasons = new Map<number, Entry<SeasonPayload | null>>();
const fixtureLists = new Map<number, Entry<GeniusFixture[]>>();
const storage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

/** Puts the device's copy in memory when memory has nothing yet; it reads as old as it is. */
function fromDevice(competitionId: number): void {
  if (seasons.has(competitionId) && fixtureLists.has(competitionId)) return;
  const kept = readLeagueData(storage(), competitionId);
  if (!kept) return;
  if (!seasons.has(competitionId)) seasons.set(competitionId, { at: kept.at, value: Promise.resolve(kept.season), known: { v: kept.season } });
  if (!fixtureLists.has(competitionId))
    fixtureLists.set(competitionId, { at: kept.at, value: Promise.resolve(kept.fixtures), known: { v: kept.fixtures } });
}

/** Writes both halves to the device once both are known from the network, after the page has drawn. */
function keep(competitionId: number): void {
  const s = seasons.get(competitionId);
  const f = fixtureLists.get(competitionId);
  if (!s?.known || !f?.known) return;
  const value = { at: Math.min(s.at, f.at), season: s.known.v, fixtures: f.known.v };
  setTimeout(() => writeLeagueData(storage(), competitionId, value), 0);
}

function read<T>(map: Map<number, Entry<T>>, competitionId: number, fetch: () => Promise<T>): Promise<T> {
  fromDevice(competitionId);
  const before = map.get(competitionId);
  if (before && Date.now() - before.at < TTL_MS) return before.value;
  const entry: Entry<T> = { at: Date.now(), value: null as unknown as Promise<T>, known: before?.known };
  entry.value = fetch().then(
    (v) => {
      // The same data as before keeps the old objects, so a page drawn from them doesn't redraw.
      const value = before?.known ? keepIfSame(before.known.v, v) : v;
      entry.known = { v: value };
      keep(competitionId);
      return value;
    },
    (e) => {
      if (before?.known) {
        entry.at = before.at; // still old: the next call tries again
        return before.known.v;
      }
      if (map.get(competitionId) === entry) map.delete(competitionId);
      throw e;
    },
  );
  map.set(competitionId, entry);
  return entry.value;
}

/** The competition's season; null from a genius function that predates the season action. */
export function loadSeason(competitionId: number): Promise<SeasonPayload | null> {
  return read(seasons, competitionId, async () => {
    const res = await getGeniusSeason(createClient(), competitionId);
    if (!res.ok && res.error === "unknown_action") return null;
    if (!res.ok) throw new Error(`season: ${res.error}`);
    return res.data;
  });
}

/** The competition's fixture list, every game played or to come. */
export function loadFixtures(competitionId: number): Promise<GeniusFixture[]> {
  return read(fixtureLists, competitionId, async () => {
    const res = await getGeniusFixtures(createClient(), competitionId, { staleOk: true });
    if (!res.ok) throw new Error(`fixtures: ${res.error}`);
    return res.data.fixtures ?? [];
  });
}

/** What memory or the device holds for a competition right now, both halves or nothing; no network. */
export function peekLeague(competitionId: number): { season: SeasonPayload | null; fixtures: GeniusFixture[] } | null {
  fromDevice(competitionId);
  const s = seasons.get(competitionId)?.known;
  const f = fixtureLists.get(competitionId)?.known;
  return s && f ? { season: s.v, fixtures: f.v } : null;
}

/** Starts reading a competition the coach may open next (every league in the open league menu); free when it's fresh. */
export function prefetchLeague(competitionId: number): void {
  void loadSeason(competitionId).catch(() => {});
  void loadFixtures(competitionId).catch(() => {});
}

/** Forgets what memory holds of a competition, so Try again asks the function afresh. */
export function forgetLeague(competitionId: number): void {
  seasons.delete(competitionId);
  fixtureLists.delete(competitionId);
}

const matchReads = new Map<number, Promise<GeniusResult<GeniusMatchData>>>();

/**
 * A league game from the `genius` function (its cache, else the league's feed once). Reads of one game asked for
 * while one is out share it: a team's page reads its newest game for shirt numbers and for lineups at once.
 */
export function readMatch(competitionId: number, matchId: number): Promise<GeniusResult<GeniusMatchData>> {
  const out = matchReads.get(matchId);
  if (out) return out;
  const read = getGeniusMatch(createClient(), competitionId, matchId);
  matchReads.set(matchId, read);
  const done = () => {
    if (matchReads.get(matchId) === read) matchReads.delete(matchId);
  };
  read.then(done, done);
  return read;
}
