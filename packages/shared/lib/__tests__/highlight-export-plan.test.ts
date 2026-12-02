import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent, SyncPoint } from "../../types/match";
import { highlightCandidates } from "../highlight-picks";
import { END_CARD_ID, planSequenceItems, resolveProject, type PlanGame } from "../highlight-export-plan";
import { createProject, sequenceItems, setCrop, type HighlightClipItem, type HighlightProjectDoc, type HighlightPreset } from "../highlight-project";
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
