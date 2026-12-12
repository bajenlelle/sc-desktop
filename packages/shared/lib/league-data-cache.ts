/**
 * A league's season and fixture list kept on the device (docs/teams.md, "What it reads and when"), so Teams and
 * a team's page draw at once on a league seen before, after a restart too, and revalidate behind. League-wide
 * data, the same for every user: nothing personal is kept. Newest first, at most LEAGUE_DATA_KEEP competitions
 * (about 200 KB each). A full or blocked store only means the next open reads the network.
 */
import type { GeniusFixture } from "./genius";
import type { SeasonPayload } from "./season-payload";
import type { StorageLike } from "./league-catalog-cache";

/** Bump when SeasonPayload or the fixtures' shape changes in a way old copies can't be read as. */
const PREFIX = "scoutable_league_data_v1";
const INDEX_KEY = PREFIX;
export const LEAGUE_DATA_KEEP = 8;

export interface StoredLeague {
  /** When it was read from the network (ms since the epoch). */
  at: number;
  /** null: the competition has no season (a genius function that predates the season action). */
  season: SeasonPayload | null;
  fixtures: GeniusFixture[];
}

interface Removable extends StorageLike {
  removeItem?(key: string): void;
}

const keyOf = (competitionId: number) => `${PREFIX}:${competitionId}`;

function readIndex(storage: StorageLike): number[] {
  try {
    const list = JSON.parse(storage.getItem(INDEX_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x): x is number => Number.isInteger(x)) : [];
  } catch {
    return [];
  }
}

function isSeason(x: unknown): x is SeasonPayload {
  const s = x as SeasonPayload | null;
  return !!s && typeof s === "object" && Array.isArray(s.games) && Array.isArray(s.standings) && typeof s.fetchedAt === "string";
}

/** What the device holds for a competition, or null when nothing usable is there. */
export function readLeagueData(storage: StorageLike | null | undefined, competitionId: number): StoredLeague | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(keyOf(competitionId));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<StoredLeague> | null;
    if (!value || typeof value.at !== "number" || !Array.isArray(value.fixtures)) return null;
    if (value.season !== null && !isSeason(value.season)) return null;
    return { at: value.at, season: value.season, fixtures: value.fixtures };
  } catch {
    return null;
  }
}

/** Keeps a competition's data, newest first, dropping the oldest past `keep` (and to make room when the store is full). */
export function writeLeagueData(
  storage: Removable | null | undefined,
  competitionId: number,
  value: StoredLeague,
  keep: number = LEAGUE_DATA_KEEP,
): void {
  if (!storage) return;
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    return;
  }
  const index = [competitionId, ...readIndex(storage).filter((id) => id !== competitionId)];
  const drop = (id: number) => {
    try {
      storage.removeItem?.(keyOf(id));
    } catch {
      // Nothing to do: the next write tries again.
    }
  };
  while (index.length > keep) drop(index.pop()!);
  // A full store: give up the oldest until it fits, never the one being written.
  for (;;) {
    try {
      storage.setItem(keyOf(competitionId), text);
      storage.setItem(INDEX_KEY, JSON.stringify(index));
      return;
    } catch {
      if (index.length <= 1) return;
      drop(index.pop()!);
      try {
        storage.setItem(INDEX_KEY, JSON.stringify(index));
      } catch {
        return;
      }
    }
  }
}
