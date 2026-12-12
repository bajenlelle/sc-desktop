/**
 * The game page's Details view (docs/game-view.md, "Details"): the hero says where the game stands with one
 * action for it, and the two steps (video, then sync) carry the rest. It opens the sample game, reshaped in
 * what the page is told (no video, a moved file, no sync), and writes nothing: every save is answered in the
 * browser. Screenshots of each state in light and dark.
 */
import type { Page } from "@playwright/test";
import { expect, FIXTURE_VIDEO, shot, test, toastWith } from "../helpers";

type Row = Record<string, unknown>;
type Shape = { video?: string | null; noSync?: boolean; noMarks?: boolean; summaryLength?: number };
type Saved = { videoUrls: string[]; syncs: Row[]; marks: Row[] };

/** The home folder the fixture sits under: the moved file is "found" in its Movies (install-mocks list_video_files). */
const HOME = /^\/Users\/[^/]+/.exec(FIXTURE_VIDEO)?.[0] ?? "/Users/headless";
const MOVIES = `${HOME}/Movies`;
/** Where the sample game's file "was" before it moved: a folder that doesn't exist. */
const MOVED_FROM = `${HOME}/Basket-gone/game.mp4`;

/** The sample game's id, read from its Games row before anything is reshaped. */
async function sampleGameId(page: Page): Promise<string> {
  await page.goto("/matches");
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible({ timeout: 30_000 });
  const row = page.locator('a[href^="/matches/"]').filter({ hasText: "Sample game" }).first();
  await expect(row, "the test account has the sample game").toBeVisible({ timeout: 30_000 });
  return (await row.getAttribute("href"))!.replace("/matches/", "");
}

/** A league game's id (one the feed answers for, unlike the sample game), read from the Games list. */
async function leagueGameId(page: Page): Promise<string> {
  await page.goto("/matches");
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible({ timeout: 30_000 });
  const row = page.locator('a[href^="/matches/"]').filter({ hasNotText: "Sample game" }).first();
  await expect(row, "the test account has a league game").toBeVisible({ timeout: 30_000 });
  return (await row.getAttribute("href"))!.replace("/matches/", "");
}

/**
 * The sample game as the page is told it: not a sample (so its video is a file like any coach's), with the
 * video and sync the step asks for. Saves are answered here and recorded.
 */
async function reshape(page: Page, id: string, shape: () => Shape): Promise<Saved> {
  const saved: Saved = { videoUrls: [], syncs: [], marks: [] };
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const row = node as Row;
    if (row.id !== id) return;
    const s = shape();
    row.is_demo = false;
    if (s.video !== undefined) row.video_url = s.video;
    if (s.noSync) row.sync_point = null;
    // A game nobody has opened in the game view yet: the league's game marks aren't on it.
    if (s.noMarks) row.game_marks = null;
    if (s.summaryLength !== undefined) {
      row.library_summary = { v: 1, key: "stale", checkedAt: "2026-12-01T10:00:00.000Z", durationS: s.summaryLength, issues: { pastEnd: 0, overlaps: false, jumps: 0 } };
    }
  };
  await page.route("**/rest/v1/matches*", async (route) => {
    const request = route.request();
    if (request.method() === "PATCH") {
      const body = request.postDataJSON() as { video_url?: string; sync_point?: Row; game_marks?: Row };
      if (body.video_url) saved.videoUrls.push(body.video_url);
      if (body.sync_point) saved.syncs.push(body.sync_point);
      if (body.game_marks) saved.marks.push(body.game_marks);
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([{ id }]) });
    }
    if (request.method() !== "GET") return route.fallback();
    const response = await route.fetch();
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return route.fulfill({ response });
    }
    walk(body);
    await route.fulfill({ response, json: body });
  });
  return saved;
}

const hero = (page: Page) => page.locator("[data-details-hero]");
const status = (page: Page) => page.locator("[data-setup-status]");
const heroAction = (page: Page) => hero(page).locator("[data-setup-action]");
const stepState = (page: Page, step: "video" | "sync") => page.locator(`[data-step=${step}] [data-step-state]`);

async function openDetails(page: Page, id: string): Promise<void> {
  await page.goto(`/matches/${id}?view=details`);
  await expect(hero(page)).toBeVisible({ timeout: 30_000 });
}

async function shots(page: Page, name: string): Promise<void> {
  // Folds and the picker open on a spring: let them settle before the picture.
  await page.waitForTimeout(600);
  await page.emulateMedia({ colorScheme: "light" });
  await shot(page, `${name}-light`);
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, `${name}-dark`);
  await page.emulateMedia({ colorScheme: "light" });
}

test("a game with no video asks for one first, and the sync waits for it", async ({ page, browserName }) => {
  const id = await sampleGameId(page);
  await reshape(page, id, () => ({ video: null, noSync: true }));
  await openDetails(page, id);

  await expect(status(page)).toHaveAttribute("data-setup-status", "no_video");
  await expect(heroAction(page)).toHaveText("Choose video…");
  await expect(stepState(page, "video")).toHaveAttribute("data-step-state", "next");
  await expect(stepState(page, "sync")).toHaveAttribute("data-step-state", "waiting");
  await expect(page.locator("[data-sync-workspace]"), "no picker without a video").toHaveCount(0);
  await shots(page, `${browserName}-W-details-no-video`);
});

test("a moved file of the same length is found nearby and linked in one click", async ({ page, browserName }) => {
  const id = await sampleGameId(page);
  await page.addInitScript(
    ([dir, file]) => {
      window.__headlessVideoDirs = { [dir]: [{ path: file, file_name: "game.mp4", size: 1 }] };
    },
    [MOVIES, FIXTURE_VIDEO] as const,
  );
  // The fixture is two minutes long: the recording the game was synced on.
  const saved = await reshape(page, id, () => ({ video: MOVED_FROM, summaryLength: 120 }));
  await openDetails(page, id);

  await expect(status(page)).toHaveAttribute("data-setup-status", "missing", { timeout: 15_000 });
  await expect(status(page)).toHaveText("Can’t find game.mp4");
  await expect(stepState(page, "video")).toHaveAttribute("data-step-state", "error");
  await expect(stepState(page, "sync"), "the sync is kept for the file that is found").toHaveAttribute("data-step-state", "done");
  await expect(page.locator("[data-step=video]"), "the same file name was found, of the same length").toContainText("same length", { timeout: 15_000 });
  await expect(heroAction(page), "the found file is the way on").toHaveText("Use this file");
  await expect(page.locator('[data-variant="ink"]'), "one main action on the page").toHaveCount(1);
  await shots(page, `${browserName}-W-details-missing`);

  await heroAction(page).click();
  await expect.poll(() => saved.videoUrls, { message: "the found file is linked" }).toEqual([FIXTURE_VIDEO]);
  await expect(toastWith(page, "Same recording")).toBeVisible({ timeout: 15_000 });
  await expect(stepState(page, "video")).toHaveAttribute("data-step-state", "done");
  await expect(status(page)).toHaveAttribute("data-setup-status", /^(ready|check)$/);
});

test("a file of another length is passed over by the search, and linking it flags the sync", async ({ page, browserName }) => {
  const id = await sampleGameId(page);
  await page.addInitScript(
    ([dir, file]) => {
      window.__headlessVideoDirs = { [dir]: [{ path: file, file_name: "game.mp4", size: 1 }] };
    },
    [MOVIES, FIXTURE_VIDEO] as const,
  );
  const saved = await reshape(page, id, () => ({ video: MOVED_FROM, summaryLength: 6730 }));
  await openDetails(page, id);

  await expect(status(page)).toHaveAttribute("data-setup-status", "missing", { timeout: 15_000 });
  await expect(page.locator("[data-step=video]"), "a same-named file of another length isn't offered").toContainText("Last in", { timeout: 15_000 });
  await expect(heroAction(page)).toHaveText("Locate…");

  // Located by hand (the dialog mock answers with the fixture): two minutes against the game's 1:52:10.
  await heroAction(page).click();
  await expect.poll(() => saved.videoUrls, { message: "the chosen file is linked" }).toEqual([FIXTURE_VIDEO]);
  await expect(toastWith(page, "shorter"), "a file of another length says so").toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-relink-warning]")).toContainText("shorter than the one you synced");
  await expect(heroAction(page), "the sync is the way on").toHaveText("Adjust the sync");
  await expect(status(page)).toContainText("New file is");
  await heroAction(page).click();
  await expect(page.locator("[data-sync-workspace]"), "Adjust opens the picker").toBeVisible();
  await expect(page.locator("[data-sync-workspace]").getByRole("button", { name: /Set tip-off here|Tip-off set/ }).or(page.locator('[data-sync-workspace] [role="status"]')).first()).toBeVisible();
  await shots(page, `${browserName}-W-details-relinked`);
});

test("a game whose video plays but isn't synced opens the tip-off picker as its next step", async ({ page, browserName }) => {
  const id = await sampleGameId(page);
  await reshape(page, id, () => ({ video: FIXTURE_VIDEO, noSync: true }));
  await openDetails(page, id);

  await expect(status(page)).toHaveAttribute("data-setup-status", "not_synced", { timeout: 15_000 });
  await expect(heroAction(page)).toHaveText("Sync the game");
  await expect(stepState(page, "video")).toHaveAttribute("data-step-state", "done");
  await expect(stepState(page, "sync")).toHaveAttribute("data-step-state", "next");
  await expect(page.locator("[data-step=video]"), "the file's length and frame rate are on its row").toContainText("2:00 · 25 fps");
  const workspace = page.locator("[data-sync-workspace]");
  await expect(workspace).toBeVisible();
  await expect(workspace.getByRole("button", { name: "Set tip-off here" })).toBeVisible();
  await heroAction(page).click();
  await expect(workspace).toBeInViewport();
  await shots(page, `${browserName}-W-details-not-synced`);
});

test("a synced game with its video is ready: Open game, and the folds below it", async ({ page, browserName }) => {
  const id = await sampleGameId(page);
  await reshape(page, id, () => ({ video: FIXTURE_VIDEO }));
  await openDetails(page, id);

  await expect(status(page)).toHaveAttribute("data-setup-status", /^(ready|check)$/, { timeout: 15_000 });
  await expect(stepState(page, "video")).toHaveAttribute("data-step-state", "done");
  await expect(stepState(page, "sync")).toHaveAttribute("data-step-state", "done");
  await expect(page.locator("[data-step=sync] h3")).toContainText(/^(Tip-off|Basket) at \d+:\d\d\.\d$/);
  await expect(hero(page).getByRole("button", { name: "Build a playlist" })).toBeVisible();

  const rosters = page.locator("[data-section=rosters] > button");
  await expect(rosters).toContainText(/\d+ \+ \d+ players/);
  await rosters.click();
  await expect(page.locator("[data-roster]")).toHaveCount(2);
  await page.locator("[data-section=game] > button").click();
  await expect(page.locator("#game-title")).toBeVisible();
  await shots(page, `${browserName}-W-details-ready`);

  if ((await status(page).getAttribute("data-setup-status")) === "ready") {
    await heroAction(page).click();
    await expect(page.getByRole("radio", { name: "Game" })).toHaveAttribute("aria-checked", "true");
  }
});

test("a tip-off set on a game with no clock time yet is measured from the league's Q1 start", async ({ page }) => {
  const id = await leagueGameId(page);
  const saved = await reshape(page, id, () => ({ video: FIXTURE_VIDEO, noSync: true, noMarks: true }));
  await openDetails(page, id);
  const workspace = page.locator("[data-sync-workspace]");
  await expect(workspace.getByRole("button", { name: "Set tip-off here" })).toBeVisible({ timeout: 15_000 });
  // Details reads the league's marks itself, as the game view does, and keeps them on the game.
  await expect.poll(() => saved.marks.length, { message: "the marks are read and kept", timeout: 30_000 }).toBeGreaterThan(0);
  const q1 = ((saved.marks[0].periods as Record<string, Row>)["1"] ?? {}).startRealWorldTime;
  expect(q1, "the feed has Q1's start").toBeTruthy();

  await workspace.getByRole("button", { name: "Set tip-off here" }).click();
  await expect.poll(() => saved.syncs.length, { message: "the tip-off is saved" }).toBe(1);
  expect(saved.syncs[0].syncRealWorldTime, "measured from Q1's start on the clock, never empty").toBe(q1);
  await expect(toastWith(page, "Game synced")).toBeVisible();
});

test("without the league's times a tip-off isn't saved, and says why", async ({ page }) => {
  const id = await leagueGameId(page);
  const saved = await reshape(page, id, () => ({ video: FIXTURE_VIDEO, noSync: true, noMarks: true }));
  await page.route("**/functions/v1/genius", (route) => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"unavailable"}' }));
  await openDetails(page, id);
  const workspace = page.locator("[data-sync-workspace]");
  await expect(workspace.getByRole("button", { name: "Set tip-off here" })).toBeVisible({ timeout: 15_000 });

  await workspace.getByRole("button", { name: "Set tip-off here" }).click();
  await expect(toastWith(page, "Tip-off not saved")).toBeVisible({ timeout: 15_000 });
  await expect(toastWith(page, "Couldn't read this game's times from the league")).toBeVisible();
  expect(saved.syncs, "no sync that places no play").toHaveLength(0);
  await expect(workspace.getByRole("button", { name: "Set tip-off here" }), "the picker stays open to try again").toBeVisible();
});
