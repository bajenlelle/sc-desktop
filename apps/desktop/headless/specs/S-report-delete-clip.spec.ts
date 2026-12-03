/**
 * Delete clip in a report that owns its clips (docs/scouting-reports.md,
 * "The report's clips"): a tile's ⋯ deletes a clip from the report's own
 * clips, and the toast's Undo puts it back as it was (its note and trim) in
 * its place; the Sections panel's menu deletes a left-out clip, and ⌘⌫ a
 * clip in a section. A report made on a playlist the coach keeps offers no
 * Delete clip. Creates "headless-<port>-<slot> Delete in report" (a playlist
 * and the report made from it) and deletes both.
 */
import type { Page } from "@playwright/test";
import { deletePlaylistsNamed, expect, inScratchPage, newPlaylistWithClips, owned, selectRows, shot, test, withAppModule } from "../helpers";

const NAME = owned("Delete in report");

test.beforeEach(async ({ page }) => {
  await inScratchPage(page, (scratch) => deletePlaylistsNamed(scratch, NAME));
});

test.afterEach(async ({ page }) => {
  await deletePlaylistsNamed(page, NAME);
});

const split = (key: string) => ({ matchId: key.slice(0, key.lastIndexOf(":")), eventId: Number(key.slice(key.lastIndexOf(":") + 1)) });

async function clipRows(page: Page, id: string) {
  const rows = await selectRows<{ match_id: string; event_id: number; item_type: string; note: string | null; pre_roll_offset: number }>(
    page,
    "playlist_clips",
    "match_id, event_id, item_type, note, pre_roll_offset",
    { playlist_id: id },
  );
  return new Map(rows.filter((r) => r.item_type === "clip").map((r) => [`${r.match_id}:${r.event_id}`, r]));
}

test("Delete clip: a tile's menu with Undo, the Sections panel's menu and ⌘⌫; none on a report on a kept playlist", { tag: "@alone:report-clips" }, async ({ page, browserName }) => {
  const name = (step: string) => `${browserName}-S-report-delete-clip-${step}`;
  const keys = await newPlaylistWithClips(page, NAME, { count: 3 });

  // A report from these clips: it owns a copy of them.
  await page.getByRole("button", { name: "New report" }).click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  const picker = page.getByRole("dialog");
  await expect(picker).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();

  // The first clip gets a note and a trim, read again with the report.
  await withAppModule(page, "/src/lib/playlists-db.ts", `await mod.updateClip(arg.id, arg.matchId, arg.eventId, { note: "Help side early", preRollOffset: -2 });`, { id, ...split(keys[0]) });
  await page.reload();
  // A fresh window opens the player picker again on a report with no players.
  if (await picker.waitFor({ state: "visible", timeout: 15_000 }).then(() => true, () => false)) {
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
  }
  const tile = (key: string) => page.locator(`figure[data-clip-key="${key}"]`);
  await expect(tile(keys[0]).getByText("Help side early")).toBeVisible({ timeout: 30_000 });

  // A tile's ⋯ → Delete clip: gone from the report and from its clips, with Undo in the toast.
  await tile(keys[0]).scrollIntoViewIfNeeded();
  await tile(keys[0]).hover();
  await tile(keys[0]).getByRole("button", { name: "Clip options" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete clip" })).toBeVisible();
  // Settled before the picture: the menu fades in.
  await page.waitForTimeout(300);
  await shot(page, name("menu"));
  await page.getByRole("menuitem", { name: "Delete clip" }).click();
  await expect(tile(keys[0])).toHaveCount(0);
  await expect.poll(async () => (await clipRows(page, id)).has(keys[0]), { timeout: 10_000 }).toBe(false);
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Clip deleted" });
  await expect(toast).toBeVisible();
  await page.waitForTimeout(500);
  await shot(page, name("deleted"));

  // Undo: back in the report and in its clips, with its note and trim.
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(tile(keys[0]).getByText("Help side early")).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => (await clipRows(page, id)).get(keys[0])?.note ?? null, { timeout: 10_000 }).toBe("Help side early");
  expect((await clipRows(page, id)).get(keys[0])?.pre_roll_offset).toBeCloseTo(-2, 1);

  // The Sections panel: a left-out clip's menu deletes it.
  const sections = page.getByRole("navigation", { name: "Sections" });
  await expect(sections).toBeVisible();
  const row = (key: string) => sections.locator(`[data-row-key="${key}"]`);
  await row(keys[1]).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Leave out of report" }).click();
  await expect(tile(keys[1])).toHaveCount(0);
  const expand = sections.getByRole("button", { name: "Expand Not in report" });
  if (await expand.isVisible()) await expand.click();
  await row(keys[1]).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Put back in report" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Delete clip" }).click();
  await expect(row(keys[1])).toHaveCount(0);
  await expect.poll(async () => (await clipRows(page, id)).has(keys[1]), { timeout: 10_000 }).toBe(false);

  // ⌘⌫ on a focused clip row deletes it (⌫ alone leaves it out).
  await row(keys[2]).focus();
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect(row(keys[2])).toHaveCount(0);
  await expect(tile(keys[2])).toHaveCount(0);
  await expect.poll(async () => [...(await clipRows(page, id)).keys()], { timeout: 10_000 }).toEqual([keys[0]]);
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Clip deleted" })).toBeVisible();

  // A report on the playlist itself (kept by the coach): Leave out only, its playlist untouched.
  const [source] = (await selectRows<{ id: string; kind: string }>(page, "playlists", "id, kind", { name: NAME })).filter((r) => r.kind === "playlist");
  await withAppModule(page, "/src/lib/report-drafts-db.ts", `await mod.saveReportDraft(arg.id, arg.draft);`, {
    id: source.id,
    draft: { v: 1, title: null, opponent: "Opponent", intro: "", sections: [], placements: {}, order: [] },
  });
  await page.goto(`/reports/${source.id}`);
  await expect(tile(keys[1])).toBeVisible({ timeout: 30_000 });
  await tile(keys[1]).hover();
  await tile(keys[1]).getByRole("button", { name: "Clip options" }).click();
  await expect(page.getByRole("menuitem", { name: "Leave out of report" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Delete clip" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect((await clipRows(page, source.id)).size, "the kept playlist keeps its clips").toBe(3);
});
