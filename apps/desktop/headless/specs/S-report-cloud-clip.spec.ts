/**
 * A report's clip from a cloud game (docs/cloud-games.md, "The desktop"): a
 * clip not shared yet plays in its tile from the game's signed copy, as a
 * clip from a file on this computer plays from the file. The game is made a
 * cloud game in the browser only (its `matches` read answered with a
 * `cloud:` key, the `cloud-games` function's play_url with the test video),
 * so nothing about it is written to staging. Creates
 * "headless-<port>-<slot> Cloud in report" (a playlist and the report made
 * from it) and deletes both.
 */
import type { Page } from "@playwright/test";
import { FIXTURE_VIDEO, deletePlaylistsNamed, expect, inScratchPage, newPlaylistWithClips, owned, selectRows, shot, test } from "../helpers";

const NAME = owned("Cloud in report");
const CLOUD = "cloud:edalihizooqdxeekaklf/cloud-games/basketettan-herr/headless-cloud-clip.mp4";

test.beforeEach(async ({ page }) => {
  await inScratchPage(page, (scratch) => deletePlaylistsNamed(scratch, NAME));
});

test.afterEach(async ({ page }) => {
  await deletePlaylistsNamed(page, NAME);
});

/** Two listed plays 15 to 100 s into their game's video: inside the two-minute test video with the clip length around them. */
async function earlyPlays(page: Page, rowKeys: string[]): Promise<string[]> {
  const matchId = rowKeys[0].slice(0, rowKeys[0].lastIndexOf(":"));
  const [match] = await selectRows<{ sync_point: { syncVideoTime: number; syncRealWorldTime: string } | null }>(page, "matches", "sync_point", { id: matchId });
  const sync = match?.sync_point;
  expect(sync, "the Add clips game is synced").toBeTruthy();
  const events = await selectRows<{ event_id: number; real_world_time: string | null; period: number }>(page, "play_by_play_events", "event_id, real_world_time, period", { match_id: matchId });
  const syncMs = new Date(sync!.syncRealWorldTime).getTime();
  const listed = new Set(rowKeys);
  const early = events
    .filter((e) => e.period === 1 && e.real_world_time)
    .map((e) => ({ key: `${matchId}:${e.event_id}`, t: sync!.syncVideoTime + (new Date(e.real_world_time!).getTime() - syncMs) / 1000 }))
    .filter((e) => e.t >= 15 && e.t <= 100 && listed.has(e.key))
    .sort((a, b) => a.t - b.t)
    .slice(0, 2)
    .map((e) => e.key);
  expect(early.length, "the game has two listed plays 15-100 s into its video").toBe(2);
  return early;
}

/** From here on the game reads as a cloud game, and its copy signs to the test video. Returns that URL. */
async function makeCloudGame(page: Page, matchId: string): Promise<string> {
  const signed = await page.evaluate((p) => window.__TAURI_INTERNALS__.convertFileSrc(p, "stream"), FIXTURE_VIDEO);
  await page.route("**/rest/v1/matches?*", async (route) => {
    if (route.request().method() !== "GET" || !route.request().url().includes(matchId)) return route.fallback();
    const response = await route.fetch();
    const rows = (await response.json()) as unknown;
    const patch = (row: Record<string, unknown>) => (row.id === matchId ? { ...row, video_url: CLOUD } : row);
    const body = Array.isArray(rows) ? rows.map(patch) : rows && typeof rows === "object" ? patch(rows as Record<string, unknown>) : rows;
    await route.fulfill({ response, json: body });
  });
  await page.route("**/functions/v1/cloud-games", async (route) => {
    const keys = ((route.request().postDataJSON() as { keys?: string[] } | null)?.keys ?? []) as string[];
    const expiresAt = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      json: { urls: Object.fromEntries(keys.map((k) => [k, { url: signed, expiresAt }])) },
    });
  });
  return signed;
}

test("a clip from a cloud game plays in its tile from the signed copy", async ({ page, browserName }) => {
  const keys = await newPlaylistWithClips(page, NAME, { pick: (rows) => earlyPlays(page, rows) });
  const matchId = keys[0].slice(0, keys[0].lastIndexOf(":"));

  await page.getByRole("button", { name: "New report" }).click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const picker = page.getByRole("dialog");
  await expect(picker).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();

  // The game is a cloud game now: no file on this computer, a copy in the cloud.
  const signed = await makeCloudGame(page, matchId);
  await page.reload();
  // The report has no players yet, so their picker opens again.
  await expect(picker).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();

  const tile = page.locator(`[data-clip-key="${keys[0]}"]`).first();
  await expect(tile).toBeVisible({ timeout: 30_000 });
  await tile.scrollIntoViewIfNeeded();
  await tile.click();
  const video = tile.locator("video");
  await expect(video).toHaveAttribute("src", signed, { timeout: 15_000 });
  await expect(page.getByText("The game’s video isn’t on this computer.")).toHaveCount(0);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 }).toBeGreaterThan(15);
  await shot(page, `${browserName}-S-report-cloud-clip-playing`);

  // Edit clip puts the clip on its own stage, from the same signed copy.
  await tile.hover();
  await tile.getByRole("button", { name: "Clip options" }).click();
  await page.getByRole("menuitem", { name: "Edit clip" }).click();
  const sheet = page.getByRole("dialog").filter({ has: page.getByRole("group", { name: "Player controls" }) });
  await expect(sheet).toBeVisible();
  await expect(sheet.locator("video")).toHaveAttribute("src", signed, { timeout: 15_000 });
  await expect(sheet.getByText("The game’s video isn’t on this computer.")).toHaveCount(0);
});
