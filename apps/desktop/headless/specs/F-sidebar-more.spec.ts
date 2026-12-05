/**
 * The sidebar's More row (lib/sidebar-hidden.ts, components/shell/sidebar.tsx): a player starts with Reports
 * and Teams under More, a coach sees every page, and Edit sidebar… moves pages between the two. A page under
 * More keeps its number key, right after the rows.
 *
 * The test account is a coach, so the page is told otherwise: the profile read answers with the role this
 * test sets, and `sidebar_hidden` is read and written here only (staging may not have the column yet).
 * Nothing is written. Driven as the Windows build reads the chords (the native menu is mocked here). The
 * headless build has the Highlights page on (playwright.config.ts), so it is a row here, after Games.
 */
import type { Page, Route } from "@playwright/test";
import { expect, shot, test } from "../helpers";

test.use({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36" });

interface Answers {
  declared_role: "coach" | "player" | null;
  sidebar_hidden: string[] | null;
}

async function answerProfile(page: Page, answers: Answers): Promise<void> {
  await page.route("**/rest/v1/profiles*", async (route: Route) => {
    const request = route.request();
    const url = decodeURIComponent(request.url());
    if (request.method() === "PATCH") {
      const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
      if (!("sidebar_hidden" in body)) return route.fallback();
      answers.sidebar_hidden = body.sidebar_hidden as string[];
      return route.fulfill({ status: 204, body: "" });
    }
    if (request.method() !== "GET") return route.fallback();
    if (url.includes("select=sidebar_hidden")) {
      return route.fulfill({ json: { sidebar_hidden: answers.sidebar_hidden } });
    }
    if (!url.includes("declared_role")) return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown> | Record<string, unknown>[];
    const patch = (row: Record<string, unknown>) => ({ ...row, declared_role: answers.declared_role });
    await route.fulfill({ response, json: Array.isArray(body) ? body.map(patch) : patch(body) });
  });
}

/** Lets the menu, dialog and switches finish moving, so a screenshot shows where they settle. */
const settled = (page: Page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        // Loading shimmers loop for ever; an animation that is cancelled (a row re-rendered) has settled too.
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const rows = (page: Page) => nav(page).getByRole("link");
const more = (page: Page) => nav(page).getByRole("button", { name: "More", exact: true });

test("a player sees Highlights first, then Playlists and Games, with Reports and Teams under More", async ({ page, browserName }) => {
  const answers: Answers = { declared_role: "player", sidebar_hidden: null };
  await answerProfile(page, answers);
  await page.goto("/playlists");
  await expect(more(page), "More is there").toBeVisible({ timeout: 30_000 });
  await expect(rows(page)).toHaveText(["Highlights", "Playlists", "Games"]);

  await more(page).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([/^Reports/, /^Teams/, "Edit sidebar…"]);
  await settled(page);
  await shot(page, `${browserName}-F-sidebar-more-menu`);
  await menu.getByRole("menuitem", { name: /^Teams/ }).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(more(page), "More is selected while one of its pages is shown").toHaveAttribute("aria-current", "page");

  // The pages under More keep the keys after the rows: Ctrl+4 is Reports (Ctrl+3 without Highlights); Highlights,
  // a player's first row, is Ctrl+1.
  await page.keyboard.press("Control+4");
  await expect(page).toHaveURL(/\/reports$/);
  await page.keyboard.press("Control+3");
  await expect(page).toHaveURL(/\/matches$/);
  await expect(more(page)).not.toHaveAttribute("aria-current", "page");
});

test("Edit sidebar… puts a page back as a row, and turning every page on removes More", async ({ page, browserName }) => {
  const answers: Answers = { declared_role: "player", sidebar_hidden: null };
  await answerProfile(page, answers);
  await page.goto("/playlists");
  await expect(more(page)).toBeVisible({ timeout: 30_000 });

  await more(page).click();
  await page.getByRole("menuitem", { name: "Edit sidebar…" }).click();
  const dialog = page.getByRole("dialog", { name: "Sidebar" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("switch", { name: "Show Teams in the sidebar" })).not.toBeChecked();
  await dialog.getByRole("switch", { name: "Show Teams in the sidebar" }).click();
  await expect(dialog.getByRole("switch", { name: "Show Teams in the sidebar" })).toBeChecked();
  expect(answers.sidebar_hidden, "the choice is saved").toEqual(["reports"]);
  await settled(page);
  await shot(page, `${browserName}-F-sidebar-more-edit`);
  // The dialog hides the page behind it from the accessibility tree: read the rows once it closes.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(rows(page)).toHaveText(["Highlights", "Playlists", "Games", "Teams"]);

  await more(page).click();
  await page.getByRole("menuitem", { name: "Edit sidebar…" }).click();
  await dialog.getByRole("switch", { name: "Show Reports in the sidebar" }).click();
  expect(answers.sidebar_hidden).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(rows(page)).toHaveText(["Highlights", "Playlists", "Reports", "Games", "Teams"]);
  await expect(more(page), "nothing is hidden, so there is no More").toHaveCount(0);

  // With nothing under More, Edit sidebar… is a right-click on the rows.
  await rows(page).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit sidebar…" }).click();
  await expect(page.getByRole("dialog", { name: "Sidebar" })).toBeVisible();
});

test("a coach sees every page and no More", async ({ page }) => {
  await answerProfile(page, { declared_role: "coach", sidebar_hidden: null });
  await page.goto("/playlists");
  await expect(rows(page)).toHaveText(["Playlists", "Reports", "Games", "Teams", "Highlights"], { timeout: 30_000 });
  await expect(more(page)).toHaveCount(0);
});
