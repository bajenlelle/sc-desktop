/**
 * The possession lab (custom clips, step 1; docs/custom-clips.md): with the
 * lab on, the game view draws the possession around the play on screen as a
 * band on the timeline and names where it runs in the line under the track.
 * It writes nothing: it opens the Library's first game (a whole league game,
 * no footage here).
 */
import { expect, openLibraryGame, playRows, shot, showGameView, test } from "../helpers";

test("the possession around the play on screen is a band on the timeline", async ({ page }) => {
  await page.addInitScript(() => {
    (globalThis as { __headlessPossessionLab?: boolean }).__headlessPossessionLab = true;
  });
  await openLibraryGame(page, 0);
  await showGameView(page);
  const timeline = page.getByRole("region", { name: "Game timeline" });
  const band = timeline.locator('[data-strip="band"]');

  // A play in the second quarter, so the possession has plays before it.
  const rows = playRows(page);
  const count = await rows.count();
  await rows.nth(Math.floor(count / 3)).click();
  await expect(band, "the possession is drawn").toBeVisible();
  await expect(timeline, "the line under the track says where it runs").toContainText("Possession lab ·");
  const said = (await timeline.innerText()).match(/Possession lab · (?:fixed )?(\d+) s/);
  expect(said, "it gives the possession's length").not.toBeNull();
  const seconds = Number(said![1]);
  expect(seconds).toBeGreaterThanOrEqual(3);
  expect(seconds).toBeLessThanOrEqual(60);
  const box = await band.boundingBox();
  expect(box!.width, "the band has a width").toBeGreaterThan(1);
  await shot(page, "possession-lab");

  // Another play moves the band with it.
  const before = box!.x;
  await rows.nth(Math.floor((count * 2) / 3)).click();
  await expect.poll(async () => (await band.boundingBox())?.x ?? before, { message: "the band follows the play on screen" }).not.toBe(before);
});
