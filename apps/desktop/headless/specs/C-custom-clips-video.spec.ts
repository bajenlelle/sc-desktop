/**
 * A coach's own clip in Make a video… (custom clips, step 8; docs/custom-clips.md): a playlist with a play and a
 * clip of the coach's own makes a highlight with both, the own clip as its own stretch of the game and its source
 * naming the clip. Writes one custom clip and one playlist on the account's own game (not the sample, whose clips
 * stay out of a video), both named after this worker, and deletes them again. The highlight project lives in a
 * store in this spec, as in P-highlight-from-playlist.
 */
import type { Page } from "@playwright/test";
import { deletePlaylistsNamed, expect, inScratchPage, openPlaylists, owned, test, withAppModule } from "../helpers";

const PLAYLIST = owned("custom clip video");
const CLIP_NAME = owned("own clip in a video");
test.setTimeout(120_000);

async function deleteOwnClips(page: Page): Promise<void> {
  await withAppModule(page, "/src/lib/supabase/client.ts", `
    const sb = mod.createClient();
    const { data: u } = await sb.auth.getUser();
    await sb.from("custom_clips").delete().eq("user_id", u.user.id).like("name", arg + "%");
  `, owned(""));
}

test.beforeEach(async ({ page }) => {
  await inScratchPage(page, async (scratch) => {
    await deletePlaylistsNamed(scratch, PLAYLIST);
    await deleteOwnClips(scratch);
  });
});
test.afterEach(async ({ page }) => {
  if (page.url() === "about:blank") return;
  await deletePlaylistsNamed(page, PLAYLIST).catch(() => []);
  await deleteOwnClips(page).catch(() => {});
});

type Doc = { items: Array<{ kind: string; in?: number; out?: number; trimmed?: boolean; source?: { playKey: string | null; customClipId?: string } }> };

test("Make a video… takes a coach's own clip along, as its own stretch of the game", async ({ page }) => {
  await page.route("**/rest/v1/rpc/get_my_player_access", async (route) => {
    const res = await route.fetch();
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    await route.fulfill({ response: res, json: { ...body, has_paid: true } });
  });
  await page.route((url) => /\.(mp4|mov|mkv|m4v)$/i.test(url.pathname) && !url.pathname.includes("/headless/fixtures/"), (route) =>
    route.fulfill({ status: 206, headers: { "Content-Range": "bytes 0-0/1000000", "Content-Type": "video/mp4" }, body: "0" }));
  const rows = new Map<string, { content: Doc } & Record<string, unknown>>();
  await page.route("**/rest/v1/highlight_projects*", async (route) => {
    const req = route.request();
    const one = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    const id = new URL(req.url()).searchParams.get("id")?.replace(/^eq\./, "");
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

  await openPlaylists(page);
  // A play and a 30 s clip of the coach's own, on the account's own game.
  const setup = await withAppModule<{ name: string; playlistName: string }, { clipId: string; matchId: string; playKey: string }>(
    page,
    "/src/lib/supabase/client.ts",
    `
    const sb = mod.createClient();
    const uid = (await sb.auth.getUser()).data.user.id;
    const { data: games } = await sb.from("matches").select("id, org_id, home_team, away_team").eq("user_id", uid);
    const game = games.find((g) => g.home_team?.name === "Högsbo Basket" && g.away_team?.name === "Borås Basket");
    if (!game) throw new Error("headless: no Högsbo game");
    const { data: plays } = await sb.from("play_by_play_events").select("event_id").eq("match_id", game.id).order("event_id").limit(40);
    const clipId = crypto.randomUUID();
    const { error } = await sb.from("custom_clips").insert({ id: clipId, user_id: uid, org_id: game.org_id, match_id: game.id, start_s: 600, end_s: 630, name: arg.name, players: [] });
    if (error) throw new Error("headless: clip " + error.message);
    const { data: pl, error: plError } = await sb.from("playlists").insert({ user_id: uid, name: arg.playlistName, org_id: game.org_id }).select("id").single();
    if (plError) throw new Error("headless: playlist " + plError.message);
    const { error: rowError } = await sb.from("playlist_clips").insert([
      { playlist_id: pl.id, item_type: "clip", item_id: String(plays[20].event_id), match_id: game.id, event_id: plays[20].event_id, position: 0 },
      { playlist_id: pl.id, item_type: "custom", item_id: clipId, custom_clip_id: clipId, match_id: game.id, event_id: null, position: 1 },
    ]);
    if (rowError) throw new Error("headless: rows " + rowError.message);
    return { clipId, matchId: game.id, playKey: game.id + ":" + plays[20].event_id };
  `,
    { name: CLIP_NAME, playlistName: PLAYLIST },
  );

  await page.reload();
  await openPlaylists(page);
  await page.locator("[data-playlist-id]").filter({ hasText: PLAYLIST }).click();
  await expect(page.locator("[role=row][data-row-key]")).toHaveCount(2, { timeout: 30_000 });

  await page.getByRole("button", { name: /^Export/ }).click();
  await page.getByRole("menuitem", { name: "Make a video…" }).click();
  const dialog = page.getByRole("dialog", { name: "Make a video" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /Widescreen 16:9/ }).click();

  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect(page.locator('[data-view="review"]')).toBeVisible({ timeout: 30_000 });
  const doc = [...rows.values()][0]?.content;
  expect(doc?.items.map((i) => i.source?.playKey ?? i.source?.customClipId)).toEqual([setup.playKey, setup.clipId]);
  const own = doc!.items[1]!;
  expect(own.source).toMatchObject({ playKey: null, customClipId: setup.clipId });
  expect(own.out! - own.in!, "the clip's own 30 s").toBeCloseTo(30, 0);
  expect(own.in!, "where it is in the game").toBeCloseTo(600, 0);
  await expect(page.locator("[data-review-row]")).toHaveCount(2);
});
