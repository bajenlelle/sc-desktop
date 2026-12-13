import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlayByPlayEvent, PlaylistClipItem, PlaylistCustomItem, PlaylistItem, PlaylistTextCard, SyncPoint } from "../../types/match";
import { customClipKey, isCustomClipKey, parseClipKey } from "../clip-key";
import { anchorFor, customClipEdit, customClipPeopleWords, customClipRestore, customClipWindow, keyPlayAmong, keyPlayId, keyPlayIn, keyPlayOf, normalizePeople } from "../custom-clip";
import { draftWho, newDraft } from "../clip-composer";
import { teamSideIn } from "../league-teams";
import { customClipKeyPlays, holdsPlays, mergePlays } from "../playlist-matches";
import { rowToCustomClip } from "../custom-clips-db";
import { itemKey } from "../playlist-edits";
import { unsendableClips, withUploadedFiles } from "../held-clips";
import { customClipShipKey, shippedCustomWindow, shippedStart, shippedTotals } from "../clip-timing";
import { REPORT_CLIP_KEY } from "../scouting-report";
import { itemsDiff, pasteItems } from "../playlist-history";
import { addCustomClips, removeClips, reorderItems, rowToPlaylist, type PlaylistClipRow, type PlaylistRow } from "../playlists-db";

// node:fs by a specifier TypeScript doesn't resolve, as help-articles-files.test.ts: the mobile app typechecks every
// shared file without Node's types.
type Fs = { readFileSync(path: URL, encoding: "utf8"): string };
const { readFileSync } = (await import(/* @vite-ignore */ `node:${"fs"}`)) as Fs;

const CLIP = "0b6f1a52-3c3a-4d55-9a1f-2f8c1d3e4a5b";
const OTHER = "9d1c0e77-1111-4c2b-8d4e-5f6a7b8c9d0e";

const ev = (eventId: number, realWorldTime: string, period = 1): PlayByPlayEvent => ({
  eventId,
  type: "2pt",
  subType: "",
  period,
  gameClockTime: "05:00",
  realWorldTime,
  isSuccessful: 1,
  qualifiers: [],
});
const sync = (videoTime: number): SyncPoint => ({ syncVideoTime: videoTime, syncRealWorldTime: "2026-10-10T13:00:00Z" }) as SyncPoint;

const play = (eventId: number): PlaylistClipItem => ({ type: "clip", matchId: "m1", eventId });
const custom = (clipId: string, over: Partial<PlaylistCustomItem> = {}): PlaylistCustomItem => ({ type: "custom", matchId: "m1", clipId, ...over });
const card = (id: string): PlaylistTextCard => ({ type: "text", id, text: id, durationSeconds: 3 });

describe("clip keys", () => {
  it("keys a custom clip beside a play and reads both back", () => {
    expect(customClipKey("m1", CLIP)).toBe(`m1:c:${CLIP}`);
    expect(parseClipKey(`m1:c:${CLIP}`)).toEqual({ kind: "custom", matchId: "m1", clipId: CLIP });
    expect(parseClipKey("m1:42")).toEqual({ kind: "play", matchId: "m1", eventId: 42 });
    // Match ids carry dashes (a gameUuid, "demo-<uuid>"): the key still parses.
    expect(parseClipKey("demo-1234:7")).toEqual({ kind: "play", matchId: "demo-1234", eventId: 7 });
    expect(parseClipKey("text:abc")).toBeNull();
    expect(isCustomClipKey(`m1:c:${CLIP}`)).toBe(true);
    expect(isCustomClipKey("m1:42")).toBe(false);
    expect(itemKey(custom(CLIP))).toBe(`m1:c:${CLIP}`);
  });
});

describe("customClipWindow", () => {
  const events = [ev(10, "2026-10-10T13:01:00Z"), ev(11, "2026-10-10T13:02:00Z")];
  const clip = { start: 150, end: 170, anchorEventId: 10, anchorAt: 160 };

  it("stays where it was saved while its anchor play hasn't moved", () => {
    expect(customClipWindow(clip, events, sync(100))).toEqual({ start: 150, end: 170 });
  });

  it("moves with its anchor play when the game's sync changes", () => {
    expect(customClipWindow(clip, events, sync(104.5))).toEqual({ start: 154.5, end: 174.5 });
  });

  it("stays put when one play is given a place of its own, or when the coach set its edges", () => {
    // Fix sync's "Only this play" on the anchor: the footage didn't move, so neither does the clip.
    expect(customClipWindow(clip, events, { ...sync(100), playTimes: { "10": 150 } })).toEqual({ start: 150, end: 170 });
    // Edges set against the footage: a corrected tip-off moves the plays, not the clip.
    expect(customClipWindow({ ...clip, edgesSet: true }, events, sync(104.5))).toEqual({ start: 150, end: 170 });
  });

  it("stays put without an anchor, or when the anchor can't be placed", () => {
    expect(customClipWindow({ ...clip, anchorEventId: null, anchorAt: null }, events, sync(130))).toEqual({ start: 150, end: 170 });
    expect(customClipWindow({ ...clip, anchorEventId: 99 }, events, sync(130))).toEqual({ start: 150, end: 170 });
    expect(customClipWindow(clip, events, null)).toEqual({ start: 150, end: 170 });
  });

  it("anchors a new clip on its key play", () => {
    expect(anchorFor(200, 240, events, sync(100))).toEqual({ anchorEventId: 11, anchorAt: 220, anchorIsKey: true });
    expect(anchorFor(150, 170, events, sync(100))).toEqual({ anchorEventId: 10, anchorAt: 160, anchorIsKey: true });
    expect(anchorFor(150, 170, events, null)).toEqual({ anchorEventId: null, anchorAt: null, anchorIsKey: false });
  });
});

describe("saving an edit over a clip", () => {
  const events = [ev(10, "2026-10-10T13:01:00Z"), ev(11, "2026-10-10T13:02:00Z")];
  const stored = rowToCustomClip({
    id: CLIP, user_id: "u1", org_id: "o1", match_id: "m1", start_s: 150, end_s: 170, anchor_event_id: 10, anchor_at: 160,
    anchor_is_key: true, edges_set: false, name: null, players: [], created_at: "2026-12-11T10:00:00Z", updated_at: "2026-12-11T10:00:00Z",
  })!;
  // The tip-off was corrected 4.5 s later: the clip followed its anchor and is shown at 154.5–174.5.
  const moved = sync(104.5);

  it("a new name on a clip that followed the sync is no new range: it keeps following, its files stay", () => {
    const { rangeChanged, change } = customClipEdit(stored, { start: 154.5, end: 174.5, name: " Press break ", players: [] }, events, moved);
    expect(rangeChanged).toBe(false);
    expect(change).toEqual({ name: "Press break", players: [] });
  });

  it("an edge moved against the footage is a new range, set by hand, with its anchor", () => {
    const { rangeChanged, change } = customClipEdit(stored, { start: 154.5, end: 180, name: "", players: [] }, events, moved);
    expect(rangeChanged).toBe(true);
    expect(change).toMatchObject({ start: 154.5, end: 180, edgesSet: true, name: null });
    expect(change.anchorEventId).not.toBeUndefined();
    expect(customClipEdit(stored, { start: 154.5, end: 180, name: "", players: [] }, events, moved, null, false).change.edgesSet).toBe(false);
  });

  it("without a sync the clip is where it was saved, and that is what an edit is compared with", () => {
    expect(customClipEdit(stored, { start: 150, end: 170, name: "", players: [] }, events, null).rangeChanged).toBe(false);
    expect(customClipEdit(stored, { start: 150, end: 171, name: "", players: [] }, events, null).rangeChanged).toBe(true);
  });

  it("Undo puts back the clip exactly as it was stored, its anchor and whether it follows the sync", () => {
    expect(customClipRestore({ ...stored, name: "Press", players: [{ teamNumber: 1, playerId: 7, pno: 15, name: "Madsen" }] })).toEqual({
      start: 150, end: 170, anchorEventId: 10, anchorAt: 160, anchorIsKey: true, edgesSet: false, name: "Press",
      players: [{ teamNumber: 1, playerId: 7, pno: 15, name: "Madsen" }],
    });
  });
});

describe("key play", () => {
  // Video seconds at sync(100): 13:00:10 is 110, and so on.
  const at = (s: number) => `2026-10-10T13:00:${String(s - 100).padStart(2, "0")}Z`;
  const play = (eventId: number, t: number, type: string, made = 1, over: Partial<PlayByPlayEvent> = {}): PlayByPlayEvent => ({
    ...ev(eventId, at(t)),
    type,
    isSuccessful: made,
    ...over,
  });
  const possession = [
    play(1, 110, "rebound"),
    play(2, 118, "foul"),
    play(3, 124, "2pt", 0),
    play(4, 126, "rebound"),
    play(5, 131, "3pt", 1),
    play(6, 132, "assist"),
  ];

  it("is the basket a stretch ends with, ahead of what led to it", () => {
    expect(keyPlayIn(105, 135, possession, sync(100))?.event.eventId).toBe(5);
    // Without the basket: the miss, then the foul, then the rebound.
    expect(keyPlayIn(105, 128, possession, sync(100))?.event.eventId).toBe(3);
    expect(keyPlayIn(105, 120, possession, sync(100))?.event.eventId).toBe(2);
    expect(keyPlayIn(105, 115, possession, sync(100))?.event.eventId).toBe(1);
  });

  it("takes the latest of equals: the last free throw", () => {
    const fts = [play(1, 110, "freethrow"), play(2, 114, "freethrow")];
    expect(keyPlayIn(105, 120, fts, sync(100))?.event.eventId).toBe(2);
  });

  it("is a turnover ahead of the steal, and nothing outside the stretch or without a sync", () => {
    const steal = [play(1, 110, "turnover", 1), play(2, 110, "steal"), play(3, 140, "2pt")];
    expect(keyPlayIn(105, 120, steal, sync(100))?.event.eventId).toBe(1);
    expect(keyPlayIn(141, 150, steal, sync(100))).toBeNull();
    expect(keyPlayIn(105, 150, steal, null)).toBeNull();
  });

  it("skips the dead-ball rebound the feed keeps for its books", () => {
    const books = [play(1, 110, "rebound", 1, { subType: "offensivedeadball" })];
    expect(keyPlayAmong([{ event: books[0], time: 110 }], 105, 120)).toBeNull();
  });

  it("names an and-one by its basket, not the free throw after it", () => {
    const andOne = [play(1, 110, "2pt"), play(2, 111, "foulon"), play(3, 125, "freethrow")];
    expect(keyPlayIn(105, 130, andOne, sync(100))?.event.eventId).toBe(1);
  });

  it("takes the coach's team's half of a moment: their steal, their block, the foul they drew", () => {
    const by = (team: 1 | 2) => ({ player: { playerId: team * 10, pno: team, firstName: "P", familyName: String(team), teamNumber: team } });
    const steal = [play(1, 110, "turnover", 1, by(2)), play(2, 111, "steal", 1, by(1))];
    expect(keyPlayIn(105, 120, steal, sync(100), 1)?.event.eventId).toBe(2);
    expect(keyPlayIn(105, 120, steal, sync(100), 2)?.event.eventId).toBe(1);
    expect(keyPlayIn(105, 120, steal, sync(100))?.event.eventId).toBe(1);
    const block = [play(1, 110, "2pt", 0, by(2)), play(2, 110, "block", 1, by(1))];
    expect(keyPlayIn(105, 120, block, sync(100), 1)?.event.eventId).toBe(2);
    const drawn = [play(1, 110, "foul", 1, by(2)), play(2, 110, "foulon", 1, by(1))];
    expect(keyPlayIn(105, 120, drawn, sync(100), 1)?.event.eventId).toBe(2);
    // A basket is the basket, whoever's.
    const basket = [play(1, 110, "3pt", 1, by(2))];
    expect(keyPlayIn(105, 120, basket, sync(100), 1)?.event.eventId).toBe(1);
  });

  it("anchors a clip to its key play, else to the play nearest its middle", () => {
    expect(anchorFor(105, 135, possession, sync(100))).toEqual({ anchorEventId: 5, anchorAt: 131, anchorIsKey: true });
    expect(anchorFor(140, 150, possession, sync(100))).toEqual({ anchorEventId: 6, anchorAt: 132, anchorIsKey: false });
    expect(anchorFor(105, 135, possession, null)).toEqual({ anchorEventId: null, anchorAt: null, anchorIsKey: false });
  });

  it("measures the anchor under the game's sync, never by a play's own place", () => {
    // The basket given its own place at 129: the clip is still about it, and its second is the game's (131).
    expect(anchorFor(105, 135, possession, { ...sync(100), playTimes: { "5": 129 } })).toEqual({ anchorEventId: 5, anchorAt: 131, anchorIsKey: true });
  });

  it("names a clip by its anchor only when that is its key play", () => {
    expect(keyPlayId({ anchorEventId: 5, anchorIsKey: true })).toBe(5);
    expect(keyPlayId({ anchorEventId: 6, anchorIsKey: false })).toBeNull();
    expect(keyPlayId({ anchorEventId: null, anchorIsKey: false })).toBeNull();
    expect(keyPlayOf({ anchorEventId: 5, anchorIsKey: true }, possession)?.type).toBe("3pt");
    expect(keyPlayOf({ anchorEventId: 5, anchorIsKey: true }, [])).toBeNull();
  });

  it("puts the key play's player in a new clip until the coach says who", () => {
    const pedro = play(5, 131, "3pt", 1, { player: { playerId: 77, pno: 7, firstName: "Pedro", familyName: "Lelo Hök", teamNumber: 2 } });
    const fresh = newDraft("possession", { start: 105, end: 135 });
    expect(fresh.whoSet).toBe(false);
    expect(draftWho(fresh, pedro)).toEqual([{ teamNumber: 2, playerId: 77, pno: 7, name: "Pedro Lelo Hök" }]);
    expect(draftWho(fresh, null)).toEqual([]);
    // Cleared by the coach: nobody, whatever the play.
    expect(draftWho({ ...fresh, whoSet: true }, pedro)).toEqual([]);
    // A saved clip keeps its own people.
    expect(newDraft("edit", { start: 105, end: 135 }, { players: [] }).whoSet).toBe(true);
  });

  it("names the people in a coach's list with their shirt numbers, as a play's row does", () => {
    expect(customClipPeopleWords([{ teamNumber: 1, playerId: 8, pno: 8, name: "Wiggo Wiberg" }, { teamNumber: 2, playerId: 5, pno: null, name: " Ludvig Prytz " }])).toBe("#8 Wiggo Wiberg, Ludvig Prytz");
    expect(customClipPeopleWords([])).toBe("");
  });

  it("reads the key plays with the plays behind the clips", () => {
    const clips = [
      { matchId: "m1", anchorEventId: 5, anchorIsKey: true },
      { matchId: "m1", anchorEventId: 6, anchorIsKey: false },
      { matchId: "m2", anchorEventId: 9, anchorIsKey: true },
    ];
    const keys = customClipKeyPlays(clips);
    expect(keys).toEqual(new Map([["m1", new Set([5])], ["m2", new Set([9])]]));
    expect(holdsPlays({ m1: possession, m2: [] }, keys)).toBe(false);
    expect(holdsPlays({ m1: possession, m2: [ev(9, at(112))] }, keys)).toBe(true);
    expect(mergePlays(new Map([["m1", new Set([1])]]), keys)).toEqual(new Map([["m1", new Set([1, 5])], ["m2", new Set([9])]]));
  });
});

describe("rows", () => {
  it("reads a stored clip, its numbers as Postgres sends them and its people cleaned", () => {
    const clip = rowToCustomClip({
      id: CLIP,
      user_id: "u1",
      org_id: "o1",
      match_id: "m1",
      start_s: "150.500",
      end_s: "171.000",
      anchor_event_id: "10",
      anchor_at: "160.000",
      anchor_is_key: true,
      edges_set: null,
      name: "Press break",
      players: [{ teamNumber: 1, playerId: 7, pno: 4, name: "Ida" }, { teamNumber: 3, playerId: 1 }, "x"],
      created_at: "t",
      updated_at: "t",
    });
    expect(clip).toMatchObject({ start: 150.5, end: 171, anchorEventId: 10, anchorAt: 160, anchorIsKey: true, edgesSet: false, name: "Press break" });
    expect(clip?.players).toEqual([{ teamNumber: 1, playerId: 7, pno: 4, name: "Ida" }]);
  });

  it("keeps a Profixio player's source", () => {
    expect(normalizePeople([{ teamNumber: 2, playerId: 5, pno: null, name: "A", source: "profixio" }])).toEqual([
      { teamNumber: 2, playerId: 5, pno: null, name: "A", source: "profixio" },
    ]);
  });
});

describe("in a playlist", () => {
  const base: PlaylistClipRow = {
    item_type: "clip",
    item_id: null,
    match_id: "m1",
    event_id: 1,
    position: 0,
    pre_roll_offset: 0,
    post_roll_offset: 0,
    note: null,
    text_content: null,
    duration_seconds: null,
    r2_url: null,
    group_id: null,
    crop_keyframes: null,
  };
  const playlistRow = (rows: PlaylistClipRow[]): PlaylistRow =>
    ({ id: "pl1", user_id: "u1", name: "P", folder_id: null, team_id: null, org_id: "o1", created_at: "", updated_at: "", playlist_clips: rows, playlist_shares: [], playlist_user_shares: [] }) as PlaylistRow;

  it("reads a custom row by its item_id, in order among plays and cards", () => {
    const rows: PlaylistClipRow[] = [
      { ...base, event_id: 2, position: 2 },
      { ...base, item_type: "custom", item_id: CLIP, event_id: null, position: 1, note: "Watch the trap", pre_roll_offset: -1.5, r2_url: "https://m/c.mp4" },
      { ...base, position: 0 },
    ];
    expect(rowToPlaylist(playlistRow(rows)).items).toEqual([
      play(1),
      { type: "custom", matchId: "m1", clipId: CLIP, note: "Watch the trap", preRollOffset: -1.5, r2Url: "https://m/c.mp4" },
      play(2),
    ]);
  });

  it("leaves out a custom row it can't read", () => {
    const rows: PlaylistClipRow[] = [{ ...base, item_type: "custom", item_id: null, event_id: null }];
    expect(rowToPlaylist(playlistRow(rows)).items).toEqual([]);
  });

  it("diffs custom clips apart from plays and cards", () => {
    const d = itemsDiff([play(1), custom(CLIP), card("a")], [play(1), custom(OTHER), card("a")]);
    expect(d).toMatchObject({ removedCustomIds: [CLIP], addedCustom: [custom(OTHER)], removedClips: [], removedTextIds: [], addedClips: [], addedText: [] });
  });

  it("pastes a custom clip once, without its hosted file, never as a card", () => {
    const items: PlaylistItem[] = [custom(CLIP)];
    const { pasted } = pasteItems(items, [custom(CLIP), custom(OTHER, { r2Url: "https://m/x.mp4", groupId: "g" })], 1, () => "new");
    expect(pasted).toEqual([custom(OTHER)]);
  });
});

/** A client that records what each table call asked for, and answers selects with `present`. */
function recorder(present: { item_id: string }[] = []) {
  const calls: { table?: string; op: string; args: unknown[] }[] = [];
  const chain = (table: string): unknown => {
    const q: Record<string, unknown> = {};
    for (const op of ["select", "insert", "update", "delete", "eq", "in"]) {
      q[op] = (...args: unknown[]) => {
        calls.push({ table, op, args });
        return q;
      };
    }
    q.then = (resolve: (v: unknown) => void) => resolve({ data: present, error: null });
    return q;
  };
  const client = {
    from: (table: string) => chain(table),
    rpc: (name: string, args: unknown) => {
      calls.push({ op: "rpc", args: [name, args] });
      return Promise.resolve({ error: null });
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe("writes", () => {
  it("inserts a custom row the released builds skip: event_id null, item_id the clip's id", async () => {
    const { client, calls } = recorder([{ item_id: OTHER }]);
    await addCustomClips(client, "pl1", [custom(CLIP, { note: "n" }), custom(OTHER), custom(CLIP)], 4);
    const insert = calls.find((c) => c.op === "insert");
    expect(insert?.args[0]).toEqual([
      expect.objectContaining({ playlist_id: "pl1", item_type: "custom", item_id: CLIP, custom_clip_id: CLIP, match_id: "m1", event_id: null, position: 4, note: "n" }),
    ]);
    expect(insert?.args[0]).toEqual([expect.not.objectContaining({ r2_url: expect.anything() })]);
  });

  it("finds a custom row by item_id to reorder and remove it", async () => {
    const r = recorder();
    await reorderItems(r.client, "pl1", [custom(CLIP, { groupId: "g" }), play(1)]);
    expect(r.calls.find((c) => c.op === "rpc")?.args[1]).toEqual({
      p_playlist_id: "pl1",
      p_items: [
        { item_type: "custom", item_id: CLIP, position: 0, group_id: "g" },
        { item_type: "clip", match_id: "m1", event_id: 1, position: 1, group_id: null },
      ],
    });
    const d = recorder();
    await removeClips(d.client, "pl1", [], ["card1"], [CLIP]);
    expect(d.calls.filter((c) => c.op === "in")).toEqual([{ table: "playlist_clips", op: "in", args: ["item_id", ["card1", CLIP]] }]);
  });
});

describe("held clips", () => {
  it("puts a custom clip's uploaded file on it, keyed apart from plays", () => {
    const items: PlaylistItem[] = [play(1), custom(CLIP)];
    const out = withUploadedFiles(items, [{ matchId: "m1", clipId: CLIP, r2Url: "https://m/c.mp4" }, { matchId: "m1", eventId: 1, r2Url: "https://m/1.mp4" }]);
    expect(out).toEqual([{ ...play(1), r2Url: "https://m/1.mp4" }, custom(CLIP, { r2Url: "https://m/c.mp4" })]);
  });

  it("needs the video and the clip itself to cut a custom clip, not a sync", () => {
    const games = new Map([["m1", { videoUrl: "/v.mp4" }]]);
    expect(unsendableClips([custom(CLIP)], games, () => true)).toEqual({ count: 0, reason: null });
    expect(unsendableClips([custom(CLIP)], games, () => false)).toEqual({ count: 1, reason: "play" });
    expect(unsendableClips([custom(CLIP)], new Map([["m1", {}]]), () => true)).toEqual({ count: 1, reason: "video" });
  });
});

describe("ship key", () => {
  it("pins the custom clip's key: its window, not a pre/post from a play", () => {
    const key = customClipShipKey("m1", CLIP, 754.21, 781);
    expect(key).toBe(`clips/m1/c-${CLIP}_s754.2_e781.0.mp4`);
    expect(shippedCustomWindow(`https://media.example.com/${key}`)).toEqual({ start: 754.2, end: 781 });
    // A play's readers don't take it for theirs.
    expect(shippedTotals(`https://media.example.com/${key}`)).toBeNull();
    expect(shippedStart(`https://media.example.com/${key}`)).toBeNull();
    expect(shippedCustomWindow("https://media.example.com/clips/m1/42_pre5.0_post3.0_s754.2.mp4")).toBeNull();
  });

  it("is a key a report may play, and the presign function's pattern is the same", () => {
    expect(REPORT_CLIP_KEY.test(customClipShipKey("m1", CLIP, 1, 2))).toBe(true);
    expect(REPORT_CLIP_KEY.test("clips/m1/42_pre5.0_post3.0_s754.2.mp4")).toBe(true);
    expect(REPORT_CLIP_KEY.test(`clips/m1/c-${CLIP}_s1.0.mp4`)).toBe(false);
    expect(REPORT_CLIP_KEY.test(`clips/m1/c-not-a-uuid_s1.0_e2.0.mp4`)).toBe(false);
    // The upload function signs the same shapes (supabase/functions/presign-upload).
    const source = readFileSync(new URL("../../../../supabase/functions/presign-upload/index.ts", import.meta.url), "utf8");
    const literal = /const CLIP_KEY =\s*\/(.+)\/;/.exec(source)?.[1];
    expect(literal).toBeTruthy();
    const presign = new RegExp(literal!);
    expect(presign.exec(customClipShipKey("m1", CLIP, 1, 2))?.[1]).toBe("m1");
    expect(presign.test("clips/m1/42_pre5.0_post3.0_s754.2.mp4")).toBe(true);
    expect(presign.test(`clips/m1/c-${CLIP}_s1.0.mp4`)).toBe(false);
  });
});

describe("a custom clip's row in a playlist", async () => {
  const { customItemWindow, customItemOffsets } = await import("../custom-clip");
  const { findItem, refKey, refOf } = await import("../clip-ref");
  const clip = { start: 100, end: 130, anchorEventId: null, anchorAt: null };

  it("plays the clip with the row's own trim, and the trim reads back from a window", () => {
    expect(customItemWindow({}, clip, [], null)).toEqual({ start: 100, end: 130 });
    expect(customItemWindow({ preRollOffset: 2, postRollOffset: -5 }, clip, [], null)).toEqual({ start: 98, end: 125 });
    expect(customItemWindow({ postRollOffset: -40 }, clip, [], null)).toEqual({ start: 100, end: 101 });
    expect(customItemOffsets(clip, { start: 98, end: 125 }, [], null)).toEqual({ preRollOffset: 2, postRollOffset: -5 });
  });

  it("is named by its clip, and found by it beside the plays", () => {
    const items: PlaylistItem[] = [play(4), custom(CLIP), card("t")];
    expect(refOf(items[1])).toEqual({ kind: "custom", matchId: "m1", clipId: CLIP });
    expect(refKey(refOf(items[0])!)).toBe("m1:4");
    expect(refOf(items[2])).toBeNull();
    expect(findItem(items, { kind: "custom", matchId: "m1", clipId: CLIP })).toBe(items[1]);
    expect(findItem(items, { kind: "play", matchId: "m1", eventId: 4 })).toBe(items[0]);
    expect(findItem(items, { kind: "custom", matchId: "m1", clipId: OTHER })).toBeUndefined();
  });
});

describe("the coach's side of a game", () => {
  const game = { homeTeam: { name: "Alviks Basketbollklubb" }, awayTeam: { name: "Fryshuset Basketbollklubb" } };
  it("is the side named as the space's team, accents and case aside", () => {
    expect(teamSideIn(game, "Alviks Basketbollklubb")).toBe(1);
    expect(teamSideIn(game, "fryshuset  basketbollklubb")).toBe(2);
    expect(teamSideIn(game, "AIK")).toBeNull();
    expect(teamSideIn(game, null)).toBeNull();
  });
});
