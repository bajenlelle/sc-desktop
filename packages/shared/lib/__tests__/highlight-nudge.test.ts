import { describe, expect, it } from "vitest";
import {
  canShowNudge,
  clipsOfPlayer,
  highlightsIsNew,
  highlightsOpened,
  NO_NUDGE_MEMORY,
  NUDGE_GAP_MS,
  nudgeDismissed,
  nudgeShown,
  parseNudgeMemory,
} from "../highlight-nudge";
import type { PlayByPlayEvent } from "../../types/match";

const DAY = 24 * 60 * 60 * 1000;

describe("canShowNudge", () => {
  it("shows the first time, but not twice in a session", () => {
    expect(canShowNudge(NO_NUDGE_MEMORY, 0, false)).toBe(true);
    expect(canShowNudge(NO_NUDGE_MEMORY, 0, true)).toBe(false);
  });

  it("waits two weeks between shows", () => {
    const m = nudgeShown(NO_NUDGE_MEMORY, 1000);
    expect(canShowNudge(m, 1000 + 13 * DAY, false)).toBe(false);
    expect(canShowNudge(m, 1000 + NUDGE_GAP_MS, false)).toBe(true);
  });

  it("stops after three shows, two Not nows, or two visits to My highlights", () => {
    let m = NO_NUDGE_MEMORY;
    for (let i = 0; i < 3; i++) m = nudgeShown(m, i * 30 * DAY);
    expect(canShowNudge(m, 200 * DAY, false)).toBe(false);
    expect(canShowNudge(nudgeDismissed(nudgeDismissed(NO_NUDGE_MEMORY)), 0, false)).toBe(false);
    expect(canShowNudge(nudgeDismissed(NO_NUDGE_MEMORY), 0, false)).toBe(true);
    expect(canShowNudge(highlightsOpened(highlightsOpened(NO_NUDGE_MEMORY)), 0, false)).toBe(false);
  });
});

describe("highlightsIsNew", () => {
  it("is new until the first visit", () => {
    expect(highlightsIsNew(NO_NUDGE_MEMORY)).toBe(true);
    expect(highlightsIsNew(highlightsOpened(NO_NUDGE_MEMORY))).toBe(false);
  });
});

describe("clipsOfPlayer", () => {
  const ev = (playerId: number | null) => ({ player: playerId === null ? undefined : { playerId } }) as Pick<PlayByPlayEvent, "player">;
  it("counts the player's own plays by person id", () => {
    expect(clipsOfPlayer([ev(1692459), ev(42), ev(1692459), ev(null)], "1692459")).toBe(2);
    expect(clipsOfPlayer([], "1")).toBe(0);
  });
});

describe("parseNudgeMemory", () => {
  it("reads a stored memory and shrugs off anything malformed", () => {
    expect(parseNudgeMemory(JSON.stringify({ shows: 2, lastShownAt: 5, dismissals: 1, highlightsOpens: 0 }))).toEqual({
      shows: 2,
      lastShownAt: 5,
      dismissals: 1,
      highlightsOpens: 0,
    });
    expect(parseNudgeMemory("not json")).toEqual(NO_NUDGE_MEMORY);
    expect(parseNudgeMemory(null)).toEqual(NO_NUDGE_MEMORY);
    expect(parseNudgeMemory(JSON.stringify({ shows: -1, lastShownAt: "x" }))).toEqual(NO_NUDGE_MEMORY);
  });
});
