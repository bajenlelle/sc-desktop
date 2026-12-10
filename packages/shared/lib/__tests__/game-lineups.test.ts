import { describe, expect, it } from "vitest";
import type { PlayByPlayEvent } from "../../types/match";
import { gameLineups } from "../game-lineups";

let nextId = 1;
const A = [1, 2, 3, 4, 5];
const B = [1, 2, 3, 4, 6];
const AWAY = [11, 12, 13, 14, 15];

/** A home play at a clock with the fives on the floor. */
function at(period: number, clock: string, home: number[] | null, extra: Partial<PlayByPlayEvent> = {}): PlayByPlayEvent {
  return {
    eventId: nextId++,
    type: "rebound",
    subType: "defensive",
    period,
    gameClockTime: clock,
    realWorldTime: "",
    isSuccessful: 1,
    player: { playerId: 1, pno: 1, firstName: "A", familyName: "One", teamNumber: 1 },
    eventTeam: { teamCode: "", teamName: "Home", teamNumber: 1 },
    qualifiers: [],
    onCourtHome: home,
    onCourtAway: home ? AWAY : null,
    ...extra,
  };
}
const basket = (team: 1 | 2): Partial<PlayByPlayEvent> => ({
  type: "2pt",
  subType: "layup",
  player: null,
  eventTeam: { teamCode: "", teamName: team === 1 ? "Home" : "Away", teamNumber: team },
});
const seconds = (list: ReturnType<typeof gameLineups>["home"], five: number[]) =>
  list.find((l) => l.personIds.join() === [...five].sort((a, b) => a - b).join())?.seconds;

describe("gameLineups", () => {
  it("a five's time runs from its first play to the next five's", () => {
    const g = gameLineups([at(1, "10:00", A), at(1, "06:00", A), at(1, "05:00", B), at(1, "01:00", B)]);
    expect(seconds(g.home, A)).toBe(240);
    expect(seconds(g.home, B)).toBe(360);
    expect(g.home[0].personIds).toEqual(B);
  });

  it("time is the game clock's, period by period", () => {
    const g = gameLineups([at(1, "08:00", A), at(1, "02:00", A), at(2, "09:00", B), at(2, "03:00", B)]);
    expect(seconds(g.home, A)).toBe(600);
    expect(seconds(g.home, B)).toBe(600);
  });

  it("overtime uses its own length", () => {
    const g = gameLineups([at(1, "10:00", A), at(5, "04:00", B), at(5, "01:00", B)]);
    expect(seconds(g.home, B)).toBe(300);
  });

  it("plus-minus is the score change while the five was on", () => {
    const g = gameLineups([
      at(1, "10:00", A),
      at(1, "09:00", A, basket(1)),
      at(1, "08:00", A, basket(1)),
      at(1, "07:00", A, basket(2)),
      at(1, "05:00", B, basket(2)),
    ]);
    const a = g.home.find((l) => l.personIds.join() === A.join())!;
    const b = g.home.find((l) => l.personIds.join() === B.join())!;
    expect(a.plusMinus).toBe(2);
    expect(b.plusMinus).toBe(-2);
    expect(g.away[0].plusMinus).toBe(0);
  });

  it("the five is the same whatever order the feed lists it", () => {
    const g = gameLineups([at(1, "10:00", [5, 4, 3, 2, 1]), at(1, "05:00", [1, 3, 2, 5, 4])]);
    expect(g.home).toHaveLength(1);
    expect(g.home[0].personIds).toEqual(A);
    expect(g.home[0].seconds).toBe(600);
  });

  it("no fives, no lineups", () => {
    const g = gameLineups([at(1, "10:00", null), at(1, "05:00", null)]);
    expect(g.home).toEqual([]);
    expect(g.away).toEqual([]);
  });

  it("each lineup's plays are the plays it was listed on", () => {
    const plays = [at(1, "10:00", A), at(1, "06:00", A), at(1, "05:00", B)];
    const g = gameLineups(plays);
    expect(g.home.find((l) => l.personIds.join() === A.join())!.eventIds).toEqual([plays[0].eventId, plays[1].eventId]);
    expect(g.away[0].eventIds).toHaveLength(3);
  });

  it("points for and against add up to the plus-minus", () => {
    const g = gameLineups([at(1, "10:00", A), at(1, "09:00", A, basket(1)), at(1, "08:00", A, basket(2)), at(1, "07:00", A, basket(2))]);
    const a = g.home[0];
    expect([a.ptsFor, a.ptsAgainst, a.plusMinus]).toEqual([2, 4, -2]);
    expect([g.away[0].ptsFor, g.away[0].ptsAgainst]).toEqual([4, 2]);
  });

  it("possessions are the box score's formula at both ends, averaged", () => {
    const shot = (team: 1 | 2, made: 0 | 1): Partial<PlayByPlayEvent> => ({
      type: "2pt",
      subType: "jumpshot",
      isSuccessful: made,
      player: { playerId: team === 1 ? 1 : 11, pno: 1, firstName: "A", familyName: "B", teamNumber: team },
      eventTeam: { teamCode: "", teamName: "", teamNumber: team },
    });
    const g = gameLineups([
      at(1, "10:00", A, shot(1, 1)), // home FGA 1
      at(1, "09:30", A, shot(2, 0)), // away FGA 1
      at(1, "09:20", A), // home defensive rebound: no possession
      at(1, "09:00", A, { type: "turnover", subType: "badpass" }), // home TO 1
      at(1, "08:00", B, shot(1, 1)), // another five
    ]);
    const a = g.home.find((l) => l.personIds.join() === A.join())!;
    expect(a.possessions).toBe((2 + 1) / 2);
    expect(g.home.find((l) => l.personIds.join() === B.join())!.possessions).toBe(0.5);
  });

  it("stints say when a five was on, in seconds since tip-off, touching stretches joined", () => {
    const g = gameLineups([at(1, "10:00", A), at(1, "06:00", A), at(1, "05:00", B), at(1, "02:00", A), at(2, "09:00", A)]);
    const a = g.home.find((l) => l.personIds.join() === A.join())!;
    // 10:00–6:00, then B to 5:00, then A from 5:00 through the end of the first and all of the second.
    expect(a.stints).toEqual([
      { start: 0, end: 240 },
      { start: 300, end: 1200 },
    ]);
    expect(g.periods).toEqual([
      { period: 1, start: 0, length: 600 },
      { period: 2, start: 600, length: 600 },
    ]);
  });

  it("marks the five that started and the one that closed the fourth", () => {
    const plays = [at(1, "10:00", A), at(1, "05:00", B), at(4, "09:00", A), at(4, "04:00", B), at(4, "00:30", B, basket(1))];
    const g = gameLineups(plays);
    const a = g.home.find((l) => l.personIds.join() === A.join())!;
    const b = g.home.find((l) => l.personIds.join() === B.join())!;
    expect([a.started, a.closed]).toEqual([true, false]);
    expect([b.started, b.closed]).toEqual([false, true]);
    expect(g.lateMargin).toBe(0);
  });

  it("no fourth quarter, no closing five", () => {
    const g = gameLineups([at(1, "10:00", A), at(1, "05:00", B)]);
    expect(g.home.some((l) => l.closed)).toBe(false);
    expect(g.lateMargin).toBeNull();
  });
});
