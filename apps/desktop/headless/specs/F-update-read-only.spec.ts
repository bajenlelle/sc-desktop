/**
 * The update card when the app can't replace itself (lib/update-location, SCOUTABLE-DESKTOP-Q): an app opened
 * from Downloads (a read-only copy macOS makes) or from its disk image is asked to move to Applications instead
 * of offered an install that can only fail, and an install that fails read-only says the same. The updater and
 * the app's location are the harness's (install-mocks.ts); nothing is installed. Reads only.
 */
import type { Page } from "@playwright/test";
import { expect, shot, test } from "../helpers";

const UPDATE = { rid: 1, available: true, currentVersion: "2.1.0", version: "9.9.0", date: null, body: "Scoutable 9.9\n- A test release", rawJson: {} };

async function offer(page: Page, setup: { resourceDir?: string; installError?: string }) {
  await page.addInitScript(
    ({ update, resourceDir, installError }) => {
      window.__headlessUpdate = update;
      if (resourceDir) window.__headlessResourceDir = resourceDir;
      if (installError) window.__headlessInstallError = installError;
    },
    { update: UPDATE, ...setup },
  );
  await page.goto("/playlists");
}

const card = (page: Page) => page.locator("aside").locator("div", { hasText: /^Update/ }).filter({ hasText: "9.9.0" }).last();
const MOVE = "Move Scoutable to your Applications folder and open it from there to install updates.";

test("an app opened from Downloads is asked to move to Applications, with no install button", async ({ page, browserName }) => {
  await offer(page, { resourceDir: "/private/var/folders/x1/T/AppTranslocation/1F2E/d/Scoutable.app/Contents/Resources" });
  await expect(page.getByText("Update available")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(MOVE)).toBeVisible();
  await expect(page.getByRole("button", { name: "Install and restart" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await shot(page, `${browserName}-F-update-read-only`);
});

test("an install that fails read-only says to move the app, not the system's error", async ({ page }) => {
  await offer(page, { installError: "Read-only file system (os error 30)" });
  await page.getByRole("button", { name: "Install and restart" }).click({ timeout: 30_000 });
  await expect(page.getByText(MOVE)).toBeVisible();
  await expect(page.getByText("Update failed")).toHaveCount(0);
  await expect(page.getByText(/os error 30/)).toHaveCount(0);
});

test("an app in Applications is offered the install as before", async ({ page }) => {
  await offer(page, {});
  await expect(page.getByRole("button", { name: "Install and restart" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(MOVE)).toHaveCount(0);
  await expect(card(page)).toBeVisible();
});
