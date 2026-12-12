/**
 * The game's Stats view (docs/game-view.md, "Stats"): the switch has three
 * views, Stats reads the game as numbers, and a number opens exactly the
 * plays it counts in the Game view, as one filter that clears on its own.
 * Reads only; creates nothing.
 */
import type { Page } from "@playwright/test";
import type { SeasonGame, SeasonPayload, TeamGame } from "@scoutable/shared/lib/season-payload";
import { expect, mockSeason, openFirstGame, openSampleGame, playRows, recordAnalytics, shot, test } from "../helpers";

const showStats = async (page: Page) => {
  await page.getByRole("radio", { name: "Stats" }).click();
  await expect(page.getByRole("radio", { name: "Stats" })).toHaveAttribute("aria-checked", "true");
};

/**
 * A made-up season around the open game: its two teams (Genius ids 1 and 2) have
 * 11 other games each and shoot about 10% eFG in them, with every other factor
 * swinging so widely between games that only eFG can be a real gap, whatever
 * tonight's plays say. Tonight's own statistics aren't built yet.
 */
function madeUpSeason(matchId: number): SeasonPayload {
  const side = (teamId: number, i: number): TeamGame => {
    const odd = i % 2 === 1;
    return {
      teamId, pts: odd ? 160 : 40, ptsAgainst: 80, fgm: odd ? 6 : 4, fga: 50, tpm: 0, tpa: 10, ftm: 10, fta: odd ? 60 : 0,
      oreb: odd ? 30 : 0, dreb: 30, orebTeam: 0, drebTeam: 0, orebDeadball: 0, drebDeadball: 0, tov: odd ? 30 : 0, tovTeam: 0,
      paint: 30, secondChance: 10, fastBreak: 8, offTurnovers: 12, bench: 20,
    };
  };
  const opponent = (teamId: number): TeamGame => ({ ...side(teamId, 0), pts: 80, fgm: 25, fta: 20, oreb: 10, tov: 12 });
  const games: SeasonGame[] = [{ matchId, matchType: "REGULAR", homeTeamId: 1, awayTeamId: 2 }];
  for (let i = 0; i < 11; i++) {
    games.push({ matchId: 1000 + i, matchType: "REGULAR", homeTeamId: 1, awayTeamId: 10 + i, home: side(1, i), away: opponent(10 + i) });
    games.push({ matchId: 2000 + i, matchType: "REGULAR", homeTeamId: 21 + i, awayTeamId: 2, home: opponent(21 + i), away: side(2, i) });
  }
  const standing = (teamId: number, position: number, won: number, lost: number, streak: string, last5: string) => ({
    teamId, position, poolNumber: 1, matchType: "REGULAR", played: won + lost, won, lost, last5, streak,
  });
  return { games, standings: [standing(1, 1, 11, 0, "11", "WWWWW"), standing(2, 2, 10, 1, "-1", "WWWWL")], fetchedAt: "2026-11-20T12:00:00Z" };
}

test("Stats reads the game, and a number opens its plays in the Game view", async ({ page, browserName }) => {
  const name = (step: string) => `${browserName}-O-stats-${step}`;
  const title = await openFirstGame(page);
  await expect(page.getByRole("radio", { name: "Game" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Details" })).toBeVisible();

  await showStats(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
  await expect(page.getByRole("heading", { name: "Score", level: 2 })).toBeVisible({ timeout: 30_000 });
  await shot(page, name("score"));
  const factors = page.getByRole("heading", { name: "Why it went that way", level: 2 });
  await expect(factors).toBeVisible();
  await expect(page.getByText("Points per possession")).toBeVisible();
  await expect(page.getByRole("button", { name: /: points in the paint, \d+, show plays$/ }).first()).toBeVisible();
  await factors.scrollIntoViewIfNeeded();
  await shot(page, name("factors"));

  // Lineups come right after Why: every five of two minutes, who, when, how long, the score and its change.
  const lineupsHeading = page.getByRole("heading", { name: "Lineups", level: 2 });
  const order = await page.getByRole("heading", { level: 2 }).allTextContents();
  expect(order.indexOf("Lineups"), "Lineups follows Why it went that way").toBe(order.indexOf("Why it went that way") + 1);
  await lineupsHeading.scrollIntoViewIfNeeded();
  const lineupRow = page.getByRole("button", { name: /^Lineup .+, \d+:\d\d minutes, .+, show plays$/ }).first();
  await expect(lineupRow).toBeVisible();
  await expect(page.getByTestId("lineups-1").getByText(/^Started/).first()).toBeVisible();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await lineupsHeading.scrollIntoViewIfNeeded();
    await shot(page, name(`lineups-${scheme}`));
  }
  await page.emulateMedia({ colorScheme: "light" });

  // Players: both teams, with the league's minutes; Season swaps in the league's averages.
  const players = page.getByRole("heading", { name: "Players", level: 2 });
  await players.scrollIntoViewIfNeeded();
  await expect(page.getByRole("columnheader", { name: "PTS" }).first()).toBeVisible();
  await expect(page.getByRole("row", { name: /^Totals/ })).toHaveCount(2);
  await shot(page, name("players"));
  const numbers = page.getByLabel("Numbers");
  await numbers.getByRole("radio", { name: "Season" }).click();
  await expect(page.getByRole("columnheader", { name: "PPG" }).first()).toBeVisible({ timeout: 30_000 });
  await shot(page, name("players-season"));
  await numbers.getByRole("radio", { name: "Game" }).click();
  await expect(page.getByRole("columnheader", { name: "PTS" }).first()).toBeVisible();

  // Shots and lineups, for a game imported with positions and fives.
  const shotsHeading = page.getByRole("heading", { name: "Shots", level: 2 });
  await shotsHeading.scrollIntoViewIfNeeded();
  await expect(page.getByRole("group", { name: /: shot chart$/ })).toHaveCount(2);
  await expect(page.getByRole("button", { name: /: threes, \d+\/\d+, show plays$/ }).first()).toBeVisible();
  await shot(page, name("shots"));
  await page.evaluate(() => document.querySelector("[data-page-scroller]")?.scrollTo(0, 0));

  // A quarter's figure: the home team's points in Q1.
  const quarter = page.getByRole("button", { name: /: points in Q1, \d+, show plays$/ }).first();
  const label = (await quarter.getAttribute("aria-label"))!;
  const setName = label.replace(/, \d+, show plays$/, "");
  await quarter.click();
  await expect(page.getByRole("radio", { name: "Game" })).toHaveAttribute("aria-checked", "true");
  const chip = page.getByRole("button", { name: `Clear ${setName}` });
  await expect(chip, "the Game view shows the set as one filter").toBeVisible({ timeout: 30_000 });
  await expect(playRows(page).first()).toBeVisible();
  await shot(page, name("picked"));

  // The chip clears on its own.
  await chip.click();
  await expect(chip).toHaveCount(0);

  // A player's shots: "made/attempts" opens exactly the attempts, and the way back keeps Stats where it was left.
  await showStats(page);
  const fg = page.getByRole("button", { name: /: shots, \d+\/[1-9]\d*, show plays$/ }).first();
  await fg.scrollIntoViewIfNeeded();
  const fgLabel = (await fg.getAttribute("aria-label"))!;
  const attempts = Number(/\/(\d+), show plays$/.exec(fgLabel)![1]);
  const fgName = fgLabel.replace(/, \d+\/\d+, show plays$/, "");
  // Scroll down to the players: where the coach left the page is what the way back restores.
  await fg.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const scrolled = await page.evaluate(() => document.querySelector("[data-page-scroller]")!.scrollTop);
  expect(scrolled, "the page has scrolled to the players").toBeGreaterThan(100);
  await fg.click();
  await expect(page.getByRole("button", { name: `Clear ${fgName}` })).toBeVisible({ timeout: 30_000 });
  // The count line: "12 of 432 plays".
  await expect(page.getByRole("status").filter({ hasText: new RegExp(`^${attempts} of \\d+ plays?$`) }), "the count line says the attempts").toBeVisible();
  await expect(page.getByRole("group", { name: "Stats filter" }), "the set is a token in the bar").toContainText(fgName);
  await expect(playRows(page)).toHaveCount(attempts);
  await showStats(page);
  await expect(page.getByRole("heading", { name: "Players", level: 2 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.querySelector("[data-page-scroller]")!.scrollTop)).toBeGreaterThan(scrolled - 40);

  // The set stays the Game view's filter across a visit to Stats, until it is cleared.
  await page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Game" }).click();
  await expect(page.getByRole("button", { name: `Clear ${fgName}` }), "the set survives Stats and back").toBeVisible({ timeout: 30_000 });
  await expect(playRows(page)).toHaveCount(attempts);
});

test("plays opened from Stats start on the first of them, held as the current play through its lead-in", async ({ page }) => {
  await openSampleGame(page);
  await showStats(page);
  // The second player's shots: their first attempt is not the game's first play.
  const fg = page.getByRole("button", { name: /: shots, \d+\/[1-9]\d*, show plays$/ }).nth(1);
  await fg.scrollIntoViewIfNeeded();
  await fg.click();
  await expect(page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Game" })).toHaveAttribute("aria-checked", "true");
  const rows = playRows(page);
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  await expect(rows.first(), "the shot it opened on is the current play, before it happens").toHaveAttribute("aria-current", "true");
  // The number was the ask to watch: the footage plays without a second click on Play.
  await expect
    .poll(() => page.evaluate(() => document.querySelector("video")?.paused ?? true), { message: "the video plays", timeout: 15_000 })
    .toBe(false);
  await expect(page.getByRole("button", { name: /^(Play|Resume)$/ })).toHaveCount(0);
});

test("each team's season marks the factor bars", async ({ page, browserName }) => {
  await mockSeason(page, madeUpSeason);
  const tracked = await recordAnalytics(page);
  await openFirstGame(page);
  await showStats(page);
  const factors = page.getByRole("heading", { name: "Why it went that way", level: 2 });
  await expect(factors).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-season-mark]")).toHaveCount(10, { timeout: 30_000 });
  await expect(page.getByText(/^usually 10% · \d+(st|nd|rd|th)$/)).toHaveCount(2);
  await expect(page.getByText("Each line marks the team's season, from its other 11 games.")).toBeVisible();
  await factors.scrollIntoViewIfNeeded();
  await shot(page, `${browserName}-O-stats-factors-season`);

  // Each team's place in today's table, under the score; its form on hover.
  await expect(page.getByText("1st · 11–0 · won 11", { exact: true })).toBeVisible();
  await expect(page.getByText("2nd · 10–1 · lost 1", { exact: true })).toBeVisible();
  await page.getByText("1st · 11–0 · won 11", { exact: true }).hover();
  await expect(page.getByRole("tooltip").filter({ hasText: "Today's table. Last five: W W W W W." })).toBeVisible();
  await page.mouse.move(0, 0);
  // The keyboard reaches it too.
  await page.getByText("2nd · 10–1 · lost 1", { exact: true }).focus();
  await expect(page.getByRole("tooltip").filter({ hasText: "Today's table. Last five: W W W W L." })).toBeVisible();

  // A screen reader hears each side's season beside tonight's number, marks and captions being visual.
  await expect(page.getByText(/^Season, 11 other games: 10% · \d+(st|nd|rd|th) of \d+$/)).toHaveCount(2);

  // A points-from figure says what the team usually scores that way.
  await expect(page.getByRole("button", { name: /: points in the paint, \d+, show plays$/ }).first()).toHaveAttribute("title", /usually 30 a game$/);

  await expect
    .poll(async () => (await tracked()).find((e) => e.event === "game_stats_viewed")?.properties)
    .toMatchObject({ season: "shown", season_gaps: 2 });
});

test("without the season the bars stay as they were", { tag: "@smoke" }, async ({ page }) => {
  await mockSeason(page, () => "fail");
  const tracked = await recordAnalytics(page);
  await openFirstGame(page);
  await showStats(page);
  await expect(page.getByText("Season numbers aren't available right now.")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-season-mark]")).toHaveCount(0);
  await expect(page.getByText(/^usually /)).toHaveCount(0);
  await expect(page.getByText(/ · (won|lost) \d+$/)).toHaveCount(0);
  await expect
    .poll(async () => (await tracked()).find((e) => e.event === "game_stats_viewed")?.properties)
    .toMatchObject({ season: "failed", season_gaps: 0 });
});

test("a genius function from before the season leaves the view as it was, without a failure line", async ({ page }) => {
  await mockSeason(page, () => "unknown");
  const tracked = await recordAnalytics(page);
  await openFirstGame(page);
  await showStats(page);
  await expect(page.getByRole("heading", { name: "Why it went that way", level: 2 })).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => (await tracked()).find((e) => e.event === "game_stats_viewed")?.properties, { timeout: 30_000 })
    .toMatchObject({ season: "none", season_gaps: 0 });
  await expect(page.getByText("Season numbers aren't available right now.")).toHaveCount(0);
  await expect(page.locator("[data-season-mark]")).toHaveCount(0);
});

// The real `season` action on staging, no mock. It spends about three Genius calls the first time a
// competition is asked for in 12 hours, so it runs only on purpose: SEASON_LIVE=1.
test("the real season answer draws the marks", async ({ page, browserName }) => {
  test.skip(!process.env.SEASON_LIVE, "spends Genius quota; run with SEASON_LIVE=1");
  test.skip(browserName !== "webkit", "one browser is enough for a live call");
  const tracked = await recordAnalytics(page);
  await openFirstGame(page);
  await showStats(page);
  await expect(page.getByRole("heading", { name: "Why it went that way", level: 2 })).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => (await tracked()).find((e) => e.event === "game_stats_viewed")?.properties?.season, { timeout: 60_000 })
    .toBe("shown");
  await expect(page.locator("[data-season-mark]").first()).toBeVisible();
  await expect(page.getByText("Season numbers aren't available right now.")).toHaveCount(0);
  await page.getByRole("heading", { name: "Why it went that way", level: 2 }).scrollIntoViewIfNeeded();
  await shot(page, `${browserName}-O-stats-season-live`);
});

test("a game without positions or fives says so instead of drawing them", async ({ page, browserName }) => {
  await openSampleGame(page);
  await showStats(page);
  await expect(page.getByRole("heading", { name: "Score", level: 2 })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Shot positions come with games imported since September 2026.")).toBeVisible();
  await expect(page.getByText("Lineups come with games imported since September 2026.")).toBeVisible();
  await expect(page.getByRole("group", { name: /: shot chart$/ })).toHaveCount(0);
  await shot(page, `${browserName}-O-stats-old-shape`);
});

/**
 * Clicks a view in the switch and samples every frame for a moment: whether the switch is on screen, and where
 * the ink fill is (its left edge). Each view draws its own toolbar, so this is what tells a fill that travels
 * from pill to pill, as on the team page, from one that jumps or a toolbar that blinks out.
 */
async function switchFrames(page: Page, view: string) {
  return page.evaluate(
    (label) =>
      new Promise<{ switch: boolean; x: number | null }[]>((resolve) => {
        const frames: { switch: boolean; x: number | null }[] = [];
        const sample = () => {
          const group = document.querySelector('[role="radiogroup"][aria-label="View"]');
          const fill = group?.querySelector("[data-segment-fill]");
          frames.push({ switch: !!group, x: fill ? Math.round(fill.getBoundingClientRect().left) : null });
        };
        const radio = [...document.querySelectorAll<HTMLElement>('[role="radiogroup"][aria-label="View"] [role="radio"]')].find(
          (r) => r.textContent?.trim() === label,
        );
        sample();
        radio!.click();
        // Long enough for the Game view to mount after a re-read, which holds the main thread for a moment.
        const end = performance.now() + 1500;
        const tick = () => {
          sample();
          if (performance.now() < end) requestAnimationFrame(tick);
          else resolve(frames);
        };
        requestAnimationFrame(tick);
      }),
    view,
  );
}

test("the view switch stays put and its fill travels between Game, Stats and Details", async ({ page }) => {
  await openFirstGame(page);
  // Stats has a Game | Season switch of its own: only the page's View switch is meant here.
  const radio = (view: string) => page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: view });
  const pillX = async (view: string) => Math.round((await radio(view).boundingBox())!.x);
  // The game opens on whichever view suits it; from there every pair is crossed both ways.
  const views = ["Game", "Stats", "Details"];
  let from = "";
  for (const v of views) if ((await radio(v).getAttribute("aria-checked")) === "true") from = v;
  const order = from === "Details" ? ["Stats", "Game", "Details", "Game", "Stats", "Details"] : ["Stats", "Details", "Stats", "Game", "Details", "Game"];
  for (const to of order) {
    await expect(radio(from)).toHaveAttribute("aria-checked", "true", { timeout: 30_000 });
    const [a, b] = [await pillX(from), await pillX(to)];
    const frames = await switchFrames(page, to);
    expect(frames.every((f) => f.switch), `${from} → ${to}: the switch is on screen in every frame`).toBe(true);
    const xs = frames.map((f) => f.x).filter((x): x is number => x !== null);
    // Within a pixel or two: the Game view's toolbar is laid out a hair differently (variant="static").
    expect(Math.abs(xs.at(-1)! - b), `${from} → ${to}: the fill ends on ${to} (${xs.at(-1)} vs ${b})`).toBeLessThanOrEqual(2);
    const lo = Math.min(a, b) + 4;
    const hi = Math.max(a, b) - 4;
    expect(xs.some((x) => x > lo && x < hi), `${from} → ${to}: the fill passes between the pills (${xs.join(" ")})`).toBe(true);
    await expect(radio(to)).toHaveAttribute("aria-checked", "true");
    from = to;
  }
});
