/**
 * Open games and open teams belong to the space they were opened in (lib/game-tabs.ts,
 * lib/team-tabs.ts): a space switch shows only the new space's, switching back brings the
 * first space's back, a switch on a game's or a team's page goes to the new space's Games or
 * Teams (lib/space-switch.ts), and a game or team is never planted among the new space's
 * (pages/team.tsx, pages/game.tsx), not even a game whose page is reached there. The account has one
 * space, so a second is added in the browser (addSecondSpace): nothing of it is written to
 * staging. Teams are the made-up league's (headless/team-league.ts); writes nothing else.
 */
import type { Page } from "@playwright/test";
import { addSecondSpace, expect, mockLeague, openLibraryGame, OTHER_SPACE, switchSpace, test, waitForQuiet } from "../helpers";
import { madeUpLeague } from "../team-league";

const openTeams = (page: Page) => page.getByRole("navigation", { name: "Open teams" });
const openGames = (page: Page) => page.getByRole("navigation", { name: "Open games" });
/** The space menu's button shows the open space's name. */
const spaceButton = (page: Page) => page.locator("aside button").filter({ has: page.locator(".lucide-chevrons-up-down") });

/** What the other space keeps on this computer under `prefix` (scoutable_game_tabs: / scoutable_team_tabs:). */
const keptInOtherSpace = (page: Page, prefix: string) =>
  page.evaluate(([p, club]) => Object.keys(localStorage).filter((k) => k.startsWith(p) && k.endsWith(`:${club}`)), [prefix, OTHER_SPACE.id] as const);

test("a space switch on a team's page goes to Teams and leaves the team in its own space", async ({ page }) => {
  const answered = await addSecondSpace(page);
  await mockLeague(page, madeUpLeague());
  await page.goto("/teams");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Teams", { timeout: 30_000 });
  const ownSpace = (await spaceButton(page).innerText()).trim().split("\n")[0];
  await page.getByRole("table").getByRole("link", { name: "Alfa", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Alfa" })).toBeVisible({ timeout: 30_000 });
  await expect(openTeams(page).getByRole("button", { name: "Alfa", exact: true })).toBeVisible();

  await switchSpace(page, OTHER_SPACE.name);
  await expect(spaceButton(page), "the other space is the open one").toContainText(OTHER_SPACE.name);
  await expect(page, "the team's page gives way to Teams").toHaveURL(/\/teams$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Teams", { timeout: 30_000 });
  await page.waitForTimeout(500);
  await expect(openTeams(page), "the other space has no open teams").toHaveCount(0);
  expect(await keptInOtherSpace(page, "scoutable_team_tabs:"), "nothing kept for the other space").toEqual([]);

  await switchSpace(page, ownSpace);
  await expect(openTeams(page).getByRole("button", { name: "Alfa", exact: true }), "back in its space, the team is open again").toBeVisible();
  expect(answered.filter((w) => !w.includes("/rpc/seed_demo_match")), "nothing else the club was written").toEqual([]);
});

test("a space switch on a game's page goes to Games, and a game of another space never becomes one of its open games", async ({ page }) => {
  const answered = await addSecondSpace(page);
  const game = await openLibraryGame(page, 0);
  const ownSpace = (await spaceButton(page).innerText()).trim().split("\n")[0];
  await expect(openGames(page).getByRole("button", { name: game.title, exact: true })).toBeVisible();

  await switchSpace(page, OTHER_SPACE.name);
  await expect(spaceButton(page), "the other space is the open one").toContainText(OTHER_SPACE.name);
  await expect(page, "the game's page gives way to Games").toHaveURL(/\/matches$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Games", { timeout: 30_000 });
  await page.waitForTimeout(500);
  await expect(openGames(page), "the other space has no open games").toHaveCount(0);

  // The game's page reached anyway in the other space (a link, Back past the switch): its page mounts there.
  await waitForQuiet(page);
  await page.goto(`/matches/${game.id}`);
  await expect(page.getByRole("radiogroup", { name: "View" }), "the game's page is up").toBeVisible({ timeout: 30_000 });
  await expect(spaceButton(page)).toContainText(OTHER_SPACE.name, { timeout: 30_000 });
  await expect(page.locator("header").getByText(game.title).first(), "the game has been read").toBeVisible({ timeout: 30_000 });
  await expect(openGames(page), "it is not one of the other space's open games").toHaveCount(0);
  await expect.poll(() => keptInOtherSpace(page, "scoutable_game_tabs:"), { message: "nothing kept for the other space" }).toEqual([]);

  await switchSpace(page, ownSpace);
  await expect(openGames(page).getByRole("button", { name: game.title, exact: true }), "back in its space, the game is open again").toBeVisible();
  expect(answered.filter((w) => !w.includes("/rpc/seed_demo_match")), "nothing else the club was written").toEqual([]);
});
