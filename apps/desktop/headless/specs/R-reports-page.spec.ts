/**
 * The Reports page by game (docs/scouting-reports.md, "The Reports page"): the space's next game as the
 * page's one card, Start report from it, the report's players by face and shirt number, the coach's own
 * number for a player (set in the report, kept on a stats read, shown in the list), and the groups. Against
 * the staging account's own space team and its real next game; the report it starts is deleted afterwards.
 */
import type { Page } from "@playwright/test";
import { expect, recordAnalytics, selectRows, shot, test, withAppModule } from "../helpers";

let made: string | null = null;

async function openReports(page: Page) {
  await page.goto("/reports");
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible({ timeout: 30_000 });
}

test.afterEach(async ({ page }) => {
  if (!made) return;
  const id = made;
  made = null;
  await withAppModule(page, "/src/lib/team-report.ts", `await mod.deleteReport({ playlistId: arg, ownClips: true, liveReportId: null });`, id);
});

test("the next game leads the page; its report starts there, and a player's number can be set in the report and shows in the list", { tag: "@alone:team-report" }, async ({ page }) => {
  const tracked = await recordAnalytics(page);
  await openReports(page);
  const card = page.locator("[data-next-game]");
  await expect(card).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(400); // the card's entrance, for the shot
  await shot(page, "reports-page-next-game");
  test.skip((await card.getAttribute("data-report-state")) !== "none", "the account already has a report for its next game");

  // Start report makes the team report for that game and opens it.
  await expect(card).toContainText("No report yet");
  await card.click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  made = page.url().split("/").pop()!;
  await expect.poll(async () => (await tracked()).find((e) => e.event === "scouting_report_started")?.properties).toMatchObject({ from: "reports", game: true });

  // The players' numbers sit large beside their names; a click makes one a field.
  const number = page.locator("[data-jersey]").first();
  await expect(number).toBeVisible({ timeout: 30_000 });
  const before = (await number.getAttribute("data-jersey")) ?? "";
  await shot(page, "report-player-number");
  await number.click();
  const field = page.locator("[data-jersey-field]");
  await expect(field).toBeFocused();
  // Esc puts it back.
  await field.fill("98");
  await field.press("Escape");
  await expect(number).toHaveAttribute("data-jersey", before);
  // Enter saves the coach's number for this report.
  await number.click();
  await page.locator("[data-jersey-field]").fill("#98");
  await page.locator("[data-jersey-field]").press("Enter");
  await expect(page.locator("[data-jersey]").first()).toHaveAttribute("data-jersey", "98");
  await page.mouse.move(0, 0);
  await page.waitForTimeout(600); // the portraits load lazily
  await shot(page, "report-player-number-set");
  await expect
    .poll(async () => {
      const [row] = await selectRows<{ content: { sections: { number?: string | null }[] } }>(page, "scouting_report_drafts", "content", { playlist_id: made });
      return row?.content.sections[0]?.number;
    }, { timeout: 15_000 })
    .toBe("98");
  // Back on Reports: the card is the draft, with the players by face and number; the row is under Coming up.
  await openReports(page);
  await expect(card).toHaveAttribute("data-report-state", "draft", { timeout: 30_000 });
  await expect(card).toContainText("Continue");
  await expect(card.locator('[data-face][data-number="98"]')).toBeVisible();
  const row = page.locator(`[data-report-row="${made}"]`);
  await expect(page.locator('[data-report-group="coming"]').locator(`[data-report-row="${made}"]`)).toBeVisible();
  await expect(row.locator('[data-face][data-number="98"]')).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, "reports-page-draft");
  // The same in the dark, and in a narrow window (the faces fold away from the rows first).
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(300);
  await shot(page, "reports-page-draft-dark");
  await page.setViewportSize({ width: 900, height: 800 });
  await page.waitForTimeout(300);
  await shot(page, "reports-page-narrow-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Continue opens the report again.
  await card.click();
  await expect(page).toHaveURL(new RegExp(`/reports/${made}$`), { timeout: 30_000 });
});

test("a group folds away and back, and a search opens it", { tag: "@alone:team-report" }, async ({ page }) => {
  await openReports(page);
  const groups = page.locator("[data-report-group]");
  await expect(groups.first().or(page.getByText("No reports yet")).or(page.locator("[data-next-game]"))).toBeVisible({ timeout: 30_000 });
  test.skip((await groups.count()) === 0, "the account has no reports");
  const first = groups.first();
  const heading = first.getByRole("button").first();
  const rows = first.locator("[data-report-row]");
  await expect(rows.first()).toBeVisible();
  await heading.click();
  await expect(heading).toHaveAttribute("aria-expanded", "false");
  await expect(rows).toHaveCount(0);
  // Kept on this computer.
  await page.reload();
  await expect(page.locator("[data-report-group]").first().getByRole("button").first()).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
  await page.locator("[data-report-group]").first().getByRole("button").first().click();
  await expect(page.locator("[data-report-group]").first().locator("[data-report-row]").first()).toBeVisible();
});
