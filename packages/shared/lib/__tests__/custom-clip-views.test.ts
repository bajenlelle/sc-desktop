import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  clipViewKey,
  customClipViewKey,
  listMyCustomClipViews,
  markCustomClipWatched,
  watchedState,
} from "../clip-views-db";
import { itemViewKey, playableItems, toFeedPlaylists } from "../playlist-feed";
import { collectReferencedCustomClips } from "../playlist-matches";
import { setDbErrorReporter } from "../report";
import type { CustomClip } from "../custom-clip";
import type { Playlist } from "../../types/match";

const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "22222222-2222-4222-8222-222222222222";

/** A client whose one table answers `result`, recording what was asked of it. */
function client(result: { data?: unknown; error?: { code: string; message: string } | null }, uid: string | null = "u1") {
  const calls: { table: string; op: string; args: unknown[] }[] = [];
  const chain = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const op of ["select", "eq", "upsert"]) {
      q[op] = (...args: unknown[]) => {
        calls.push({ table, op, args });
        return q;
      };
    }
    q.then = (resolve: (v: unknown) => void) => resolve({ data: result.data ?? null, error: result.error ?? null });
    return q;
  };
  const supabase = {
    auth: { getSession: vi.fn().mockResolvedValue({ data: { session: uid ? { user: { id: uid } } : null }, error: null }) },
    from: (table: string) => chain(table),
  } as unknown as SupabaseClient;
  return { supabase, calls };
}

afterEach(() => setDbErrorReporter(() => {}));

describe("customClipViewKey", () => {
  it("keys a custom clip's watch by playlist and clip, apart from a play's", () => {
    expect(customClipViewKey("pl1", C1)).toBe(`pl1:c:${C1}`);
    expect(customClipViewKey("pl1", C1)).not.toBe(customClipViewKey("pl2", C1));
    // A play's key always has a match and a number after the playlist.
    expect(customClipViewKey("pl1", C1)).not.toBe(clipViewKey("pl1", "c", 1));
  });

  it("is the key the feed and the watch list count by", () => {
    expect(itemViewKey("pl1", { type: "custom", matchId: "m1", clipId: C1 })).toBe(customClipViewKey("pl1", C1));
    expect(itemViewKey("pl1", { type: "clip", matchId: "m1", eventId: 4 })).toBe(clipViewKey("pl1", "m1", 4));
  });
});

describe("watchedState", () => {
  it("joins both kinds of marks, and the newest watch per playlist", () => {
    const { keys, lastWatched } = watchedState(
      [{ playlistId: "pl1", matchId: "m1", eventId: 4, watchedAt: "2026-12-10T10:00:00Z" }],
      [
        { playlistId: "pl1", clipId: C1, watchedAt: "2026-12-11T09:00:00Z" },
        { playlistId: "pl2", clipId: C2, watchedAt: "2026-12-09T09:00:00Z" },
      ],
    );
    expect(keys).toEqual([clipViewKey("pl1", "m1", 4), customClipViewKey("pl1", C1), customClipViewKey("pl2", C2)]);
    expect(lastWatched).toEqual(new Map([["pl1", "2026-12-11T09:00:00Z"], ["pl2", "2026-12-09T09:00:00Z"]]));
  });
});

describe("listMyCustomClipViews", () => {
  it("reads the user's own marks", async () => {
    const { supabase, calls } = client({ data: [{ playlist_id: "pl1", custom_clip_id: C1, watched_at: "2026-12-11T09:00:00Z" }] });
    await expect(listMyCustomClipViews(supabase)).resolves.toEqual([{ playlistId: "pl1", clipId: C1, watchedAt: "2026-12-11T09:00:00Z" }]);
    expect(calls).toContainEqual({ table: "custom_clip_views", op: "eq", args: ["user_id", "u1"] });
  });

  it("reads nothing, quietly, from a database without the table", async () => {
    const report = vi.fn();
    setDbErrorReporter(report);
    for (const code of ["PGRST205", "42P01"]) {
      const { supabase } = client({ error: { code, message: "missing" } });
      await expect(listMyCustomClipViews(supabase)).resolves.toEqual([]);
    }
    expect(report).not.toHaveBeenCalled();
  });

  it("reports any other failure, and reads nothing", async () => {
    const report = vi.fn();
    setDbErrorReporter(report);
    const { supabase } = client({ error: { code: "42501", message: "denied" } });
    await expect(listMyCustomClipViews(supabase)).resolves.toEqual([]);
    expect(report).toHaveBeenCalledOnce();
  });

  it("reads nothing signed out", async () => {
    const { supabase, calls } = client({ data: [] }, null);
    await expect(listMyCustomClipViews(supabase)).resolves.toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("markCustomClipWatched", () => {
  it("upserts the mark on the table's key, leaving an existing one as it is", async () => {
    const { supabase, calls } = client({});
    await markCustomClipWatched(supabase, "pl1", C1);
    expect(calls).toEqual([
      {
        table: "custom_clip_views",
        op: "upsert",
        args: [{ user_id: "u1", playlist_id: "pl1", custom_clip_id: C1 }, { onConflict: "user_id,playlist_id,custom_clip_id", ignoreDuplicates: true }],
      },
    ]);
  });

  it("does nothing, quietly, on a database without the table", async () => {
    const report = vi.fn();
    setDbErrorReporter(report);
    const { supabase } = client({ error: { code: "PGRST205", message: "missing" } });
    await expect(markCustomClipWatched(supabase, "pl1", C1)).resolves.toBeUndefined();
    expect(report).not.toHaveBeenCalled();
  });
});

describe("the feed counts custom clips", () => {
  const clip = (id: string): CustomClip => ({
    id,
    userId: "coach",
    orgId: "org",
    matchId: "m1",
    start: 1,
    end: 9,
    anchorEventId: null,
    anchorAt: null,
    anchorIsKey: false,
    edgesSet: false,
    name: null,
    players: [],
    createdAt: "",
    updatedAt: "",
  });
  const pl: Playlist = {
    id: "pl1",
    name: "Defence",
    createdBy: "coach",
    items: [
      { type: "clip", matchId: "m1", eventId: 4, r2Url: "https://r2.example/a.mp4" },
      { type: "custom", matchId: "m1", clipId: C1, r2Url: "https://r2.example/b.mp4" },
      { type: "custom", matchId: "m1", clipId: C2 },
    ],
  };
  const ctx = { userId: "u1", lastWatched: new Map(), memberMap: new Map(), teamMap: new Map(), directPlaylistIds: new Set<string>() };

  it("counts the shipped ones, watched by their own key", () => {
    const [f] = toFeedPlaylists([pl], { ...ctx, clipViews: new Set([customClipViewKey("pl1", C1)]) });
    expect(f).toMatchObject({ clipCount: 2, watchedCount: 1 });
  });

  it("leaves out one that couldn't be read when it knows which were", () => {
    const [f] = toFeedPlaylists([pl], { ...ctx, clipViews: new Set(), customById: new Map() });
    expect(f).toMatchObject({ clipCount: 1, watchedCount: 0 });
    expect(playableItems(pl, new Map([[C1, clip(C1)]])).length).toBe(2);
  });
});

describe("collectReferencedCustomClips", () => {
  it("names each shipped custom clip once, across playlists", () => {
    const a: Playlist = { id: "a", name: "A", items: [
      { type: "custom", matchId: "m1", clipId: C1, r2Url: "https://r2.example/1.mp4" },
      { type: "custom", matchId: "m1", clipId: C2 },
      { type: "clip", matchId: "m1", eventId: 3, r2Url: "https://r2.example/3.mp4" },
    ] };
    const b: Playlist = { id: "b", name: "B", items: [{ type: "custom", matchId: "m1", clipId: C1, r2Url: "https://r2.example/1.mp4" }] };
    expect(collectReferencedCustomClips([a, b])).toEqual([C1]);
  });
});
