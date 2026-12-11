/**
 * A coach's own clip in the playlist editor (custom clips, step 4; docs/custom-clips.md): its row shows among the
 * plays (scissors, its name, its length), plays its own stretch of the video, trims with no play to keep inside it,
 * and survives an edit of the rows around it. It writes one custom clip on the sample game and one playlist, both
 * named after this worker, and deletes them again.
 */
import type { Page } from "@playwright/test";
import { createPlaylist, deletePlaylistsNamed, expect, openPlaylists, openSampleGame, owned, shot, test, videoTime, withAppModule } from "../helpers";

const PLAYLIST = owned("custom clips editor");
const CLIP_NAME = owned("own clip in a playlist");
const rows = (page: Page) => page.locator("[role=row][data-row-key]");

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

test("a coach's own clip in a playlist shows, plays its own stretch, trims, and stays through an edit", async ({ page }) => {
  await openSampleGame(page);
  const matchId = /\/matches\/([^/?#]+)/.exec(page.url())![1];
  await deletePlaylistsNamed(page, PLAYLIST);
  await deleteOwnClips(page);

  // Setup through the app's own modules: two plays of the sample game, and a clip of 40 s between them.
  const setup = await withAppModule<{ matchId: string; name: string; playlistName: string }, { clipId: string; playlistId: string; start: number; end: number }>(
    page,
    "/src/lib/supabase/client.ts",
    `
    const sb = mod.createClient();
    const { data: game } = await sb.from("matches").select("org_id").eq("id", arg.matchId).single();
    const { data: plays } = await sb.from("play_by_play_events").select("event_id").eq("match_id", arg.matchId).order("event_id").limit(40);
    const clipId = crypto.randomUUID();
    const start = 120, end = 160;
    const { error } = await sb.from("custom_clips").insert({ id: clipId, user_id: (await sb.auth.getUser()).data.user.id, org_id: game.org_id, match_id: arg.matchId, start_s: start, end_s: end, name: arg.name, players: [] });
    if (error) throw new Error("headless: clip " + error.message);
    const { data: pl, error: plError } = await sb.from("playlists").insert({ user_id: (await sb.auth.getUser()).data.user.id, name: arg.playlistName, org_id: game.org_id }).select("id").single();
    if (plError) throw new Error("headless: playlist " + plError.message);
    const rows = [
      { playlist_id: pl.id, item_type: "clip", item_id: String(plays[10].event_id), match_id: arg.matchId, event_id: plays[10].event_id, position: 0 },
      { playlist_id: pl.id, item_type: "custom", item_id: clipId, custom_clip_id: clipId, match_id: arg.matchId, event_id: null, position: 1 },
      { playlist_id: pl.id, item_type: "clip", item_id: String(plays[30].event_id), match_id: arg.matchId, event_id: plays[30].event_id, position: 2 },
    ];
    const { error: rowError } = await sb.from("playlist_clips").insert(rows);
    if (rowError) throw new Error("headless: rows " + rowError.message);
    return { clipId, playlistId: pl.id, start, end };
  `,
    { matchId, name: CLIP_NAME, playlistName: PLAYLIST },
  );
  void createPlaylist; // the playlist is made above, in one go with its rows

  await openPlaylists(page);
  await page.locator("[data-playlist-id]").filter({ hasText: PLAYLIST }).click();
  const key = `${matchId}:c:${setup.clipId}`;
  const own = page.locator(`[role=row][data-row-key=${JSON.stringify(key)}]`);
  await expect(rows(page), "both plays and the clip are listed").toHaveCount(3, { timeout: 30_000 });
  await expect(rows(page).nth(1), "in its place among the plays").toHaveAttribute("data-row-key", key);
  await expect(own).toContainText(CLIP_NAME);
  await expect(own).toContainText("40 s");
  await expect(own.getByLabel("Your clip")).toBeVisible();

  // A click plays its own stretch.
  await own.click();
  await expect.poll(() => videoTime(page), { message: "the video plays the clip's own stretch", timeout: 20_000 }).toBeGreaterThanOrEqual(setup.start - 0.5);
  expect(await videoTime(page)).toBeLessThanOrEqual(setup.end + 0.5);
  await shot(page, "editor-own-clip");

  // Trim (T): handles with no play to keep inside, and Cancel leaves it as it was.
  await page.keyboard.press("t");
  await expect(page.getByRole("button", { name: "Cancel" }).first(), "the trimmer opens on the clip").toBeVisible();
  await expect(page.getByText(/ before, .* after/), "no play to measure from").toHaveCount(0);
  await page.getByRole("button", { name: "Cancel" }).first().click();

  // Removing the first play rewrites the rows: the clip stays.
  await rows(page).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Remove/ }).click();
  await expect(rows(page)).toHaveCount(2);
  await expect.poll(
    () =>
      withAppModule<string, number>(page, "/src/lib/supabase/client.ts", `
        const { data } = await mod.createClient().from("playlist_clips").select("id").eq("playlist_id", arg).eq("item_type", "custom");
        return (data ?? []).length;
      `, setup.playlistId),
    { message: "the clip's row is still in the playlist" },
  ).toBe(1);
});
