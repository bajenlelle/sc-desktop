import { describe, expect, it } from 'vitest';
import { searchPlayers, matchRosterPlayer, rosterPlayerName, type RosterPlayer } from '../roster-match';

const p = (personId: string, firstName: string, familyName: string): RosterPlayer => ({
  personId,
  firstName,
  familyName,
  shirtNumber: null,
  photoKey: null,
});

const roster = [
  p('1', 'Alex', 'Berg'),
  p('2', 'Sam', 'Lind Ek'),
  p('3', 'Jonas', 'Åström'),
  p('4', 'Kim', 'Nord'),
  p('5', 'Kim', 'Nordin'),
  p('6', 'Ella-Mai', 'Sund'),
];

describe('matchRosterPlayer', () => {
  it('matches the whole name, ignoring case and accents', () => {
    expect(matchRosterPlayer('alex berg', roster)?.personId).toBe('1');
    expect(matchRosterPlayer('Jonas Astrom', roster)?.personId).toBe('3');
    expect(matchRosterPlayer('  Jonas   ÅSTRÖM ', roster)?.personId).toBe('3');
  });

  it('treats hyphens as spaces', () => {
    expect(matchRosterPlayer('Ella Mai Sund', roster)?.personId).toBe('6');
    expect(matchRosterPlayer('Ella-Mai Sund', roster)?.personId).toBe('6');
  });

  it('matches a first name plus one of two family names, both ways', () => {
    expect(matchRosterPlayer('Sam Ek', roster)?.personId).toBe('2');
    expect(matchRosterPlayer('Sam Lind', roster)?.personId).toBe('2');
    expect(matchRosterPlayer('Alex Holm Berg', roster)?.personId).toBe('1');
  });

  it('prefers an exact hit over loose ones', () => {
    expect(matchRosterPlayer('Kim Nord', roster)?.personId).toBe('4');
  });

  it('returns null when two players could be meant', () => {
    const twins = [p('7', 'Alex', 'Berg'), p('8', 'Alex', 'Berg')];
    expect(matchRosterPlayer('Alex Berg', twins)).toBeNull();
    const loose = [p('9', 'Sam', 'Ek Holm'), p('10', 'Sam', 'Ek Lund')];
    expect(matchRosterPlayer('Sam Ek', loose)).toBeNull();
  });

  it('counts one player listed twice once', () => {
    expect(matchRosterPlayer('Alex Berg', [p('1', 'Alex', 'Berg'), p('1', 'Alex', 'Berg')])?.personId).toBe('1');
  });

  it('never matches a one-word name, a missing name or another first name', () => {
    expect(matchRosterPlayer('Alex', roster)).toBeNull();
    expect(matchRosterPlayer(null, roster)).toBeNull();
    expect(matchRosterPlayer('', roster)).toBeNull();
    expect(matchRosterPlayer('Alexander Berg', roster)).toBeNull();
    expect(matchRosterPlayer('Kim Nor', roster)).toBeNull();
  });
});

describe('rosterPlayerName', () => {
  it('joins and tidies the names', () => {
    expect(rosterPlayerName({ firstName: 'Sam ', familyName: ' Lind Ek' })).toBe('Sam Lind Ek');
  });
});

describe("searchPlayers", () => {
  const players = [
    { personId: "1", firstName: "Elias", familyName: "Nilsson", shirtNumber: "7", photoKey: null, teamName: "Northtown" },
    { personId: "2", firstName: "Elsa", familyName: "Öberg", shirtNumber: "12", photoKey: null, teamName: "Southport" },
    { personId: "3", firstName: "Alex", familyName: "Lind Berg", shirtNumber: "7", photoKey: null, teamName: "Southport" },
  ];
  const ids = (q: string) => searchPlayers(players, q).map((p) => p.personId);

  it("matches word starts in name and team, ignoring accents", () => {
    expect(ids("el")).toEqual(["1", "2"]);
    expect(ids("oberg")).toEqual(["2"]);
    expect(ids("berg")).toEqual(["3"]);
    expect(ids("south")).toEqual(["2", "3"]);
  });

  it("reads a number as the shirt number", () => {
    expect(ids("#7")).toEqual(["1", "3"]);
    expect(ids("7 south")).toEqual(["3"]);
  });

  it("needs two characters", () => {
    expect(ids("e")).toEqual([]);
    expect(ids("  ")).toEqual([]);
  });
});
