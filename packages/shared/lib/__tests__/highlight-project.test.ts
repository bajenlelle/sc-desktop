import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, SyncPoint } from "../../types/match";
import { computeVideoTime } from "../clip-timing";
import { highlightCandidates } from "../highlight-picks";
import { splitClip } from "../highlight-timeline";
import {
  addClip,
  applyFraming,
  clipFromCandidate,
  createProject,
  customClip,
  cutClock,
  cutsByGame,
  forgetCustomClip,
  framingFailed,
  healGames,
  moveItem,
  parseProject,
  projectBytes,
  projectUsage,
  projectSeconds,
  rebaseProject,
  shiftClip,
  removeItem,
  retryFraming,
  setCard,
  setCardSeconds,
  setCrop,
  setFormat,
  textCard,
  usedStretches,
  CARD_MAX_SECONDS,
  type HighlightClipItem,
  type HighlightProjectDoc,
  type ProjectGameInput,
} from "../highlight-project";

const SYNC: SyncPoint = { syncVideoTime: 100, syncRealWorldTime: "2026-11-20T18:00:00.000Z" } as SyncPoint;
const PLAYER = 4242;

let nextEvent = 1;
/** A play `secondsIn` after the tip-off, by the player unless `by` says otherwise. */
function ev(secondsIn: number, type: string, extra: Partial<PlayByPlayEvent> = {}): PlayByPlayEvent {
  const at = new Date(Date.parse("2026-11-20T18:00:00.000Z") + secondsIn * 1000).toISOString();
  return {
    eventId: nextEvent++,
    type,
    period: 1,
    gameClockTime: "09:00",
    realWorldTime: at,
    isSuccessful: 1,
    subType: "jumpshot",
    qualifiers: [],
    player: { playerId: PLAYER, teamNumber: 1, firstName: "Probe", familyName: "Player", pno: 7 },
    scoreHome: 0,
    scoreAway: 0,
    ...extra,
  } as unknown as PlayByPlayEvent;
}

function game(id: string, events: PlayByPlayEvent[], sync: SyncPoint | null = SYNC, extra: Partial<ProjectGameInput["game"]> = {}): ProjectGameInput {
  return {
    game: { matchId: id, title: `Home – Away ${id}`, date: "2026-11-20", ...extra },
    syncPoint: sync ?? undefined,
    candidates: highlightCandidates({ matchId: id, events }, PLAYER),
  };
}

const ids = () => {
  let n = 0;
  return () => `i${++n}`;
};

const SUBJECT = { kind: "player", personKey: String(PLAYER), name: "Probe Player", number: "7", teamName: "Home" } as const;

describe("createProject", () => {
  const g = game("m1", [ev(60, "2pt"), ev(120, "3pt"), ev(200, "3pt"), ev(300, "2pt", { subType: "dunk" } as Partial<PlayByPlayEvent>), ev(400, "2pt")]);

  it("puts the suggested plays on the timeline once, best first", () => {
    const doc = createProject({ preset: "game_recap", subject: SUBJECT, games: [g], framing: true, newId: ids() });
    expect(doc.v).toBe(1);
    expect(doc.format).toBe("9:16");
    expect(doc.games).toEqual([g.game]);
    const clips = doc.items as HighlightClipItem[];
    expect(clips.length).toBeGreaterThanOrEqual(4);
    expect(clips[0].source.playKey).toBe(g.candidates.find((c) => c.kind === "dunk")!.key);
    expect(clips.every((c) => c.crop.mode === "pending")).toBe(true);
  });

  it("starts centred with framing off", () => {
    const doc = createProject({ preset: "game_recap", subject: SUBJECT, games: [g], framing: false, newId: ids() });
    expect((doc.items as HighlightClipItem[]).every((c) => c.crop.mode === "centre" && c.crop.reason === "off")).toBe(true);
  });

  it("takes one play for a single play", () => {
    const doc = createProject({ preset: "single_play", subject: SUBJECT, games: [g], framing: true, newId: ids() });
    expect(doc.items).toHaveLength(1);
    expect(doc.targetSeconds).toBeLessThanOrEqual(15);
  });

  it("opens a recruiting tape on an intro card with the player's name, number and team, in 16:9", () => {
    const doc = createProject({ preset: "recruiting", subject: SUBJECT, games: [g], framing: false, newId: ids() });
    expect(doc.format).toBe("16:9");
    expect(doc.items[0]).toMatchObject({ kind: "card", seconds: 4, card: { type: "intro", fields: { name: "Probe Player", number: "7", team: "Home" } } });
    expect(doc.items.slice(1).every((i) => i.kind === "clip")).toBe(true);
  });

  it("leaves out plays a game without sync can't place", () => {
    const doc = createProject({ preset: "mix", subject: SUBJECT, games: [g, game("m2", [ev(50, "3pt")], null)], framing: true, newId: ids() });
    expect((doc.items as HighlightClipItem[]).every((c) => c.source.matchId === "m1")).toBe(true);
  });
});

describe("a clip from a candidate", () => {
  it("is timed around the play, in source seconds", () => {
    const events = [ev(30, "3pt")];
    const [c] = highlightCandidates({ matchId: "m1", events }, PLAYER);
    const clip = clipFromCandidate(c, SYNC, true, "x")!;
    const at = computeVideoTime(c.anchor, SYNC)!;
    expect(at).toBe(130);
    expect(clip.source).toEqual({ matchId: "m1", playKey: c.key, eventIds: [c.anchor.eventId], anchorEventId: c.anchor.eventId, anchorAt: 130 });
    expect(clip.in).toBeLessThan(at);
    expect(clip.out).toBeGreaterThan(at);
    expect(clipFromCandidate(c, undefined, true, "y")).toBeNull();
  });
});

function sample(): HighlightProjectDoc {
  const g = game("m1", [ev(60, "2pt"), ev(120, "3pt"), ev(200, "3pt"), ev(300, "2pt")]);
  return createProject({ preset: "game_recap", subject: SUBJECT, games: [g], framing: true, newId: ids() });
}

describe("edits", () => {
  it("adds, moves and removes items", () => {
    const doc = sample();
    const [a, b, c] = doc.items.map((i) => i.id);
    expect(moveItem(doc, a, 2).items.map((i) => i.id).slice(0, 3)).toEqual([b, c, a]);
    expect(removeItem(doc, b).items.map((i) => i.id)).not.toContain(b);
    const extra = { ...(doc.items[0] as HighlightClipItem), id: "new" };
    expect(addClip(doc, extra).items.at(-1)!.id).toBe("new");
    expect(addClip(doc, extra, 0).items[0].id).toBe("new");
    expect(moveItem(doc, "nope", 1)).toBe(doc);
  });

  it("frames a pending clip and tightens it while untrimmed", () => {
    const doc = sample();
    const id = doc.items[0].id;
    const kfs = [{ t: 150, cx: 0.4 }];
    const framed = applyFraming(doc, id, { keyframes: kfs, window: { start: 155, end: 158 }, check: true, shotMissing: false });
    const clip = framed.items[0] as HighlightClipItem;
    expect(clip.crop).toEqual({ mode: "auto", keyframes: kfs, check: true, shotMissing: false });
    expect([clip.in, clip.out]).toEqual([155, 158]);
    // Already framed, or set by hand: a late answer changes nothing.
    expect(applyFraming(framed, id, { keyframes: [], window: null, check: false, shotMissing: false })).toBe(framed);
    const manual = setCrop(doc, id, { mode: "manual", keyframes: kfs });
    expect(applyFraming(manual, id, { keyframes: [], window: null, check: false, shotMissing: false })).toBe(manual);
  });

  it("keeps a trimmed clip's length when framing lands", () => {
    const doc = sample();
    const trimmed: HighlightProjectDoc = { ...doc, items: doc.items.map((i, k) => (k === 0 && i.kind === "clip" ? { ...i, in: 140, out: 149, trimmed: true } : i)) };
    const clip = applyFraming(trimmed, doc.items[0].id, { keyframes: [], window: { start: 155, end: 158 }, check: false, shotMissing: false }).items[0] as HighlightClipItem;
    expect([clip.in, clip.out]).toEqual([140, 149]);
  });

  it("marks a failed framing, and tries it again", () => {
    const doc = sample();
    const id = doc.items[0].id;
    const failed = framingFailed(doc, id);
    expect((failed.items[0] as HighlightClipItem).crop).toEqual({ mode: "centre", reason: "failed" });
    expect((retryFraming(failed, id).items[0] as HighlightClipItem).crop).toEqual({ mode: "pending" });
  });
});

describe("rebaseProject", () => {
  it("moves a clip and everything on it with its play when the game's sync changes", () => {
    const events = [ev(30, "3pt")];
    const g = game("m1", events);
    const base = createProject({ preset: "single_play", subject: SUBJECT, games: [g], framing: true, newId: ids() });
    const id = base.items[0].id;
    const doc: HighlightProjectDoc = {
      ...setCrop(base, id, { mode: "manual", keyframes: [{ t: 129, cx: 0.3 }] }),
    };
    (doc.items[0] as HighlightClipItem).slows = [{ id: "s", t: 128, length: 1, rate: 0.5 }];
    const before = doc.items[0] as HighlightClipItem;
    const moved = rebaseProject(doc, new Map([["m1", { syncPoint: { ...SYNC, syncVideoTime: 103 } as SyncPoint, events }]]));
    expect(moved.changed).toBe(1);
    const clip = moved.doc.items[0] as HighlightClipItem;
    expect(clip.in).toBeCloseTo(before.in + 3, 6);
    expect(clip.out).toBeCloseTo(before.out + 3, 6);
    expect(clip.source.anchorAt).toBe(133);
    expect(clip.crop).toEqual({ mode: "manual", keyframes: [{ t: 132, cx: 0.3 }] });
    expect(clip.slows![0].t).toBe(131);

    const same = rebaseProject(moved.doc, new Map([["m1", { syncPoint: { ...SYNC, syncVideoTime: 103 } as SyncPoint, events }]]));
    expect(same.changed).toBe(0);
    expect(same.doc).toBe(moved.doc);
  });

  it("leaves a clip alone when its game or play isn't there", () => {
    const doc = sample();
    expect(rebaseProject(doc, new Map()).changed).toBe(0);
  });
});

describe("healGames", () => {
  it("points a project at the game it was merged into", () => {
    const g = game("personal-1", [ev(60, "3pt")], SYNC, { sourceGameId: "genius-9" });
    const doc = createProject({ preset: "game_recap", subject: SUBJECT, games: [g], framing: true, newId: ids() });
    const healed = healGames(doc, [{ id: "club-1", sourceGameId: "genius-9" }]);
    expect(healed.healed).toBe(1);
    expect(healed.doc.games[0].matchId).toBe("club-1");
    const clip = healed.doc.items[0] as HighlightClipItem;
    expect(clip.source.matchId).toBe("club-1");
    expect(clip.source.playKey!.startsWith("club-1:")).toBe(true);
    expect(healGames(healed.doc, [{ id: "club-1", sourceGameId: "genius-9" }]).doc).toBe(healed.doc);
  });
});

describe("parseProject", () => {
  it("reads back what it wrote, and refuses what isn't a project", () => {
    const doc = sample();
    expect(parseProject(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(parseProject(null)).toBeNull();
    expect(parseProject({ ...doc, v: 2 })).toBeNull();
    expect(parseProject({ ...doc, items: "x" })).toBeNull();
  });

  it("drops an item it can't read and keeps the rest", () => {
    const doc = sample();
    const raw = JSON.parse(JSON.stringify(doc));
    raw.items.splice(1, 0, { kind: "clip", id: "bad" }, { kind: "card", id: "c", seconds: 2, card: { type: "end", line: "x" } });
    const parsed = parseProject(raw)!;
    expect(parsed.items).toHaveLength(doc.items.length + 1);
    expect(parsed.items[1]).toMatchObject({ kind: "card", id: "c" });
  });
});

describe("size and length", () => {
  it("counts the doc's bytes and the video's seconds", () => {
    const doc = sample();
    expect(projectBytes(doc)).toBe(new TextEncoder().encode(JSON.stringify(doc)).length);
    const clips = doc.items as HighlightClipItem[];
    expect(projectSeconds(doc)).toBeCloseTo(clips.reduce((s, c) => s + (c.out - c.in), 0), 3);
  });
});

describe("cards and format", () => {
  const g = game("m1", [ev(60, "2pt"), ev(120, "3pt")]);
  const base = () => createProject({ preset: "game_recap", subject: SUBJECT, games: [g], framing: false, newId: ids() });

  it("changes a card's words and keeps its length between 1 and the most", () => {
    let doc = addClip(base(), textCard("t1", "Season 2026"), 0);
    expect(projectSeconds(doc)).toBeCloseTo(projectSeconds(base()) + 3, 3);
    doc = setCard(doc, "t1", { type: "text", text: "Fall 2026" });
    expect(doc.items[0]).toMatchObject({ card: { text: "Fall 2026" } });
    expect(setCardSeconds(doc, "t1", 99).items[0]).toMatchObject({ seconds: CARD_MAX_SECONDS });
    expect(setCardSeconds(doc, "t1", 0).items[0]).toMatchObject({ seconds: 1 });
    // No change is the same document (no step of the history).
    expect(setCard(doc, "t1", { type: "text", text: "Fall 2026" })).toBe(doc);
    expect(setCardSeconds(doc, "c-none", 5)).toBe(doc);
  });

  it("switches the shape and keeps each clip's window", () => {
    const doc = base();
    const wide = setFormat(doc, "16:9");
    expect(wide.format).toBe("16:9");
    expect(wide.items).toBe(doc.items);
    expect(setFormat(wide, "16:9")).toBe(wide);
  });
});

describe("clips cut by hand", () => {
  const plays = [ev(60, "2pt"), ev(120, "3pt", { period: 3, gameClockTime: "04:12" } as Partial<PlayByPlayEvent>)];
  const g = game("m1", plays);
  const base = () => createProject({ preset: "single_play", subject: SUBJECT, games: [g], framing: false, newId: ids() });

  it("lists each game's cuts in the video's order and says where they are", () => {
    const anchor = plays[1];
    let doc = addClip(base(), customClip("m1", 300, 306, { eventId: anchor.eventId, at: 220 }, "cut-b"));
    doc = addClip(doc, customClip("m1", 50, 55, null, "cut-a"), 0);
    expect(cutsByGame(doc).get("m1")?.map((c) => c.id)).toEqual(["cut-a", "cut-b"]);
    expect(cutsByGame(doc).has("m2")).toBe(false);
    const b = doc.items.find((i) => i.id === "cut-b") as HighlightClipItem;
    expect(cutClock(b, plays)).toBe("Q3 04:12");
    expect(cutClock(doc.items[0] as HighlightClipItem, plays)).toBeNull();
  });

  it("merges the stretches of a game already in the video", () => {
    let doc = addClip(base(), customClip("m1", 10, 20, null, "a"));
    doc = addClip(doc, customClip("m1", 15, 25, null, "b"));
    doc = addClip(doc, customClip("m1", 40, 45, null, "c"));
    doc = addClip(doc, customClip("m2", 0, 5, null, "d"));
    const used = usedStretches(doc, "m1");
    expect(used.slice(0, 1)).toEqual([[10, 25]]);
    expect(used).toContainEqual([40, 45]);
    expect(used.every(([a, b], k) => a < b && (k === 0 || a > used[k - 1][1]))).toBe(true);
  });

  it("counts what a video is made of for analytics, without any names or text", () => {
    let doc = addClip(base(), customClip("m1", 10, 20, null, "cut"));
    doc = {
      ...doc,
      music: { path: "/x/song.mp3", name: "Song", durationMs: 120_000, offset: 0, at: 4, volume: 1, fadeIn: 0, fadeOut: 0, duckGame: false },
      items: doc.items.map((i) =>
        i.id === "cut" && i.kind === "clip"
          ? { ...i, zooms: [{ id: "z", from: 11, to: 12, scale: 1.5, x: 0.5, y: 0.5 }], replay: { from: 12, to: 14, rate: 0.5 as const } }
          : i,
      ),
    };
    const u = projectUsage(doc);
    expect(u.cuts).toBe(1);
    expect(u.zooms).toBe(1);
    expect(u.replays).toBe(1);
    expect(u.music).toBe(true);
    expect(u.music_placed).toBe(true);
    expect(u.clips).toBe(doc.items.filter((i) => i.kind === "clip").length);
    expect(JSON.stringify(u)).not.toContain("Song");
  });
});

describe("a cut saved as the coach's own clip", () => {
  const plays = [ev(60, "2pt")];
  const g = game("m1", plays);
  const base = () => createProject({ preset: "single_play", subject: SUBJECT, games: [g], framing: false, newId: ids() });
  const withId = (clip: HighlightClipItem, customClipId: string): HighlightClipItem => ({ ...clip, source: { ...clip.source, customClipId } });
  const at = computeVideoTime(plays[0], SYNC)!;

  it("keeps the clip's id through a save and a read", () => {
    const doc = addClip(base(), withId(customClip("m1", 150, 158, { eventId: plays[0].eventId, at }, "cut"), "cc-1"));
    const back = parseProject(JSON.parse(JSON.stringify(doc)))!;
    expect(back).toEqual(doc);
    expect((back.items.find((i) => i.id === "cut") as HighlightClipItem).source.customClipId).toBe("cc-1");
  });

  it("reads an older cut without one, and drops an id that isn't a string", () => {
    const doc = addClip(base(), customClip("m1", 150, 158, null, "cut"));
    const raw = JSON.parse(JSON.stringify(doc));
    expect((parseProject(raw)!.items.find((i) => i.id === "cut") as HighlightClipItem).source).not.toHaveProperty("customClipId");
    raw.items.find((i: { id: string }) => i.id === "cut").source.customClipId = 42;
    const cut = parseProject(raw)!.items.find((i) => i.id === "cut") as HighlightClipItem;
    expect(cut.source).not.toHaveProperty("customClipId");
    expect(cut.in).toBe(150);
  });

  it("keeps it when the sync moves the clip, and on both parts of a split", () => {
    const cut = withId(customClip("m1", 150, 158, { eventId: plays[0].eventId, at }, "cut"), "cc-1");
    const doc = addClip(base(), cut);
    const moved = rebaseProject(doc, new Map([["m1", { syncPoint: { ...SYNC, syncVideoTime: 103 } as SyncPoint, events: plays }]]));
    const after = moved.doc.items.find((i) => i.id === "cut") as HighlightClipItem;
    expect(after.in).toBe(153);
    expect(after.source.customClipId).toBe("cc-1");
    expect(shiftClip(cut, 2).source.customClipId).toBe("cc-1");
    const split = splitClip(doc, "cut", 154, "cut-2");
    const parts = split.items.filter((i): i is HighlightClipItem => i.kind === "clip" && (i.id === "cut" || i.id === "cut-2"));
    expect(parts).toHaveLength(2);
    expect(parts.map((c) => c.source.customClipId)).toEqual(["cc-1", "cc-1"]);
  });

  it("forgets the id of a clip whose save failed, and nothing else", () => {
    let doc = addClip(base(), withId(customClip("m1", 150, 158, null, "a"), "cc-1"));
    doc = addClip(doc, withId(customClip("m1", 170, 175, null, "b"), "cc-2"));
    const out = forgetCustomClip(doc, "cc-1");
    expect((out.items.find((i) => i.id === "a") as HighlightClipItem).source).not.toHaveProperty("customClipId");
    expect((out.items.find((i) => i.id === "b") as HighlightClipItem).source.customClipId).toBe("cc-2");
    expect(forgetCustomClip(out, "cc-1")).toBe(out);
  });
});
