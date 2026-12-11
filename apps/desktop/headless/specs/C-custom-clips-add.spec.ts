/**
 * A coach's own clips in the playlist editor's Add clips sheet (custom clips, step 5; docs/custom-clips.md): listed
 * among the game's plays (scissors, its name, its length), played from its own stretch, and added to the playlist
 * as a clip of its own. It writes one custom clip on the sample game and one playlist, named after this worker, and
 * deletes them again.
 */
import type { Page } from "@playwright/test";
import { createPlaylist, deletePlaylistsNamed, expect, openAddClips, openSampleGame, owned, pickOnlyGame, sheetRow, test, videoTime, withAppModule, shot } from "../helpers";

const PLAYLIST = owned("custom clips add");
const CLIP_NAME = owned("own clip to add");

async function deleteOwnClips(page: Page): Promise<void> {
  await withAppModule(page, "/src/lib/supabase/client.ts", `
    const sb = mod.createClient();
    const { data: u } = await sb.auth.getUser();
    await sb.from("custom_clips").delete().eq("user_id", u.user.id).like("name", arg + "%");
  `, owned(""));
}

test.afterEach(async ({ page }) => {
  if (page.url() === "about:blank") return;
  await deletePlaylistsNamed(page, PLAYLIST).catch(() => []);
  await deleteOwnClips(page).catch(() => {});
});

test("Add clips lists the coach's own clips among the plays, plays them and adds them", async ({ page }) => {
  await openSampleGame(page);
  const matchId = /\/matches\/([^/?#]+)/.exec(page.url())![1];
  const title = (await page.getByRole("heading", { level: 1 }).first().innerText()).trim();
  await deletePlaylistsNamed(page, PLAYLIST);
  await deleteOwnClips(page);
  const clipId = await withAppModule<{ matchId: string; name: string }, string>(page, "/src/lib/supabase/client.ts", `
    const sb = mod.createClient();
    const { data: game } = await sb.from("matches").select("org_id").eq("id", arg.matchId).single();
    const id = crypto.randomUUID();
    const { error } = await sb.from("custom_clips").insert({ id, user_id: (await sb.auth.getUser()).data.user.id, org_id: game.org_id, match_id: arg.matchId, start_s: 120, end_s: 150, name: arg.name, players: [] });
    if (error) throw new Error("headless: clip " + error.message);
    return id;
  `, { matchId, name: CLIP_NAME });
  const playlistId = await createPlaylist(page, PLAYLIST);

  const sheet = await openAddClips(page, playlistId);
  await pickOnlyGame(page, sheet, title);
  const key = `${matchId}:c:${clipId}`;
  const row = await sheetRow(sheet, key);
  await expect(row, "the clip is listed among the plays").toContainText(CLIP_NAME);
  await expect(row).toContainText("30 s");
  await expect(row.getByLabel("Your clip")).toBeVisible();

  // A press plays its own stretch.
  await row.click();
  await expect.poll(() => videoTime(page), { message: "the preview plays the clip's stretch", timeout: 20_000 }).toBeGreaterThanOrEqual(119.5);
  expect(await videoTime(page)).toBeLessThanOrEqual(150.5);
  await shot(page, "add-clips-own-clip");

  // Its + adds it to the playlist as a clip of its own.
  await row.hover();
  await row.getByRole("button", { name: /^Add to/ }).click();
  await expect.poll(
    () =>
      withAppModule<string, number>(page, "/src/lib/supabase/client.ts", `
        const { data } = await mod.createClient().from("playlist_clips").select("id").eq("playlist_id", arg).eq("item_type", "custom");
        return (data ?? []).length;
      `, playlistId),
    { message: "the clip is in the playlist" },
  ).toBe(1);
});
