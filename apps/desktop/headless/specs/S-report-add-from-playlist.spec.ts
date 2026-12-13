/**
 * Clips from a playlist into a scouting report (docs/scouting-reports.md,
 * "Adding clips"): the report's Add clips switches from Games to Playlists, the
 * playlist the coach just put clips into opens by itself, its clips are listed
 * in its order, and they go into the report as the playlist has them (note and
 * trim). Back lists the playlists, which search finds by name; Games brings the
 * game picker back.
 * Creates "headless-<port>-<slot> Report from list" and "… Source list" and deletes them.
 */
import type { Locator, Page } from "@playwright/test";
import { createPlaylist, deleteOwnedPlaylists, expect, owned, readSheetRows, selectRows, selectionPill, sheetRow, shot, test, waitForPlays, withAppModule } from "../helpers";

const REPORT = owned("Report from list");
const SOURCE = owned("Source list");
test.use({ viewport: { width: 1060, height: 900 } });

test.afterEach(async ({ page }) => {
  await deleteOwnedPlaylists(page, [REPORT, SOURCE]);
});

async function openReport(page: Page): Promise<string> {
  const id = await createPlaylist(page, REPORT);
  const draft = {
    v: 1,
    title: null,
    opponent: "Opponent",
    intro: "",
    sections: [],
    placements: {},
    order: [],
    blocks: [
      { id: "keys", kind: "keys", hidden: false, text: "Box out" },
      { id: "players", kind: "players", hidden: false },
      { id: "team", kind: "actions", hidden: false, text: "" },
    ],
  };
  await withAppModule(page, "/src/lib/report-drafts-db.ts", `await mod.saveReportDraft(arg.id, arg.draft);`, { id, draft });
  await page.goto(`/reports/${id}`);
  await expect(page.getByRole("region", { name: "Keys" })).toBeVisible({ timeout: 30_000 });
  return id;
}

const reportSheet = (page: Page) => page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: /^Add clips to / }) });

async function openKeysSheet(page: Page): Promise<Locator> {
  await page.getByRole("region", { name: "Keys" }).getByRole("button", { name: "Add clips" }).click();
  const sheet = reportSheet(page);
  await expect(sheet).toBeVisible();
  return sheet;
}

test("a report takes clips from a playlist, as the playlist has them", { tag: "@alone:report-clips" }, async ({ page }) => {
  const id = await openReport(page);

  // Two plays from the games, for the source playlist.
  let sheet = await openKeysSheet(page);
  await waitForPlays(sheet);
  const [a, b] = [...(await readSheetRows(sheet)).keys()];
  expect(b, "the sheet lists at least two plays").toBeTruthy();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  // A playlist the coach just made, b before a, a with a note and a trim.
  const src = await createPlaylist(page, SOURCE);
  const [am, ae] = a.split(":");
  const [bm, be] = b.split(":");
  await withAppModule(
    page,
    "/src/lib/playlists-db.ts",
    `await mod.addClips(arg.src, arg.clips, 0);`,
    {
      src,
      clips: [
        { type: "clip", matchId: bm, eventId: Number(be) },
        { type: "clip", matchId: am, eventId: Number(ae), note: "Watch the screen", preRollOffset: -2 },
      ],
    },
  );

  // Playlists: the playlist just put into opens by itself, its clips in its order.
  sheet = await openKeysSheet(page);
  await sheet.getByRole("radio", { name: "Playlists" }).click();
  const back = sheet.getByRole("button", { name: "Back to playlists" });
  await expect(back).toBeVisible({ timeout: 30_000 });
  await expect(back).toHaveText(new RegExp(SOURCE));
  await waitForPlays(sheet);
  await expect.poll(async () => [...(await readSheetRows(sheet)).keys()], { timeout: 15_000 }).toEqual([b, a]);
  await shot(page, "report-add-from-playlist");

  // Both in: the note and the trim come along.
  for (const key of [a, b]) {
    const row = await sheetRow(sheet, key);
    await row.locator("span.nums").first().click({ modifiers: ["Meta"] });
  }
  await selectionPill(sheet).getByRole("button", { name: /^Add 2 plays to / }).click();
  await expect(page.getByText("2 clips added to Keys")).toBeVisible();
  await expect
    .poll(
      async () => {
        const rows = await selectRows<{ match_id: string; event_id: number; note: string | null; pre_roll_offset: number }>(
          page,
          "playlist_clips",
          "match_id, event_id, note, pre_roll_offset",
          { playlist_id: id },
        );
        return rows.map((r) => `${r.match_id}:${r.event_id}|${r.note ?? ""}|${Number(r.pre_roll_offset)}`).sort();
      },
      { timeout: 15_000 },
    )
    .toEqual([`${a}|Watch the screen|-2`, `${b}||0`].sort());

  // Back lists the playlists (this report isn't one of them); Games brings the game picker back.
  await back.click();
  const list = sheet.getByRole("list", { name: "Playlists" });
  await expect(list.getByRole("button", { name: new RegExp(SOURCE) })).toContainText("2 clips");
  await expect(list.getByRole("button", { name: new RegExp(REPORT) })).toHaveCount(0);
  // Search by name: a word of it keeps it, one no playlist has says so; Return opens the first match.
  const search = sheet.getByRole("searchbox", { name: "Search playlists" });
  await search.fill("source LIST");
  await expect(list.getByRole("button")).toHaveCount(1);
  await search.fill("no-such-playlist-anywhere");
  await expect(sheet.getByText(/No playlists match/)).toBeVisible();
  await search.fill(SOURCE.split(" ").pop()!);
  await search.press("Enter");
  await expect(back).toBeVisible();
  await back.click();
  await sheet.getByRole("radio", { name: "Games" }).click();
  await expect(sheet.getByRole("button", { name: "Game", exact: false }).first()).toBeVisible();
  await expect(list).toBeHidden();
});
