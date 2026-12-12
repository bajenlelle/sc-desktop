/**
 * A coach's own clips in the game view (custom clips, step 3; docs/custom-clips.md): Clip (C) proposes the stretch
 * of play around the play on screen, the composer takes the Now bar's and the timeline's places, its edges move
 * (a handle, I and O at the playhead), a name and Return save it, and it is a row of its own in the list, under
 * Kind is Your clips too, with Edit and Delete (Undo) in its menu. It writes custom clips on the sample game,
 * named after this worker, and deletes them again.
 */
import type { Page } from "@playwright/test";
import { closeFilters, expect, openSampleGame, owned, playRows, shot, test, videoTime, withAppModule } from "../helpers";

const NAME = owned("press break");

/** This worker's clips on the account, deleted (labels and playlist rows go with them). */
async function deleteOwnClips(page: Page): Promise<number> {
  return withAppModule(page, "/src/lib/supabase/client.ts", `
    const sb = mod.createClient();
    const { data: u } = await sb.auth.getUser();
    if (!u.user) throw new Error("headless: not signed in");
    const { data, error } = await sb.from("custom_clips").delete().eq("user_id", u.user.id).like("name", arg + "%").select("id");
    if (error) throw new Error("headless: " + error.message);
    return (data ?? []).length;
  `, owned(""));
}

const composerBar = (page: Page) => page.locator('[data-composer="bar"]');
const composerStrip = (page: Page) => page.getByRole("region", { name: "Clip edges" });
const customRows = (page: Page) => page.getByRole("list", { name: "Plays" }).locator('[data-row-kind="custom"]');
/** "Q2 4:52 → 4:09 · 31 s" → 31. */
const lengthOf = async (page: Page) => {
  const words = (await composerBar(page).locator('[data-composer="range"]').innerText()).trim();
  const m = /(?:(\d+):(\d\d)|(\d+) s)$/.exec(words);
  expect(m, `the composer says how long the clip is ("${words}")`).not.toBeNull();
  return m![3] !== undefined ? Number(m![3]) : Number(m![1]) * 60 + Number(m![2]);
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (globalThis as { __headlessCustomClips?: boolean }).__headlessCustomClips = true;
  });
});

test.afterEach(async ({ page }) => {
  if (page.url() !== "about:blank") await deleteOwnClips(page).catch(() => 0);
});

test("Clip proposes the stretch of play, and its edges, name and Save make a clip of the coach's own", async ({ page }) => {
  await openSampleGame(page);
  await deleteOwnClips(page);

  // A play a third of the way in: the stretch around it has plays on both sides.
  const rows = playRows(page);
  const count = await rows.count();
  await rows.nth(Math.floor(count / 3)).click();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => document.querySelector("video")?.paused)).toBe(true);

  await page.keyboard.press("c");
  await expect(composerBar(page), "the composer takes the Now bar's place").toBeVisible();
  await expect(composerStrip(page), "and its strip the timeline's").toBeVisible();
  await expect(page.getByRole("region", { name: "Game timeline" })).toHaveCount(0);
  await expect(composerBar(page)).toContainText(/Whole possession|New clip/);
  const proposed = await lengthOf(page);
  expect(proposed, "a stretch of play, not the whole game").toBeGreaterThanOrEqual(3);
  expect(proposed).toBeLessThanOrEqual(240);
  // The footage plays the clip at once.
  await expect.poll(() => page.evaluate(() => document.querySelector("video")?.paused)).toBe(false);
  await shot(page, "composer-open");
  // Named by the play it is about until the coach names it (its key play: a possession is named by how it ended).
  await expect(page.getByLabel("Clip name"), "the name field shows the key play's kind").not.toHaveAttribute("placeholder", "Name (optional)");

  // The end handle, dragged right with Option held (past the plays' snap): the clip grows.
  const end = composerStrip(page).getByRole("slider", { name: "Clip end" });
  const box = (await end.boundingBox())!;
  await page.keyboard.down("Alt");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect.poll(() => lengthOf(page), { message: "a drag of the end lengthens the clip" }).toBeGreaterThan(proposed);

  // The start, a second later from its own control; then O at the playhead.
  const before = await lengthOf(page);
  await page.getByRole("button", { name: "Start a second later" }).click();
  await expect.poll(() => lengthOf(page)).toBe(before - 1);
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => document.querySelector("video")?.paused)).toBe(true);
  const playhead = await videoTime(page);
  await page.keyboard.press("o");
  const endValue = Number(await end.getAttribute("aria-valuenow"));
  expect(Math.abs(endValue - playhead), "O puts the end at the playhead").toBeLessThanOrEqual(1);

  // A name, and Return saves.
  await page.getByLabel("Clip name").fill(NAME);
  await page.getByLabel("Clip name").press("Enter");
  await expect(composerBar(page), "saving closes the composer").toHaveCount(0);
  await expect(page.getByRole("region", { name: "Game timeline" })).toBeVisible();
  const row = customRows(page).filter({ hasText: NAME });
  await expect(row, "the clip is a row of its own in the list").toHaveCount(1);
  await expect(page.getByText("Clip saved")).toBeVisible();
  // Scissors where a play has its dot, never its key play's colour (it has a name of its own now), lined up with the plays' dots.
  const mark = row.getByLabel("Your clip");
  await expect(mark).toHaveCount(1);
  await expect(row.locator("span.size-\\[7px\\].rounded-full")).toHaveCount(0);
  const playDot = page.getByRole("list", { name: "Plays" }).locator('[data-row-key]:not([data-row-kind="custom"]):not([data-row-key^="period:"]):not([data-row-key^="end:"]):not([data-row-key^="timeout:"]):not([data-row-key^="run:"]) span.size-\\[7px\\]').first();
  const [markBox, dotBox] = await Promise.all([mark.locator("..").boundingBox(), playDot.boundingBox()]);
  expect(Math.abs(markBox!.x + markBox!.width / 2 - (dotBox!.x + dotBox!.width / 2)), "the mark sits where the plays' dots do").toBeLessThanOrEqual(1);
  await expect(page.locator('[data-now="custom"]'), "the Now bar names the clip while it plays").toContainText(NAME);
  await shot(page, "composer-saved");

  // Saved on the server, in the video's seconds.
  const saved = await withAppModule<string, { start_s: number; end_s: number; anchor_at: number | null }[]>(page, "/src/lib/supabase/client.ts", `
    const { data } = await mod.createClient().from("custom_clips").select("start_s, end_s, anchor_at").eq("name", arg);
    return data ?? [];
  `, NAME);
  expect(saved).toHaveLength(1);
  expect(Number(saved[0].end_s) - Number(saved[0].start_s)).toBeGreaterThanOrEqual(1);
  // Anchored to its key play, inside it: the play that names it.
  expect(Number(saved[0].anchor_at)).toBeGreaterThanOrEqual(Number(saved[0].start_s));
  expect(Number(saved[0].anchor_at)).toBeLessThanOrEqual(Number(saved[0].end_s));

  // Kind is Your clips lists the clips alone.
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("option", { name: /Kind/ }).click();
  await page.getByRole("option", { name: /Your clips/ }).click();
  await closeFilters(page);
  await expect(page.getByRole("group", { name: "Kind filter" })).toContainText("Your clips");
  await expect(page.getByRole("list", { name: "Plays" }).locator('[data-row-key]:not([data-row-kind="custom"]):not([data-row-key^="period:"]):not([data-row-key^="end:"]):not([data-row-key^="timeout:"]):not([data-row-key^="run:"])')).toHaveCount(0);
  await expect(row).toHaveCount(1);
  await page.getByRole("button", { name: "Show every play" }).click();

  // Its menu changes it: Edit opens the composer on it, and Escape leaves it as it was.
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit clip…" }).click();
  await expect(composerBar(page)).toContainText("Edit clip");
  await expect(page.getByLabel("Clip name")).toHaveValue(NAME);
  await page.keyboard.press("Escape");
  await expect(composerBar(page)).toHaveCount(0);

  // Delete, with Undo: gone at once, back with Undo.
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete clip" }).click();
  await expect(row, "a deleted clip leaves the list at once").toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row, "Undo brings it back").toHaveCount(1);
});

test("I records past the stretch of play, the end running on with the footage, until O", async ({ page }) => {
  await openSampleGame(page);
  await deleteOwnClips(page);
  const rows = playRows(page);
  await rows.nth(Math.floor((await rows.count()) / 3)).click();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => document.querySelector("video")?.paused)).toBe(true);

  // I: the start at the playhead, and a recording (the footage plays on).
  const from = await videoTime(page);
  await page.keyboard.press("i");
  await expect(composerBar(page)).toBeVisible();
  await expect(composerBar(page).getByRole("status", { name: /Recording/ }), "I says it is recording").toBeVisible();
  const end = composerStrip(page).getByRole("slider", { name: "Clip end" });
  const proposedEnd = Number(await end.getAttribute("aria-valuenow"));
  expect(Math.abs(Number(await composerStrip(page).getByRole("slider", { name: "Clip start" }).getAttribute("aria-valuenow")) - from)).toBeLessThanOrEqual(1);

  // Played on past the stretch of play (fast, to keep the test short): no loop back, the end follows.
  await page.evaluate(() => {
    const v = document.querySelector("video")!;
    v.playbackRate = 4;
    void v.play();
  });
  await expect.poll(() => videoTime(page), { message: "the footage plays on past the stretch's end", timeout: 30_000 }).toBeGreaterThan(proposedEnd + 6);
  await expect.poll(async () => Number(await end.getAttribute("aria-valuenow")), { message: "the end runs on with it" }).toBeGreaterThan(proposedEnd + 4);
  await shot(page, "composer-recording");

  // O: the end at the playhead, the recording over (paused first, so the playhead holds still to be read).
  await page.evaluate(() => document.querySelector("video")!.pause());
  const at = await videoTime(page);
  await page.keyboard.press("o");
  await expect(composerBar(page).getByRole("status", { name: /Recording/ })).toHaveCount(0);
  expect(Math.abs(Number(await end.getAttribute("aria-valuenow")) - at), "O puts the end at the playhead").toBeLessThanOrEqual(1);

  await page.getByLabel("Clip name").fill(NAME);
  await page.getByLabel("Clip name").press("Enter");
  await expect(customRows(page).filter({ hasText: NAME })).toHaveCount(1);
  // Set against the footage: it keeps its edges when the sync changes (read once the server has it).
  await expect(page.getByText("Clip saved")).toBeVisible();
  const saved = await withAppModule<string, { start_s: number; end_s: number; edges_set: boolean }[]>(page, "/src/lib/supabase/client.ts", `
    const { data } = await mod.createClient().from("custom_clips").select("start_s, end_s, edges_set").eq("name", arg);
    return data ?? [];
  `, NAME);
  expect(saved).toHaveLength(1);
  expect(saved[0].edges_set).toBe(true);
  expect(Number(saved[0].end_s)).toBeGreaterThan(proposedEnd + 4);
});

test("Save and add with no playlist chosen opens the picker from the clip's Add, not a corner", async ({ page }) => {
  await openSampleGame(page);
  await deleteOwnClips(page);
  const rows = playRows(page);
  await rows.nth(Math.floor((await rows.count()) / 3)).click();
  await page.keyboard.press("Space");
  await expect.poll(() => page.evaluate(() => document.querySelector("video")?.paused)).toBe(true);
  await page.keyboard.press("c");
  await expect(composerBar(page)).toBeVisible();
  await page.getByLabel("Clip name").fill(`${NAME} picker`);
  const saveAndAdd = composerBar(page).getByRole("button", { name: /^Save and add to / });
  test.skip((await saveAndAdd.getAttribute("aria-label")) !== "Save and add to a playlist", "the game already adds to a playlist");
  await saveAndAdd.click();

  const search = page.getByPlaceholder("Search or create…");
  await expect(search, "the picker asks where to add it").toBeVisible();
  await page.waitForTimeout(300); // its opening animation
  const picker = (await search.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(picker.x + picker.width / 2, "not in the left corner").toBeGreaterThan(viewport.width / 2);
  expect(picker.y, "not at the top edge").toBeGreaterThan(40);
  await shot(page, "composer-save-and-add-picker");
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
});
