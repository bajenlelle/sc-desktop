/**
 * The Games page as a library (pages/matches.tsx, components/match-row.tsx,
 * lib/library-summary.ts): games by month, newest first, in shared columns
 * (day, game, league, result, clips, a cloud for cloud games, and what is
 * wrong, only when something is); Needs attention; whose games (the space's
 * team, other teams); Filter by league and where the video is, with tokens;
 * the choices kept across a reload; and the columns that give way in a narrow
 * window.
 *
 * Reads only: the list's games and the space's team are stubbed (the games'
 * summaries current, so the background check leaves them be), so nothing is
 * written to the shared account.
 */
import type { Page } from "@playwright/test";
import { summaryKey } from "@scoutable/shared/lib/library-summary";
import { FIXTURE_VIDEO, expect, shot, test } from "../helpers";

test.use({ viewport: { width: 1280, height: 800 } });

const TIP = "2026-12-06T17:00:00.000Z";
const sync = { syncVideoTime: 300, syncRealWorldTime: TIP };
const CLOUD = "cloud:edalihizooqdxeekaklf/cloud-games/basketettan-herr/aaaa1111.mp4";

function summary(videoUrl: string, s: typeof sync | null, issues: { pastEnd?: number; overlaps?: boolean; jumps?: number | null }) {
  return {
    v: 1,
    key: summaryKey(videoUrl, s),
    checkedAt: new Date().toISOString(),
    durationS: 7200,
    issues: { pastEnd: 0, overlaps: false, jumps: 0, ...issues },
  };
}

function row(orgId: string, id: string, o: Record<string, unknown>) {
  return {
    id,
    user_id: "00000000-0000-0000-0000-000000000000",
    org_id: orgId,
    home_roster: [],
    away_roster: [],
    stage_id: "regular",
    is_demo: false,
    source_game_id: null,
    game_marks: null,
    archived_at: null,
    created_at: "2026-12-07T10:00:00Z",
    updated_at: "2026-12-07T10:00:00Z",
    play_by_play_events: [{ count: 140 }],
    ...o,
  };
}

const IDS = {
  cloud: "11111111-1111-4111-8111-111111111111",
  scout: "22222222-2222-4222-8222-222222222222",
  unsynced: "33333333-3333-4333-8333-333333333333",
  missing: "44444444-4444-4444-8444-444444444444",
};

/** Four games in two leagues, two months: Blackeberg's (cloud, with jumps; not synced; a lost file) and one of other teams'. */
async function stubLibrary(page: Page) {
  await page.goto("/matches");
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible();
  // Every space the account is in, so the active one has the team whichever it is.
  const orgIds = await page.evaluate(async () => {
    const { createClient } = await import("/src/lib/supabase/client.ts" as string);
    const sb = createClient();
    const { data: { user } } = await sb.auth.getUser();
    const { data } = await sb.from("org_memberships").select("org_id").eq("user_id", user!.id);
    return ((data ?? []) as { org_id: string }[]).map((r) => r.org_id);
  });
  expect(orgIds.length, "the test account has a space").toBeGreaterThan(0);
  const orgId = orgIds[0];
  const missingPath = "/Volumes/Gone/aros-blackeberg.mp4";
  const rows = [
    row(orgId, IDS.cloud, {
      title: "Blackeberg vs Umeå",
      game_date: "2026-12-06",
      home_team: { name: "KFUM Blackebergs IK", color: "#d62828" },
      away_team: { name: "KFUM Umeå BSKT", color: "#1d3557" },
      video_url: CLOUD,
      sync_point: sync,
      league_id: "basketettan-herr",
      season_id: "2026-27",
      library_summary: summary(CLOUD, sync, { jumps: 2 }),
      final_score: { home: 78, away: 65 },
    }),
    row(orgId, IDS.scout, {
      title: "Fryshuset vs Lidingö",
      game_date: "2026-12-03",
      home_team: { name: "Fryshuset Basket", color: "#111111" },
      away_team: { name: "Lidingö Basket", color: "#2a9d8f" },
      video_url: FIXTURE_VIDEO,
      sync_point: sync,
      league_id: "superettan-herr",
      season_id: "2026-27",
      library_summary: summary(FIXTURE_VIDEO, sync, {}),
      final_score: { home: 70, away: 61 },
    }),
    row(orgId, IDS.unsynced, {
      title: "Jämtland vs Blackeberg",
      game_date: "2026-11-22",
      home_team: { name: "Jämtland Basket", color: "#264653" },
      away_team: { name: "KFUM Blackebergs IK", color: "#d62828" },
      video_url: FIXTURE_VIDEO,
      sync_point: null,
      league_id: "basketettan-herr",
      season_id: "2026-27",
      // Never checked: its result is there at once all the same (matches.final_score).
      library_summary: null,
      final_score: { home: 77, away: 81 },
    }),
    row(orgId, IDS.missing, {
      title: "Aros vs Blackeberg",
      game_date: "2026-11-15",
      home_team: { name: "Aros Basket", color: "#e9c46a" },
      away_team: { name: "KFUM Blackebergs IK", color: "#d62828" },
      video_url: missingPath,
      sync_point: sync,
      league_id: "basketettan-herr",
      season_id: "2026-27",
      library_summary: summary(missingPath, sync, { pastEnd: 14 }),
      final_score: { home: 81, away: 77 },
    }),
  ];
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  });
  await page.route("**/rest/v1/matches?*", async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (route.request().method() !== "GET") return route.fallback();
    // The background check's read of a game's plays: none, answered here so leaving the page cuts nothing off.
    if (url.includes("play_by_play_events(*)")) {
      const ids = /id=in\.\(([^)]*)\)/.exec(url)?.[1].split(",") ?? [];
      return route.fulfill(json(ids.map((id) => ({ id, play_by_play_events: [] }))));
    }
    if (!url.includes("play_by_play_events(count)")) return route.fallback();
    await route.fulfill(json(rows));
  });
  await page.route("**/rest/v1/space_team_choices?*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill(
      json(
        orgIds.map((org_id) => ({
          org_id,
          unlisted_team: null,
          updated_at: "2026-12-01T00:00:00Z",
          league_teams: {
            id: "team-blackeberg",
            name: "Blackeberg Basket",
            club_name: "KFUM Blackeberg",
            club_key: null,
            gender: "men",
            league_id: "basketettan-herr",
            league_name: "Basketettan Herr",
            season_id: "2026-27",
            logo_url: null,
          },
        })),
      ),
    );
  });
  // The league catalogue's crests (lib/team-crests.ts): drawn circles, so nothing is fetched.
  const crest = (fill: string) =>
    `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="${fill}"/></svg>`)}`;
  const catalogTeam = (name: string, league: string, fill: string) => ({
    id: `team-${name}`, name, club_name: null, club_key: null, gender: "men", league_id: league,
    league_name: league, season_id: "2026-27", logo_url: crest(fill),
  });
  await page.route("**/rest/v1/league_teams?*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill(
      json([
        catalogTeam("Blackeberg Basket", "basketettan-herr", "#d62828"),
        catalogTeam("KFUM Umeå BSKT", "basketettan-herr", "#1d3557"),
        catalogTeam("Jämtland Basket", "basketettan-herr", "#264653"),
        catalogTeam("Fryshuset Basket", "superettan-herr", "#111111"),
      ]),
    );
  });
  // Whatever an earlier run left on, off: the default view first.
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (/^scoutable_games_(filter|folded):/.test(k)) localStorage.removeItem(k);
  });
  await page.reload();
  await expect(gameRow(page, IDS.cloud)).toBeVisible({ timeout: 30_000 });
}

/** A game on the page: the latest game's card or a row. */
const gameRow = (page: Page, id: string) => page.locator(`a[data-game-row="${id}"], a[data-latest-game="${id}"]`);
const shownIds = async (page: Page) =>
  page.locator("main a[data-latest-game], main a[data-game-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-game-row") ?? e.getAttribute("data-latest-game")));
const subtitle = (page: Page) => page.getByText(/^\d+( of \d+)? games$/);

test("Games: months, columns, what is wrong, and the filters @smoke", async ({ page }) => {
  await stubLibrary(page);

  // Newest game first (the latest game card), then the rest in month groups with their counts.
  expect(await shownIds(page)).toEqual([IDS.cloud, IDS.scout, IDS.unsynced, IDS.missing]);
  await expect(page.getByRole("heading", { level: 2, name: /^December 2026\s*1$/ })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: /^November 2026\s*2$/ })).toBeVisible();

  // A month folds away and back, and stays folded when the page is opened again; Option-click folds or opens every month.
  const november = page.getByRole("button", { name: /^November 2026\s*2$/ });
  await november.click();
  await expect(november).toHaveAttribute("aria-expanded", "false");
  expect(await shownIds(page)).toEqual([IDS.cloud, IDS.scout]);
  // Away and back inside the app (a reload would cut off the background check's reads).
  await page.getByRole("link", { name: "Import game", exact: true }).first().click();
  await expect(page).toHaveURL(/\/upload/);
  await page.goBack();
  await expect(gameRow(page, IDS.cloud)).toBeVisible();
  await expect(page.getByRole("button", { name: /^November 2026\s*2$/ })).toHaveAttribute("aria-expanded", "false");
  expect(await shownIds(page)).toEqual([IDS.cloud, IDS.scout]);
  // A typed search opens every month, so what it finds is never folded away.
  await page.getByRole("searchbox", { name: "Search games" }).fill("Aros");
  await expect(gameRow(page, IDS.missing)).toBeVisible();
  await page.getByRole("searchbox", { name: "Search games" }).fill("");
  await page.getByRole("button", { name: /^December 2026\s*1$/ }).click({ modifiers: ["Alt"] });
  expect(await shownIds(page)).toEqual([IDS.cloud]);
  await page.getByRole("button", { name: /^December 2026\s*1$/ }).click({ modifiers: ["Alt"] });
  expect(await shownIds(page)).toEqual([IDS.cloud, IDS.scout, IDS.unsynced, IDS.missing]);

  // The newest game is the latest game card: a cloud, the score, Won from Blackeberg's side, and its jumps.
  const cloud = gameRow(page, IDS.cloud);
  await expect(cloud).toHaveAttribute("data-latest-game", IDS.cloud);
  await expect(cloud.locator('[data-video="cloud"]')).toBeVisible();
  await expect(cloud.locator("[data-score]")).toHaveText("78–65");
  await expect(cloud.locator('[data-result="W"]')).toHaveText("Won");
  await expect(cloud.locator('[data-status="jumps"]')).toHaveText("Video jumps");
  // Crests from the catalogue, by the names the game was imported with ("KFUM Blackebergs IK").
  await expect(cloud.locator('img[src^="data:image/svg"]').first()).toBeVisible();
  // Other teams' game: the score as it was, and nothing wrong, so nothing said.
  const scout = gameRow(page, IDS.scout);
  await expect(scout.locator("[data-score]")).toHaveText("70–61");
  await expect(scout.locator("[data-result]")).toHaveCount(0);
  await expect(scout.locator("[data-status]")).toHaveCount(0);
  await expect(scout.locator('[data-video="cloud"]')).toHaveCount(0);
  // Not synced is a note; a lost file comes first, with the rest counted.
  await expect(gameRow(page, IDS.unsynced).locator('[data-status="not_synced"]')).toHaveText("Not synced");
  await expect(gameRow(page, IDS.unsynced).locator("[data-score]")).toHaveText("77–81");
  await expect(gameRow(page, IDS.unsynced).locator('[data-result="W"]')).toBeVisible();
  await expect(gameRow(page, IDS.missing).locator('[data-status="missing"]')).toHaveText("Video not found +1");
  await expect(gameRow(page, IDS.missing).locator('[data-result="L"]')).toBeVisible();
  // A team the catalogue has no crest for gets the quiet circle, never initials.
  await expect(gameRow(page, IDS.missing)).not.toContainText("AB");
  // Two leagues: the League column is there.
  await expect(scout).toContainText("Superettan");
  await shot(page, "games-library");

  // Readings kept elsewhere while the page is open (a sync saved in Details) reach the row, faded in.
  await page.evaluate(
    ({ id, key }) =>
      window.dispatchEvent(
        new CustomEvent("game-readings", {
          detail: {
            matchId: id,
            librarySummary: { v: 1, key, checkedAt: new Date().toISOString(), durationS: 7200, issues: { pastEnd: 0, overlaps: true, jumps: 0 } },
            finalScore: { home: 70, away: 61 },
          },
        }),
      ),
    { id: IDS.scout, key: summaryKey(FIXTURE_VIDEO, sync) },
  );
  await expect(scout.locator('[data-status="overlap"]')).toHaveText("Quarters overlap");
  await expect(scout.locator('[data-status="overlap"]')).toHaveClass(/reading-in/);

  // Needs attention: the jumps, the overlap and the lost file.
  const attention = page.locator('[data-filter="attention"]');
  await expect(attention).toHaveText(/Needs attention\s*3/);
  await attention.click();
  expect(await shownIds(page)).toEqual([IDS.cloud, IDS.scout, IDS.missing]);
  await expect(subtitle(page)).toHaveText("3 of 4 games");
  await attention.click();

  // Whose games.
  const scope = page.getByRole("radiogroup", { name: "Whose games" });
  await scope.getByRole("radio", { name: "Other teams" }).click();
  expect(await shownIds(page)).toEqual([IDS.scout]);
  await scope.getByRole("radio", { name: "Blackeberg Basket" }).click();
  expect(await shownIds(page)).toEqual([IDS.cloud, IDS.unsynced, IDS.missing]);

  // Filter: League, then Video, as tokens.
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("option", { name: /^Video/ }).click();
  await page.getByRole("option", { name: /^Cloud/ }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  expect(await shownIds(page)).toEqual([IDS.cloud]);
  const tokens = page.getByRole("group", { name: "Filters on" });
  await expect(tokens).toContainText("Video");
  await expect(tokens).toContainText("Cloud");
  await shot(page, "games-library-filtered");

  // Kept across a reload.
  await page.reload();
  await expect(gameRow(page, IDS.cloud)).toBeVisible({ timeout: 30_000 });
  expect(await shownIds(page)).toEqual([IDS.cloud]);

  // The token's × takes it off; Clear takes everything off.
  await tokens.getByRole("button", { name: "Remove Video filter" }).click();
  expect(await shownIds(page)).toEqual([IDS.cloud, IDS.unsynced, IDS.missing]);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  expect(await shownIds(page)).toEqual([IDS.cloud, IDS.scout, IDS.unsynced, IDS.missing]);
  await expect(subtitle(page)).toHaveText("4 games");
});

test("Games: a narrow window drops League, then the status's words", async ({ page }) => {
  await stubLibrary(page);
  const missing = gameRow(page, IDS.missing);
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(missing.getByText("Basketettan Herr")).toBeHidden();
  await page.setViewportSize({ width: 820, height: 800 });
  // The icon stays; the words are there for VoiceOver only.
  await expect(missing.locator('[data-status="missing"] svg')).toBeVisible();
  // Nothing runs out of its row, and the latest game stacks its frame over its score.
  for (const el of [missing, gameRow(page, IDS.cloud)]) {
    const overflow = await el.evaluate((e) => e.scrollWidth - e.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
  await shot(page, "games-library-narrow");
});
