import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent } from "../../types/match";
import {
  FIXED_CLIP_SECONDS,
  POSSESSION_LEAD_SECONDS,
  POSSESSION_TAIL_SECONDS,
  clipAnchor,
  feedSplitsPossessions,
  placeTimeouts,
  possessionAround,
  type PossessionPlay,
  type PossessionTimeline,
} from "../possession";
import { spansPossessions } from "../clip-composer";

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
  it("splits at a side-out foul: the press break, then the play after the inbound", () => {
    const theirs = made(1100, 2);
    const sideOut = play(1112, "foul", 2); // a reach on the press: side-out to the same team
    const ours = made(1131, 1);
    const tl = timeline([theirs, sideOut, ours]);
    const press = possessionAround(tl, { play: sideOut });
    expect(press).toMatchObject({ kind: "possession", from: theirs, to: sideOut, period: 2 });
    expect(press.start).toBe(1100 - POSSESSION_LEAD_SECONDS);
    expect(press.end).toBe(1112 + POSSESSION_TAIL_SECONDS);
    expect(possessionAround(tl, { play: ours })).toMatchObject({ from: sideOut, to: ours, start: 1111, end: 1133 });
  });

  it("takes an offensive foul and its turnover as one whistle", () => {
    const start = rebound(1200, 1, "defensive");
    const charge = play(1215, "foul", 1, { gameClockTime: "06:00", subType: "offensive" });
    const turnover = play(1215.4, "turnover", 1, { gameClockTime: "06:00" });
    const theirs = made(1240, 2, { gameClockTime: "05:40" });
    const tl = timeline([start, charge, turnover, theirs]);
    expect(possessionAround(tl, { play: charge })).toMatchObject({ from: start, to: charge });
    expect(possessionAround(tl, { play: theirs })).toMatchObject({ from: turnover, to: theirs });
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

  it("ends an and-one at the basket, and the next stretch starts at its free throw", () => {
    const before = play(1300, "turnover", 2);
    const andOne = made(1315, 1, { gameClockTime: "06:25" });
    const foul = play(1315.5, "foul", 2, { gameClockTime: "06:25" });
    const ft = play(1340, "freethrow", 1, { gameClockTime: "06:25", subType: "1of1" });
    const next = play(1360, "turnover", 2, { gameClockTime: "06:10" });
    const tl = timeline([before, andOne, foul, ft, next]);
    expect(possessionAround(tl, { play: andOne })).toMatchObject({ from: before, to: andOne, end: 1317 });
    expect(possessionAround(tl, { play: ft }), "the free throw means the play that led to it").toMatchObject({ to: andOne });
    expect(possessionAround(tl, { play: next })).toMatchObject({ from: ft, to: next, start: 1339 });
  });

  it("ends at a foul that gives free throws; the free throws are in no stretch", () => {
    const start = rebound(1390, 1, "defensive");
    const foul = play(1404, "foul", 2, { gameClockTime: "05:00" });
    const first = play(1420, "freethrow", 1, { gameClockTime: "05:00", subType: "1of2" });
    const second = play(1440, "freethrow", 1, { gameClockTime: "05:00", subType: "2of2" });
    const theirs = made(1462, 2, { gameClockTime: "04:40" });
    const tl = timeline([start, foul, first, second, theirs]);
    expect(possessionAround(tl, { play: foul })).toMatchObject({ from: start, to: foul, end: 1406 });
    expect(possessionAround(tl, { play: first })).toMatchObject({ to: foul });
    expect(possessionAround(tl, { time: 1430 }), "a second at the line means the play that led to the foul").toMatchObject({ to: foul });
    expect(possessionAround(tl, { play: theirs }), "the other team brings it in after the last free throw").toMatchObject({ from: second, start: 1439 });
  });

  it("starts the next stretch at a missed last free throw, with its rebound", () => {
    const foul = play(1500, "foul", 2, { gameClockTime: "03:00" });
    const ft = play(1520, "freethrow", 1, { gameClockTime: "03:00", subType: "1of1", isSuccessful: 0 });
    const dreb = rebound(1522, 2, "defensive");
    const theirs = made(1540, 2, { gameClockTime: "02:40" });
    const tl = timeline([rebound(1490, 1, "defensive"), foul, ft, dreb, theirs]);
    expect(possessionAround(tl, { play: dreb })).toMatchObject({ from: ft, to: theirs });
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

  it("ends at the shooting foul and starts again at the last free throw (Alvik–Fryshuset)", () => {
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
    // What Alvik did between 0:54 and 0:44, up to the foul; then from the missed last free throw to Lindahl's basket.
    expect(possessionAround(tl, { time: 1547 })).toMatchObject({ kind: "possession", from: theirs, to: foul, start: 1539, end: 1556 });
    expect(possessionAround(tl, { play: ours })).toMatchObject({ kind: "possession", from: ft2, to: ours, start: 1597, end: 1625 });
  });
});

describe("timeouts", () => {
  it("a timeout after a whistle is that whistle's: the play out of it starts when the clock does", () => {
    const start = play(1000, "rebound", 1, { subType: "defensive", gameClockTime: "06:20" });
    const foul = play(1020, "foul", 2, { gameClockTime: "06:00" });
    const ours = made(1130, 1, { gameClockTime: "05:50" });
    const tl = { ...timeline([start, foul, ours]), timeouts: [{ period: 2, at: 1025, resume: 1110, clock: "06:00" }] };
    expect(possessionAround(tl, { play: foul })).toMatchObject({ from: start, to: foul, toKind: "play" });
    expect(possessionAround(tl, { play: ours })).toMatchObject({ from: null, fromKind: "timeout", to: ours, start: 1107, end: 1132 });
    expect(possessionAround(tl, { time: 1060 }), "during the timeout: the stretch that led to it").toMatchObject({ to: foul });
  });

  it("a timeout with no whistle before it ends the stretch the feed didn't stop (a ball out of bounds)", () => {
    const start = play(1000, "rebound", 1, { subType: "defensive", gameClockTime: "06:40" });
    const ours = made(1130, 1, { gameClockTime: "06:05" });
    const tl = { ...timeline([start, ours]), timeouts: [{ period: 2, at: 1012, resume: 1100, clock: "06:30" }] };
    expect(possessionAround(tl, { time: 1008 })).toMatchObject({ from: start, to: null, toKind: "timeout", end: 1014 });
    expect(possessionAround(tl, { play: ours })).toMatchObject({ fromKind: "timeout", start: 1097, to: ours });
  });

  it("places the game's timeouts on the axis", () => {
    const placed = placeTimeouts(
      [{ eventId: 9, period: 2, clock: "06:00", realWorldTime: "a", resumeRealWorldTime: "b", kind: "team", teamNumber: 1, scoreHome: null, scoreAway: null }],
      (rwt) => (rwt === "a" ? 1025 : rwt === "b" ? 1110 : null),
    );
    expect(placed).toEqual([{ period: 2, at: 1025, resume: 1110, clock: "06:00" }]);
  });
});

describe("whistles", () => {
  // Alvik–Fryshuset Q1 as the feed has it, in video seconds: plays and the clock's stops and starts.
  const q1 = (clock: string) => ({ period: 1, gameClockTime: clock });
  const layup = made(1526, 1, q1("01:08"));
  const mogren = made(1540, 2, q1("00:54"));
  const foul = play(1554, "foul", 2, q1("00:44")); // logged 6 s after its whistle
  const ft1 = play(1582, "freethrow", 1, { ...q1("00:44"), subType: "1of2", isSuccessful: 0 });
  const ft2 = play(1598, "freethrow", 1, { ...q1("00:44"), subType: "2of2", isSuccessful: 0 });
  const oreb = play(1600, "rebound", 1, { ...q1("00:43"), subType: "offensive" }); // out of bounds, Alvik's ball
  const lindahl = made(1623, 1, q1("00:40"));
  const late = made(1661, 2, q1("00:13"));
  const whistles = [
    { period: 1, stop: 1548, start: 1598, clock: "00:44" }, // the foul; the clock starts on the missed last free throw
    { period: 1, stop: 1599, start: 1619, clock: "00:43" }, // a second later the ball is out: Alvik inbounds
    { period: 1, stop: 1640, start: 1652, clock: "00:23" }, // a whistle no play explains
  ];
  const tl = { ...timeline([layup, mogren, foul, ft1, ft2, oreb, lindahl, late], [{ period: 1, start: 0, end: 1700 }]), whistles };

  it("ends at the whistle, to the second, not when the foul was logged", () => {
    expect(possessionAround(tl, { time: 1547 })).toMatchObject({ kind: "possession", from: mogren, to: foul, toKind: "whistle", start: 1539, end: 1550 });
    expect(possessionAround(tl, { play: foul })).toMatchObject({ from: mogren, end: 1550 });
    expect(possessionAround(tl, { play: ft1 }), "a free throw means the play that led to the foul").toMatchObject({ end: 1550 });
  });

  it("takes the second the clock ran after the missed free throw as part of the stop: the next starts at the inbound", () => {
    expect(possessionAround(tl, { play: lindahl })).toMatchObject({ fromKind: "whistle", from: null, to: lindahl, start: 1616, end: 1625 });
    // Leonard at 26:56, 3 s before the clock starts on the inbound: where that stretch starts.
    expect(possessionAround(tl, { time: 1616 })).toMatchObject({ start: 1616, to: lindahl });
    // Earlier in the stop (at the line, the ball out, the rebound logged then): the stretch that led to the foul.
    expect(possessionAround(tl, { time: 1615 })).toMatchObject({ to: foul, end: 1550 });
    expect(possessionAround(tl, { time: 1570 })).toMatchObject({ to: foul, end: 1550 });
    expect(possessionAround(tl, { play: oreb })).toMatchObject({ to: foul });
    expect(possessionAround(tl, { play: ft2 })).toMatchObject({ to: foul });
  });

  it("starts after a made last free throw at the inbound, when the clock starts", () => {
    const foul2 = play(1100, "foul", 2, q1("05:00"));
    const fta = play(1120, "freethrow", 1, { ...q1("05:00"), subType: "1of2" });
    const ftb = play(1135, "freethrow", 1, { ...q1("05:00"), subType: "2of2" });
    const theirs = made(1160, 2, q1("04:40"));
    const t2 = { ...timeline([made(1080, 2, q1("05:15")), foul2, fta, ftb, theirs], [{ period: 1, start: 0, end: 1700 }]), whistles: [{ period: 1, stop: 1097, start: 1142, clock: "05:00" }] };
    expect(possessionAround(t2, { play: theirs })).toMatchObject({ fromKind: "whistle", start: 1139, to: theirs });
    expect(possessionAround(t2, { time: 1139 })).toMatchObject({ to: theirs });
    expect(possessionAround(t2, { play: ftb }), "the free throw: the play that led to the foul").toMatchObject({ toKind: "whistle", end: 1099 });
  });

  it("starts at the inbound when a substitution holds it up after the last free throw", () => {
    // Alvik–Fryshuset Q1 1:32: Alvik's last free throw at 24:47 goes in, a substitution, the clock starts at 25:01.
    const foul2 = play(1446, "foul", 2, q1("01:32"));
    const ftb = play(1487, "freethrow", 1, { ...q1("01:32"), subType: "2of2" });
    const sub = play(1496, "substitution", 1, q1("01:32"));
    const three = play(1515, "3pt", 2, { ...q1("01:19"), isSuccessful: 0 });
    const dreb = play(1523, "rebound", 1, { ...q1("01:15"), subType: "defensive" });
    const t2 = { ...timeline([foul2, ftb, sub, three, dreb], [{ period: 1, start: 0, end: 1700 }]), whistles: [{ period: 1, stop: 1446, start: 1501, clock: "01:32" }] };
    expect(possessionAround(t2, { play: three })).toMatchObject({ fromKind: "whistle", from: null, start: 1498, to: dreb });
    expect(possessionAround(t2, { time: 1505 })).toMatchObject({ start: 1498 });
  });

  it("starts the play out of a timeout when the clock starts, after a missed free throw that went out", () => {
    const foul2 = play(1100, "foul", 2, q1("05:00"));
    const ft = play(1130, "freethrow", 1, { ...q1("05:00"), subType: "1of1", isSuccessful: 0 });
    const ato = made(1230, 1, q1("04:45"));
    const t2 = {
      ...timeline([made(1080, 2, q1("05:15")), foul2, ft, ato], [{ period: 1, start: 0, end: 1700 }]),
      whistles: [
        { period: 1, stop: 1097, start: 1130, clock: "05:00" },
        { period: 1, stop: 1131, start: 1215, clock: "04:59" }, // out, then a timeout
      ],
    };
    expect(possessionAround(t2, { play: ato })).toMatchObject({ fromKind: "whistle", start: 1212, to: ato });
  });

  it("stops at a whistle no play explains, and goes on from its restart", () => {
    expect(possessionAround(tl, { time: 1630 })).toMatchObject({ from: lindahl, to: null, toKind: "whistle", start: 1622, end: 1642 });
    expect(possessionAround(tl, { play: late })).toMatchObject({ fromKind: "whistle", start: 1649, to: late, end: 1663 });
  });

  it("starts a few seconds before the clock does, for the inbound, but never before the whistle", () => {
    const before = rebound(1000, 2, "defensive");
    const ours = made(1030, 1, q1("01:20"));
    const short = { ...timeline([before, ours], [{ period: 1, start: 0, end: 1700 }]), whistles: [{ period: 1, stop: 1010, start: 1011.5, clock: "01:30" }] };
    expect(possessionAround(short, { play: ours })).toMatchObject({ fromKind: "whistle", start: 1010 });
  });

  it("ends at a basket the clock stopped after (the last two minutes)", () => {
    const shot = made(1000, 1, q1("01:30"));
    const next = made(1030, 2, q1("01:10"));
    const t2 = { ...timeline([made(980, 2, q1("01:45")), shot, next], [{ period: 1, start: 0, end: 1700 }]), whistles: [{ period: 1, stop: 1001, start: 1012, clock: "01:30" }] };
    expect(possessionAround(t2, { play: shot })).toMatchObject({ to: shot, toKind: "play", end: 1002 });
    expect(possessionAround(t2, { play: next })).toMatchObject({ fromKind: "whistle", start: 1009 });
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

describe("spansPossessions (who a clip suggests)", () => {
  // Their basket, then ours 20 s later, then theirs again: three possessions.
  const theirs = made(1100, 2);
  const ours = made(1120, 1);
  const again = made(1140, 2);
  const tl = timeline([theirs, ours, again]);

  it("a clip of one possession keeps its key play's player", () => {
    const around = possessionAround(tl, { play: ours });
    expect(spansPossessions(tl, around, ours)).toBe(false);
  });

  it("a clip that runs into the next possession suggests nobody", () => {
    expect(spansPossessions(tl, { start: 1101, end: 1145 }, ours)).toBe(true);
  });

  it("says nothing where the feed can't split possessions, or with no key play", () => {
    const unsplit = timeline([theirs, ours, again], undefined, false);
    expect(spansPossessions(unsplit, { start: 1090, end: 1150 }, ours)).toBe(false);
    expect(spansPossessions(tl, { start: 1090, end: 1150 }, null)).toBe(false);
  });
});
