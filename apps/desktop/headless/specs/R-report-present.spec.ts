/**
 * The report's presentation mode (docs/scouting-reports.md, "The desktop"): a clip's note on its still and on
 * the playing tile, a playing tile's full screen that goes on through its section, the end card, the strip that
 * says a clip was passed over, the keys (←/→, ⇧←/⇧→, Space, K, N, Esc), Play report with the section's name over
 * the picture, ▶ on a section's heading and on its row in the Sections panel, and ⌘⇧F.
 *
 * Three plays from one game: the first in Keys with a note, the other two in Their actions. The game reads as
 * having its video on this computer (the test video) and the third play as not placed in it, both in the browser
 * only (its `matches` and `play_by_play_events` reads answered so), so nothing about the game is written to
 * staging. Creates "headless-<port>-<slot> Present" (a playlist and its report) and deletes it.
 */
import type { Locator, Page } from "@playwright/test";
import { FIXTURE_VIDEO, deletePlaylistsNamed, expect, inScratchPage, newPlaylistWithClips, owned, playlistIdNamed, selectRows, shot, test, withAppModule } from "../helpers";

const NAME = owned("Present");
const NOTE = "Box out the shooter";

test.beforeEach(async ({ page }) => {
  await inScratchPage(page, (scratch) => deletePlaylistsNamed(scratch, NAME));
});

test.afterEach(async ({ page }) => {
  await deletePlaylistsNamed(page, NAME);
});

/** Three listed plays 15 to 100 s into their game's video: inside the two-minute test video with the clip length around them. */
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
    // Apart in the video, so each clip has a window of its own.
    .filter((e, i, all) => i === 0 || e.t - all[i - 1].t > 1)
    .slice(0, 3)
    .map((e) => e.key);
  expect(early.length, "the game has three listed plays 15-100 s into its video").toBe(3);
  return early;
}

/** From here on the game's video is the test video on this computer, and `unplaced` has no time to place it in it. */
async function fakeTheGame(page: Page, matchId: string, unplaced: number): Promise<void> {
  const unplace = (e: Record<string, unknown>) => (e.event_id === unplaced ? { ...e, real_world_time: null } : e);
  await page.route("**/rest/v1/matches?*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const rows = (await response.json()) as unknown;
    // The game's plays come with it (`play_by_play_events(*)` in the same read).
    const patch = (row: Record<string, unknown>) => {
      if (row.id !== matchId) return row;
      const out = { ...row };
      if ("video_url" in row) out.video_url = FIXTURE_VIDEO;
      if (Array.isArray(row.play_by_play_events)) out.play_by_play_events = (row.play_by_play_events as Record<string, unknown>[]).map(unplace);
      return out;
    };
    const body = Array.isArray(rows) ? rows.map(patch) : rows && typeof rows === "object" ? patch(rows as Record<string, unknown>) : rows;
    await route.fulfill({ response, json: body });
  });
  await page.route("**/rest/v1/play_by_play_events?*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const rows = (await response.json()) as unknown;
    const patch = (row: Record<string, unknown>) => (row.match_id === matchId ? unplace(row) : row);
    const body = Array.isArray(rows) ? rows.map(patch) : rows;
    await route.fulfill({ response, json: body });
  });
}

const eventIdOf = (key: string) => Number(key.slice(key.lastIndexOf(":") + 1));

/** The presentation's own video: the dialog holds the one element. */
const presenter = (page: Page) => page.getByRole("dialog", { name: /^Playing / });

/** The top bar comes and goes with the controls: a move of the pointer over the picture brings it back. */
async function showControls(page: Page) {
  await page.mouse.move(400, 300);
  await page.mouse.move(420, 310);
}

/** Moves the playing clip to 0.3 s before its end (the scrubber says how long it is), so it ends on its own. */
async function nearItsEnd(dialog: Locator) {
  const slider = dialog.getByRole("slider", { name: "Clip position" });
  await expect(slider).toHaveAttribute("aria-valuemax", /\d/);
  await expect.poll(async () => Number(await slider.getAttribute("aria-valuenow")), { timeout: 15_000 }).toBeGreaterThan(0);
  const max = Number(await slider.getAttribute("aria-valuemax"));
  const now = Number(await slider.getAttribute("aria-valuenow"));
  await dialog.locator("video").evaluate((v: HTMLVideoElement, ahead: number) => {
    v.currentTime += ahead;
  }, max - now - 0.3);
}

test("Presenting: the note on the picture, full screen from a tile, the end card, a clip passed over, Play report, ▶ and ⌘⇧F", async ({ page, browserName }) => {
  const keys = await newPlaylistWithClips(page, NAME, { pick: (rows) => earlyPlays(page, rows) });
  const [a, b, c] = keys;
  const matchId = a.slice(0, a.lastIndexOf(":"));
  const id = await playlistIdNamed(page, NAME);
  await withAppModule(page, "/src/lib/playlists-db.ts", `await mod.updateClip(arg.id, arg.matchId, arg.eventId, { note: arg.note });`, { id, matchId, eventId: eventIdOf(a), note: NOTE });
  const draft = {
    v: 1,
    title: null,
    opponent: "Opponent",
    intro: "",
    sections: [],
    placements: { [a]: "keys", [b]: "team", [c]: "team" },
    order: [],
    blocks: [
      { id: "keys", kind: "keys", hidden: false, text: "" },
      { id: "players", kind: "players", hidden: false },
      { id: "team", kind: "actions", hidden: false, text: "" },
    ],
  };
  await withAppModule(page, "/src/lib/report-drafts-db.ts", `await mod.saveReportDraft(arg.id, arg.draft);`, { id, draft });
  await fakeTheGame(page, matchId, eventIdOf(c));
  await page.goto(`/reports/${id}`);
  await expect(page.getByRole("region", { name: "Keys" })).toBeVisible({ timeout: 30_000 });

  // The note is on the clip's still, not under it.
  const tileA = page.locator(`[data-clip-key="${a}"]`).first();
  const still = tileA.getByRole("button", { name: /^Play / });
  await expect(still.getByText(NOTE)).toBeVisible();
  await expect(tileA.locator("figcaption").getByText(NOTE)).toHaveCount(0);

  // Playing in its tile, the note is on the picture.
  await still.click();
  await expect(tileA.locator("video")).toHaveCount(1);
  await expect(tileA.getByText(NOTE)).toBeVisible();
  await expect.poll(() => tileA.locator("video").evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 }).toBeGreaterThan(10);

  // The tile's full screen: the presentation, in the window's full screen, from this clip.
  await tileA.getByRole("button", { name: "Full screen" }).click();
  const dialog = presenter(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName("Playing Keys");
  await expect.poll(() => page.evaluate(() => window.__headlessFullscreen)).toBe(true);
  await expect(tileA.locator("video"), "the tile let go of its video").toHaveCount(0);
  await expect(dialog.getByText("1 of 1")).toBeVisible();
  await expect(dialog.getByText(NOTE)).toBeVisible();
  await expect.poll(() => dialog.locator("video").evaluate((v: HTMLVideoElement) => !v.paused), { timeout: 15_000 }).toBe(true);
  await shot(page, `${browserName}-R-report-present-tile`);

  // N hides the notes, and the choice is kept on this computer; N again shows them.
  await page.keyboard.press("n");
  await expect(dialog.getByText(NOTE)).toHaveCount(0);
  await expect(dialog.getByRole("status")).toHaveText("Notes hidden");
  expect(await page.evaluate(() => localStorage.getItem("scoutable_presenter_notes"))).toBe("0");
  await page.keyboard.press("n");
  await expect(dialog.getByText(NOTE)).toBeVisible();

  // Space and K pause and play.
  await page.keyboard.press("Space");
  await expect.poll(() => dialog.locator("video").evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await page.keyboard.press("k");
  await expect.poll(() => dialog.locator("video").evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);

  // Keys' one clip ends on its own: the end card offers the next section, and Done.
  await nearItsEnd(dialog);
  const card = dialog.getByRole("group", { name: "End of section" });
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(card.getByText("End of Keys")).toBeVisible();
  await expect(card.getByRole("button", { name: /^Next: Their actions/ })).toBeFocused();
  await expect(card.getByRole("button", { name: "Done" })).toBeVisible();
  await shot(page, `${browserName}-R-report-present-end-card`);

  // Return goes on: Their actions, its name over the picture, the play that can't be placed passed over and said so.
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveAccessibleName("Playing Their actions");
  await expect(dialog.getByRole("status")).toHaveText("Their actions");
  await showControls(page);
  await expect(dialog.getByText("1 of 1")).toBeVisible();
  const strip = dialog.getByRole("list", { name: "Clips in this section" });
  await expect(strip.getByRole("listitem")).toHaveCount(2);
  await expect(strip.getByRole("button", { name: /, skipped$/ })).toBeDisabled();
  await expect(dialog.getByRole("note")).toHaveText(/1 clip skipped: the game isn’t synced to its video yet/);
  await shot(page, `${browserName}-R-report-present-section`);

  // Its clip ends: the passed-over one isn't landed on, and the last section's card ends the report.
  await nearItsEnd(dialog);
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(card.getByText("End of the report")).toBeVisible();
  await expect(card.getByRole("button", { name: /^Next:/ })).toHaveCount(0);

  // ⇧← goes back a section, ← stays on a section's first clip (a section at a time), ⇧→ goes on again.
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(dialog).toHaveAccessibleName("Playing Keys");
  await expect(card).toBeHidden();
  await page.keyboard.press("ArrowLeft");
  await expect(dialog).toHaveAccessibleName("Playing Keys");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(dialog).toHaveAccessibleName("Playing Their actions");

  // The strip folds away (kept on this computer) and comes back.
  await showControls(page);
  await dialog.getByRole("button", { name: "Hide clips" }).click();
  await expect(strip).toBeHidden();
  await dialog.getByRole("button", { name: "Show clips" }).click();
  await expect(strip).toBeVisible();

  // Esc leaves: out of full screen, back on the tile it ended on, with the keyboard there.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__headlessFullscreen)).toBe(false);
  const tileB = page.locator(`[data-clip-key="${b}"]`).first();
  await expect(tileB.getByRole("button", { name: /^Play / })).toBeFocused();

  // Play report: from the first section, its name over the picture; → runs on into the next section, no card between.
  await page.getByRole("button", { name: "Play report" }).click();
  await expect(dialog).toHaveAccessibleName("Playing Keys");
  await expect(dialog.getByRole("status")).toHaveText("Keys");
  // The name goes again after two seconds (also the first one, shown as the presentation opens).
  await expect(dialog.getByRole("status")).toHaveText("", { timeout: 5_000 });
  await page.keyboard.press("ArrowRight");
  await expect(dialog).toHaveAccessibleName("Playing Their actions");
  await expect(card).toBeHidden();
  await showControls(page);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  // ▶ on a section's heading in the document, and on its row in the Sections panel.
  await page.getByRole("region", { name: "Keys" }).getByRole("button", { name: "Play Keys" }).click();
  await expect(dialog).toHaveAccessibleName("Playing Keys");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const row = page.getByRole("navigation", { name: "Sections" }).locator('[data-row-key="section:team"]');
  await row.hover();
  await row.getByRole("button", { name: "Play Their actions" }).click();
  await expect(dialog).toHaveAccessibleName("Playing Their actions");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // ⌘⇧F (View › Enter Full Screen Player) plays the report, and leaves it again.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("player-fullscreen-toggle")));
  await expect(dialog).toHaveAccessibleName("Playing Keys");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("player-fullscreen-toggle")));
  await expect(dialog).toBeHidden();
});
