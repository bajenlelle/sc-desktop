/**
 * A coach's own clips in a scouting report (docs/custom-clips.md, step 7): where
 * one is placed, how the report names it, the snapshot and the key checks.
 */
import { describe, expect, it } from "vitest";
import {
  LEFT_OUT,
  TEAM_SECTION,
  addSections,
  deriveReportLayout,
  emptyDraft,
  moveClip,
  placeClips,
  placementOf,
  pruneDraft,
  reportAsPlaylistClips,
  type ReportDraft,
} from "../report-draft";
import {
  REPORT_CLIP_KEY,
  buildScoutingReport,
  clipKeyFromUrl,
  isCustomReportClip,
  parseScoutingReport,
  reportContentKey,
  reportOutline,
  type ReportClip,
} from "../scouting-report";
import { customClipKey } from "../clip-key";
import { playerRoster } from "../player-roster";
import { reportClipEffects, reportCustomClipSource, reportPosterDrawing } from "../report-clip-source";
import { customClipShipKey } from "../clip-timing";
import type { CustomClip, CustomClipPerson } from "../custom-clip";
import { itemKey } from "../playlist-edits";
import type { StatsCardPlayer } from "../stats-card";
import type { PlayByPlayEvent, PlaylistClipItem, PlaylistCustomItem, PlaylistItem, StoredMatch } from "../../types/match";
import type { WatchGame } from "../watch-queue";

const HOST = "https://media.example.com";
const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "22222222-2222-4222-8222-222222222222";
const C3 = "33333333-3333-4333-8333-333333333333";

const ALVA: StatsCardPlayer = { id: "1", name: "Alva Berg", number: "7", teamId: "10", teamName: "AIK" };
const OLA: StatsCardPlayer = { id: "2", name: "Ola Nilsson", number: "12", teamId: "10", teamName: "AIK" };

const alva: CustomClipPerson = { teamNumber: 1, playerId: 1, pno: 7, name: "Alva Berg" };
const ola: CustomClipPerson = { teamNumber: 1, playerId: 2, pno: 12, name: "Ola Nilsson" };
const stranger: CustomClipPerson = { teamNumber: 2, playerId: 99, pno: 4, name: "Sam Ek" };

function event(eventId: number, pid: number | null, over: Partial<PlayByPlayEvent> = {}): PlayByPlayEvent {
  return {
    eventId,
    type: "3pt",
    subType: "jumpshot",
    period: 2,
    gameClockTime: "04:31:00",
    realWorldTime: "2026-10-12T17:00:00Z",
    isSuccessful: 1,
    qualifiers: [],
    player: pid === null ? undefined : { playerId: pid, pno: 7, firstName: "P", familyName: String(pid), teamNumber: 1 },
    ...over,
  };
}

function customClip(id: string, over: Partial<CustomClip> = {}): CustomClip {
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
    ...over,
  };
}

const shipUrl = (clipId: string, start = 110, end = 130) => `${HOST}/${customClipShipKey("m1", clipId, start, end)}`;

function custom(clipId: string, over: Partial<PlaylistCustomItem> = {}): PlaylistCustomItem {
  return { type: "custom", matchId: "m1", clipId, r2Url: shipUrl(clipId), ...over };
}

function clip(matchId: string, eventId: number, over: Partial<PlaylistClipItem> = {}): PlaylistClipItem {
  return { type: "clip", matchId, eventId, r2Url: `${HOST}/clips/${matchId}/${eventId}_pre10.0_post3.0_s100.0.mp4`, ...over };
}

const events = new Map<string, PlayByPlayEvent>([
  ["m1:1", event(1, 1)],
  ["m1:2", event(2, 2)],
]);

const customClips = new Map<string, CustomClip>([
  [C1, customClip(C1, { name: "Box out", players: [alva, ola] })],
  [C2, customClip(C2, { players: [stranger, ola] })],
  [C3, customClip(C3)],
]);

/** A draft with a section for Alva (s1) and Ola (s2). */
function two(): ReportDraft {
  let n = 0;
  return addSections(emptyDraft(), [ALVA, OLA], () => `s${++n}`);
}

const keyOf = (c: PlaylistItem) => itemKey(c);

describe("placing a coach's own clip", () => {
  it("goes to the section of the first person in its Who", () => {
    expect(placementOf(two(), custom(C1), customClips.get(C1))).toBe("s1");
  });

  it("goes to Their actions when its first person has no section, even if a later one does", () => {
    expect(placementOf(two(), custom(C2), customClips.get(C2))).toBe(TEAM_SECTION);
  });

  it("goes to Their actions when it names no one, or isn't known", () => {
    expect(placementOf(two(), custom(C3), customClips.get(C3))).toBe(TEAM_SECTION);
    expect(placementOf(two(), custom(C3), undefined)).toBe(TEAM_SECTION);
  });

  it("goes where the coach placed it first, and out when left out", () => {
    const key = customClipKey("m1", C1);
    expect(placementOf(moveClip(two(), key, "s2"), custom(C1), customClips.get(C1))).toBe("s2");
    expect(placementOf({ ...two(), placements: { [key]: LEFT_OUT } }, custom(C1), customClips.get(C1))).toBe(LEFT_OUT);
  });

  it("is placed by its key from Add clips: no placement where it would land by itself", () => {
    const k1 = customClipKey("m1", C1);
    const k2 = customClipKey("m1", C2);
    const placed = placeClips(two(), [k1, k2], "s1", events, customClips);
    expect(placed.placements).toEqual({ [k2]: "s1" });
    // Without the clips read, nothing is known about its people: it is placed by hand.
    expect(placeClips(two(), [k1], "s1", events).placements).toEqual({ [k1]: "s1" });
  });

  it("keeps a placement while the clip is in the playlist", () => {
    const key = customClipKey("m1", C1);
    const draft = moveClip(two(), key, "s2");
    expect(pruneDraft(draft, [custom(C1)])).toBe(draft);
    expect(pruneDraft(draft, [clip("m1", 1)]).placements).toEqual({});
  });
});

describe("deriveReportLayout with a coach's own clips", () => {
  const items: PlaylistItem[] = [clip("m1", 1), custom(C1), custom(C2), clip("m1", 2), custom("44444444-4444-4444-8444-444444444444")];

  it("leaves them out without the clips, as before", () => {
    const layout = deriveReportLayout(two(), items, events);
    expect(layout.sections.flatMap((s) => s.clips.map(keyOf))).toEqual(["m1:1", "m1:2"]);
    expect(layout.missing).toEqual([]);
  });

  it("places them beside the plays, in playlist order, and one not read is missing", () => {
    const layout = deriveReportLayout(two(), items, events, { customClips });
    expect(layout.sections.map((s) => [s.id, s.clips.map(keyOf)])).toEqual([
      [TEAM_SECTION, [customClipKey("m1", C2)]],
      ["s1", ["m1:1", customClipKey("m1", C1)]],
      ["s2", ["m1:2"]],
    ]);
    expect(layout.missing).toEqual([{ key: customClipKey("m1", "44444444-4444-4444-8444-444444444444"), matchId: "m1", eventId: null, clipId: "44444444-4444-4444-8444-444444444444" }]);
  });

  it("reads them in the report's order", () => {
    const draft = { ...two(), order: [customClipKey("m1", C1), "m1:1"] };
    const s1 = deriveReportLayout(draft, items, events, { customClips }).sections.find((s) => s.id === "s1")!;
    expect(s1.clips.map(keyOf)).toEqual([customClipKey("m1", C1), "m1:1"]);
  });

  it("saves them as a playlist with the plays, without their files", () => {
    const out = reportAsPlaylistClips(two(), [custom(C1, { note: "watch", groupId: "g" }), clip("m1", 1)], events, customClips);
    // Both are Alva's, in playlist order.
    expect(out).toEqual([
      { type: "custom", matchId: "m1", clipId: C1, note: "watch" },
      { type: "clip", matchId: "m1", eventId: 1 },
    ]);
  });

  it("counts them in the share sheet's outline", () => {
    const rows = reportOutline(two(), items, events, customClips);
    expect(rows.map((r) => [r.id, r.clips])).toEqual([
      [TEAM_SECTION, 1],
      ["p1", 2],
      ["p2", 1],
    ]);
  });
});

describe("a coach's own clip in the published report", () => {
  const sync = { syncVideoTime: 100, syncRealWorldTime: "2026-09-20T17:00:00Z" };
  // A play of Q1 10 s into the game: the clip's file starts on it (110 s), at 9:50.
  const near: PlayByPlayEvent = event(5, null, { period: 1, gameClockTime: "09:50", realWorldTime: "2026-09-20T17:00:10Z" });
  const game: WatchGame = { id: "m1", events: [near], syncPoint: sync, gameMarks: undefined };

  const build = (items: PlaylistItem[], over: Partial<Parameters<typeof buildScoutingReport>[0]> = {}) =>
    buildScoutingReport({
      draft: two(),
      playlist: { items },
      eventByKey: events,
      customClips,
      gameFor: () => game,
      labelsByKey: new Map([[customClipKey("m1", C1), ["Rebound", "Effort", "Third"]]]),
      now: new Date("2026-12-11T10:00:00Z"),
      ...over,
    });

  const clipsOf = (r: ReturnType<typeof build>) => r.report.sections.flatMap((s) => s.blocks).filter((b): b is ReportClip => b.kind === "clip");

  it("is a clip named by the coach, at its moment in the game, under its first person", () => {
    const built = build([custom(C1, { note: " Watch the weak side " })]);
    const alvas = built.report.sections.find((s) => s.player?.name === "Alva Berg")!;
    expect(alvas.blocks).toEqual([
      {
        kind: "clip",
        id: "c1",
        clipKey: customClipShipKey("m1", C1, 110, 130),
        posterKey: null,
        label: "Box out",
        type: "custom",
        subType: "",
        made: false,
        period: "Q1",
        clock: "09:30",
        game: null,
        note: "Watch the weak side",
        labels: ["Rebound", "Effort"],
      },
    ]);
    expect(built.clipKeys).toEqual([customClipShipKey("m1", C1, 110, 130)]);
    expect(built.report.header.clips).toBe(1);
    expect(isCustomReportClip(clipsOf(built)[0])).toBe(true);
  });

  it("is called Clip without a name, never by its labels", () => {
    const built = build([custom(C3)], { labelsByKey: new Map([[customClipKey("m1", C3), ["Press"]]]) });
    expect(clipsOf(built)[0]).toMatchObject({ label: "Clip", labels: ["Press"] });
  });

  it("takes its key play's kind without a name, never its colours", () => {
    // Anchored to the three at 110 s, inside the clip (112–130 saved, so 108–130 here).
    const keyed = new Map(customClips);
    keyed.set(C3, customClip(C3, { start: 108, anchorEventId: 5, anchorAt: 110, anchorIsKey: true }));
    const built = build([custom(C3)], { customClips: keyed });
    expect(clipsOf(built)[0]).toMatchObject({ label: "3PT made", type: "custom", subType: "", made: false });
    expect(isCustomReportClip(clipsOf(built)[0])).toBe(true);
    // Renamed, it is called its name, still marked as the coach's own and not as a made three.
    keyed.set(C3, customClip(C3, { start: 108, anchorEventId: 5, anchorAt: 110, anchorIsKey: true, name: "Corner three" }));
    expect(clipsOf(build([custom(C3)], { customClips: keyed }))[0]).toMatchObject({ label: "Corner three", type: "custom", made: false });
  });

  it("gives the period alone where the clock can't be read, and nothing without a synced game", () => {
    // The file starts 5 minutes from the play: too far to count the clock from.
    const far = build([custom(C1, { r2Url: shipUrl(C1, 400, 420) })]);
    expect(clipsOf(far)[0]).toMatchObject({ period: "Q1", clock: "" });
    const none = build([custom(C1)], { gameFor: () => undefined });
    expect(clipsOf(none)[0]).toMatchObject({ period: "", clock: "" });
  });

  it("carries its drawings and slow motion in its file's time", () => {
    const built = build([
      custom(C1, {
        drawings: [{ id: "x", t: 115, hold: 2, shapes: [{ kind: "spotlight", id: "a", at: { x: 0.51234, y: 0.5 }, r: 0.1 }] }],
        slowMotion: [{ id: "y", t: 125, length: 10, rate: 0.5 }],
      }),
    ]);
    expect(clipsOf(built)[0]).toMatchObject({
      drawings: [{ id: "d1", at: 5, hold: 2, shapes: [{ kind: "spotlight", id: "s1", at: { x: 0.512, y: 0.5 }, r: 0.1 }] }],
      slowMotion: [{ id: "w1", at: 15, length: 5, rate: 0.5 }],
    });
  });

  it("names its game when the report spans several", () => {
    const built = build([clip("m2", 1), custom(C1)], {
      eventByKey: new Map([...events, ["m2:1", event(1, 1)]]),
      matchLabel: (id) => (id === "m1" ? "vs AIK" : "vs Norra"),
    });
    expect(clipsOf(built).map((c) => c.game)).toEqual(["vs Norra", "vs AIK"]);
  });

  it("is missing when it has no file yet, or couldn't be read", () => {
    const gone = "44444444-4444-4444-8444-444444444444";
    const built = build([custom(C1, { r2Url: undefined }), custom(gone)]);
    expect(clipsOf(built)).toEqual([]);
    expect(built.missing).toEqual([
      { key: customClipKey("m1", gone), matchId: "m1", eventId: null, clipId: gone, reason: "no_clip" },
      { key: customClipKey("m1", C1), matchId: "m1", eventId: null, clipId: C1, reason: "not_shipped" },
    ]);
  });

  it("isn't in a report built without the clips, which stays as it was", () => {
    const plain = build([clip("m1", 1)], { customClips: undefined });
    const withOne = build([clip("m1", 1), custom(C1)], { customClips: undefined });
    expect(withOne.contentKey).toBe(plain.contentKey);
    expect(withOne.missing).toEqual([]);
  });

  it("changes the content key when its name changes", () => {
    const a = build([custom(C1)]);
    const renamed = new Map(customClips).set(C1, customClip(C1, { name: "Box out!", players: [alva] }));
    const b = build([custom(C1)], { customClips: renamed });
    expect(a.contentKey).not.toBe(b.contentKey);
  });

  it("reads back from the stored report as it was built", () => {
    const built = build([custom(C1)]);
    const parsed = parseScoutingReport(JSON.parse(JSON.stringify(built.report)))!;
    expect(parsed.sections).toEqual(built.report.sections);
    expect(reportContentKey(parsed)).toBe(built.contentKey);
  });
});

describe("the custom clip file key", () => {
  it("is a key the report takes, beside a play's", () => {
    expect(REPORT_CLIP_KEY.test(customClipShipKey("m1", C1, 110, 130))).toBe(true);
    expect(REPORT_CLIP_KEY.test("clips/m1/c-11111111-1111-4111-8111-111111111111_s0.0_e600.0.mp4")).toBe(true);
    expect(REPORT_CLIP_KEY.test("clips/m1/12_pre10.0_post3.0_s100.0.mp4")).toBe(true);
    expect(clipKeyFromUrl(shipUrl(C1))).toBe(customClipShipKey("m1", C1, 110, 130));
  });

  it("refuses anything near it", () => {
    for (const key of [
      "clips/m1/c-11111111-1111-4111-8111-111111111111_s110_e130.0.mp4", // no tenth
      "clips/m1/c-11111111-1111-4111-8111-11111111111_s110.0_e130.0.mp4", // short id
      "clips/m1/c-11111111-1111-4111-8111-111111111111_s110.0.mp4", // no end
      "clips/m1/c-11111111-1111-4111-8111-111111111111_s-1.0_e130.0.mp4", // negative
      "clips/m1/c-11111111-1111-4111-8111-111111111111_s110.0_e130.0.mov",
      "clips/../c-11111111-1111-4111-8111-111111111111_s110.0_e130.0.mp4",
    ]) {
      expect(REPORT_CLIP_KEY.test(key), key).toBe(false);
    }
  });
});

describe("where a coach's own clip plays in the desktop's report", () => {
  const own = customClip(C1, { start: 112, end: 130 });

  it("plays the game's video over its stretch with the row's trim, no sync needed", () => {
    const source = reportCustomClipSource({ item: { preRollOffset: 2, postRollOffset: -3 }, clip: own, events: [], videoPath: "/v/game.mp4", syncPoint: null });
    expect(source).toEqual({ kind: "local", path: "/v/game.mp4", start: 110, end: 127 });
  });

  it("plays its uploaded copy without the video, and nothing without either", () => {
    expect(reportCustomClipSource({ item: { r2Url: shipUrl(C1) }, clip: own, events: [], videoPath: null, syncPoint: null })).toEqual({ kind: "shared", url: shipUrl(C1) });
    expect(reportCustomClipSource({ item: {}, clip: own, events: [], videoPath: null, syncPoint: null })).toEqual({ kind: "none", reason: "no_video" });
  });

  it("freezes and slows in its uploaded file's time, which its key says", () => {
    const item = { drawings: [{ id: "d", t: 115, hold: 2, shapes: [] }], slowMotion: [{ id: "s", t: 125, length: 10, rate: 0.5 as const }] };
    const fx = reportClipEffects(item, { kind: "shared", url: shipUrl(C1) });
    expect(fx).toEqual({ drawings: [{ id: "d", at: 5, hold: 2, shapes: [] }], slows: [{ id: "s", at: 15, length: 5, rate: 0.5 }] });
  });

  it("burns the first drawing its file shows into the poster", () => {
    const shapes = [{ kind: "spotlight" as const, id: "a", at: { x: 0.5, y: 0.5 }, r: 0.1 }];
    const item = { r2Url: shipUrl(C1), drawings: [{ id: "late", t: 140, hold: 2, shapes }, { id: "in", t: 118, hold: 2, shapes }] };
    expect(reportPosterDrawing(item)).toEqual({ t: 118, shapes });
  });
});

describe("the report's roster with a coach's own clips", () => {
  it("lists the players of a game only own clips come from", () => {
    const match = { id: "m9", homeTeam: { name: "AIK" }, awayTeam: { name: "Norra" }, events: [event(7, 42, { player: { playerId: 42, pno: 4, firstName: "Ida", familyName: "Ek", teamNumber: 1 } })] } as unknown as StoredMatch;
    const roster = playerRoster({ items: [custom(C1, { matchId: "m9" })], eventByKey: new Map(), matches: new Map([["m9", match]]) });
    expect(roster.map((p) => p.playerId)).toContain("42");
  });
});
