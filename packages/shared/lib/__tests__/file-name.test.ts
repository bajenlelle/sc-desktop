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

  it("keeps clear of the names Windows saves no file under", () => {
    expect(videoFileName("Con")).toBe("Con video.mp4");
    expect(videoFileName("nul")).toBe("nul video.mp4");
    expect(videoFileName("LPT1", { vertical: true })).toBe("LPT1 video (vertical).mp4");
    expect(videoFileName("Conor")).toBe("Conor.mp4");
  });
});
