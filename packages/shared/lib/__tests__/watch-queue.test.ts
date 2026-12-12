import { describe, expect, it } from "vitest";
import {
  buildWatchItems,
  canScrubPlaylist,
  clipKey,
  firstUnwatchedKey,
  isMultiGame,
  playlistTint,
  teamTint,
  TINT_PALETTE,
  recordOnce,
  watchProgress,
  customWatchPeople,
  customWatchTitle,
  customWatchWhen,
  gameMomentAt,
  isMyWatchItem,
  watchFace,
  watchItemPeople,
  watchViewKey,
} from "../watch-queue";
import { clipViewKey, customClipViewKey } from "../clip-views-db";
import { clipShipKey, customClipShipKey } from "../clip-timing";
import { customClipKey } from "../clip-key";
import type { CustomClip, CustomClipPerson } from "../custom-clip";
import type { Playlist, PlayByPlayEvent, PlaylistClipItem, PlaylistCustomItem, PlaylistTextCard } from "../../types/match";
import type { OrgMembership } from "../../types/org";

function event(eventId: number): PlayByPlayEvent {
  return {
    eventId,
    type: "3pt",
    subType: "jumpshot",
    period: 1,
    gameClockTime: "09:12",
    realWorldTime: "2026-09-20T17:00:00Z",
    isSuccessful: 1,
    qualifiers: [],
  };
}

function clip(matchId: string, eventId: number, partial: Partial<PlaylistClipItem> = {}): PlaylistClipItem {
  return { type: "clip", matchId, eventId, r2Url: `https://r2.example/${matchId}-${eventId}.mp4`, ...partial };
}

function card(id: string): PlaylistTextCard {
  return { type: "text", id, text: "Box out", durationSeconds: 4 };
}

function playlist(items: Playlist["items"]): Playlist {
  return { id: "pl1", name: "Defence", items };
}

const events = new Map<string, PlayByPlayEvent>([
  ["m1:1", event(1)],
  ["m1:2", event(2)],
  ["m2:1", event(1)],
]);

describe("buildWatchItems", () => {
  it("keeps the playlist's order, clips and text cards alike", () => {
    const items = buildWatchItems(playlist([clip("m1", 1), card("c1"), clip("m1", 2)]), events);
    expect(items.map((i) => i.key)).toEqual(["m1:1", "text:c1", "m1:2"]);
    expect(items[1]).toMatchObject({ kind: "text", card: { text: "Box out" } });
  });

  it("leaves out clips that are not uploaded or whose play is missing", () => {
    const items = buildWatchItems(
      playlist([clip("m1", 1, { r2Url: undefined }), clip("m1", 9), clip("m1", 2)]),
      events,
    );
    expect(items.map((i) => i.key)).toEqual(["m1:2"]);
  });

  it("tells apart clips from two games that share an event id", () => {
    const items = buildWatchItems(playlist([clip("m1", 1), clip("m2", 1)]), events);
    expect(items.map((i) => i.key)).toEqual(["m1:1", "m2:1"]);
    expect(new Set(items.map((i) => i.key)).size).toBe(2);
  });

  it("carries the clip's file and the coach's note", () => {
    const [item] = buildWatchItems(playlist([clip("m1", 1, { note: "Watch the screen" })]), events);
    expect(item).toMatchObject({ kind: "clip", matchId: "m1", r2Url: "https://r2.example/m1-1.mp4", note: "Watch the screen" });
  });
});

describe("isMultiGame", () => {
  it("is true only when clips come from more than one game", () => {
    expect(isMultiGame(buildWatchItems(playlist([clip("m1", 1), clip("m1", 2), card("c")]), events))).toBe(false);
    expect(isMultiGame(buildWatchItems(playlist([clip("m1", 1), clip("m2", 1)]), events))).toBe(true);
    expect(isMultiGame([])).toBe(false);
  });
});

describe("firstUnwatchedKey", () => {
  const pl = playlist([clip("m1", 1, { r2Url: undefined }), clip("m1", 2), clip("m2", 1)]);

  it("starts at the first uploaded clip not yet watched", () => {
    expect(firstUnwatchedKey(pl, new Set())).toBe("m1:2");
    expect(firstUnwatchedKey(pl, new Set([clipViewKey("pl1", "m1", 2)]))).toBe("m2:1");
  });

  it("is null when everything uploaded has been watched", () => {
    const watched = new Set([clipViewKey("pl1", "m1", 2), clipViewKey("pl1", "m2", 1)]);
    expect(firstUnwatchedKey(pl, watched)).toBeNull();
    expect(firstUnwatchedKey(playlist([card("c")]), new Set())).toBeNull();
  });

  it("counts watches in this playlist only", () => {
    expect(firstUnwatchedKey(pl, new Set([clipViewKey("other", "m1", 2)]))).toBe("m1:2");
  });
});

describe("watchProgress", () => {
  it("counts uploaded clips only, so the total is reachable", () => {
    const pl = playlist([clip("m1", 1, { r2Url: undefined }), clip("m1", 2), card("c"), clip("m2", 1)]);
    expect(watchProgress(pl, new Set())).toEqual({ watched: 0, total: 2 });
    expect(watchProgress(pl, new Set([clipViewKey("pl1", "m2", 1)]))).toEqual({ watched: 1, total: 2 });
  });
});

describe("recordOnce", () => {
  it("claims a key the first time only", () => {
    const recorded = new Set<string>();
    expect(recordOnce(recorded, clipKey("m1", 1))).toBe(true);
    expect(recordOnce(recorded, clipKey("m1", 1))).toBe(false);
    expect(recordOnce(recorded, clipKey("m2", 1))).toBe(true);
    expect([...recorded]).toEqual(["m1:1", "m2:1"]);
  });
});

describe("canScrubPlaylist", () => {
  function member(orgId: string, role: OrgMembership["role"], isPersonal = false): OrgMembership {
    return { orgId, orgName: orgId, role, isNtOrg: false, planTier: "pro", isPersonal };
  }
  const shared = { orgId: "club", createdBy: "coach-1" };

  it("lets the playlist's owner scrub", () => {
    expect(canScrubPlaylist({ userId: "coach-1", myOrgs: [] }, shared)).toBe(true);
  });

  it("lets the club's coaches and admins scrub", () => {
    expect(canScrubPlaylist({ userId: "coach-2", myOrgs: [member("club", "coach")] }, shared)).toBe(true);
    expect(canScrubPlaylist({ userId: "admin", myOrgs: [member("club", "admin")] }, shared)).toBe(true);
  });

  it("keeps players to the read-only line", () => {
    expect(canScrubPlaylist({ userId: "p1", myOrgs: [member("club", "player")] }, shared)).toBe(false);
  });

  it("goes by the role in the playlist's club, not elsewhere", () => {
    const myOrgs = [member("club", "player"), member("other", "coach"), member("me", "admin", true)];
    expect(canScrubPlaylist({ userId: "p1", myOrgs }, shared)).toBe(false);
  });

  it("treats ex-members, unknown clubs and the signed-out as viewers", () => {
    expect(canScrubPlaylist({ userId: "p1", myOrgs: [member("other", "coach")] }, shared)).toBe(false);
    expect(canScrubPlaylist({ userId: "p1", myOrgs: [member("club", "coach")] }, { createdBy: "coach-1" })).toBe(false);
    expect(canScrubPlaylist({ userId: null, myOrgs: [] }, { orgId: "club" })).toBe(false);
    expect(canScrubPlaylist({ userId: undefined, myOrgs: [] }, { orgId: "club", createdBy: undefined })).toBe(false);
  });
});

describe("buildWatchItems and a clip's effects", () => {
  const shipped = `https://media.example/${clipShipKey("m1", 1, 10, 3, 100)}`;
  const events = new Map([[clipKey("m1", 1), event(1)]]);
  const playlist = (c: PlaylistClipItem): Playlist => ({ id: "p1", name: "P", items: [c] });
  const shapes = [{ kind: "spotlight" as const, id: "s", at: { x: 0.5, y: 0.5 }, r: 0.1 }];

  it("rebases a clip's drawings to the file and drops those before it", () => {
    const [item] = buildWatchItems(
      playlist(clip("m1", 1, { r2Url: shipped, drawings: [{ id: "late", t: 102.5, hold: 4, shapes }, { id: "early", t: 99, hold: 4, shapes }] })),
      events,
    );
    expect(item).toMatchObject({ drawings: [{ id: "late", at: 2.5, hold: 4, shapes }] });
    expect((item as { drawings: unknown[] }).drawings).toHaveLength(1);
  });

  it("clips slow motion to the file's start", () => {
    const [item] = buildWatchItems(
      playlist(clip("m1", 1, { r2Url: shipped, slowMotion: [{ id: "a", t: 99.5, length: 1, rate: 0.5 }, { id: "b", t: 99, length: 1, rate: 0.25 }] })),
      events,
    );
    expect(item).toMatchObject({ slowMotion: [{ id: "a", at: 0, length: 0.5, rate: 0.5 }] });
    expect((item as { slowMotion: unknown[] }).slowMotion).toHaveLength(1);
  });

  it("keeps a drawing that comes one by one so", () => {
    const [item] = buildWatchItems(
      playlist(clip("m1", 1, { r2Url: shipped, drawings: [{ id: "d", t: 102.5, hold: 4, shapes, stepped: true }] })),
      events,
    );
    expect(item).toMatchObject({ drawings: [{ id: "d", stepped: true }] });
  });

  it("drops drawings past the file's end and cuts slow motion there", () => {
    // The file runs at most pre + post = 13 s (its key's totals).
    const [item] = buildWatchItems(
      playlist(
        clip("m1", 1, {
          r2Url: shipped,
          drawings: [
            { id: "in", t: 112.5, hold: 4, shapes },
            { id: "edge", t: 112.95, hold: 4, shapes },
            { id: "out", t: 115, hold: 4, shapes },
          ],
          slowMotion: [
            { id: "a", t: 112, length: 3, rate: 0.5 },
            { id: "b", t: 113.5, length: 1, rate: 0.5 },
          ],
        }),
      ),
      events,
    );
    expect((item as { drawings: { id: string }[] }).drawings.map((d) => d.id)).toEqual(["in"]);
    expect(item).toMatchObject({ slowMotion: [{ id: "a", at: 12, length: 1, rate: 0.5 }] });
    expect((item as { slowMotion: unknown[] }).slowMotion).toHaveLength(1);
  });

  it("leaves the effects out when the file's start is unknown, or there are none", () => {
    const [legacy] = buildWatchItems(playlist(clip("m1", 1, { drawings: [{ id: "d", t: 2, hold: 4, shapes }] })), events);
    expect(legacy).not.toHaveProperty("drawings");
    const [plain] = buildWatchItems(playlist(clip("m1", 1, { r2Url: shipped })), events);
    expect(plain).not.toHaveProperty("drawings");
    expect(plain).not.toHaveProperty("slowMotion");
  });
});

describe("playlistTint", () => {
  const ev = (eventId: number, teamNumber: number | null): PlayByPlayEvent =>
    ({
      eventId,
      type: "2pt",
      period: 1,
      gameClockTime: "05:00:00",
      isSuccessful: 1,
      eventTeam: teamNumber ? { teamCode: "X", teamName: "X", teamNumber } : null,
    }) as PlayByPlayEvent;
  const clip = (matchId: string, e: PlayByPlayEvent) =>
    ({ kind: "clip", key: `${matchId}:${e.eventId}`, matchId, event: e, r2Url: "u" }) as const;
  const games: Record<string, { homeTeam: { name: string; color: string }; awayTeam: { name: string; color: string } }> = {
    g1: { homeTeam: { name: "Viby", color: "#E4572E" }, awayTeam: { name: "Alvik", color: "#123" } },
    g2: { homeTeam: { name: "Alvik", color: "" }, awayTeam: { name: "Viby", color: "" } },
    g3: { homeTeam: { name: "Hammarby", color: "" }, awayTeam: { name: "Viby", color: "blue" } },
  };
  const lookup = (id: string) => games[id];

  it("uses the colour set for the team behind most clips, normalised", () => {
    expect(playlistTint([clip("g1", ev(1, 1)), clip("g2", ev(2, 2)), clip("g1", ev(3, 2))], lookup, "p")).toBe("#e4572e");
    expect(playlistTint([clip("g1", ev(1, 2))], lookup, "p")).toBe("#112233");
  });

  it("falls back to the team's own palette pick, the same for the same team", () => {
    const a = playlistTint([clip("g2", ev(1, 2))], lookup, "p1");
    const b = playlistTint([clip("g3", ev(1, 2)), clip("g3", ev(2, 2))], lookup, "p2");
    expect(TINT_PALETTE).toContain(a);
    expect(a).toBe(b);
  });

  it("uses the seed when no clip names a team", () => {
    const t = playlistTint([clip("g1", ev(1, null)), clip("nope", ev(2, 1))], lookup, "seed");
    expect(t).toBe(playlistTint([], lookup, "seed"));
    expect(TINT_PALETTE).toContain(t);
  });
});

describe("teamTint", () => {
  it("gives a team one palette colour, whatever its case or spacing, matching its playlists", () => {
    expect(TINT_PALETTE).toContain(teamTint("Viby"));
    expect(teamTint("  VIBY ")).toBe(teamTint("viby"));
    const items = [{ kind: "clip", key: "g:1", matchId: "g", r2Url: "u", event: { eventId: 1, type: "2pt", period: 1, gameClockTime: "", isSuccessful: 1, eventTeam: { teamCode: "V", teamName: "V", teamNumber: 1 } } }] as never;
    expect(playlistTint(items, () => ({ homeTeam: { name: "Viby", color: "" }, awayTeam: { name: "X", color: "" } }), "p")).toBe(teamTint("Viby"));
  });
});

// ---------------------------------------------------------------------------
// A coach's own clips (custom_clips) in the players' watch list
// ---------------------------------------------------------------------------

const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "22222222-2222-4222-8222-222222222222";

function customClip(id: string, partial: Partial<CustomClip> = {}): CustomClip {
  return {
    id,
    userId: "coach",
    orgId: "org",
    matchId: "m1",
    start: 112,
    end: 130,
    anchorEventId: null,
    anchorAt: null,
    anchorIsKey: false,
    edgesSet: false,
    name: null,
    players: [],
    createdAt: "2026-12-10T10:00:00Z",
    updatedAt: "2026-12-10T10:00:00Z",
    ...partial,
  };
}

function customItem(clipId: string, partial: Partial<PlaylistCustomItem> = {}): PlaylistCustomItem {
  return { type: "custom", matchId: "m1", clipId, r2Url: `https://r2.example/${customClipShipKey("m1", clipId, 110, 130)}`, ...partial };
}

const ali: CustomClipPerson = { teamNumber: 2, playerId: 41, pno: 7, name: "Ali Kılıç" };
const sam: CustomClipPerson = { teamNumber: 1, playerId: 9, pno: 4, name: "Sam Berg", source: "profixio" };

describe("buildWatchItems with custom clips", () => {
  const byId = new Map([
    [C1, customClip(C1, { name: "Box out", players: [ali] })],
    [C2, customClip(C2)],
  ]);

  it("leaves every custom clip out without them, as before", () => {
    const items = buildWatchItems(playlist([clip("m1", 1), customItem(C1)]), events);
    expect(items.map((i) => i.key)).toEqual(["m1:1"]);
  });

  it("puts them in the playlist's order under their own key", () => {
    const items = buildWatchItems(playlist([clip("m1", 1), customItem(C1), card("t1"), customItem(C2)]), events, { byId });
    expect(items.map((i) => i.key)).toEqual(["m1:1", customClipKey("m1", C1), "text:t1", customClipKey("m1", C2)]);
    expect(items[1]).toMatchObject({ kind: "custom", matchId: "m1", clip: { id: C1, name: "Box out" } });
  });

  it("leaves out one not uploaded, and one that couldn't be read", () => {
    const items = buildWatchItems(
      playlist([customItem(C1, { r2Url: undefined }), customItem(C2), customItem("33333333-3333-4333-8333-333333333333")]),
      events,
      { byId },
    );
    expect(items.map((i) => i.key)).toEqual([customClipKey("m1", C2)]);
  });

  it("maps drawings and slow motion into the file, which starts at its key's window", () => {
    const items = buildWatchItems(
      playlist([
        customItem(C1, {
          drawings: [{ id: "d1", t: 115, hold: 2, shapes: [] }, { id: "d2", t: 140, hold: 2, shapes: [] }],
          slowMotion: [{ id: "s1", t: 125, length: 10, rate: 0.5 }],
        }),
      ]),
      events,
      { byId },
    );
    const item = items[0];
    expect(item.kind).toBe("custom");
    if (item.kind !== "custom") return;
    // The file is 110 → 130: the drawing past its end is dropped and the section is cut to it.
    expect(item.drawings).toEqual([{ id: "d1", at: 5, hold: 2, shapes: [] }]);
    expect(item.slowMotion).toEqual([{ id: "s1", at: 15, length: 5, rate: 0.5 }]);
  });

  it("dates a clip without a key play by where its file ends, as its plays and sync tell", () => {
    const sync = { syncVideoTime: 100, syncRealWorldTime: "2026-09-20T17:00:00Z" };
    // A play 10 s into the video's game: Q1 9:50.
    const near: PlayByPlayEvent = { ...event(5), gameClockTime: "09:50", realWorldTime: "2026-09-20T17:00:10Z" };
    const game = { id: "m1", events: [near], syncPoint: sync, gameMarks: undefined };
    const items = buildWatchItems(playlist([customItem(C1)]), events, { byId, gameFor: () => game });
    // The file runs 110–130: it ends 20 s after the play, at 9:30.
    expect(items[0]).toMatchObject({ kind: "custom", at: { period: 1, clock: 570 }, keyPlay: null });
  });

  it("dates a clip with a key play as that play: its period and clock", () => {
    const key: PlayByPlayEvent = { ...event(7), period: 2, gameClockTime: "04:31" };
    const keyed = new Map(byId);
    keyed.set(C1, customClip(C1, { anchorEventId: 7, anchorAt: 120, anchorIsKey: true }));
    const items = buildWatchItems(playlist([customItem(C1)]), new Map([...events, ["m1:7", key]]), { byId: keyed });
    expect(items[0]).toMatchObject({ kind: "custom", at: { period: 2, clock: 271 }, keyPlay: key });
  });

  it("has no place without a game, or a game without a sync", () => {
    const noGame = buildWatchItems(playlist([customItem(C1)]), events, { byId });
    const noSync = buildWatchItems(playlist([customItem(C1)]), events, { byId, gameFor: () => ({ id: "m1", events: [], syncPoint: undefined, gameMarks: undefined }) });
    expect(noGame[0]).toMatchObject({ at: null });
    expect(noSync[0]).toMatchObject({ at: null });
  });
});

describe("gameMomentAt", () => {
  const sync = { syncVideoTime: 100, syncRealWorldTime: "2026-09-20T17:00:00Z" };
  const play: PlayByPlayEvent = { ...event(5), gameClockTime: "09:50", realWorldTime: "2026-09-20T17:00:10Z" };
  const game = { id: "m1", events: [play], syncPoint: sync, gameMarks: undefined };

  it("reads the clock off a play near it", () => {
    expect(gameMomentAt(game, 120)).toEqual({ period: 1, clock: 580 });
  });

  it("gives the period alone when the nearest play is far (a player sees few plays)", () => {
    expect(gameMomentAt(game, 400)).toEqual({ period: 1, clock: null });
  });
});

describe("custom clips in progress and Resume", () => {
  const byId = new Map([
    [C1, customClip(C1)],
    [C2, customClip(C2)],
  ]);
  const pl = playlist([clip("m1", 1), customItem(C1), customItem(C2, { r2Url: undefined }), clip("m1", 2)]);

  it("counts the shipped custom clips with the plays", () => {
    const watched = new Set([clipViewKey("pl1", "m1", 1), customClipViewKey("pl1", C1)]);
    expect(watchProgress(pl, watched, byId)).toEqual({ watched: 2, total: 3 });
  });

  it("counts only the ones the list shows when it knows which were read", () => {
    expect(watchProgress(pl, new Set(), new Map())).toEqual({ watched: 0, total: 2 });
    expect(watchProgress(pl, new Set())).toEqual({ watched: 0, total: 3 });
  });

  it("resumes at a custom clip not yet watched, under its list key", () => {
    expect(firstUnwatchedKey(pl, new Set([clipViewKey("pl1", "m1", 1)]), byId)).toBe(customClipKey("m1", C1));
    expect(firstUnwatchedKey(pl, new Set([clipViewKey("pl1", "m1", 1), customClipViewKey("pl1", C1)]), byId)).toBe("m1:2");
  });

  it("a play's watched mark never counts for a custom clip, nor the other way", () => {
    const watched = new Set([customClipViewKey("pl1", C1)]);
    expect(watchProgress(playlist([clip("m1", 1)]), watched)).toEqual({ watched: 0, total: 1 });
  });

  it("is a game of its own for isMultiGame", () => {
    const items = buildWatchItems(playlist([clip("m2", 1), customItem(C1)]), events, { byId });
    expect(isMultiGame(items)).toBe(true);
  });

  it("keys a custom clip's watched mark apart from a play's", () => {
    const items = buildWatchItems(playlist([clip("m1", 1), customItem(C1)]), events, { byId });
    expect(items.map((i) => (i.kind === "text" ? null : watchViewKey("pl1", i)))).toEqual([clipViewKey("pl1", "m1", 1), customClipViewKey("pl1", C1)]);
  });
});

describe("who is in a custom clip", () => {
  const item = (players: CustomClipPerson[]) =>
    buildWatchItems(playlist([customItem(C1)]), events, { byId: new Map([[C1, customClip(C1, { players })]]) })[0];

  it("is mine when I am anywhere in Who, keyed as plays key their player", () => {
    expect(isMyWatchItem(item([ali, sam]), "41")).toBe(true);
    expect(isMyWatchItem(item([ali, sam]), "px:9")).toBe(true);
    expect(isMyWatchItem(item([ali, sam]), "9")).toBe(false);
    expect(isMyWatchItem(item([]), "41")).toBe(false);
    expect(isMyWatchItem(item([ali]), null)).toBe(false);
  });

  it("shows the first person's face, or nobody's", () => {
    expect(watchFace(item([sam, ali]))).toEqual({ key: "px:9", name: "Sam Berg" });
    expect(watchFace(item([]))).toBeNull();
  });

  it("a play is mine and shows its player as before", () => {
    const play = buildWatchItems(playlist([clip("m1", 1)]), new Map([["m1:1", { ...event(1), player: { playerId: 41, teamNumber: 1, firstName: "Ali", familyName: "Kılıç" } as PlayByPlayEvent["player"] }]]))[0];
    expect(isMyWatchItem(play, "41")).toBe(true);
    expect(watchFace(play)).toMatchObject({ key: "41" });
    expect(watchItemPeople(play)).toEqual(["41"]);
  });
});

describe("customWatchTitle", () => {
  const words = { clip: "Clip", period: (n: number) => `Q${n}` };

  it("is the clip's name when it has one", () => {
    expect(customWatchTitle({ clip: { name: "  Box out " } }, words)).toBe("Box out");
  });

  it("is just the word without one: where it is goes under it, as a play's does", () => {
    expect(customWatchTitle({ clip: { name: null } }, words)).toBe("Clip");
    expect(customWatchTitle({ clip: { name: "  " } }, { clip: "Klipp" })).toBe("Klipp");
  });

  it("is its key play's kind without a name, as that play's row reads", () => {
    const three = { type: "3pt", isSuccessful: 1 } as PlayByPlayEvent;
    const play = (e: PlayByPlayEvent) => (e.type === "3pt" ? "Trea i" : "?");
    expect(customWatchTitle({ clip: { name: null }, keyPlay: three }, { clip: "Klipp", play })).toBe("Trea i");
    expect(customWatchTitle({ clip: { name: "Box out" }, keyPlay: three }, { clip: "Klipp", play })).toBe("Box out");
    expect(customWatchTitle({ clip: { name: null }, keyPlay: null }, { clip: "Klipp", play })).toBe("Klipp");
  });

  it("says where it starts as a play's row does: the period, and the clock as MM:SS", () => {
    expect(customWatchWhen({ period: 2, clock: 115 }, words.period)).toEqual({ period: "Q2", clock: "01:55" });
    expect(customWatchWhen({ period: 1, clock: 600 }, words.period)).toEqual({ period: "Q1", clock: "10:00" });
    expect(customWatchWhen({ period: 5, clock: null }, (n) => `P${n}`)).toEqual({ period: "P5", clock: null });
    expect(customWatchWhen(null, words.period)).toBeNull();
  });

  it("names the people in order", () => {
    expect(customWatchPeople({ players: [ali, sam] })).toBe("Ali Kılıç, Sam Berg");
    expect(customWatchPeople({ players: [] })).toBe("");
  });
});
