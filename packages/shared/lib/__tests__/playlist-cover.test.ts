import { describe, expect, it } from "vitest";
import { coverCodeLabel, playlistCover } from "../playlist-cover";
import { TINT_PALETTE, teamTint } from "../watch-queue";
import type { PlayByPlayEvent, Playlist, PlaylistClipItem, StoredMatch } from "../../types/match";

const ev = (eventId: number, type: string, teamNumber: 1 | 2): PlayByPlayEvent =>
  ({ eventId, type, period: 1, gameClockTime: "05:00", isSuccessful: 1, eventTeam: { teamCode: "", teamName: "", teamNumber } }) as PlayByPlayEvent;

const game = (id: string, home: string, away: string, events: PlayByPlayEvent[], homeColor = ""): StoredMatch =>
  ({ id, title: `${home} vs ${away}`, date: "2026-11-02", homeTeam: { name: home, color: homeColor }, awayTeam: { name: away, color: "" }, homeRoster: [], awayRoster: [], events }) as StoredMatch;

const clip = (matchId: string, eventId: number, r2Url = "u"): PlaylistClipItem => ({ type: "clip", matchId, eventId, r2Url: r2Url || undefined });

const lookup = new Map<string, StoredMatch>([
  ["g1", game("g1", "Hammarby Basket", "Alviks Basketbollklubb", [ev(1, "3pt", 1), ev(2, "3pt", 1), ev(3, "steal", 1), ev(4, "rebound", 2), ev(5, "3pt", 1)])],
  ["g2", game("g2", "Viby", "Hammarby Basket", [ev(1, "assist", 2), ev(2, "3pt", 2)], "#E4572E")],
]);

const pl = (items: Playlist["items"], id = "p1"): Playlist => ({ id, name: "Hammarby makes", items });

describe("playlistCover", () => {
  it("names the team behind most clips, in its palette colour, and counts the kinds of play", () => {
    const cover = playlistCover(pl([clip("g1", 1), clip("g1", 2), clip("g1", 3), clip("g1", 4), clip("g2", 2), clip("g2", 1)]), lookup);
    expect(cover.code).toBe("HAM");
    expect(cover.tint).toBe(teamTint("Hammarby Basket"));
    expect(cover.codes).toEqual([
      { label: "3PT", n: 3 },
      { label: "STL", n: 1 },
      { label: "REB", n: 1 },
    ]);
  });

  it("uses a colour the coach set", () => {
    // g2's clips are the away side's (Hammarby); Viby's colour is set but Viby isn't the team here.
    expect(playlistCover(pl([clip("g2", 1)]), lookup)).toMatchObject({ code: "HAM", tint: teamTint("Hammarby Basket") });
    const viby = playlistCover(pl([clip("g2", 1), clip("g2", 2)]), new Map([["g2", game("g2", "Hammarby Basket", "Viby", lookup.get("g2")!.events, "#E4572E")]]));
    expect(viby).toMatchObject({ code: "VIB" });
    const home = playlistCover(pl([clip("g1", 5)]), new Map([["g1", game("g1", "Hammarby Basket", "Alvik", lookup.get("g1")!.events, "#123")]]));
    expect(home.tint).toBe("#112233");
  });

  it("skips clips not uploaded or with no play, and falls back to the playlist's own colour", () => {
    const cover = playlistCover(pl([clip("g1", 1, ""), clip("nope", 1)], "seed"), lookup);
    expect(cover).toMatchObject({ code: null, codes: [] });
    expect(TINT_PALETTE).toContain(cover.tint);
  });
});

describe("coverCodeLabel", () => {
  it("adds the count after the first", () => {
    expect(coverCodeLabel({ label: "3PT", n: 4 })).toBe("3PT ×4");
    expect(coverCodeLabel({ label: "STL", n: 1 })).toBe("STL");
  });
});
