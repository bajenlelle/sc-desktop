import { describe, expect, it } from "vitest";
import { watchGameGroups } from "../watch-groups";
import { teamTint, type WatchItem } from "../watch-queue";
import type { PlayByPlayEvent, PlaylistTextCard } from "../../types/match";

const clip = (matchId: string, eventId: number): WatchItem => ({
  kind: "clip",
  key: `${matchId}:${eventId}`,
  matchId,
  event: { eventId, type: "2pt", period: 1 } as PlayByPlayEvent,
  r2Url: "u",
});
const text = (id: string): WatchItem => ({ kind: "text", key: `text:${id}`, card: { type: "text", id, text: "Box out" } as PlaylistTextCard });

const games: Record<string, { title: string; date: string; homeTeam: { name: string; color: string }; awayTeam: { name: string; color: string } }> = {
  a: { title: "Alvik vs Fryshuset", date: "2026-11-02", homeTeam: { name: "Alviks Basketbollklubb", color: "#0F766E" }, awayTeam: { name: "Fryshuset Basketbollklubb", color: "" } },
  h: { title: "Huddinge vs Fryshuset", date: "2026-10-26", homeTeam: { name: "Huddinge Basketklubb", color: "" }, awayTeam: { name: "Fryshuset Basketbollklubb", color: "" } },
};
const matchFor = (id: string) => games[id];

describe("watchGameGroups", () => {
  it("gives nothing for one game", () => {
    expect(watchGameGroups([clip("a", 1), text("t"), clip("a", 2)], matchFor)).toEqual({ mode: "none" });
  });

  it("puts one heading at the start of each game when every game's clips sit together", () => {
    const groups = watchGameGroups([clip("a", 1), text("t"), clip("a", 2), clip("h", 1)], matchFor);
    expect(groups.mode).toBe("headings");
    if (groups.mode !== "headings") return;
    expect([...groups.at.keys()]).toEqual([0, 3]);
    expect(groups.at.get(0)).toMatchObject({
      home: "Alviks",
      away: "Fryshuset",
      homeCode: "ALV",
      awayCode: "FRY",
      homeTint: "#0f766e",
      awayTint: teamTint("Fryshuset Basketbollklubb"),
      date: "2026-11-02",
      count: 2,
    });
    expect(groups.at.get(3)).toMatchObject({ home: "Huddinge", count: 1 });
  });

  it("names each row's game instead when the coach mixed games", () => {
    const groups = watchGameGroups([clip("a", 1), clip("h", 1), text("t"), clip("a", 2)], matchFor);
    expect(groups).toEqual({ mode: "inline", label: new Map([[0, "ALV–FRY"], [1, "HUD–FRY"], [3, "ALV–FRY"]]) });
  });

  it("falls back to the title for a game it doesn't know", () => {
    const groups = watchGameGroups([clip("a", 1), clip("x", 1), clip("a", 2)], matchFor);
    expect(groups.mode === "inline" && groups.label.get(1)).toBe("Game");
  });
});
