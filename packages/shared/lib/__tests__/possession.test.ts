import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent } from "../../types/match";
import {
  FIXED_CLIP_SECONDS,
  POSSESSION_LEAD_SECONDS,
  POSSESSION_TAIL_SECONDS,
  clipAnchor,
  feedSplitsPossessions,
  possessionAround,
  type PossessionPlay,
  type PossessionTimeline,
} from "../possession";

let nextId = 1;
/** A play at `time` seconds into the video. */
function play(time: number, type: string, team: 1 | 2, extra: Partial<PlayByPlayEvent> = {}): PossessionPlay {
  const eventId = nextId++;
  const period = extra.period ?? 2;
  return {
    key: `m:${eventId}`,
    time,
    event: {
      eventId,
      type,
      subType: "",
      period,
      gameClockTime: extra.gameClockTime ?? clockAt(time),
      realWorldTime: "",
      isSuccessful: 1,
      eventTeam: { teamCode: "", teamName: team === 1 ? "Home" : "Away", teamNumber: team },
      qualifiers: [],
      ...extra,
    },
  };
}
/** A clock that counts down one second a second from 10:00 at 1000 s. */
const clockAt = (t: number) => {
  const left = Math.max(0, 600 - (t - 1000));
  return `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(Math.round(left % 60)).padStart(2, "0")}`;
};
const made = (t: number, team: 1 | 2, extra: Partial<PlayByPlayEvent> = {}) => play(t, "2pt", team, extra);
const miss = (t: number, team: 1 | 2) => play(t, "2pt", team, { isSuccessful: 0 });
const rebound = (t: number, team: 1 | 2, side: "defensive" | "offensive") => play(t, "rebound", team, { subType: side });

/** The game; `splits` adds a turnover in another quarter, so the feed is one that records them. */
function timeline(given: PossessionPlay[], bands = [{ period: 2, start: 1000, end: 1600 }], splits = true): PossessionTimeline {
  const plays = splits ? [...given, play(5000, "turnover", 1, { period: 4 })] : given;
  const byTime = plays.map((_, i) => i).sort((a, b) => plays[a].time - plays[b].time || plays[a].event.eventId - plays[b].event.eventId);
  return { plays, byTime, bands };
}

describe("possessionAround", () => {
  it("takes a press break whole: from the other team's basket to the score, past a side-out", () => {
    const theirs = made(1100, 2);
    const sideOut = play(1112, "foul", 2); // a reach on the press: side-out, same possession
    const ours = made(1131, 1);
    const tl = timeline([theirs, sideOut, ours]);
    const w = possessionAround(tl, { play: ours });
    expect(w).toMatchObject({ kind: "possession", from: theirs, to: ours, period: 2 });
    expect(w.start).toBe(1100 - POSSESSION_LEAD_SECONDS);
    expect(w.end).toBe(1131 + POSSESSION_TAIL_SECONDS);
    // From the foul in the middle of it too.
    expect(possessionAround(tl, { play: sideOut })).toMatchObject({ from: theirs, to: ours });
  });

  it("keeps going through an offensive rebound and ends at a defensive one", () => {
    const start = rebound(1200, 1, "defensive");
    const m1 = miss(1210, 1);
    const oreb = rebound(1212, 1, "offensive");
    const m2 = miss(1218, 1);
    const dreb = rebound(1220, 2, "defensive");
    const tl = timeline([start, m1, oreb, m2, dreb]);
    expect(possessionAround(tl, { play: m1 })).toMatchObject({ from: start, to: dreb });
  });

  it("ends an and-one at its free throw, and a trip at its last free throw", () => {
    const before = play(1300, "turnover", 2);
    const andOne = made(1315, 1, { gameClockTime: "06:25" });
    const foul = play(1315.5, "foul", 2, { gameClockTime: "06:25" });
    const ft = play(1340, "freethrow", 1, { gameClockTime: "06:25", subType: "1of1" });
    const tl = timeline([before, andOne, foul, ft]);
    expect(possessionAround(tl, { play: andOne })).toMatchObject({ from: before, to: ft });

    const first = play(1400, "freethrow", 2, { gameClockTime: "05:00", subType: "1of2" });
    const second = play(1430, "freethrow", 2, { gameClockTime: "05:00", subType: "2of2" });
    const trip = timeline([rebound(1390, 2, "defensive"), first, second]);
    expect(possessionAround(trip, { play: first }).to).toBe(second);
  });

  it("lets a missed last free throw go on to the rebound", () => {
    const before = rebound(1500, 1, "defensive");
    const ft = play(1520, "freethrow", 1, { subType: "2of2", isSuccessful: 0 });
    const dreb = rebound(1522, 2, "defensive");
    expect(possessionAround(timeline([before, ft, dreb]), { play: ft })).toMatchObject({ from: before, to: dreb });
  });

  it("starts at the period's start and stays inside the play's period", () => {
    const lastOfQ1 = made(990, 1, { period: 1 });
    const first = made(1020, 2);
    const tl = timeline([lastOfQ1, first], [
      { period: 1, start: 400, end: 995 },
      { period: 2, start: 1005, end: 1600 },
    ]);
    const w = possessionAround(tl, { play: first });
    expect(w).toMatchObject({ kind: "possession", from: null, to: first, start: 1005, period: 2 });
  });

  it("around a second: the possession under the playhead, and the one a basket just ended", () => {
    const a = made(1100, 2);
    const b = made(1130, 1);
    const c = made(1150, 2);
    const tl = timeline([a, b, c]);
    expect(possessionAround(tl, { time: 1120 })).toMatchObject({ from: a, to: b });
    expect(possessionAround(tl, { time: 1131 })).toMatchObject({ from: a, to: b });
    expect(possessionAround(tl, { time: 1140 })).toMatchObject({ from: b, to: c });
  });

  it("falls back to a fixed clip when the feed records no rebounds or turnovers", () => {
    const a = made(1100, 2);
    const b = made(1130, 1);
    const tl = timeline([a, b], undefined, false);
    expect(feedSplitsPossessions(tl)).toBe(false);
    const w = possessionAround(tl, { play: b });
    expect(w).toMatchObject({ kind: "fixed", end: 1133, start: 1133 - FIXED_CLIP_SECONDS });
    expect(possessionAround(tl, { time: 1200 })).toMatchObject({ kind: "fixed", start: 1180, end: 1200 });
  });

  it("falls back when the clock ran longer than a possession runs (the feed missed plays)", () => {
    const a = rebound(1100, 1, "defensive");
    const b = made(1190, 1);
    expect(possessionAround(timeline([a, b]), { play: b }).kind).toBe("fixed");
  });

  it("measures on the game clock: free throws make a possession long in the video, not on the clock", () => {
    // Alvik–Fryshuset Q1, as the feed has it: Mogren scores at 0:54 (25:40 in the video); Alvik is fouled at 0:44,
    // misses both free throws, keeps the ball on a team rebound and Lindahl scores at 0:40 (27:03).
    const q1 = { period: 1 };
    const theirs = made(1540, 2, { ...q1, gameClockTime: "00:54" });
    const foul = play(1554, "foul", 2, { ...q1, gameClockTime: "00:44" });
    const ft1 = play(1582, "freethrow", 1, { ...q1, gameClockTime: "00:44", subType: "1of2", isSuccessful: 0 });
    const dead = play(1582, "rebound", 1, { ...q1, gameClockTime: "00:44", subType: "offensivedeadball" });
    const ft2 = play(1598, "freethrow", 1, { ...q1, gameClockTime: "00:44", subType: "2of2", isSuccessful: 0 });
    const oreb = play(1600, "rebound", 1, { ...q1, gameClockTime: "00:43", subType: "offensive" });
    const ours = made(1623, 1, { ...q1, gameClockTime: "00:40" });
    const tl = timeline([theirs, foul, ft1, dead, ft2, oreb, ours], [{ period: 1, start: 0, end: 1700 }]);
    const w = possessionAround(tl, { time: 1547 });
    expect(w).toMatchObject({ kind: "possession", from: theirs, to: ours, start: 1539, end: 1625 });
  });
});

describe("clipAnchor", () => {
  it("past a basket, the playhead is in the next possession, not the one the basket ended", () => {
    // Alvik–Fryshuset: Alvik's layup, Fryshuset scores at 25:40, Alvik brings it in and is mid-play at 25:47.
    const layup = made(1526, 1);
    const theirs = made(1540, 2);
    const next = rebound(1580, 2, "defensive");
    const tl = timeline([layup, theirs, next]);
    const at = clipAnchor(theirs, 1547);
    expect(at).toEqual({ time: 1547 });
    expect(possessionAround(tl, at!)).toMatchObject({ from: theirs, to: next });
  });

  it("keeps the play on screen while the playhead is before it or just past it", () => {
    const p = made(1540, 2);
    expect(clipAnchor(p, 1530)).toEqual({ play: p }); // a row just clicked: its pre-roll
    expect(clipAnchor(p, 1541)).toEqual({ play: p }); // the basket just scored
    expect(clipAnchor(p, null)).toEqual({ play: p }); // no footage
    expect(clipAnchor(null, null)).toBeNull();
  });
});
