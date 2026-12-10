import { describe, expect, it } from "vitest";
import { gameSetup, relinkVerdict, syncSummary } from "../game-setup";
import { summaryKey } from "../library-summary";
import type { PeriodRow } from "../period-sync";
import type { LibrarySummary, SyncPoint } from "../../types/match";

const SYNC: SyncPoint = { syncVideoTime: 35.2, syncRealWorldTime: "2026-12-06T18:00:00.000Z" } as SyncPoint;
const PATH = "/Users/coach/Movies/lions.mp4";

function summary(videoUrl: string, sync: SyncPoint, issues: Partial<LibrarySummary["issues"]> = {}): LibrarySummary {
  return {
    v: 1,
    key: summaryKey(videoUrl, sync),
    checkedAt: "2026-12-07T10:00:00.000Z",
    durationS: 6730,
    issues: { pastEnd: 0, overlaps: false, jumps: 0, ...issues },
  };
}

const game = (over: Partial<{ videoUrl: string | undefined; syncPoint: SyncPoint | undefined; librarySummary: LibrarySummary | null; isDemo: boolean }> = {}) => ({
  videoUrl: PATH as string | undefined,
  syncPoint: SYNC as SyncPoint | undefined,
  librarySummary: null as LibrarySummary | null,
  isDemo: false,
  ...over,
});

describe("gameSetup", () => {
  it("asks for the video first when there is none", () => {
    const s = gameSetup(game({ videoUrl: undefined, syncPoint: undefined }), null);
    expect(s).toMatchObject({ stage: "no_video", video: "next", sync: "waiting", warning: null });
  });

  it("says the video is missing, and keeps a sync that is already set", () => {
    expect(gameSetup(game(), "missing")).toMatchObject({ stage: "missing", video: "error", sync: "done" });
    expect(gameSetup(game({ syncPoint: undefined }), "missing")).toMatchObject({ stage: "missing", video: "error", sync: "waiting" });
  });

  it("tells an unreadable file from a missing one", () => {
    expect(gameSetup(game(), "unreadable")).toMatchObject({ stage: "unreadable", video: "error" });
  });

  it("waits while the file is still being looked for", () => {
    expect(gameSetup(game(), "pending")).toMatchObject({ stage: "checking", video: "waiting" });
  });

  it("makes the sync the next step once the video plays", () => {
    expect(gameSetup(game({ syncPoint: undefined }), "ok")).toMatchObject({ stage: "not_synced", video: "done", sync: "next" });
  });

  it("is ready when both are done and nothing is wrong", () => {
    const g = game();
    g.librarySummary = summary(PATH, SYNC);
    expect(gameSetup(g, "ok")).toMatchObject({ stage: "ready", video: "done", sync: "done", warning: null });
  });

  it("is ready when the game hasn't been checked yet", () => {
    expect(gameSetup(game(), "ok").stage).toBe("ready");
  });

  it("asks for a check when the summary finds plays in the wrong place", () => {
    const g = game();
    g.librarySummary = summary(PATH, SYNC, { jumps: 2 });
    const s = gameSetup(g, "ok");
    expect(s.stage).toBe("check");
    expect(s.warning?.kind).toBe("jumps");
  });

  it("plays a cloud video without asking about a file", () => {
    const s = gameSetup(game({ videoUrl: "https://media.example.com/g.mp4", syncPoint: undefined }), "ok");
    expect(s).toMatchObject({ stage: "not_synced", video: "done" });
  });
});

describe("relinkVerdict", () => {
  it("is the same recording within two seconds", () => {
    expect(relinkVerdict(6730, 6731.5)).toEqual({ kind: "same" });
  });

  it("measures a different length, signed by the new file", () => {
    expect(relinkVerdict(6730, 6478)).toEqual({ kind: "different", deltaS: -252 });
    expect(relinkVerdict(6000, 6600)).toEqual({ kind: "different", deltaS: 600 });
  });

  it("can't tell without both lengths", () => {
    expect(relinkVerdict(null, 6730)).toEqual({ kind: "unknown" });
    expect(relinkVerdict(6730, null)).toEqual({ kind: "unknown" });
  });
});

const row = (period: number, set: boolean, follows = 1): PeriodRow => ({
  period,
  name: period <= 4 ? `Q${period}` : `OT${period - 4}`,
  anchor: null,
  set,
  follows,
  videoTime: null,
  suggested: null,
});

describe("syncSummary", () => {
  it("has nothing to say for a game with one period", () => {
    expect(syncSummary(SYNC, [], "tip-off")).toBeNull();
  });

  it("says the later quarters follow the first moment", () => {
    expect(syncSummary(SYNC, [row(2, false), row(3, false), row(4, false)], "tip-off")).toBe("Q2–Q4 follow the tip-off");
    expect(syncSummary(SYNC, [row(2, false)], "basket")).toBe("Q2 follows the basket");
    expect(syncSummary(SYNC, [row(2, false), row(3, false), row(4, false), row(5, false)], "tip-off")).toBe("Q2–OT1 follow the tip-off");
  });

  it("counts the quarters set when the video skips the breaks", () => {
    const cut = { ...SYNC, breaksCut: true };
    expect(syncSummary(cut, [row(2, true), row(3, true), row(4, true)], "tip-off")).toBe("Each quarter synced");
    expect(syncSummary(cut, [row(2, true), row(3, false, 2), row(4, false, 2)], "tip-off")).toBe("Q2 synced · Q3 and Q4 follow Q2");
    expect(syncSummary(cut, [row(2, false), row(3, false), row(4, false)], "tip-off")).toBe("Quarters not set yet");
  });
});
