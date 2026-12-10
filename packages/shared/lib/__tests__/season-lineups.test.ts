import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent } from "../../types/match";
import { LINEUP_MIN_POSS, seasonLineups, type SeasonGame } from "../season-lineups";

let nextId = 1;
const A = [1, 2, 3, 4, 5];
const B = [1, 2, 3, 4, 6];
const OPP = [11, 12, 13, 14, 15];

/** A play at a clock with the team's five on the floor, the team at home (side 1) or away (side 2). */
function at(
  side: 1 | 2,
  period: number,
  clock: string,
  five: number[] | null,
  extra: Partial<PlayByPlayEvent> = {},
): PlayByPlayEvent {
  return {
    eventId: nextId++,
    type: "rebound",
    subType: "defensive",
    period,
    gameClockTime: clock,
    realWorldTime: "",
    isSuccessful: 1,
    player: { playerId: five?.[0] ?? 1, pno: 1, firstName: "A", familyName: "One", teamNumber: side },
    eventTeam: { teamCode: "", teamName: "", teamNumber: side },
    qualifiers: [],
    onCourtHome: five ? (side === 1 ? five : OPP) : null,
    onCourtAway: five ? (side === 1 ? OPP : five) : null,
    ...extra,
  };
}

/** A made two by the team (own) or its opponent, on the given side's numbering. */
function two(side: 1 | 2, by: "own" | "opp"): Partial<PlayByPlayEvent> {
  const team = by === "own" ? side : side === 1 ? 2 : 1;
  return {
    type: "2pt",
    subType: "jumpshot",
    isSuccessful: 1,
    player: { playerId: by === "own" ? 1 : 11, pno: 1, firstName: "A", familyName: "B", teamNumber: team },
    eventTeam: { teamCode: "", teamName: "", teamNumber: team },
  };
}

/** A game where A plays the first half of the first quarter and B the rest, with `own`/`opp` baskets for A. */
function game(id: string, side: 1 | 2, aOwn: number, aOpp: number): SeasonGame {
  const plays: PlayByPlayEvent[] = [at(side, 1, "10:00", A)];
  let clock = 590;
  const tick = () => `0${Math.floor(clock / 60)}:${String(clock-- % 60).padStart(2, "0")}`.slice(-5);
  for (let i = 0; i < aOwn; i++) plays.push(at(side, 1, tick(), A, two(side, "own")));
  for (let i = 0; i < aOpp; i++) plays.push(at(side, 1, tick(), A, two(side, "opp")));
  plays.push(at(side, 1, "05:00", B), at(side, 4, "09:00", B), at(side, 4, "01:00", B));
  return { gameId: id, side, events: plays };
}

const five = (s: ReturnType<typeof seasonLineups>, ids: number[]) => s.fives.find((f) => f.personIds.join() === ids.join())!;

describe("seasonLineups", () => {
  it("adds a five up across games, home and away alike", () => {
    const s = seasonLineups([game("g1", 1, 3, 1), game("g2", 2, 2, 2)]);
    expect(s.games).toBe(2);
    const a = five(s, A);
    expect(a.games).toBe(2);
    expect(a.ptsFor).toBe(10);
    expect(a.ptsAgainst).toBe(6);
    expect(a.plusMinus).toBe(4);
    expect(a.starts).toBe(2);
    expect([...a.eventIds.keys()]).toEqual(["g1", "g2"]);
  });

  it("rates a five only from the minimum possessions", () => {
    const s = seasonLineups([game("g1", 1, 3, 1)]);
    const a = five(s, A);
    expect(a.possessions).toBe(2);
    expect(a.possessions).toBeLessThan(LINEUP_MIN_POSS);
    expect([a.offRtg, a.defRtg, a.net]).toEqual([null, null, null]);

    // 60 games of the same: 120 possessions, 360 points for and 120 against.
    const many = seasonLineups(Array.from({ length: 60 }, (_, i) => game(`g${i}`, 1, 3, 1)));
    const m = five(many, A);
    expect(m.possessions).toBe(120);
    expect(m.offRtg).toBe(300);
    expect(m.defRtg).toBe(100);
    expect(m.net).toBe(200);
  });

  it("pairs add up every five the two shared", () => {
    const s = seasonLineups([game("g1", 1, 3, 1)]);
    const pair12 = s.pairs.find((p) => p.personIds.join() === "1,2")!;
    const pair56 = s.pairs.find((p) => p.personIds.join() === "5,6");
    expect(pair12.seconds).toBe(five(s, A).seconds + five(s, B).seconds);
    expect(pair56).toBeUndefined();
    expect(s.pairs.find((p) => p.personIds.join() === "1,5")!.seconds).toBe(five(s, A).seconds);
  });

  it("a player's on and off add up to the team", () => {
    const s = seasonLineups(Array.from({ length: 30 }, (_, i) => game(`g${i}`, 1, 3, 1)));
    const p5 = s.players.find((p) => p.personId === 5)!;
    const p1 = s.players.find((p) => p.personId === 1)!;
    expect(p5.on.possessions + p5.off.possessions).toBe(p1.on.possessions);
    expect(p1.off.possessions).toBe(0);
    expect(p1.off.net).toBeNull();
    expect(p1.diff).toBeNull();
    expect(p5.on.net).toBe(200);
  });

  it("finds the starting five and who closed the close games", () => {
    const s = seasonLineups([game("g1", 1, 3, 1), game("g2", 2, 1, 1), game("g3", 1, 0, 0)]);
    expect(s.starting).toEqual({ personIds: A, games: 3 });
    expect(s.closing).toEqual({ personIds: B, games: 3, of: 3 });
  });

  it("a blowout isn't a close game", () => {
    const blowout = game("g1", 1, 8, 0); // 16 up going into the fourth
    const s = seasonLineups([blowout]);
    expect(s.closing).toBeNull();
  });

  it("skips games without fives", () => {
    const s = seasonLineups([{ gameId: "x", side: 1, events: [at(1, 1, "10:00", null)] }, game("g1", 1, 1, 0)]);
    expect(s.games).toBe(1);
  });

  it("counts the rotation from minutes a game", () => {
    const s = seasonLineups([game("g1", 1, 0, 0)]);
    // 1–4 play the whole 20 minutes, 5 plays 5, 6 plays 15.
    expect(s.rotation).toBe(5);
  });
});
