import { describe, expect, it } from "vitest";
import {
  cloudGameKey,
  cloudMatchId,
  cloudVideoKey,
  cloudVideoUrl,
  isCloudGameKey,
  isCloudVideo,
  matchBaskettvToGenius,
  normalizeTeamName,
  parseCloudGamesConfig,
  planCloudShare,
  planTrim,
  selectCloudGames,
  type CloudReadyCopy,
  type CloudBaskettvGame,
  type CloudFixture,
} from "../cloud-games";
import { eventRowData, matchRowData } from "../matches-db";
import type { StoredMatch } from "../../types/match";

const ORG = "94902351-f273-45d3-8c9a-18b730c16ba4";
const USER_A = "11111111-2222-4333-8444-555555555555";
const USER_B = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("cloud video urls", () => {
  it("round-trips a key", () => {
    const key = cloudGameKey("nbmrujmazvdoaldirpyx", "basketettan-herr", "unggkxbh");
    expect(key).toBe("nbmrujmazvdoaldirpyx/cloud-games/basketettan-herr/unggkxbh.mp4");
    expect(isCloudGameKey(key)).toBe(true);
    const url = cloudVideoUrl(key);
    expect(isCloudVideo(url)).toBe(true);
    expect(cloudVideoKey(url)).toBe(key);
  });

  it("tells cloud videos from paths and urls", () => {
    expect(isCloudVideo("C:\\Users\\olle\\game.mp4")).toBe(false);
    expect(isCloudVideo("/Users/leonard/game.mp4")).toBe(false);
    expect(isCloudVideo("https://media.scoutable.se/x.mp4")).toBe(false);
    expect(isCloudVideo("cloud:")).toBe(false);
    expect(isCloudVideo(undefined)).toBe(false);
    expect(cloudVideoKey("/tmp/a.mp4")).toBeNull();
  });

  it("refuses keys outside the cloud-games prefix", () => {
    expect(isCloudGameKey("nbmrujmazvdoaldirpyx/games/m/v.mp4")).toBe(false);
    expect(isCloudGameKey("nbmrujmazvdoaldirpyx/cloud-games/../x/unggkxbh.mp4")).toBe(false);
    expect(isCloudGameKey("nbmrujmazvdoaldirpyx/cloud-games/basketettan-herr/UNGG.mp4")).toBe(false);
  });
});

describe("parseCloudGamesConfig", () => {
  const base = {
    enabled: true,
    channel: "basketettan-herr",
    group: "norra-basketettan-herr",
    competitionId: 50039,
    leagueId: "basketettan-herr",
    seasonId: "2026-27",
    stageId: "regular",
    seasonStart: "2026-08-01",
    recipients: [{ orgId: ORG, userId: USER_A }],
  };

  it("reads a stored config, from json text too", () => {
    expect(parseCloudGamesConfig(base).recipients).toEqual([{ orgId: ORG, userId: USER_A }]);
    expect(parseCloudGamesConfig(JSON.stringify(base)).competitionId).toBe(50039);
  });

  it("is off unless enabled is exactly true", () => {
    expect(parseCloudGamesConfig({ ...base, enabled: "true" }).enabled).toBe(false);
  });

  it("names the bad field", () => {
    expect(() => parseCloudGamesConfig({ ...base, competitionId: "x" })).toThrow(/competitionId/);
    expect(() => parseCloudGamesConfig({ ...base, recipients: [{ orgId: ORG, userId: "olle" }] })).toThrow(/recipients\[0\]\.userId/);
    expect(() => parseCloudGamesConfig({ ...base, recipients: [{ orgId: ORG, userId: USER_A }, { orgId: ORG, userId: USER_A }] })).toThrow(/repeated/);
  });
});

const game = (o: Partial<CloudBaskettvGame> & { slug: string; start_at: number }): CloudBaskettvGame => ({
  end_at: o.start_at + 3 * 3600,
  is_replay: true,
  home_team: { name: "KFUM Blackebergs IK" },
  away_team: { name: "Umeå Basket" },
  groups: [{ slug: "norra-basketettan-herr" }, { slug: "grundserie" }],
  ...o,
});

describe("selectCloudGames", () => {
  const now = Date.parse("2026-12-09T12:00:00Z") / 1000;
  const opts = { group: "norra-basketettan-herr", seasonStartTs: Date.parse("2026-08-01T00:00:00Z") / 1000, nowTs: now, max: 10 };

  it("takes finished replays of the group from the season, newest first", () => {
    const games = [
      game({ slug: "a", start_at: now - 5 * 86400 }),
      game({ slug: "b", start_at: now - 2 * 86400 }),
      game({ slug: "south", start_at: now - 86400, groups: [{ slug: "soedra-basketettan-herr" }] }),
      game({ slug: "live", start_at: now - 3600, is_replay: false }),
      game({ slug: "airing", start_at: now - 3600, end_at: now + 3600 }),
      game({ slug: "lastseason", start_at: Date.parse("2026-02-01T00:00:00Z") / 1000 }),
    ];
    expect(selectCloudGames(games, { ...opts, runs: new Map() }).map((g) => g.slug)).toEqual(["b", "a"]);
  });

  it("skips ready games and spent failures, retries waiting games for a day", () => {
    const games = [
      game({ slug: "ready", start_at: now - 86400 }),
      game({ slug: "failed2", start_at: now - 86400 }),
      game({ slug: "failed3", start_at: now - 86400 }),
      game({ slug: "waitnew", start_at: now - 6 * 3600 }),
      game({ slug: "waitold", start_at: now - 4 * 86400 }),
    ];
    const runs = new Map([
      ["ready", { status: "ready" as const, attempts: 1 }],
      ["failed2", { status: "failed" as const, attempts: 2 }],
      ["failed3", { status: "failed" as const, attempts: 3 }],
      ["waitnew", { status: "waiting" as const, attempts: 4 }],
      ["waitold", { status: "waiting" as const, attempts: 9 }],
    ]);
    expect(selectCloudGames(games, { ...opts, runs }).map((g) => g.slug).sort()).toEqual(["failed2", "waitnew"]);
  });

  it("redoes named games even when ready, in the order named", () => {
    const games = [game({ slug: "x", start_at: now - 86400 }), game({ slug: "y", start_at: now - 2 * 86400 })];
    const runs = new Map([["x", { status: "ready" as const, attempts: 1 }]]);
    expect(selectCloudGames(games, { ...opts, runs, only: ["y", "x", "missing"] }).map((g) => g.slug)).toEqual(["y", "x"]);
  });
});

describe("matchBaskettvToGenius", () => {
  const fx = (matchId: number, utc: string, home: string, away: string): CloudFixture => ({
    matchId,
    matchTimeUTC: utc,
    competitors: [
      { teamName: home, isHomeCompetitor: 1 },
      { teamName: away, isHomeCompetitor: 0 },
    ],
  });
  // Jämtland Utveckling – KFUM Blackebergs IK, 2026-12-05 14:25 Stockholm on BasketTV.
  const btv = game({
    slug: "unggkxbh",
    start_at: Date.parse("2026-12-05T13:25:00Z") / 1000,
    home_team: { name: "Jämtland Utveckling" },
    away_team: { name: "KFUM Blackebergs IK" },
  });

  it("finds the fixture by both teams and the start", () => {
    const fixtures = [
      fx(1, "2026-12-05 13:30:00", "Jämtland Utveckling", "KFUM Blackebergs IK"),
      fx(2, "2026-12-05 13:30:00", "Umeå Basket", "Kungsholmen"),
      fx(3, "2027-01-09 15:55:00", "KFUM Blackebergs IK", "Jämtland Utveckling"),
    ];
    expect(matchBaskettvToGenius(btv, fixtures)?.matchId).toBe(1);
  });

  it("accepts swapped sides and spelling the feeds disagree on", () => {
    const fixtures = [fx(7, "2026-12-05 14:00:00", "KFUM Blackeberg", "Jamtland Utveckling")];
    expect(matchBaskettvToGenius(btv, fixtures)?.matchId).toBe(7);
  });

  it("finds nothing outside the window, and never guesses between equals", () => {
    expect(matchBaskettvToGenius(btv, [fx(1, "2026-12-06 13:30:00", "Jämtland Utveckling", "KFUM Blackebergs IK")])).toBeNull();
    const twins = [fx(1, "2026-12-05 13:00:00", "Jämtland Utveckling", "KFUM Blackebergs IK"), fx(2, "2026-12-05 13:50:00", "Jämtland Utveckling", "KFUM Blackebergs IK")];
    expect(matchBaskettvToGenius(btv, twins)).toBeNull();
  });

  it("keeps different clubs apart", () => {
    expect(normalizeTeamName("Basketball Club Luleå Steelers")).toBe("lulea steeler");
    expect(normalizeTeamName("RIG Luleå")).toBe("rig lulea");
    const fixtures = [fx(1, "2026-12-05 13:30:00", "RIG Luleå", "KFUM Blackebergs IK")];
    expect(matchBaskettvToGenius({ ...btv, home_team: { name: "Basketball Club Luleå Steelers" } }, fixtures)).toBeNull();
  });
});

describe("cloudMatchId", () => {
  it("is a stable v5 uuid per coach and game", async () => {
    const a1 = await cloudMatchId(USER_A, 2904149);
    expect(a1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await cloudMatchId(USER_A.toUpperCase(), "2904149")).toBe(a1);
    expect(await cloudMatchId(USER_B, 2904149)).not.toBe(a1);
    expect(await cloudMatchId(USER_A, 2904150)).not.toBe(a1);
  });
});

describe("planTrim", () => {
  const keyframes = [0, 2, 4, 1690, 1692, 1694, 1696, 2000];

  it("cuts on the last keyframe before the lead and moves the tip-off with it", () => {
    expect(planTrim(1876.5, keyframes)).toEqual({ trimStartS: 1696, syncVideoTime: 180.5 });
  });

  it("keeps the start when the tip-off is early", () => {
    expect(planTrim(120, keyframes)).toEqual({ trimStartS: 0, syncVideoTime: 120 });
  });

  it("cuts nothing and syncs nothing without a tip-off", () => {
    expect(planTrim(null, keyframes)).toEqual({ trimStartS: 0, syncVideoTime: null });
  });
});

describe("matchRowData / eventRowData", () => {
  const match: StoredMatch = {
    id: "m1",
    title: "Umeå Basket vs Kungsholmen",
    date: "2026-12-05",
    homeTeam: { name: "Umeå Basket", color: "" },
    awayTeam: { name: "Kungsholmen", color: "" },
    homeRoster: [],
    awayRoster: [],
    videoUrl: "cloud:k",
    leagueId: "basketettan-herr",
    seasonId: "2026-27",
    stageId: "regular",
    sourceGameId: "2904149",
    events: [
      { eventId: 3, type: "2pt", subType: "", period: 1, gameClockTime: "09:41", realWorldTime: "2026-12-05T13:31:00Z", isSuccessful: 1, player: null, eventTeam: null, qualifiers: [] },
    ],
  };

  it("writes the columns a save writes, for the given owner", () => {
    const row = matchRowData(match, USER_A);
    expect(row).toMatchObject({ id: "m1", user_id: USER_A, video_url: "cloud:k", league_id: "basketettan-herr", source_game_id: "2904149" });
    expect("sync_point" in row).toBe(false);
    expect("org_id" in row).toBe(false);
  });

  it("writes one row per play", () => {
    expect(eventRowData(match)).toEqual([expect.objectContaining({ match_id: "m1", event_id: 3, sub_type: null, qualifiers: null })]);
  });
});

describe("planCloudShare", () => {
  const copy = (slug: string, at: string, over: Partial<CloudReadyCopy> = {}): CloudReadyCopy => ({
    baskettv_slug: slug,
    r2_key: `ref/cloud-games/basketettan-herr/${slug}.mp4`,
    genius_match_id: 2903951,
    game_start_at: at,
    duration_s: 6600,
    tipoff_video_s: 180,
    cuts: [551.8],
    ...over,
  });

  it("takes every ready copy, oldest first, with the job's sync", () => {
    const { shares, missing } = planCloudShare([copy("b", "2026-12-05T17:00:00Z"), copy("a", "2026-11-21T17:00:00Z")]);
    expect(shares.map((s) => s.slug)).toEqual(["a", "b"]);
    expect(shares[0]).toEqual({ slug: "a", key: "ref/cloud-games/basketettan-herr/a.mp4", geniusMatchId: 2903951, syncSeconds: 180, durationS: 6600, cuts: [551.8] });
    expect(missing).toEqual([]);
  });

  it("leaves a copy without a tip-off unsynced, for the coach to sync", () => {
    const { shares } = planCloudShare([copy("a", "2026-11-21T17:00:00Z", { tipoff_video_s: null, cuts: null, duration_s: null })]);
    expect(shares[0]).toMatchObject({ syncSeconds: null, cuts: null, durationS: null });
  });

  it("takes only the named games and says which have no copy", () => {
    const { shares, missing } = planCloudShare([copy("a", "2026-11-21T17:00:00Z"), copy("b", "2026-12-05T17:00:00Z")], ["b", "zz"]);
    expect(shares.map((s) => s.slug)).toEqual(["b"]);
    expect(missing).toEqual(["zz"]);
  });

  it("skips a copy with no key or no Genius game, and reads a bigint id given as text", () => {
    const { shares } = planCloudShare([
      copy("a", "2026-11-21T17:00:00Z", { r2_key: null }),
      copy("b", "2026-11-22T17:00:00Z", { genius_match_id: null }),
      copy("c", "2026-11-23T17:00:00Z", { genius_match_id: "2903959" }),
    ]);
    expect(shares.map((s) => [s.slug, s.geniusMatchId])).toEqual([["c", 2903959]]);
  });
});
