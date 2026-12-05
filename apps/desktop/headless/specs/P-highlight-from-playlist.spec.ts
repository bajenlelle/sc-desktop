/**
 * Make a video… (2026-12-05): a playlist's clips copied into a new highlight video, opened in the editor's Review,
 * the playlist left as it is. Creates "headless-<port>-<slot> video" (a playlist on staging, deleted after); the
 * highlight project lives in a store in this spec (nothing written to highlight_projects). The account is answered
 * as having paid (get_my_player_access), since Make a video is locked as export is, and the games' videos are
 * answered as present (their Range probes), as in P-highlights.
 */
import type { Page } from "@playwright/test";
import { deletePlaylistsNamed, expect, inScratchPage, newPlaylistWithClips, owned, pickOnlyGame, readSheetRows, shot, test } from "../helpers";

const NAME = owned("video");
test.setTimeout(120_000);

test.beforeEach(async ({ page }) => {
  await inScratchPage(page, (scratch) => deletePlaylistsNamed(scratch, NAME));
});
test.afterEach(async ({ page }) => {
  await deletePlaylistsNamed(page, NAME);
});

type Doc = { preset: string; subject: { kind: string }; format: string; origin?: { id: string; name: string }; items: Array<{ kind: string; trimmed?: boolean; source?: { playKey: string } }> };

/** highlight_projects as a store in this spec: insert and read back. */
async function projectStore(page: Page) {
  const rows = new Map<string, { id: string; title: string; revision: number; content: Doc; updated_at: string } & Record<string, unknown>>();
  await page.route("**/rest/v1/highlight_projects*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const one = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    const id = url.searchParams.get("id")?.replace(/^eq\./, "");
    const reply = (status: number, body: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (req.method() === "GET") {
      const list = [...rows.values()].filter((r) => !id || r.id === id);
      return reply(200, one ? (list[0] ?? null) : list);
    }
    if (req.method() === "POST") {
      const body = req.postDataJSON() as Record<string, unknown>;
      const row = { revision: 1, created_at: new Date().toISOString(), ...body, id: (body.id as string) ?? crypto.randomUUID(), updated_at: new Date().toISOString() } as never;
      rows.set((row as { id: string }).id, row);
      return reply(201, one ? row : [row]);
    }
    if (req.method() === "PATCH") {
      const row = rows.get(id ?? "");
      if (!row) return reply(200, []);
      Object.assign(row, req.postDataJSON(), { updated_at: new Date().toISOString() });
      return reply(200, one ? row : [row]);
    }
    return route.continue();
  });
  return rows;
}

test("Make a video… copies the playlist's clips into a highlight that opens in Review, and links back", async ({ page, browserName }) => {
  await page.route("**/rest/v1/rpc/get_my_player_access", async (route) => {
    const res = await route.fetch();
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    await route.fulfill({ response: res, json: { ...body, has_paid: true } });
  });
  await page.route((url) => /\.(mp4|mov|mkv|m4v)$/i.test(url.pathname) && !url.pathname.includes("/headless/fixtures/"), (route) =>
    route.fulfill({ status: 206, headers: { "Content-Range": "bytes 0-0/1000000", "Content-Type": "video/mp4" }, body: "0" }));
  const store = await projectStore(page);

  // A playlist of three plays from the account's own game (not the sample game).
  const keys = await newPlaylistWithClips(page, NAME, {
    pick: async () => {
      const sheet = page.getByRole("dialog");
      await pickOnlyGame(page, sheet, "Högsbo Basket vs Borås Basket");
      return [...(await readSheetRows(sheet)).keys()].slice(0, 3);
    },
  });

  // Export ▾ › Make a video…, then the shape.
  await page.getByRole("button", { name: /^Export/ }).click();
  await page.getByRole("menuitem", { name: "Make a video…" }).click();
  const dialog = page.getByRole("dialog", { name: "Make a video" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("The playlist stays as it is.", { exact: false })).toBeVisible();
  await shot(page, `${browserName}-highlight-from-playlist-shape`);
  await dialog.getByRole("button", { name: /Widescreen 16:9/ }).click();

  // The video opens in Review with the playlist's clips, in its order, and says where it came from.
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect(page.locator('[data-view="review"]')).toBeVisible({ timeout: 30_000 });
  const doc = () => [...store.values()][0]?.content;
  expect(doc()).toMatchObject({ preset: "custom", subject: { kind: "clips" }, format: "16:9", origin: { name: NAME } });
  expect(doc()!.items.map((i) => i.source?.playKey)).toEqual(keys);
  expect(doc()!.items.every((i) => i.trimmed)).toBe(true);
  await expect(page.locator("[data-review-row]")).toHaveCount(3);
  await expect(page.getByRole("region", { name: "More of your plays" }), "no suggestions for a playlist's video").toHaveCount(0);
  const back = page.getByRole("link", { name: "From the playlist" });
  await expect(back).toBeVisible();
  await page.waitForTimeout(600);
  await shot(page, `${browserName}-highlight-from-playlist-review`);

  // The timeline lists every play of the game, of either team.
  await page.getByRole("radio", { name: "Timeline" }).click();
  await expect(page.locator("[data-clip-id]")).toHaveCount(3, { timeout: 15_000 });
  await expect(page.getByRole("region", { name: "Plays" }).getByRole("button", { name: /^Add / }).first()).toBeVisible();

  // Back to the playlist, which is as it was.
  await back.click();
  await expect(page).toHaveURL(/\/playlists/);
  await expect(page.locator("[role=row][data-row-key]")).toHaveCount(3, { timeout: 15_000 });
});
