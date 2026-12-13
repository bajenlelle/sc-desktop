import { describe, expect, it } from "vitest";
import {
  nextPlayableSection,
  presenterCanGoBack,
  presenterCanGoOn,
  presenterJump,
  presenterNext,
  presenterPosition,
  presenterPrevious,
  presenterSections,
  presenterStart,
  skippedClips,
  previousPlayableSection,
  type PresenterSection,
} from "../report-presenter";

/** A section from a pattern: "x" plays, "-" has nothing to play. */
function section(id: string, pattern: string): PresenterSection {
  return { id, clips: [...pattern].map((c, i) => ({ key: `${id}${i}`, playable: c === "x" })) };
}

// keys: a0 a1 a2 · b0 b1 (nothing plays) · c0 c1 c2 (c1 can't play) · d0
const REPORT = [section("a", "xxx"), section("b", "--"), section("c", "x-x"), section("d", "x")];

describe("presenterSections", () => {
  const view = [
    { id: "keys", hidden: false, clips: [1] },
    { id: "empty", hidden: false, clips: [] },
    { id: "secret", hidden: true, clips: [1, 2] },
    { id: "p1", hidden: false, clips: [1] },
  ];
  it("takes the sections with clips, in reading order, leaving hidden ones out", () => {
    expect(presenterSections(view).map((s) => s.id)).toEqual(["keys", "p1"]);
  });
  it("keeps a hidden section the coach started from", () => {
    expect(presenterSections(view, "secret").map((s) => s.id)).toEqual(["keys", "secret", "p1"]);
  });
});

describe("presenterStart", () => {
  it("starts a section at its first clip", () => {
    expect(presenterStart(REPORT, "section", "a")).toEqual({ section: 0, clip: 0 });
  });
  it("starts at the clip a tile went full screen from", () => {
    expect(presenterStart(REPORT, "section", "a", "a2")).toEqual({ section: 0, clip: 2 });
  });
  it("passes over a clip with nothing to play, to the next one", () => {
    expect(presenterStart(REPORT, "section", "c", "c1")).toEqual({ section: 2, clip: 2 });
  });
  it("starts a section whose clips can't play on its end card", () => {
    expect(presenterStart(REPORT, "section", "b")).toEqual({ section: 1, clip: null });
  });
  it("starts the whole report at the next section that can play", () => {
    expect(presenterStart(REPORT, "report", "b")).toEqual({ section: 2, clip: 0 });
  });
  it("gives nothing for a section that isn't presented, or a report with nothing to play", () => {
    expect(presenterStart(REPORT, "section", "zz")).toBeNull();
    expect(presenterStart([section("b", "--")], "report", "b")).toBeNull();
  });
  it("starts at the section's first clip when the tile's clip is gone", () => {
    expect(presenterStart(REPORT, "section", "a", "gone")).toEqual({ section: 0, clip: 0 });
  });
  it("goes back to the section's first playable clip when nothing after the tile's clip can play", () => {
    expect(presenterStart([section("e", "x--")], "section", "e", "e2")).toEqual({ section: 0, clip: 0 });
  });
});

describe("presenterNext", () => {
  it("goes through a section's clips", () => {
    expect(presenterNext(REPORT, { section: 0, clip: 0 }, "section")).toEqual({ section: 0, clip: 1 });
  });
  it("passes over a clip that can't play", () => {
    expect(presenterNext(REPORT, { section: 2, clip: 0 }, "report")).toEqual({ section: 2, clip: 2 });
  });
  it("stops on the end card after a section's last clip, a section at a time", () => {
    expect(presenterNext(REPORT, { section: 0, clip: 2 }, "section")).toEqual({ section: 0, clip: null });
  });
  it("runs on into the next section that can play, for the whole report", () => {
    expect(presenterNext(REPORT, { section: 0, clip: 2 }, "report")).toEqual({ section: 2, clip: 0 });
  });
  it("ends the whole report on its last section's end card", () => {
    expect(presenterNext(REPORT, { section: 3, clip: 0 }, "report")).toEqual({ section: 3, clip: null });
  });
  it("goes on from an end card to the next section's first clip, as the card's Next does", () => {
    expect(presenterNext(REPORT, { section: 0, clip: null }, "section")).toEqual({ section: 2, clip: 0 });
  });
  it("stays on the last end card", () => {
    expect(presenterNext(REPORT, { section: 3, clip: null }, "report")).toEqual({ section: 3, clip: null });
  });
});

describe("presenterPrevious", () => {
  it("goes back through a section's clips, passing over one that can't play", () => {
    expect(presenterPrevious(REPORT, { section: 2, clip: 2 }, "section")).toEqual({ section: 2, clip: 0 });
  });
  it("goes from the end card to the section's last clip", () => {
    expect(presenterPrevious(REPORT, { section: 2, clip: null }, "section")).toEqual({ section: 2, clip: 2 });
  });
  it("stays at a section's first clip, a section at a time", () => {
    expect(presenterPrevious(REPORT, { section: 2, clip: 0 }, "section")).toEqual({ section: 2, clip: 0 });
  });
  it("goes back to the previous section that can play, for the whole report", () => {
    expect(presenterPrevious(REPORT, { section: 2, clip: 0 }, "report")).toEqual({ section: 0, clip: 2 });
  });
  it("stays at the report's first clip", () => {
    expect(presenterPrevious(REPORT, { section: 0, clip: 0 }, "report")).toEqual({ section: 0, clip: 0 });
  });
  it("stays on the end card of a section with nothing to play", () => {
    expect(presenterPrevious(REPORT, { section: 1, clip: null }, "section")).toEqual({ section: 1, clip: null });
  });
});

describe("presenterJump", () => {
  it("goes to the next section that can play, at its first clip", () => {
    expect(presenterJump(REPORT, { section: 0, clip: 1 }, 1)).toEqual({ section: 2, clip: 0 });
  });
  it("goes to the previous section that can play", () => {
    expect(presenterJump(REPORT, { section: 3, clip: 0 }, -1)).toEqual({ section: 2, clip: 0 });
  });
  it("goes nowhere past either end", () => {
    expect(presenterJump(REPORT, { section: 3, clip: 0 }, 1)).toBeNull();
    expect(presenterJump(REPORT, { section: 0, clip: 2 }, -1)).toBeNull();
  });
  it("jumps from an end card too", () => {
    expect(presenterJump(REPORT, { section: 1, clip: null }, 1)).toEqual({ section: 2, clip: 0 });
  });
});

describe("playable sections", () => {
  it("finds the next and previous section with something to play", () => {
    expect(nextPlayableSection(REPORT, 0)).toBe(2);
    expect(nextPlayableSection(REPORT, 3)).toBeNull();
    expect(previousPlayableSection(REPORT, 2)).toBe(0);
    expect(previousPlayableSection(REPORT, 0)).toBeNull();
  });
});

describe("the transport", () => {
  it("can go back unless the spot would stay", () => {
    expect(presenterCanGoBack(REPORT, { section: 0, clip: 0 }, "report")).toBe(false);
    expect(presenterCanGoBack(REPORT, { section: 2, clip: 0 }, "report")).toBe(true);
    expect(presenterCanGoBack(REPORT, { section: 2, clip: 0 }, "section")).toBe(false);
  });
  it("can go on to a clip or the end card", () => {
    expect(presenterCanGoOn(REPORT, { section: 0, clip: 2 }, "section")).toBe(true);
    expect(presenterCanGoOn(REPORT, { section: 3, clip: null }, "report")).toBe(false);
  });
});

describe("presenterPosition and skippedClips", () => {
  it("counts the clips that play: the second of two", () => {
    expect(presenterPosition(REPORT[2], 2)).toEqual({ index: 1, total: 2 });
  });
  it("has no position on the end card", () => {
    expect(presenterPosition(REPORT[2], null)).toBeNull();
  });
  it("counts the clips passed over", () => {
    expect(skippedClips(REPORT[2])).toBe(1);
    expect(skippedClips(REPORT[0])).toBe(0);
  });
});
