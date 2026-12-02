import { describe, expect, it } from "vitest";
import { videoFileName } from "../file-name";

describe("videoFileName", () => {
  it("keeps letters of any language and drops what file systems refuse", () => {
    expect(videoFileName("Recruiting tape · Örebro – Fryshuset Svart")).toBe("Recruiting tape Örebro – Fryshuset Svart.mp4");
    expect(videoFileName("Defense: 2/3 zone?", { vertical: true })).toBe("Defense 2 3 zone (vertical).mp4");
  });

  it("falls back when nothing is left", () => {
    expect(videoFileName("···")).toBe("Video.mp4");
    expect(videoFileName("", { fallback: "Highlight" })).toBe("Highlight.mp4");
  });
});
