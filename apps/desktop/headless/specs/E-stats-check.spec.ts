/**
 * The league's stats when the scorer's table lost its stats program
 * (lib/feed-check.ts, lib/use-stats-check.ts): the Games page's row says
 * "Stats incomplete" with where the stats stop; the game view says so above
 * its plays, whatever the footage; and when the league has since finished the
 * feed, the game view offers Update game, which takes the plays in place.
 *
 * Nothing is written to the shared account: the game read is rewritten in the
 * browser to be a Genius game with a stored check, the genius function's
 * `match` answer is made up, and every write to the game or its plays is
 * answered here and recorded.
 */
import type { Page, Route } from "@playwright/test";
import { expect, openLibraryGame, shot, showGameView, test } from "../helpers";

test.use({ viewport: { width: 1280, height: 800 } });

const CUT = { ok: false, issues: [{ kind: "ends_early" }], lastPlay: { period: 2, clock: "02:14" }, feedScore: [50, 38] };

type Writes = { matches: Record<string, unknown>[]; plays: { body: unknown; prefer: string }[] };

/**
 * Every read of the account's games says Genius game 2858005 of Superettan Herr 2026/27 with `stored` as its
 * check; every write to a game or its plays is answered here. The genius function's `match` gives `feedCheck`
 * and, when `extraPlay`, one play the copy doesn't have.
 */
async function stubStats(page: Page, stored: unknown, feedCheck: unknown, extraPlay: boolean, ownerId?: string): Promise<Writes> {
  const writes: Writes = { matches: [], plays: [] };
  const patchGame = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(patchGame);
    if (!node || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    if (o.home_team && o.away_team && "id" in o) {
      Object.assign(o, { source_game_id: "2858005", league_id: "superettan-herr", season_id: "2026-27", is_demo: false, stats_check: stored });
      if (ownerId) o.user_id = ownerId;
    }
  };
  await page.route("**/rest/v1/matches*", async (route: Route) => {
    if (route.request().method() !== "GET") {
      writes.matches.push((route.request().postDataJSON() ?? {}) as Record<string, unknown>);
      return route.fulfill({ status: 200, json: [] });
    }
    const response = await route.fetch();
    const body = await response.json().catch(() => null);
    if (body === null) return route.fulfill({ response });
    patchGame(body);
    await route.fulfill({ response, json: body });
  });
  await page.route("**/rest/v1/play_by_play_events*", async (route: Route) => {
    if (route.request().method() === "GET") return route.fallback();
    writes.plays.push({ body: route.request().postDataJSON(), prefer: route.request().headers()["prefer"] ?? "" });
    await route.fulfill({ status: 201, json: [] });
  });
  await page.route("**/functions/v1/genius", async (route: Route) => {
    const body = route.request().postDataJSON() as { action?: string } | null;
    if (body?.action !== "match") return route.fallback();
    const fixture = {
      matchId: 2858005, matchTimeUTC: "2026-12-13 15:00:00", matchStatus: "COMPLETE", matchType: "REGULAR", statsSource: "FIBA.LiveStats",
      venueName: "", competitors: [
        { teamId: 1, teamName: "Norrort Basket", scoreString: "", isHomeCompetitor: 1, logoUrl: "" },
        { teamId: 2, teamName: "Fryshuset Basketbollklubb", scoreString: "", isHomeCompetitor: 0, logoUrl: "" },
      ],
    };
    const actions = extraPlay
      ? [{
          actionNumber: 999_999, actionType: "2pt", subType: "jumpshot", period: 3, periodType: "REGULAR", clock: "05:00:00", shotClock: "",
          timeActual: "2026-12-13 16:10:00", success: 1, personId: 0, shirtNumber: "", teamId: 1, qualifiers: "", previousAction: 0,
          x: 0, y: 0, area: "", playersTeam1: "", playersTeam2: "", score1: "52", score2: "38",
        }]
      : [];
    await route.fulfill({ status: 200, json: { fixture, actions, players: [], pbpStatus: "ok", feedCheck } });
  });
  return writes;
}

test("Stats: a cut-off feed is said on the Games row and above the game's plays", async ({ page }) => {
  await page.goto("/matches");
  await stubStats(page, CUT, CUT, false);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible({ timeout: 30_000 });

  // Every game read is the cut-off one: the latest game's card and the rows below it all say so. The card shows
  // its worst issue (a video this computer can't read comes first) and lists them all in its title.
  await expect(page.locator("a[data-latest-game] [data-status]")).toHaveAttribute("title", /Stats incomplete\. League stats stop at Q2 2:14 \(50–38\)\./, { timeout: 30_000 });
  const status = page.locator('a[data-game-row] [data-status="stats_incomplete"]').first();
  await expect(status).toBeVisible({ timeout: 30_000 });
  await expect(status).toContainText("Stats incomplete");
  await status.hover();
  await expect(page.getByRole("tooltip")).toContainText("League stats stop at Q2 2:14 (50–38).");
  await shot(page, "E-stats-check-row");

  await openLibraryGame(page, 0);
  await showGameView(page);
  await expect(page.getByText("League stats stop at Q2 2:14 (50–38). Plays the league didn't record can't be found here.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Update game" })).toHaveCount(0);
  await shot(page, "E-stats-check-banner");
});

test("Stats: a feed the league finished since the import offers Update game, which takes the plays in place", async ({ page }) => {
  await page.goto("/matches");
  const ok = { ok: true, issues: [] };
  const writes = await stubStats(page, CUT, ok, true);
  await page.reload();
  await openLibraryGame(page, 0);
  await showGameView(page);

  await expect(page.getByText("The league has updated the stats since this game was imported.")).toBeVisible({ timeout: 15_000 });
  // What the view learned is kept with the copy, for the Games page.
  await expect.poll(() => writes.matches.some((w) => (w.stats_check as { issues?: { kind: string }[] } | undefined)?.issues?.[0]?.kind === "outdated")).toBe(true);
  await shot(page, "E-stats-check-outdated");

  await page.getByRole("button", { name: "Update game" }).click();
  await expect(page.getByText("The league has updated the stats since this game was imported.")).toBeHidden({ timeout: 15_000 });
  // The plays were written over in place (merge-duplicates), the new check kept, and nothing else of the game touched.
  expect(writes.plays.length).toBeGreaterThan(0);
  expect(writes.plays.at(-1)!.prefer).toContain("resolution=merge-duplicates");
  expect((writes.plays.at(-1)!.body as { event_id: number }[]).map((r) => r.event_id)).toContain(999_999);
  const last = writes.matches.at(-1)!;
  expect(last).toEqual({ stats_check: ok });
});

test("Stats: another coach's copy (from a playlist they shared) is warned about, never updated or written", async ({ page }) => {
  await page.goto("/matches");
  const writes = await stubStats(page, CUT, { ok: true, issues: [] }, true, "00000000-0000-4000-8000-00000000c0ac");
  await page.reload();
  await openLibraryGame(page, 0);
  await showGameView(page);

  await expect(page.getByText("The league has updated the stats since this game was imported. The coach who imported it can update it.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Update game" })).toHaveCount(0);
  // Its check isn't written onto a game the coach can't change.
  expect(writes.matches.filter((w) => "stats_check" in w)).toEqual([]);
  expect(writes.plays).toEqual([]);
});
