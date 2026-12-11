/**
 * The silent update check tries again after a look that didn't reach the update server (UpdateChecker,
 * updateCheckDue): a computer that just woke often has no network yet, and before this the next look came four
 * hours later. The updater is the harness's (install-mocks.ts): its check fails while __headlessUpdateCheckError
 * is set. The page's clock is Playwright's, so minutes pass at once. Reads only.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../helpers";

const UPDATE = { rid: 1, available: true, currentVersion: "2.1.0", version: "9.9.0", date: null, body: "Scoutable 9.9\n- A test release", rawJson: {} };

/** Opens the app offline: the startup check fails, and the release is there once the network is back. */
async function openOffline(page: Page) {
  await page.clock.install();
  await page.addInitScript((update) => {
    window.__headlessUpdate = update;
    window.__headlessUpdateCheckError = "error sending request for url (https://scoutable.se/api/updates/latest)";
  }, UPDATE);
  await page.goto("/playlists");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Update available")).toHaveCount(0);
}

const networkBack = (page: Page) => page.evaluate(() => (window.__headlessUpdateCheckError = undefined));

test("a failed check tries again two minutes later and offers the release", async ({ page }) => {
  await openOffline(page);
  await networkBack(page);
  await page.clock.runFor(60_000);
  await expect(page.getByText("Update available")).toHaveCount(0);
  await page.clock.runFor(70_000);
  await expect(page.getByText("Update available")).toBeVisible();
  await expect(page.getByRole("button", { name: "Install and restart" })).toBeVisible();
});

test("the network coming back tries again at once", async ({ page }) => {
  await openOffline(page);
  await networkBack(page);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Update available")).toBeVisible();
});

test("a check that keeps failing waits longer between tries", async ({ page }) => {
  await openOffline(page);
  // Second failure at ~2 min; the third try waits 10 more minutes.
  await page.clock.runFor(130_000);
  await networkBack(page);
  await page.clock.runFor(5 * 60_000);
  await expect(page.getByText("Update available")).toHaveCount(0);
  await page.clock.runFor(6 * 60_000);
  await expect(page.getByText("Update available")).toBeVisible();
});
