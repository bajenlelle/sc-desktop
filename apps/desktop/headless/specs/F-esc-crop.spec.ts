/**
 * Fix round, change 3: Esc leaves the vertical (9:16) crop in the editor and
 * does nothing else. Easy framing (2026-12-02): a click on the picture puts the
 * window there, the Start button and a point on the lane are edited, and a
 * pass recorded by hand is saved. Makes "headless-<port>-<slot> crop" with one clip from the
 * first minute and a half of a game's footage, links that game to the test
 * video through the player's Locate file… (the crop sits on a playing clip),
 * and puts both back afterwards.
 */
import {
  deletePlaylistsNamed,
  expect,
  inScratchPage,
  type FixtureLink,
  linkStageGameToFixture,
  newPlaylistWithClips,
  owned,
  restoreGameVideo,
  restoreJournalledVideoLink,
  selectRows,
  shot,
  test,
} from "../helpers";

const NAME = owned("crop");
let link: FixtureLink | null = null;

test.beforeEach(async ({ page }) => {
  await inScratchPage(page, async (scratch) => {
    await restoreJournalledVideoLink(scratch);
    await deletePlaylistsNamed(scratch, NAME);
  });
});

test.afterEach(async ({ page }) => {
  if (link) await restoreGameVideo(page, link);
  link = null;
  await deletePlaylistsNamed(page, NAME);
});

/** One Events row whose play sits 15 to 100 s into the game's video: inside the two-minute fixture with the clip length around it. */
async function earlyPlay(page: import("@playwright/test").Page, rowKeys: string[]): Promise<string[]> {
  const matchId = rowKeys[0].slice(0, rowKeys[0].lastIndexOf(":"));
  const [match] = await selectRows<{ sync_point: { syncVideoTime: number; syncRealWorldTime: string } | null }>(
    page, "matches", "sync_point", { id: matchId },
  );
  const sync = match?.sync_point;
  expect(sync, "the Add clips game is synced").toBeTruthy();
  const events = await selectRows<{ event_id: number; real_world_time: string | null; period: number }>(
    page, "play_by_play_events", "event_id, real_world_time, period", { match_id: matchId },
  );
  const syncMs = new Date(sync!.syncRealWorldTime).getTime();
  const listed = new Set(rowKeys);
  const early = events
    .filter((e) => e.period === 1 && e.real_world_time)
    .map((e) => ({ key: `${matchId}:${e.event_id}`, t: sync!.syncVideoTime + (new Date(e.real_world_time!).getTime() - syncMs) / 1000 }))
    .filter((e) => e.t >= 15 && e.t <= 100 && listed.has(e.key))
    .sort((a, b) => a.t - b.t)
    .slice(0, 1)
    .map((e) => e.key);
  expect(early.length, "the game has a listed play 15-100 s into its video").toBe(1);
  return early;
}

test("Esc leaves the vertical crop and only that", { tag: "@alone" }, async ({ page, browserName }) => {
  const name = (step: string) => `${browserName}-F-esc-crop-${step}`;
  const keys = await newPlaylistWithClips(page, NAME, { pick: (rows) => earlyPlay(page, rows) });
  const matchId = keys[0].slice(0, keys[0].lastIndexOf(":"));
  const row = page.locator(`[role=row][data-row-key="${keys[0]}"]`);

  // Play the clip. Its game's video is on another computer: link it to the test video.
  await row.click();
  const bar = page.getByText("This clip", { exact: true }).locator("..");
  await expect(bar).toBeVisible();
  await linkStageGameToFixture(page, matchId, (l) => (link = l));
  await row.click();
  await expect(bar).toBeVisible();

  // Into the crop: the bar grows its Preview control while the crop is on.
  const crop = page.getByRole("button", { name: "Vertical crop", exact: true });
  await expect(crop).toBeVisible();
  await crop.click();
  const preview = page.getByRole("button", { name: "Preview", exact: true });
  await expect(preview).toBeVisible();
  await shot(page, name("crop-on"));

  // At the clip's end, a click on the left of the picture: the window goes there, for the whole clip.
  const eventIdStr = keys[0].slice(keys[0].lastIndexOf(":") + 1);
  type ClipRow = { crop_keyframes: Array<{ t: number; cx: number }> | null };
  const stored = async () =>
    (await selectRows<ClipRow>(page, "playlist_clips", "crop_keyframes", { match_id: matchId, event_id: Number(eventIdStr) }))
      .map((r) => r.crop_keyframes ?? [])
      .find((k) => k.length > 0) ?? [];
  const overlay = page.locator("[data-framing-overlay]");
  await expect(overlay).toBeVisible();
  const box = (await overlay.boundingBox())!;
  await page.getByRole("button", { name: "End", exact: true }).click();
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await expect.poll(async () => (await stored()).length, { message: "the window is saved", timeout: 10_000 }).toBe(1);
  expect((await stored())[0].cx).toBeLessThan(0.4);

  // Start: the playhead on the clip's first frame; a click on the right there makes a pan from the clip's start.
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.5);
  await expect.poll(async () => (await stored()).length, { timeout: 10_000 }).toBe(2);
  const pan = await stored();
  expect(pan[0].cx).toBeGreaterThan(0.6);
  await expect(page.locator("[data-framing-point]")).toHaveCount(2);
  await shot(page, name("framing"));

  // Select the first point on the lane and remove it with Delete.
  await page.locator("[data-framing-point]").first().click();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await stored()).length, { timeout: 10_000 }).toBe(1);
  // ⌘Z brings it back.
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await stored()).length, { timeout: 10_000 }).toBe(2);

  // Record: hold the button over the picture and move; the pass is saved as points.
  await page.keyboard.press("r");
  await expect(overlay).toHaveAttribute("data-recording", "true");
  // Grabbed near its left edge: the window moves with the pointer from there, it doesn't jump to it.
  const win = page.locator("[data-framing-window]");
  const before = (await win.boundingBox())!;
  const grabX = before.x + 8;
  await page.mouse.move(grabX, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(grabX + 4, box.y + box.height * 0.5);
  await page.waitForTimeout(120);
  const grabbed = (await win.boundingBox())!;
  expect(Math.abs(grabbed.x - (before.x + 4)), "no jump on grabbing").toBeLessThan(6);
  for (let i = 0; i <= 20; i++) {
    await page.mouse.move(grabX - i * box.width * 0.015, box.y + box.height * 0.5);
    await page.waitForTimeout(60);
  }
  // Still held: the stretch being written shows on the lane, with the points it is making.
  await expect(page.locator("[data-framing-written]")).toHaveCount(1);
  await expect.poll(() => page.locator("[data-framing-point]").count(), { message: "the pass's points show while recording" }).toBeGreaterThan(2);
  await shot(page, name("recording"));
  const dropped = (await win.boundingBox())!;
  await page.mouse.up();
  // Let go: the window stays where it was dropped while the recording plays on.
  await page.waitForTimeout(300);
  const after = (await win.boundingBox())!;
  expect(Math.abs(after.x - dropped.x), "it stays where it was dropped").toBeLessThan(6);
  await page.keyboard.press("r");
  await expect(overlay).not.toHaveAttribute("data-recording", "true");
  await expect.poll(async () => (await stored()).length, { message: "the recorded pass is saved", timeout: 10_000 }).toBeGreaterThan(2);

  // Esc: the normal stage is back; the clip stays on the stage, the bar stays.
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(crop).toBeVisible();
  await expect(bar).toBeVisible();
  await expect(row).toBeVisible();
  await shot(page, name("crop-off"));

  // A second Esc has nothing to leave: the stage and the bar are as they were.
  await page.keyboard.press("Escape");
  await expect(bar).toBeVisible();
  await expect(crop).toBeVisible();
  await expect(preview).toBeHidden();
});
