import { describe, expect, it } from "vitest";
import { readLeagueData, writeLeagueData, type StoredLeague } from "../league-data-cache";
import type { GeniusFixture } from "../genius";

function memoryStorage(limitChars = Infinity) {
  const data = new Map<string, string>();
  const used = () => [...data.values()].reduce((n, v) => n + v.length, 0);
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      const before = data.get(key)?.length ?? 0;
      if (used() - before + value.length > limitChars) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

const fixture = (matchId: number) => ({ matchId, matchTimeUTC: "2026-12-01 18:00:00", matchStatus: "COMPLETE" }) as GeniusFixture;
const league = (at: number, n = 1): StoredLeague => ({
  at,
  season: { games: [], standings: [], fetchedAt: "2026-12-01T00:00:00Z" },
  fixtures: Array.from({ length: n }, (_, i) => fixture(i + 1)),
});

describe("league data on the device", () => {
  it("gives back what was kept", () => {
    const storage = memoryStorage();
    writeLeagueData(storage, 49176, league(5, 2));
    expect(readLeagueData(storage, 49176)).toEqual(league(5, 2));
    expect(readLeagueData(storage, 48974)).toBeNull();
  });

  it("keeps a competition without a season", () => {
    const storage = memoryStorage();
    writeLeagueData(storage, 1, { at: 1, season: null, fixtures: [] });
    expect(readLeagueData(storage, 1)).toEqual({ at: 1, season: null, fixtures: [] });
  });

  it("reads nothing from a broken or foreign copy", () => {
    const storage = memoryStorage();
    storage.setItem("scoutable_league_data_v1:1", "{not json");
    storage.setItem("scoutable_league_data_v1:2", JSON.stringify({ at: 1, season: { games: "x" }, fixtures: [] }));
    storage.setItem("scoutable_league_data_v1:3", JSON.stringify({ season: null, fixtures: [] }));
    expect(readLeagueData(storage, 1)).toBeNull();
    expect(readLeagueData(storage, 2)).toBeNull();
    expect(readLeagueData(storage, 3)).toBeNull();
    expect(readLeagueData(null, 1)).toBeNull();
  });

  it("keeps the newest competitions and drops the oldest", () => {
    const storage = memoryStorage();
    for (const id of [1, 2, 3, 4]) writeLeagueData(storage, id, league(id), 3);
    expect(readLeagueData(storage, 1)).toBeNull();
    expect([2, 3, 4].map((id) => readLeagueData(storage, id)?.at)).toEqual([2, 3, 4]);
    // Writing one again makes it the newest: the next drop takes another.
    writeLeagueData(storage, 2, league(20), 3);
    writeLeagueData(storage, 5, league(5), 3);
    expect(readLeagueData(storage, 3)).toBeNull();
    expect(readLeagueData(storage, 2)?.at).toBe(20);
  });

  it("makes room in a full store from the oldest, never the one being written", () => {
    const one = JSON.stringify(league(1, 3)).length;
    const storage = memoryStorage(one * 2 + 200);
    writeLeagueData(storage, 1, league(1, 3));
    writeLeagueData(storage, 2, league(2, 3));
    writeLeagueData(storage, 3, league(3, 3));
    expect(readLeagueData(storage, 1)).toBeNull();
    expect(readLeagueData(storage, 3)?.at).toBe(3);
  });

  it("gives up quietly when even one doesn't fit", () => {
    const storage = memoryStorage(10);
    expect(() => writeLeagueData(storage, 1, league(1, 50))).not.toThrow();
    expect(readLeagueData(storage, 1)).toBeNull();
  });
});
