import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, SyncPoint } from "../../types/match";
import { highlightCandidates } from "../highlight-picks";
import { clipIdOf, END_CARD_ID, planSequenceItems, renderedTimeOf, replayId, resolveProject, type PlanGame } from "../highlight-export-plan";
import { addClip, clipLevel, createProject, customClip, setGraphic, setLabels, textCard, defaultReplay, sequenceItems, setClipSound, setClipTexts, setCrop, setGameVolume, setHideAuto, setMusic, setMusicRange, musicRange, setReplay, setSlows, type HighlightClipItem, type HighlightProjectDoc, type HighlightPreset } from "../highlight-project";
import { buildSequence } from "../highlight-sequence";

const T0 = Date.UTC(2026, 10, 20, 18, 0, 0);
const SYNC = { syncVideoTime: 100, syncRealWorldTime: new Date(T0).toISOString() } as SyncPoint;
let id = 1;
function play(sec: number, type: string, over: Partial<PlayByPlayEvent> = {}): PlayByPlayEvent {
  return {
    eventId: id++, type, subType: "jumpshot", period: 1, gameClockTime: "05:00", realWorldTime: new Date(T0 + sec * 1000).toISOString(),
    isSuccessful: 1, player: { playerId: 77, pno: 7, firstName: "Probe", familyName: "Player", teamNumber: 1 },
    eventTeam: null, qualifiers: [], scoreHome: 10, scoreAway: 8, ...over,
  };
}

const events = [play(60, "3pt"), play(120, "2pt", { subType: "dunk" }), play(200, "2pt"), play(260, "block")];
const candidates = highlightCandidates({ matchId: "m1", events }, 77);
const game: PlanGame = { id: "m1", videoPath: "/games/m1.mp4", homeTeam: "Home Club", awayTeam: "Away Club", line: "9 pts", finalScore: "70–60" };
let n = 0;

function project(preset: HighlightPreset): HighlightProjectDoc {
  return createProject({
    preset,
    subject: { kind: "player", personKey: "77", name: "Probe Player", number: "7", teamName: "Home Club" },
    games: [{ game: { matchId: "m1", title: "Home Club – Away Club", date: "2026-11-20" }, syncPoint: SYNC, candidates }],
    framing: false,
    newId: () => `c${++n}`,
  });
}

const ctx = (games: Map<string, PlanGame> = new Map([["m1", game]])) => ({
  games,
  candidateOf: (k: string) => candidates.find((c) => c.key === k),
  player: { name: "Probe Player", number: "7" },
  endCard: { line: "Clipped automatically with", seconds: 2 },
});

describe("the graphic on each clip", () => {
  const overlays = (doc: HighlightProjectDoc) =>
    resolveProject(doc, ctx()).segments.flatMap((s) => (s.kind === "clip" ? [s.overlay?.kind ?? "none"] : []));

  it("follows the kind until the user picks one, clip by clip", () => {
    let doc = project("game_recap");
    const ids = doc.items.map((i) => i.id);
    expect(overlays(doc)).toEqual(["hook", ...Array(ids.length - 1).fill("label")]);
    // Name and stats on the third clip as well, nothing on the first: the second keeps its label.
    doc = setGraphic(setGraphic(doc, ids[2], "hook"), ids[0], "none");
    expect(overlays(doc).slice(0, 3)).toEqual(["none", "label", "hook"]);
    // Back to the kind's choice.
    expect(overlays(setGraphic(doc, ids[0], null))[0]).toBe("hook");
  });

  it("puts name and stats on a clip cut by hand, never a play label (it has no play)", () => {
    const base = project("single_play");
    const cut = customClip("m1", 130, 136, null, "cut1");
    const doc = addClip(base, cut);
    expect(overlays(setGraphic(doc, "cut1", "label")).at(-1)).toBe("none");
    const hooked = resolveProject(setGraphic(doc, "cut1", "hook"), ctx()).segments.find((s) => s.kind === "clip" && s.itemId === "cut1");
    expect(hooked).toMatchObject({ overlay: { kind: "hook", line: "9 pts" } });
    expect(hooked?.kind === "clip" && hooked.overlay?.kind === "hook" && hooked.overlay.who).toMatch(/^#7 Probe Player/);
  });

  it("labels every play or none when the user says so for the whole video, and a clip's own choice still wins", () => {
    const doc = project("game_recap");
    const ids = doc.items.map((i) => i.id);
    expect(overlays(setLabels(doc, false))).toEqual(["hook", ...Array(ids.length - 1).fill("none")]);
    const mix = { ...doc, preset: "mix" as const };
    expect(overlays(setLabels(mix, true))).toEqual(["hook", ...Array(ids.length - 1).fill("label")]);
    expect(overlays(setGraphic(setLabels(doc, false), ids[1], "label"))[1]).toBe("label");
    expect(setLabels(setLabels(doc, true), true).labels).toBe(true);
  });

  it("reads an older document's hidden label as none", () => {
    const doc = project("game_recap");
    const first = doc.items[0] as HighlightClipItem;
    expect(overlays({ ...doc, items: [{ ...first, hideAuto: true }, ...doc.items.slice(1)] })[0]).toBe("none");
  });
});

describe("cards in the plan", () => {
  it("paints an intro and a text card where they are, as long as they show, and leaves out cards with no painter", () => {
    let doc = project("recruiting");
    doc = addClip(doc, textCard("t1", "Defense"), 2);
    doc = addClip(doc, { kind: "card", id: "img", seconds: 3, card: { type: "image", path: "/x.png" } });
    const plan = resolveProject(doc, ctx());
    expect(plan.format).toBe("16:9");
    expect(plan.segments[0]).toMatchObject({ kind: "card", itemId: doc.items[0].id, card: { type: "intro" }, seconds: 4 });
    expect(plan.segments[2]).toMatchObject({ kind: "card", itemId: "t1", card: { type: "text", text: "Defense" }, seconds: 3 });
    expect(plan.segments.some((s) => s.kind === "card" && s.itemId === "img")).toBe(false);
    // A recruiting tape has no hook and no labels, and no pan in 16:9.
    expect(plan.segments.every((s) => s.kind !== "clip" || (s.overlay === null && s.cropKeyframes.length === 0))).toBe(true);
    const seq = buildSequence(planSequenceItems(plan));
    expect(seq.duration).toBeCloseTo(plan.seconds, 3);
    expect(seq.itemRange.get("t1")).toBeDefined();
  });
});

describe("resolveProject", () => {
  it("cuts each clip at its own ends, opens on the hook and labels the rest, then the end card", () => {
    const doc = project("game_recap");
    const plan = resolveProject(doc, ctx());
    const clips = plan.segments.filter((s) => s.kind === "clip");
    expect(clips).toHaveLength(doc.items.length);
    expect(clips.map((c) => c.kind === "clip" && c.overlay?.kind)).toEqual(["hook", ...Array(clips.length - 1).fill("label")]);
    const first = doc.items[0] as HighlightClipItem;
    expect(clips[0]).toMatchObject({ videoPath: "/games/m1.mp4", start: first.in, end: first.out });
    expect(plan.segments.at(-1)).toEqual({ kind: "end", line: "Clipped automatically with", seconds: 2 });
    expect(plan.hardCuts).toBe(true);
  });

  it("follows the kind: a mix has only the hook, a single play only its label", () => {
    const mix = resolveProject({ ...project("game_recap"), preset: "mix" }, ctx()).segments.filter((s) => s.kind === "clip");
    expect(mix.map((c) => c.kind === "clip" && (c.overlay?.kind ?? null))).toEqual(["hook", ...Array(mix.length - 1).fill(null)]);
    const single = resolveProject(project("single_play"), ctx()).segments.filter((s) => s.kind === "clip");
    expect(single.map((c) => c.kind === "clip" && c.overlay?.kind)).toEqual(["label"]);
  });

  it("is as long as the preview's sequence, plus the end card", () => {
    const base = project("game_recap");
    const doc: HighlightProjectDoc = {
      ...base,
      items: base.items.map((i, k) => (k === 0 && i.kind === "clip" ? { ...i, slows: [{ id: "s", t: i.in + 1, length: 2, rate: 0.5 }], drawings: [{ id: "d", t: i.out - 1, hold: 2, shapes: [] }] } : i)),
    };
    const plan = resolveProject(doc, ctx());
    expect(plan.seconds).toBeCloseTo(buildSequence(sequenceItems(doc)).duration + 2, 3);
  });

  it("plays in the preview as long as it renders, ending on the end card", () => {
    const plan = resolveProject(project("game_recap"), ctx());
    const seq = buildSequence(planSequenceItems(plan));
    expect(seq.duration).toBeCloseTo(plan.seconds, 3);
    expect(seq.spans.at(-1)).toMatchObject({ kind: "card", itemId: END_CARD_ID });
  });

  it("pans in 9:16 only", () => {
    const base = project("game_recap");
    const id1 = base.items[0].id;
    const doc = setCrop(base, id1, { mode: "manual", keyframes: [{ t: 150, cx: 0.3 }] });
    expect(resolveProject(doc, ctx()).segments[0]).toMatchObject({ itemId: id1, cropKeyframes: [{ t: 150, cx: 0.3 }] });
    expect(resolveProject({ ...doc, format: "16:9" }, ctx()).segments[0]).toMatchObject({ itemId: id1, cropKeyframes: [] });
  });

  it("leaves out clips whose video isn't here, and has no end card without a clip", () => {
    const doc = project("game_recap");
    const plan = resolveProject(doc, ctx(new Map([["m1", { ...game, videoPath: null }]])));
    expect(plan.missing).toBe(doc.items.length);
    expect(plan.segments).toEqual([]);
    expect(plan.seconds).toBe(0);
  });

  it("draws nothing over a clip without a play, and the hook moves to the first one with a play", () => {
    const doc = project("game_recap");
    const custom = { ...(doc.items[0] as HighlightClipItem), id: "custom", source: { ...(doc.items[0] as HighlightClipItem).source, playKey: null } };
    const plan = resolveProject({ ...doc, items: [custom, ...doc.items] }, ctx());
    const clips = plan.segments.filter((s) => s.kind === "clip");
    expect(clips[0]).toMatchObject({ itemId: "custom", overlay: null });
    expect(clips[1]).toMatchObject({ overlay: { kind: "hook" } });
  });
});

describe("effects and text in the plan", () => {
  it("puts a slowed replay of the key moment right after its clip", () => {
    const base = project("game_recap");
    const first = base.items[0] as HighlightClipItem;
    const doc = setReplay(base, first.id, defaultReplay(first));
    const plan = resolveProject(doc, ctx());
    const [a, b] = plan.segments;
    expect(b).toMatchObject({ kind: "clip", itemId: replayId(first.id), replayOf: first.id, overlay: null });
    expect(b.kind === "clip" && b.end - b.start).toBeCloseTo(2, 6);
    expect(a.kind === "clip" && a.itemId).toBe(first.id);
    // A 2 s moment at half speed plays for 4 s, and the preview is as long.
    expect(plan.seconds).toBeCloseTo(resolveProject(base, ctx()).seconds + 4, 3);
    expect(buildSequence(planSequenceItems(plan)).duration).toBeCloseTo(plan.seconds, 3);
    expect(clipIdOf(replayId(first.id))).toBe(first.id);
  });

  it("takes the user's words for the hook and the label, or leaves them off", () => {
    const base = project("game_recap");
    const [h, l] = base.items as HighlightClipItem[];
    let doc = setClipTexts(base, h.id, [{ id: "x", role: "hook", text: "Career high", sub: "#7 Probe", pos: "top" }]);
    doc = setClipTexts(doc, l.id, [{ id: "y", role: "label", text: "Logo three", pos: "top" }]);
    const clips = resolveProject(doc, ctx()).segments.filter((s) => s.kind === "clip");
    expect(clips[0]).toMatchObject({ overlay: { kind: "hook", line: "Career high", who: "#7 Probe" } });
    expect(clips[1]).toMatchObject({ overlay: { kind: "label", play: "Logo three" } });
    const off = resolveProject(setHideAuto(doc, h.id, true), ctx()).segments[0];
    expect(off).toMatchObject({ overlay: null });
  });

  it("times free text in source seconds for the preview and rendered seconds for the export", () => {
    const base = project("game_recap");
    const c = base.items[0] as HighlightClipItem;
    let doc = setSlows(base, c.id, [{ id: "s", t: c.in, length: 2, rate: 0.5 }]);
    doc = setClipTexts(doc, c.id, [{ id: "t", role: "text", text: "Watch #7", from: c.in + 3, pos: "lower" }]);
    const seg = resolveProject(doc, ctx()).segments[0];
    // Two seconds at half speed from the clip's start (no ease in there), easing out over about 0.4 s, then a second.
    expect(seg.kind === "clip" && seg.texts).toEqual([{ id: "t", text: "Watch #7", pos: "lower", srcFrom: c.in + 3, srcTo: c.out, from: expect.closeTo(4.822, 2), to: expect.any(Number) }]);
    expect(renderedTimeOf([], 10, 20, 15)).toBe(5);
  });
});

describe("sound in the plan", () => {
  it("gives each clip the game's level times its own, nothing when muted, lowered under a song when asked", () => {
    const base = project("game_recap");
    const [a, b] = base.items as HighlightClipItem[];
    let doc = setGameVolume(base, 0.8);
    doc = setClipSound(doc, a.id, { volume: 0.5 });
    doc = setClipSound(doc, b.id, { muted: true });
    let clips = resolveProject(doc, ctx()).segments.filter((s) => s.kind === "clip");
    expect(clips.map((c) => c.kind === "clip" && c.volume).slice(0, 3)).toEqual([0.4, 0, 0.8]);
    doc = setMusic(doc, { path: "/m/song.mp3", name: "song.mp3", durationMs: 120_000, offset: 15, volume: 0.7, fadeIn: 1, fadeOut: 2, duckGame: true });
    const plan = resolveProject(doc, ctx());
    clips = plan.segments.filter((s) => s.kind === "clip");
    expect(clips[2]).toMatchObject({ volume: 0.28 });
    expect(plan.music).toEqual({ path: "/m/song.mp3", startSeconds: 15, playSeconds: plan.seconds, delaySeconds: 0, volume: 0.7, fadeInSeconds: 1, fadeOutSeconds: 2 });
    expect(clipLevel(doc, { muted: true })).toBe(0);
  });

  it("starts the song where it's put, stops it where it's cut, and lowers the game only under it", () => {
    const base = setMusic(project("game_recap"), { path: "/m/song.mp3", name: "song.mp3", durationMs: 120_000, offset: 10, volume: 0.7, fadeIn: 1, fadeOut: 2, duckGame: true });
    const total = resolveProject(base, ctx()).seconds;
    const clipsOf = (d: HighlightProjectDoc) => resolveProject(d, ctx()).segments.filter((s) => s.kind === "clip");
    const first = clipsOf(base)[0];
    const firstLong = first.kind === "clip" ? first.end - first.start : 0;
    // From the second clip on, cut a second before the end.
    const doc = setMusicRange(base, total, { at: firstLong, until: total - 1, offset: 10 });
    const plan = resolveProject(doc, ctx());
    expect(plan.music).toMatchObject({ startSeconds: 10, delaySeconds: firstLong, playSeconds: total - 1 - firstLong });
    const levels = clipsOf(doc).map((c) => c.kind === "clip" && c.volume);
    expect(levels[0], "the first clip has the game at its own level").toBe(1);
    expect(levels[1], "the song lowers the game under the second").toBe(0.35);
    // An end at the video's end isn't kept: the song follows the video's length.
    expect(setMusicRange(base, total, { at: 0, until: total, offset: 10 })).toBe(base);
    expect(setMusicRange(doc, total, { at: 0, until: total, offset: 10 }).music).not.toHaveProperty("until");
  });

  it("keeps the song inside the video and the song's own length", () => {
    const m = { at: 50, until: 80, offset: 30, durationMs: 40_000 };
    expect(musicRange(m, 60)).toEqual([50, 60]);
    expect(musicRange({ ...m, at: 0 }, 60)).toEqual([0, 10]);
    expect(musicRange({ offset: 0, durationMs: 0 }, 20)).toEqual([0, 20]);
    expect(musicRange({ ...m, at: 100 }, 20)).toEqual([19, 20]);
  });

  it("has no song without a clip to put it under", () => {
    const doc = setMusic(project("game_recap"), { path: "/m/s.mp3", name: "s", durationMs: 1000, offset: 0, volume: 1, fadeIn: 0, fadeOut: 0, duckGame: false });
    expect(resolveProject(doc, ctx(new Map([["m1", { ...game, videoPath: null }]]))).music).toBeNull();
  });
});
