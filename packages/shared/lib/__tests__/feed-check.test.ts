import { describe, expect, it } from "vitest";
import { checkGeniusFeed, copyStatsCheck, feedCheckSummary, type FeedCheck } from "../feed-check";
import type { GeniusAction, GeniusFixture } from "../genius";

const HOME = 100;
const AWAY = 200;

function fixture(home: string, away: string): GeniusFixture {
  return {
    matchId: 1,
    matchTimeUTC: "2026-12-13 15:00:00",
    matchStatus: "COMPLETE",
    matchType: "REGULAR",
    statsSource: "FIBA.LiveStats",
    venueName: "",
    competitors: [
      { teamId: HOME, teamName: "Norrort", scoreString: home, isHomeCompetitor: 1, logoUrl: "" },
      { teamId: AWAY, teamName: "Fryshuset", scoreString: away, isHomeCompetitor: 0, logoUrl: "" },
    ],
  };
}

const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}:00`;

/**
 * A synthetic feed: each period opens with a `period start`, has a play every
 * `every` seconds of game clock, and closes with a `period end` at 0:00.
 * Every fourth play is a home basket and every sixth an away basket, so the
 * running score climbs. `stopAt` cuts the feed at a period and clock (seconds
 * left), as a stats program that hangs does.
 */
function game(opts: { periods?: number; every?: number; stopAt?: { period: number; left: number }; skip?: (p: number, left: number) => boolean } = {}) {
  const periods = opts.periods ?? 4;
  const every = opts.every ?? 20;
  const actions: GeniusAction[] = [];
  let n = 0;
  let s1 = 0;
  let s2 = 0;
  const push = (period: number, actionType: string, subType: string, left: number, teamId = 0) => {
    const ot = period > 4;
    actions.push({
      actionNumber: ++n,
      actionType,
      subType,
      period: ot ? period - 4 : period,
      periodType: ot ? "OVERTIME" : "REGULAR",
      clock: clock(left),
      shotClock: "00:24:00",
      timeActual: "2026-12-13 15:00:00",
      success: 1,
      personId: 0,
      shirtNumber: "",
      teamId,
      qualifiers: "",
      previousAction: 0,
      x: 0,
      y: 0,
      area: "",
      playersTeam1: "",
      playersTeam2: "",
      score1: String(s1),
      score2: String(s2),
    });
  };
  for (let p = 1; p <= periods; p++) {
    const length = p > 4 ? 300 : 600;
    push(p, "period", "start", length);
    let i = 0;
    for (let left = length - every; left > 0; left -= every) {
      if (opts.stopAt && (p > opts.stopAt.period || (p === opts.stopAt.period && left < opts.stopAt.left))) {
        return { actions, s1, s2 };
      }
      if (opts.skip?.(p, left)) continue;
      i++;
      if (i % 4 === 0) {
        s1 += 2;
        push(p, "2pt", "jumpshot", left, HOME);
      } else if (i % 6 === 0) {
        s2 += 2;
        push(p, "2pt", "layup", left, AWAY);
      } else {
        push(p, "rebound", "defensive", left, HOME);
      }
      if (i % 5 === 0) push(p, "substitution", "out", left, AWAY);
    }
    if (opts.stopAt && p >= opts.stopAt.period && opts.stopAt.left > 0) return { actions, s1, s2 };
    // A tie after regulation goes to overtime: give the home side the last basket of a final period.
    if (p >= 4 && p === periods && s1 === s2) {
      s1 += 2;
      push(p, "2pt", "jumpshot", 1, HOME);
    }
    push(p, "period", "end", 0);
  }
  return { actions, s1, s2 };
}

describe("checkGeniusFeed", () => {
  it("passes a whole game whose final score is the official one", () => {
    const { actions, s1, s2 } = game();
    const check = checkGeniusFeed(actions, fixture(String(s1), String(s2)));
    expect(check.ok).toBe(true);
    expect(check.issues).toEqual([]);
    expect(check.feedScore).toEqual([s1, s2]);
    expect(check.lastPlay).toEqual({ period: 4, clock: "00:00" });
  });

  it("passes a game decided in overtime", () => {
    const { actions, s1, s2 } = game({ periods: 6 });
    const check = checkGeniusFeed(actions, fixture(String(s1), String(s2)));
    expect(check.ok).toBe(true);
    expect(check.lastPlay).toEqual({ period: 6, clock: "00:00" });
  });

  it("flags a feed that stops in Q2 with 2:14 left, and says where", () => {
    const { actions } = game({ stopAt: { period: 2, left: 134 } });
    const check = checkGeniusFeed(actions, fixture("85", "80"));
    expect(check.ok).toBe(false);
    expect(check.issues.map((i) => i.kind)).toEqual(["ends_early", "score_mismatch"]);
    expect(check.lastPlay?.period).toBe(2);
    expect(check.lastPlay?.clock).toBe("02:20");
    expect(check.officialScore).toEqual([85, 80]);
  });

  it("doesn't compare with the fixture's score before the league marks the game complete (it reads 0–0 meanwhile)", () => {
    const { actions, s1, s2 } = game();
    const live = { ...fixture("0", "0"), matchStatus: "IN_PROGRESS" };
    const check = checkGeniusFeed(actions, live);
    expect(check.ok).toBe(true);
    expect(check.officialScore).toBeUndefined();
    expect(check.feedScore).toEqual([s1, s2]);
  });

  it("flags a feed that ends early even when the fixture has no score yet", () => {
    const { actions } = game({ stopAt: { period: 2, left: 134 } });
    const check = checkGeniusFeed(actions, fixture("", ""));
    expect(check.ok).toBe(false);
    expect(check.issues.map((i) => i.kind)).toEqual(["ends_early"]);
    expect(check.officialScore).toBeUndefined();
  });

  it("flags a final period with no end row", () => {
    const { actions, s1, s2 } = game();
    const cut = actions.filter((a) => !(a.actionType === "period" && a.subType === "end" && a.period === 4));
    const check = checkGeniusFeed(cut, fixture(String(s1), String(s2)));
    expect(check.issues.map((i) => i.kind)).toEqual(["ends_early"]);
  });

  it("flags a regulation game that ends tied (overtime missing)", () => {
    const { actions } = game();
    const last = actions[actions.length - 1];
    const tied = actions.map((a) => (a === last ? { ...a, score1: "50", score2: "50" } : a));
    const check = checkGeniusFeed(tied, fixture("", ""));
    expect(check.issues.map((i) => i.kind)).toEqual(["ends_early"]);
  });

  it("flags a final score that differs from the official one", () => {
    const { actions, s1, s2 } = game();
    const check = checkGeniusFeed(actions, fixture(String(s1 + 4), String(s2)));
    expect(check.ok).toBe(false);
    expect(check.issues).toEqual([{ kind: "score_mismatch" }]);
  });

  it("flags a stretch of game clock with no plays (the program hung and came back)", () => {
    const { actions, s1, s2 } = game({ skip: (p, left) => p === 1 && left < 500 && left > 200 });
    const check = checkGeniusFeed(actions, fixture(String(s1), String(s2)));
    expect(check.ok).toBe(false);
    expect(check.issues).toEqual([{ kind: "clock_gap", period: 1, from: "08:20", to: "03:20" }]);
  });

  it("does not count substitutions as plays when looking for gaps", () => {
    const base = game({ skip: (p, left) => p === 3 && left < 500 && left > 200 });
    const subs = [400, 300].map((left, i) => ({
      ...base.actions[0],
      actionNumber: 9000 + i,
      actionType: "substitution",
      subType: "in",
      period: 3,
      clock: clock(left),
    }));
    const check = checkGeniusFeed([...base.actions, ...subs], fixture(String(base.s1), String(base.s2)));
    expect(check.issues.map((i) => i.kind)).toEqual(["clock_gap"]);
  });

  it("flags a regulation period without plays", () => {
    const { actions, s1, s2 } = game();
    const noQ3 = actions.filter((a) => a.period !== 3 || a.periodType === "OVERTIME" || a.actionType === "period");
    const check = checkGeniusFeed(noQ3, fixture(String(s1), String(s2)));
    expect(check.issues.map((i) => i.kind)).toContain("missing_period");
    expect(check.issues.find((i) => i.kind === "missing_period")).toEqual({ kind: "missing_period", period: 3 });
  });

  it("reads plays in clock order, so late entries don't make gaps", () => {
    const { actions, s1, s2 } = game();
    // Move a Q1 play's row to after the period's end, as a table entering it late does.
    const late = actions.findIndex((a) => a.period === 1 && a.clock === "05:00:00");
    const moved = [...actions];
    const [row] = moved.splice(late, 1);
    moved.push({ ...row, actionNumber: 99999 });
    const check = checkGeniusFeed(moved, fixture(String(s1), String(s2)));
    expect(check.ok).toBe(true);
  });

  it("says nothing about a feed without plays (that is pbpStatus empty)", () => {
    const check = checkGeniusFeed([], fixture("80", "70"));
    expect(check.ok).toBe(true);
    expect(check.issues).toEqual([]);
  });
});

describe("feedCheckSummary", () => {
  it("names where the stats stop and the feed's score", () => {
    const { actions } = game({ stopAt: { period: 2, left: 134 } });
    const check = checkGeniusFeed(actions, fixture("85", "80"));
    expect(feedCheckSummary(check)).toBe(`League stats stop at Q2 2:20 (${check.feedScore![0]}–${check.feedScore![1]}). The final score is 85–80.`);
  });

  it("names a gap", () => {
    expect(
      feedCheckSummary({ ok: false, issues: [{ kind: "clock_gap", period: 3, from: "06:10", to: "02:40" }] }),
    ).toBe("League stats have no plays in Q3 from 6:10 to 2:40.");
  });

  it("names a score that differs", () => {
    expect(
      feedCheckSummary({ ok: false, issues: [{ kind: "score_mismatch" }], feedScore: [80, 70], officialScore: [82, 70] }),
    ).toBe("League stats end at 80–70, but the final score is 82–70.");
  });

  it("is empty for a good feed", () => {
    expect(feedCheckSummary({ ok: true, issues: [] })).toBe("");
  });
});

describe("copyStatsCheck", () => {
  const ev = (eventId: number) => ({ eventId, type: "2pt", subType: "", period: 1, gameClockTime: "09:00", realWorldTime: "", isSuccessful: 1, qualifiers: [] });
  const whole: FeedCheck = { ok: true, issues: [] };
  const cut: FeedCheck = { ok: false, issues: [{ kind: "ends_early" }], lastPlay: { period: 2, clock: "02:14" }, feedScore: [50, 38] };

  it("is the league's own check when the copy has every play the feed has", () => {
    expect(copyStatsCheck(whole, [ev(1), ev(2)], [ev(2), ev(1)])).toEqual(whole);
    expect(copyStatsCheck(cut, [ev(1)], [ev(1)])).toEqual(cut);
  });

  it("says the copy is outdated when the feed now has plays it lacks", () => {
    expect(copyStatsCheck(whole, [ev(1), ev(2), ev(3)], [ev(1)])).toEqual({ ok: false, issues: [{ kind: "outdated", missing: 2 }] });
    expect(copyStatsCheck(cut, [ev(1), ev(2)], [ev(1)])).toEqual({ ...cut, issues: [{ kind: "outdated", missing: 1 }, { kind: "ends_early" }] });
  });

  it("knows nothing when the function sent no check (an older function)", () => {
    expect(copyStatsCheck(undefined, [ev(1)], [])).toBeNull();
  });

  it("summarises an outdated copy", () => {
    expect(feedCheckSummary({ ok: false, issues: [{ kind: "outdated", missing: 2 }] })).toBe("The league has updated the stats since this game was imported.");
  });
});
