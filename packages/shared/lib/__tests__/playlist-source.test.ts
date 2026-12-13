import { describe, expect, it } from "vitest";
import type { Playlist, PlaylistClipItem, PlaylistCustomItem, PlaylistItem } from "../../types/match";
import { asInPlaylist, inPlaylistOrder, playlistClipIndex, recentSourcePlaylist, searchSourcePlaylists, clipsWithPlayers, withPlayersFirst, playKeysOf, sourcePlaylists, RECENT_PLAYLIST_MS } from "../playlist-source";

const play = (matchId: string, eventId: number, extra: Partial<PlaylistClipItem> = {}): PlaylistClipItem => ({ type: "clip", matchId, eventId, ...extra });
const own = (matchId: string, clipId: string, extra: Partial<PlaylistCustomItem> = {}): PlaylistCustomItem => ({ type: "custom", matchId, clipId, ...extra });
const card: PlaylistItem = { type: "text", id: "t1", text: "Keys", durationSeconds: 4 };
const list = (id: string, items: PlaylistItem[], extra: Partial<Playlist> = {}): Playlist => ({ id, name: id, items, ...extra });

describe("which playlists a report can take clips from", () => {
  it("leaves out reports, empty playlists and the one given, and puts the one last put into first", () => {
    const rows = sourcePlaylists(
      [
        list("old", [play("g1", 1)], { createdAt: "2026-12-01T10:00:00Z" }),
        list("report", [play("g1", 2)], { kind: "report", lastAddedAt: "2026-12-13T10:00:00Z" }),
        list("cards", [card], { lastAddedAt: "2026-12-13T09:00:00Z" }),
        list("fresh", [play("g2", 1), own("g1", "c1"), play("g2", 3)], { createdAt: "2026-11-01T10:00:00Z", lastAddedAt: "2026-12-13T11:00:00Z" }),
        list("self", [play("g1", 1)], { lastAddedAt: "2026-12-13T12:00:00Z" }),
        list("undated", [play("g3", 1)]),
      ],
      "self",
    );
    expect(rows.map((r) => r.playlist.id)).toEqual(["fresh", "old", "undated"]);
    expect(rows[0]).toMatchObject({ clips: 3, gameIds: ["g2", "g1"], activeAt: "2026-12-13T11:00:00Z" });
  });

  it("opens the newest by itself only when a clip went in within two hours", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    const rows = sourcePlaylists([list("a", [play("g", 1)], { lastAddedAt: new Date(now - RECENT_PLAYLIST_MS + 60_000).toISOString() })]);
    expect(recentSourcePlaylist(rows, now)?.playlist.id).toBe("a");
    const stale = sourcePlaylists([list("a", [play("g", 1)], { lastAddedAt: new Date(now - RECENT_PLAYLIST_MS - 60_000).toISOString() })]);
    expect(recentSourcePlaylist(stale, now)).toBeNull();
    expect(recentSourcePlaylist([], now)).toBeNull();
  });
});

describe("a playlist's clips", () => {
  const items: PlaylistItem[] = [card, play("g2", 7), own("g1", "c1"), play("g1", 3), play("g2", 7)];

  it("are keyed and placed in the playlist's order, cards and repeats left out", () => {
    const { byKey, position } = playlistClipIndex(items);
    expect([...position]).toEqual([["g2:7", 0], ["g1:c:c1", 1], ["g1:3", 2]]);
    expect(byKey.get("g1:3")).toEqual(play("g1", 3));
  });

  it("list rows in that order and only those it holds", () => {
    const { position } = playlistClipIndex(items);
    const rows = ["g1:3", "g1:9", "g1:c:c1", "g2:7"];
    expect(inPlaylistOrder(rows, (k) => k, position)).toEqual(["g2:7", "g1:c:c1", "g1:3"]);
  });

  it("go into the report as the playlist has them, without its file or group, in its order", () => {
    const source: PlaylistItem[] = [
      play("g2", 7, { preRollOffset: -2, note: "Watch the screen", r2Url: "https://x/a.mp4", groupId: "grp", drawings: [] }),
      own("g1", "c1", { postRollOffset: 1.5, slowMotion: [], r2Url: "https://x/b.mp4" }),
      play("g1", 3),
    ];
    const { byKey, position } = playlistClipIndex(source);
    const added = asInPlaylist([play("g1", 3), own("g1", "c1"), play("g2", 7), play("g9", 1)], byKey, position);
    expect(added).toEqual([
      play("g2", 7, { preRollOffset: -2, note: "Watch the screen", drawings: [] }),
      own("g1", "c1", { postRollOffset: 1.5, slowMotion: [] }),
      play("g1", 3),
      play("g9", 1),
    ]);
  });
});

describe("searching the playlists", () => {
  const rows = sourcePlaylists([
    list("a", [play("g", 1)], { name: "Alvik makes", lastAddedAt: "2026-12-13T10:00:00Z" }),
    list("b", [play("g", 2)], { name: "Fryshuset – Öppna skott", lastAddedAt: "2026-12-12T10:00:00Z" }),
    list("c", [play("g", 3)], { name: "Sollentuna makes vs COA", lastAddedAt: "2026-12-11T10:00:00Z" }),
  ]);
  it("finds every word in any order and case, accents ignored, keeping the order", () => {
    expect(searchSourcePlaylists(rows, "makes").map((r) => r.playlist.id)).toEqual(["a", "c"]);
    expect(searchSourcePlaylists(rows, "coa SOLLENTUNA").map((r) => r.playlist.id)).toEqual(["c"]);
    expect(searchSourcePlaylists(rows, "oppna").map((r) => r.playlist.id)).toEqual(["b"]);
    expect(searchSourcePlaylists(rows, "makes oppna")).toEqual([]);
  });
  it("lists them all for an empty query", () => {
    expect(searchSourcePlaylists(rows, "  ").map((r) => r.playlist.id)).toEqual(["a", "b", "c"]);
  });
});

describe("from a player's section", () => {
  const rows = sourcePlaylists([
    list("a", [play("g1", 1), play("g1", 2), card], { lastAddedAt: "2026-12-13T10:00:00Z" }),
    list("b", [play("g2", 5), own("g2", "c9")], { lastAddedAt: "2026-12-12T10:00:00Z" }),
    list("c", [play("g3", 7)], { lastAddedAt: "2026-12-11T10:00:00Z" }),
  ]);
  const people: Record<string, string[]> = { "g1:1": ["id:11"], "g1:2": ["id:4"], "g2:5": ["id:11"], "g2:c:c9": ["id:11", "id:4"], "g3:7": [] };
  const peopleOf = (k: string) => people[k];

  it("counts each playlist's clips with the player, plays and own clips alike", () => {
    expect([...clipsWithPlayers(rows, new Set(["id:11"]), peopleOf)]).toEqual([["a", 1], ["b", 2]]);
    expect(clipsWithPlayers(rows, new Set(), peopleOf).size).toBe(0);
  });

  it("puts those playlists first, each part in its order", () => {
    const counts = clipsWithPlayers(rows, new Set(["id:4"]), peopleOf);
    const parts = withPlayersFirst(rows, counts);
    expect(parts.with.map((r) => r.playlist.id)).toEqual(["a", "b"]);
    expect(parts.rest.map((r) => r.playlist.id)).toEqual(["c"]);
  });

  it("asks only for the plays, not cards or own clips", () => {
    expect(playKeysOf(rows).sort()).toEqual(["g1:1", "g1:2", "g2:5", "g3:7"]);
  });
});
