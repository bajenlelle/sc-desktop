import { describe, expect, it } from "vitest";
import { pageAfterSpaceSwitch, rememberablePath, startPath, type StartInput } from "../start-page";

describe("pageAfterSpaceSwitch", () => {
  it("takes a game's page to Games and a team's to Teams", () => {
    expect(pageAfterSpaceSwitch("/matches/0b6c8d6e-1f0a-4c3e-9a51-2f6f1b1c2d3e")).toBe("/matches");
    expect(pageAfterSpaceSwitch("/teams/41234/987")).toBe("/teams");
  });
  it("leaves every other page where it is", () => {
    for (const path of ["/matches", "/teams", "/teams/find/12", "/playlists", "/reports", "/reports/abc", "/settings"]) {
      expect(pageAfterSpaceSwitch(path), path).toBeNull();
    }
  });
});

const base: StartInput = { remembered: null, openGameIds: [], clubPlayer: false, personal: false };

describe("rememberablePath", () => {
  it("keeps the pages worth reopening as given", () => {
    for (const p of ["/playlists", "/reports", "/my-playlists", "/matches", "/matches/abc", "/teams", "/teams/12/34"]) {
      expect(rememberablePath(p)).toBe(p);
    }
  });

  it("drops everything else", () => {
    for (const p of ["/", "/upload", "/settings/move-to-club", "/profile", "/organization", "/auth/login", "/onboarding", "/teams/find/9", "/matches/abc/extra"]) {
      expect(rememberablePath(p)).toBeNull();
    }
  });
});

describe("startPath", () => {
  it("opens Playlists with nothing remembered", () => {
    expect(startPath(base)).toEqual({ path: "/playlists", restored: false });
  });

  it("opens My playlists for a club player, whatever was remembered", () => {
    expect(startPath({ ...base, clubPlayer: true, remembered: "/reports" })).toEqual({ path: "/my-playlists", restored: false });
  });

  it("restores a remembered page", () => {
    expect(startPath({ ...base, remembered: "/reports" })).toEqual({ path: "/reports", restored: true });
  });

  it("restores a game only while it is still open", () => {
    expect(startPath({ ...base, remembered: "/matches/g1", openGameIds: ["g1"] })).toEqual({ path: "/matches/g1", restored: true });
    expect(startPath({ ...base, remembered: "/matches/g1", openGameIds: [] })).toEqual({ path: "/matches", restored: false });
  });

  it("does not restore My playlists in a personal space", () => {
    expect(startPath({ ...base, remembered: "/my-playlists", personal: true })).toEqual({ path: "/playlists", restored: false });
  });

  it("ignores a path that is not rememberable", () => {
    expect(startPath({ ...base, remembered: "/upload" })).toEqual({ path: "/playlists", restored: false });
  });

  it("opens a player's own space on Highlights once they have a game of their own", () => {
    const player = { ...base, personal: true, highlights: true, playerWithGame: true };
    expect(startPath({ ...player, remembered: "/playlists" })).toEqual({ path: "/highlights", restored: false });
    expect(startPath({ ...player, remembered: "/highlights" })).toEqual({ path: "/highlights", restored: true });
    // The sample game alone, a club, or a build without the page: as before.
    expect(startPath({ ...player, playerWithGame: false }).path).toBe("/playlists");
    expect(startPath({ ...player, personal: false }).path).toBe("/playlists");
    expect(startPath({ ...player, highlights: false }).path).toBe("/playlists");
  });

  it("restores Highlights only in a build that has it", () => {
    expect(startPath({ ...base, remembered: "/highlights", highlights: true })).toEqual({ path: "/highlights", restored: true });
    expect(startPath({ ...base, remembered: "/highlights" })).toEqual({ path: "/playlists", restored: false });
  });
});
