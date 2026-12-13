import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listPlaysByKeys } from "../matches-db";

/** A play row as play_by_play_events holds it, for the columns the converter reads. */
function playRow(matchId: string, eventId: number) {
  return {
    id: eventId,
    match_id: matchId,
    event_id: eventId,
    type: "2pt",
    sub_type: null,
    period: 1,
    game_clock_time: "09:00",
    real_world_time: null,
    is_successful: 1,
    player: null,
    event_team: null,
    qualifiers: [],
  };
}

/** A client whose table answers only the rows of the asked game and ids, and records each query. */
function client(table: Record<string, number[]>, fail?: string) {
  const queries: { matchId: string; ids: number[] }[] = [];
  const c = {
    from() {
      const q: { matchId?: string; ids?: number[] } = {};
      const b: Record<string, unknown> = {
        select() { return b; },
        eq(col: string, val: string) { if (col === "match_id") q.matchId = val; return b; },
        in(col: string, vals: number[]) { if (col === "event_id") q.ids = vals; return b; },
        then: (r: (x: unknown) => unknown) => {
          queries.push({ matchId: q.matchId!, ids: q.ids! });
          if (q.matchId === fail) return Promise.resolve({ data: null, error: { message: "boom" } }).then(r);
          const rows = (table[q.matchId!] ?? []).filter((e) => q.ids!.includes(e)).map((e) => playRow(q.matchId!, e));
          return Promise.resolve({ data: rows, error: null }).then(r);
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;
  return { c, queries };
}

describe("listPlaysByKeys", () => {
  it("asks one game per query, so ids that repeat across games never multiply", async () => {
    const { c, queries } = client({ g1: [1, 2, 3], g2: [1, 2, 3] });
    const plays = await listPlaysByKeys(c, ["g1:1", "g1:3", "g2:2", "g2:2", "g3:9", "bad"]);
    expect([...plays.keys()].sort()).toEqual(["g1:1", "g1:3", "g2:2"]);
    expect(queries.map((q) => q.matchId).sort()).toEqual(["g1", "g2", "g3"]);
    expect(queries.find((q) => q.matchId === "g1")!.ids.sort()).toEqual([1, 3]);
    expect(queries.find((q) => q.matchId === "g2")!.ids).toEqual([2]);
  });

  it("slices a game's ids under the row cap", async () => {
    const ids = Array.from({ length: 650 }, (_, i) => i + 1);
    const { c, queries } = client({ g1: ids });
    const plays = await listPlaysByKeys(c, ids.map((i) => `g1:${i}`));
    expect(plays.size).toBe(650);
    expect(queries.map((q) => q.ids.length)).toEqual([300, 300, 50]);
  });

  it("throws when a read fails", async () => {
    const { c } = client({ g1: [1] }, "g2");
    await expect(listPlaysByKeys(c, ["g1:1", "g2:1"])).rejects.toThrow("boom");
  });

  it("reads nothing for no keys", async () => {
    const { c, queries } = client({});
    expect((await listPlaysByKeys(c, [])).size).toBe(0);
    expect(queries).toEqual([]);
  });
});
