/**
 * Clips from a playlist into a scouting report (docs/scouting-reports.md,
 * "Adding clips"): the report's Add clips switches from Games to Playlists, the
 * playlist the coach just put clips into is first and marked, its clips are listed
 * in its order, and they go into the report as the playlist has them (note and
 * trim). Back lists the playlists, which search finds by name; Games brings the
 * game picker back.
 * Creates "headless-<port>-<slot> Report from list" and "… Source list" and deletes them.
 */
import type { Locator, Page } from "@playwright/test";
import { createPlaylist, deleteOwnedPlaylists, expect, filterButton, owned, readSheetRows, selectRows, selectionPill, sheetRow, shot, test, waitForPlays, withAppModule } from "../helpers";

const REPORT = owned("Report from list");
const SOURCE = owned("Source list");
const OTHER = owned("Other list");
test.use({ viewport: { width: 1060, height: 900 } });

test.afterEach(async ({ page }) => {
  await deleteOwnedPlaylists(page, [REPORT, SOURCE, OTHER]);
});

interface Section {
  id: string;
  player: { id: string; name: string; number: string | null; teamId: string | null; teamName: string };
  note: string;
  stats: null;
}

async function openReport(page: Page, sections: Section[] = []): Promise<string> {
  const id = await createPlaylist(page, REPORT);
  const draft = {
    v: 1,
    title: null,
    opponent: "Opponent",
    intro: "",
    sections,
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

  // Playlists: the list, the playlist just put into first and marked Just added (never opened for the coach);
  // a press opens it, its clips in its order.
  sheet = await openKeysSheet(page);
  await sheet.getByRole("radio", { name: "Playlists" }).click();
  const back = sheet.getByRole("button", { name: "Back to playlists" });
  const source = sheet.getByRole("list", { name: "Playlists" }).getByRole("button", { name: new RegExp(SOURCE) });
  await expect(source).toContainText("Just added", { timeout: 30_000 });
  await expect(back).toHaveCount(0);
  await source.click();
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

test("from a player's section, Playlists puts the playlists with that player's clips first and shows only theirs", { tag: "@alone:report-clips" }, async ({ page }) => {
  // A player with a play in the first game, and a play by someone else in it.
  await openReport(page);
  let sheet = await openKeysSheet(page);
  await waitForPlays(sheet);
  const shown = [...(await readSheetRows(sheet)).keys()];
  await page.keyboard.press("Escape");
  const matchId = shown[0].split(":")[0];
  const found = await withAppModule<{ matchId: string; keys: string[] }, { mine: number; other: number; id: string; name: string; teamName: string } | null>(
    page,
    "/src/lib/matches-db.ts",
    `
      const { byMatch } = await mod.listEventsForMatchesChecked([arg.matchId]);
      const listed = new Set(arg.keys);
      const plays = (byMatch[arg.matchId] ?? []).filter((x) => listed.has(arg.matchId + ":" + x.eventId));
      const mine = plays.find((x) => x.player && x.player.playerId > 0);
      if (!mine) return null;
      const other = plays.find((x) => x.player && x.player.playerId > 0 && x.player.playerId !== mine.player.playerId);
      if (!other) return null;
      const p = mine.player;
      return { mine: mine.eventId, other: other.eventId, id: String(p.playerId), name: (p.firstName + " " + p.familyName).trim(), teamName: mine.eventTeam?.teamName ?? "" };
    `,
    { matchId, keys: shown },
  );
  expect(found, "the first game has plays by two players").not.toBeNull();
  const mineKey = `${matchId}:${found!.mine}`;
  const otherKey = `${matchId}:${found!.other}`;
  await deleteOwnedPlaylists(page, [REPORT]);

  // Two playlists: one with the player's play and another's, made first; one with only the other's, made last.
  const withPlayer = await createPlaylist(page, SOURCE);
  await withAppModule(page, "/src/lib/playlists-db.ts", `await mod.addClips(arg.id, arg.clips, 0);`, {
    id: withPlayer,
    clips: [
      { type: "clip", matchId, eventId: found!.other },
      { type: "clip", matchId, eventId: found!.mine },
    ],
  });
  const withoutPlayer = await createPlaylist(page, OTHER);
  await withAppModule(page, "/src/lib/playlists-db.ts", `await mod.addClips(arg.id, arg.clips, 0);`, {
    id: withoutPlayer,
    clips: [{ type: "clip", matchId, eventId: found!.other }],
  });

  // The player's section: the list, the playlist with their clips under "With …" and marked Just added (not the
  // newer one without them, under "Other playlists"); nothing opens by itself.
  await openReport(page, [{ id: "p1", player: { id: found!.id, name: found!.name, number: null, teamId: null, teamName: found!.teamName }, note: "", stats: null }]);
  await page.getByRole("region", { name: found!.name }).getByRole("button", { name: "Add clips" }).click();
  sheet = reportSheet(page);
  await expect(sheet).toBeVisible();
  await sheet.getByRole("radio", { name: "Playlists" }).click();
  const back = sheet.getByRole("button", { name: "Back to playlists" });
  const withGroup = sheet.getByRole("list", { name: /^With / });
  const withPlayerRow = withGroup.getByRole("button", { name: new RegExp(SOURCE) });
  await expect(withPlayerRow).toContainText("1 of 2 clips", { timeout: 30_000 });
  await expect(withPlayerRow).toContainText("Just added");
  const otherRow = sheet.getByRole("list", { name: "Other playlists" }).getByRole("button", { name: new RegExp(OTHER) });
  await expect(otherRow).toBeVisible();
  await expect(otherRow).not.toContainText("Just added");
  await expect(back).toHaveCount(0);
  await shot(page, "report-add-from-playlist-player");

  // Opened, it lists only their clip, the Player filter on.
  await withPlayerRow.click();
  await expect(back).toHaveText(new RegExp(SOURCE));
  await waitForPlays(sheet);
  await expect.poll(async () => [...(await readSheetRows(sheet)).keys()], { timeout: 15_000 }).toEqual([mineKey]);
  expect(otherKey).not.toBe(mineKey);
  await back.click();

  // The playlist without them says so, and Show all lists its clip.
  await sheet.getByRole("list", { name: "Other playlists" }).getByRole("button", { name: new RegExp(OTHER) }).click();
  await expect(sheet.getByText(new RegExp(`^The clip in “${OTHER}” doesn’t have `))).toBeVisible();
  await sheet.getByRole("button", { name: "Show the clip" }).click();
  await expect.poll(async () => [...(await readSheetRows(sheet)).keys()], { timeout: 15_000 }).toEqual([otherKey]);

  // Games keeps its own filters: the player's, as it opened.
  await sheet.getByRole("radio", { name: "Games" }).click();
  await expect(filterButton(sheet)).toHaveAccessibleName(/^Filters, \d+ on$/);
});
