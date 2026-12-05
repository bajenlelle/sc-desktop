/**
 * Highlights (pages/highlights.tsx, pages/highlight-project.tsx) against the test account's real games on staging,
 * with nothing written and no model called unless a test asks for the framing:
 *   - "Who are you?" lists the players of the account's games; picking one is intercepted (no my_players write);
 *   - the games' videos read as present (their Range probes answered 206), so their plays can be suggested;
 *   - highlight projects live in a store in this spec (the highlight_projects requests answered here), so a
 *     project is made, saved, read back and deleted without touching staging;
 *   - stills and video probes are answered in the page (grab_frames and probe_video).
 * Framing is off in headless runs (playwright.config.ts). The first test turns it on and answers the
 * highlight-frame call with the positions of a real Claude answer from the 2026-11-27 staging run.
 * A coach's highlights (step 10) run in the helpers' made-up club (addSecondSpace), whose reads of its games are
 * answered with the account's own (the club has none on staging).
 * Screenshots: highlights-<browser>-who, -who-cards, -club, -plays-of, -team-recap, -potg, -new, -framed, -project, -list, -editor, -cutting, -timeline, -drawing, -effects, -sound.
 */
import type { Page } from "@playwright/test";
import { addSecondSpace, expect, OTHER_SPACE, selectRows, shot, switchSpace, test, waitForQuiet } from "../helpers";

/** A small plain JPEG: every frame the page asks for. */
const FRAME_JPEG = "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjExLjEwMAD/2wBDAAgQEBMQExYWFhYWFhoYGhsbGxoaGhobGxsdHR0iIiIdHR0bGx0dICAiIiUmJSMjIiMmJigoKDAwLi44ODpFRVP/xABMAAEBAAAAAAAAAAAAAAAAAAAABQEBAQAAAAAAAAAAAAAAAAAAAAQQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAA2AGADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCWAjUgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/Z";
const ANSWER = {
  observation: {
    frames: [0.665, 0.635, 0.61, 0.568, 0.533, 0.488, 0.44, 0.4, 0.345, 0.298, 0.262, 0.218, 0.178].map((x, i) => ({ image: i + 1, x, cameraCut: false })),
    releaseImage: 10,
    rimX: 0.265,
    madeImage: 11,
    identity: "likely",
    note: "Followed the shooter from the top of the key to the layup.",
  },
  usage: { model: "claude-opus-5-5", inputTokens: 10764, outputTokens: 1232, latencyMs: 14297, fallback: false },
};

type Row = { id: string; title: string; revision: number; content: { items: Array<{ id: string; crop: { mode: string } }> }; updated_at: string } & Record<string, unknown>;

/** highlight_projects as a store in this spec: list, read, insert, save over a revision, rename, delete. */
async function projectStore(page: Page) {
  const rows = new Map<string, Row>();
  let saves = 0;
  await page.route("**/rest/v1/highlight_projects*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const one = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    const eq = (k: string) => url.searchParams.get(k)?.replace(/^eq\./, "");
    const reply = (status: number, body: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const now = () => new Date(Date.now() + rows.size).toISOString();
    switch (req.method()) {
      case "GET": {
        const id = eq("id");
        const list = [...rows.values()].filter((r) => !id || r.id === id).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
        return reply(200, one ? (list[0] ?? null) : list);
      }
      case "POST": {
        const body = req.postDataJSON() as Partial<Row>;
        const row = { revision: 1, created_at: now(), ...body, id: (body.id as string) ?? crypto.randomUUID(), updated_at: now() } as Row;
        rows.set(row.id, row);
        return reply(201, one ? row : [row]);
      }
      case "PATCH": {
        const row = rows.get(eq("id") ?? "");
        const revision = eq("revision");
        if (!row || (revision && String(row.revision) !== revision)) return reply(200, []);
        Object.assign(row, req.postDataJSON(), { updated_at: now() });
        if (revision) saves++;
        return reply(200, one ? row : [row]);
      }
      case "DELETE":
        rows.delete(eq("id") ?? "");
        return route.fulfill({ status: 204, body: "" });
      default:
        return route.continue();
    }
  });
  return { rows, saves: () => saves };
}

/** Frames and video probes for the stubbed videos, answered in the page instead of the sidecar; again after every page load. */
async function answerNative(page: Page) {
  await page.evaluate((jpeg) => {
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>, opts?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const original = internals.invoke.bind(internals);
    internals.invoke = (cmd, args, o) => {
      if (cmd === "probe_video") return Promise.resolve({ durationMs: 7_200_000, width: 1920, height: 1080, fps: 25 });
      if (cmd === "plugin:dialog|save") return Promise.resolve("/tmp/Probe highlight.mp4");
      // A song picked for the music.
      const filters = ((args?.options ?? {}) as { filters?: Array<{ name: string }> }).filters;
      if (cmd === "plugin:dialog|open" && filters?.[0]?.name === "Music") return Promise.resolve("/tmp/probe-song.mp3");
      if (cmd === "export_playlist") {
        // Record what the render was asked for. A render for the phone (into the temp dir) keeps running: the
        // dialog's working state is what's checked. A save finishes at once.
        (window as unknown as { __exports: unknown[] }).__exports = [...((window as unknown as { __exports?: unknown[] }).__exports ?? []), args];
        return String(args?.outputPath ?? "").includes("sc_highlight_") ? new Promise(() => {}) : Promise.resolve(null);
      }
      if (cmd === "read_file") {
        // What an upload read; nothing is uploaded.
        (window as unknown as { __reads: unknown[] }).__reads = [...((window as unknown as { __reads?: unknown[] }).__reads ?? []), args?.path];
        return Promise.reject(`read_file: no such file ${String(args?.path)}`);
      }
      if (cmd === "grab_frames") {
        const req = (args?.req ?? {}) as { at?: { kind: string; times?: number[] }; output?: { kind: string } };
        // The fingerprint's 9×8 grey thumbnails: 72 bytes each, a different one per time.
        if (req.output?.kind === "gray_thumb") {
          return Promise.resolve((req.at?.times ?? []).map((t, i) => ({ t, dataBase64: btoa(String.fromCharCode(...Array.from({ length: 72 }, (_, k) => (k * 7 + i * 31) % 256))), width: 9, height: 8 })));
        }
        return Promise.resolve((req.at?.times ?? [0]).map((t) => ({ t, dataBase64: jpeg, width: 960, height: 540 })));
      }
      return original(cmd, args, o);
    };
  }, FRAME_JPEG);
}

/** Everything the pages read that this spec answers: who the account is, the videos, framing, the projects. */
async function setUp(page: Page, opts: { framing: boolean }) {
  let savedPlayer: { person_id: string } | null = null;
  await page.route("**/rest/v1/my_players*", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "null" });
    savedPlayer = route.request().postDataJSON() as { person_id: string };
    return route.fulfill({ status: 201, contentType: "application/json", body: "[]" });
  });
  // The games' own videos aren't on this computer: answer their Range probes as present.
  await page.route((url) => /\.(mp4|mov|mkv|m4v)$/i.test(url.pathname) && !url.pathname.includes("/headless/fixtures/"), (route) =>
    route.fulfill({ status: 206, headers: { "Content-Range": "bytes 0-0/1000000", "Content-Type": "video/mp4" }, body: "0" }));
  let framed = 0;
  await page.route("**/functions/v1/highlight-frame", (route) => {
    framed++;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(ANSWER) });
  });
  const store = await projectStore(page);
  // Kept framings (find_highlight_framings, save_highlight_framing) live here too: none until one is saved.
  const keptRows: Array<Record<string, unknown>> = [];
  const keptSaves: Array<Record<string, unknown>> = [];
  await page.route("**/rest/v1/rpc/find_highlight_framings", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(keptRows) }));
  await page.route("**/rest/v1/rpc/save_highlight_framing", (route) => {
    keptSaves.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify("00000000-0000-4000-8000-000000000001") });
  });
  if (opts.framing) await page.addInitScript(() => { (globalThis as { __headlessFraming?: boolean }).__headlessFraming = true; });

  await page.goto("/highlights");
  await answerNative(page);

  await expect(page.getByRole("heading", { level: 1, name: "Highlights" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Who are you?" })).toBeVisible({ timeout: 30_000 });
  // The account's team (the one in most of its games) comes first as cards, the other teams folded. The test
  // account's games are each against another team, so it can't be told there: then everyone is listed by team.
  const first = page.getByRole("option").first();
  await expect(first).toBeVisible();
  if (await page.getByRole("heading", { name: "Your team" }).isVisible()) {
    await expect(page.getByRole("button", { name: /^Other teams/ })).toHaveAttribute("aria-expanded", "false");
  }
  await expect(first).toContainText(/\d+ games? · (\d+ plays?|no plays)/);
  const key = await first.getAttribute("data-person-key");
  const number = await first.getAttribute("data-number");
  expect(number, "the first player has a number to type").toBeTruthy();
  // Picked by keyboard: the number typed lands the ring on them, with the count of matches, and Return picks.
  const search = page.getByRole("combobox", { name: "Name or number" });
  await expect(search).toBeFocused();
  await search.pressSequentially(`#${number}`);
  await expect(page.getByText(/^\d+ match(es)?$/)).toBeVisible();
  await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-person-key", key!);
  await shot(page, `highlights-${test.info().project.name}-who`);
  await search.press("Enter");
  await expect.poll(() => savedPlayer?.person_id, { message: "picking a player saves them", timeout: 15_000 }).toBe(key);
  // The page offers a highlight per game; the other kinds are behind New highlight, which these tests make.
  await expect(page.getByRole("button", { name: "New highlight" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "New highlight" }).click();
  await expect(page.getByRole("dialog", { name: "New highlight" }).getByRole("button", { name: "Create highlight" })).toBeVisible({ timeout: 15_000 });
  return { store, framed: () => framed, keptRows, keptSaves };
}

const tiles = (page: Page) => page.locator("[data-clip-id]");

/** The editor's view for this account on this computer (lib/prefs.ts), as the switch at the toolbar's edge keeps it. */
async function pickView(page: Page, view: "review" | "timeline") {
  await page.evaluate((v) => {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith("sb-") || !k.endsWith("-auth-token")) continue;
      const id = (JSON.parse(localStorage.getItem(k) ?? "null") as { user?: { id?: string } } | null)?.user?.id;
      if (id) localStorage.setItem(`scoutable_highlight_view:${id}`, v);
    }
  }, view);
}

// The editor opens on the view used last, Review until one is picked. Most tests here are about the timeline: it is
// the one picked, on every page, unless a test picked another first (pickView).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith("sb-") || !k.endsWith("-auth-token")) continue;
      try {
        const id = (JSON.parse(localStorage.getItem(k) ?? "null") as { user?: { id?: string } } | null)?.user?.id;
        if (id && localStorage.getItem(`scoutable_highlight_view:${id}`) === null) localStorage.setItem(`scoutable_highlight_view:${id}`, "timeline");
      } catch {
        // Not a session.
      }
    }
  });
});

test("highlights: Who are you? puts your team first as cards, folds the others, and the arrow keys pick", async ({ page, browserName }) => {
  let savedPlayer: { person_id: string } | null = null;
  await page.route("**/rest/v1/my_players*", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: "null" });
    savedPlayer = route.request().postDataJSON() as { person_id: string };
    return route.fulfill({ status: 201, contentType: "application/json", body: "[]" });
  });
  await projectStore(page);
  await page.goto("/highlights");
  const players = page.getByRole("listbox", { name: "Players" });
  await expect(players.getByRole("option").first()).toBeVisible({ timeout: 30_000 });

  // The test account's games are each against another team, so they can't tell which is its own. The space's
  // "Your team" settles it: answered here as the first team listed.
  const team = (await players.getByRole("heading").first().textContent())!.trim();
  const [own] = await selectRows<{ id: string }>(page, "organizations", "id", { is_personal: "true" } as never);
  await page.route("**/rest/v1/space_team_choices*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([{
        org_id: own.id, unlisted_team: null, updated_at: new Date().toISOString(),
        league_teams: { id: "00000000-0000-4000-8000-0000000000aa", name: team, club_name: null, club_key: null, gender: null, league_id: "0", league_name: "Test league", season_id: "0", logo_url: null },
      }]),
    }));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your team" })).toBeVisible({ timeout: 30_000 });
  const others = page.getByRole("button", { name: /^Other teams/ });
  await expect(others).toHaveAttribute("aria-expanded", "false");
  const cards = page.getByRole("group", { name: /Your team/ }).getByRole("option");
  expect(await cards.count()).toBeGreaterThan(1);
  await expect(cards.first()).toContainText(/\d+ games? · (\d+ plays?|no plays)/);
  await page.waitForTimeout(300);
  await shot(page, `highlights-${browserName}-who-cards`);

  // The other teams open as rows; a search reaches into them, and a miss says so.
  await others.click();
  await expect(others).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("group", { name: /Other teams/ }).getByRole("option").first()).toBeVisible();
  await others.click();
  const search = page.getByRole("combobox", { name: "Name or number" });
  await search.fill("zzzz");
  await expect(page.getByText("No one matches “zzzz”")).toBeVisible();
  await search.fill("");

  // Down puts the ring on the first card, Right moves it along the row and Left back; Return picks.
  const firstKey = await cards.first().getAttribute("data-person-key");
  const secondKey = await cards.nth(1).getAttribute("data-person-key");
  await search.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-person-key", firstKey!);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-person-key", secondKey!);
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("option", { selected: true })).toHaveAttribute("data-person-key", firstKey!);
  await page.keyboard.press("Enter");
  await expect.poll(() => savedPlayer?.person_id, { message: "Return saves the player under the ring", timeout: 15_000 }).toBe(firstKey);
  await expect(page.getByRole("button", { name: "New highlight" })).toBeVisible({ timeout: 15_000 });
});

test("highlights: a new game recap, its plays framed and saved, sent to the phone", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store, framed, keptRows, keptSaves } = await setUp(page, { framing: true });
  await shot(page, name("new"));

  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { message: "the suggested plays are on the video", timeout: 30_000 }).toBeGreaterThan(0);

  // Framing lands on every clip and is saved into the project.
  await expect(page.locator('[data-crop="pending"]')).toHaveCount(0, { timeout: 30_000 });
  expect(await page.locator('[data-crop="auto"]').count(), "the clips were framed").toBeGreaterThan(0);
  expect(framed(), "the plays were framed").toBeGreaterThan(0);
  await expect.poll(() => [...store.rows.values()][0]?.content.items.every((i) => i.crop.mode === "auto"), { message: "the framing is saved", timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(600); // the stills settle in
  await shot(page, name("framed"));

  // Send to phone: no earlier link for these plays, so it renders at once, 9:16, with hard cuts and the watermark.
  await page.route("**/rest/v1/highlight_shares*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "null" }));
  await page.getByRole("button", { name: "Send to phone" }).click();
  const dialog = page.getByRole("dialog", { name: "Send to your phone" });
  await expect(dialog.getByText("Rendering your highlight…")).toBeVisible({ timeout: 15_000 });
  const exports = () => page.evaluate(() => (window as unknown as { __exports?: Array<Record<string, unknown>> }).__exports ?? []);
  await expect.poll(async () => (await exports()).length, { message: "the render starts", timeout: 15_000 }).toBe(1);
  const asked = await exports();
  expect(asked[0]).toMatchObject({ vertical: true, watermark: true, hardCuts: true });
  const segs = asked[0].segments as Array<Record<string, unknown>>;
  expect(segs[0], "each clip is cut at its own seconds, with its pan").toMatchObject({ kind: "clip" });
  expect((segs[0].crop_keyframes as unknown[]).length, "the framing's pan").toBeGreaterThan(1);
  expect(segs.at(-1), "the video ends on the end card").toMatchObject({ kind: "image" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);

  // Save video saves it; sending it to the phone then uploads that file instead of rendering again.
  await page.route("**/functions/v1/presign-upload", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ url: "https://upload.invalid/x", key: "x", publicUrl: "https://media.invalid/x" }) }));
  await page.getByRole("button", { name: "Save video" }).click();
  const made = page.getByRole("dialog", { name: "Your highlight is ready" });
  await expect(made).toBeVisible({ timeout: 15_000 });
  expect((await exports()).length, "saved with one render").toBe(2);
  await made.getByRole("button", { name: "Send to phone" }).click();
  const reads = () => page.evaluate(() => (window as unknown as { __reads?: string[] }).__reads ?? []);
  await expect.poll(reads, { message: "the saved file is what's uploaded", timeout: 15_000 }).toContain("/tmp/Probe highlight.mp4");
  expect((await exports()).length, "no second render").toBe(2);
  await page.keyboard.press("Escape");

  // Every framing was kept for the recording; a new highlight after a restart takes them without a model call.
  expect(keptSaves.length, "each framed play is kept").toBe(framed());
  expect(keptSaves[0]).toMatchObject({ p_person_id: expect.stringMatching(/^[0-9]+$/), p_observation: { identity: "likely" } });
  for (const k of keptSaves) {
    keptRows.push({ event_id: k.p_event_id, window_start: k.p_window_start, window_end: k.p_window_end, observation: k.p_observation, is_mine: true, distances: [0, 0, 0, 0, 0, 0, 0, 0], duration_delta_ms: 0 });
  }
  const calls = framed();
  await waitForQuiet(page);
  await page.goto("/highlights");
  await answerNative(page);
  // Who the account is isn't kept in this spec: picked again on the page, then New highlight.
  await page.getByRole("option").first().click();
  await page.getByRole("button", { name: "New highlight" }).click();
  const dialog2 = page.getByRole("dialog", { name: "New highlight" });
  await dialog2.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(page.locator('[data-crop="pending"]')).toHaveCount(0, { timeout: 30_000 });
  expect(await page.locator('[data-crop="auto"]').count(), "the kept framings apply").toBe(await tiles(page).count());
  expect(framed(), "no new model call").toBe(calls);
  await expect(page.locator('[data-follow="auto"]').first()).toHaveText(/Follows|Check framing/);
});

test("highlights: a highlight is saved as it's edited, comes back, undoes and is deleted", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store, framed } = await setUp(page, { framing: false });

  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(1);
  const n = await tiles(page).count();
  // With framing off every clip is centred at once, and the video can be made straight away.
  expect(await page.locator('[data-crop="centre"]').count()).toBe(n);
  await expect(page.getByRole("button", { name: "Save video" })).toBeEnabled();

  // Remove one, add one from More plays: two steps.
  await tiles(page).first().getByRole("button").first().click();
  await page.keyboard.press("Delete");
  await expect(tiles(page)).toHaveCount(n - 1);
  await page.getByRole("region", { name: "Plays" }).getByRole("button", { name: /^Add / }).first().click();
  await expect(tiles(page)).toHaveCount(n);

  // ⌘Z twice goes back to before both, ⇧⌘Z puts the removal back.
  await page.keyboard.press("Meta+z");
  await expect(tiles(page)).toHaveCount(n - 1);
  await page.keyboard.press("Meta+z");
  await expect(tiles(page)).toHaveCount(n);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(tiles(page)).toHaveCount(n - 1);
  await shot(page, name("project"));

  // Saved: the store holds what's on the page, and a reload reads it back.
  await expect.poll(() => [...store.rows.values()][0]?.content.items.length, { message: "the edits are saved", timeout: 10_000 }).toBe(n - 1);
  expect(store.saves(), "saved over its revision").toBeGreaterThan(0);
  const title = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  await waitForQuiet(page);
  await page.reload();
  await answerNative(page);
  await expect.poll(() => tiles(page).count(), { message: "the project comes back", timeout: 30_000 }).toBe(n - 1);

  // The list shows it; deleting it can be undone.
  await page.goto("/highlights");
  await answerNative(page);
  await page.getByRole("option").first().click(); // who the account is isn't kept in this spec
  const card = page.getByRole("link", { name: title });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await shot(page, name("list"));
  await page.getByRole("button", { name: `More for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(card).toHaveCount(0);
  expect(store.rows.size).toBe(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(card).toBeVisible({ timeout: 10_000 });
  expect(store.rows.size).toBe(1);
  expect(framed(), "nothing was sent to be framed").toBe(0);
});

test("highlights: the editor selects, trims, reframes by dragging the picture, duplicates and cuts from a game", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store, framed } = await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  const n = await tiles(page).count();
  const stored = () => [...store.rows.values()][0]?.content as unknown as { items: Array<{ id: string; in: number; out: number; trimmed?: boolean; crop: { mode: string; keyframes?: unknown[] } }> };

  // Select the first clip: the inspector shows it, and its start moves half a second earlier.
  await tiles(page).first().getByRole("button").first().click();
  await expect(tiles(page).first()).toHaveAttribute("data-selected", "true");
  const firstId = (await tiles(page).first().getAttribute("data-clip-id"))!;
  const before = stored().items.find((i) => i.id === firstId)!;
  await page.getByRole("button", { name: "Start earlier" }).click();
  await expect.poll(() => stored().items.find((i) => i.id === firstId)?.in, { message: "the start is saved earlier", timeout: 10_000 }).toBeCloseTo(before.in - 0.5, 3);

  // Drag the picture sideways: the window moves there, set by hand.
  const stage = page.locator('[data-stage-format="9:16"]');
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(tiles(page).first()).toHaveAttribute("data-crop", "manual");
  await expect.poll(() => stored().items.find((i) => i.id === firstId)?.crop.mode, { timeout: 10_000 }).toBe("manual");

  // ⌘D duplicates, Delete takes the copy out again, ⌘Z brings it back.
  await page.keyboard.press("Meta+d");
  await expect(tiles(page)).toHaveCount(n + 1);
  await page.keyboard.press("Delete");
  await expect(tiles(page)).toHaveCount(n);
  await page.keyboard.press("Meta+z");
  await expect(tiles(page)).toHaveCount(n + 1);
  await page.waitForTimeout(700); // the blocks settle
  await shot(page, name("editor"));

  // Cut a stretch of the game by hand: start and end where the playhead is, added after the selected clip.
  await page.getByRole("button", { name: /^Cut from / }).first().click();
  const cut = page.getByRole("group", { name: "Cut from the game" });
  await expect(cut).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-stage-format="16:9"]')).toBeVisible();
  await page.keyboard.press("i");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("o");
  await shot(page, name("cutting"));
  await cut.getByRole("button", { name: "Add clip" }).click();
  // Still cutting: the bar says it's in, the new clip is selected and glows on the timeline, and the list has it.
  await expect(cut).toContainText("Added");
  await expect(tiles(page)).toHaveCount(n + 2);
  const added = page.locator('[data-clip-id][data-selected="true"]');
  await expect(added).toHaveCount(1);
  await expect(added.getByLabel("Cut by you")).toBeVisible();
  await expect(added.locator("[data-glow]")).toHaveCount(1);
  await expect(page.locator("[data-cut-id]")).toHaveCount(1);
  await expect.poll(() => stored().items.filter((i) => i.trimmed && i.crop.mode === "centre").length, { message: "the cut clip is saved", timeout: 10_000 }).toBeGreaterThan(0);
  const cutClip = stored().items.find((i) => i.trimmed && i.crop.mode === "centre")!;
  expect(cutClip.out - cutClip.in).toBeCloseTo(3, 1);
  // What's in the video already is marked on the game's scrubber.
  await expect(page.locator("[data-used]").first()).toBeVisible();
  await shot(page, name("cut-added"));

  // A second cut right away goes after the first; Done leaves the game.
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("i");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("o");
  await cut.getByRole("button", { name: "Add clip" }).click();
  await expect(tiles(page)).toHaveCount(n + 3);
  await expect(page.locator("[data-cut-id]")).toHaveCount(2);
  const order = await tiles(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-clip-id")));
  const firstCut = cutClip.id;
  const secondCut = (await page.locator('[data-clip-id][data-selected="true"]').getAttribute("data-clip-id"))!;
  expect(order.indexOf(secondCut), "the second cut follows the first").toBe(order.indexOf(firstCut) + 1);
  await cut.getByRole("button", { name: "Done" }).click();
  await expect(cut).toHaveCount(0);

  // A cut in the list selects its clip; the inspector's Video link and an empty part of the timeline go back to the video.
  await page.locator(`[data-cut-id="${firstCut}"]`).click();
  await expect(page.locator(`[data-clip-id="${firstCut}"]`)).toHaveAttribute("data-selected", "true");
  await page.getByRole("button", { name: "Video", exact: true }).click();
  await expect(page.getByLabel("Video", { exact: true })).toContainText("Your video");
  await page.locator(`[data-cut-id="${firstCut}"]`).click();
  const track = (await page.locator("[data-track]").boundingBox())!;
  const last = (await tiles(page).last().boundingBox())!;
  await page.mouse.click(Math.min(track.x + track.width - 4, last.x + last.width + 60), track.y + track.height / 2);
  await expect(page.locator('[data-clip-id][data-selected="true"]')).toHaveCount(0);
  await expect(page.getByLabel("Video", { exact: true })).toContainText("Your video");
  expect(framed(), "nothing was sent to be framed").toBe(0);
});

test("highlights: every block sits at its time, so the playhead lands where a late clip is clicked", async ({ page }) => {
  await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(2);
  // The last clip: once, each block before it added 3 px, and its picture came before its block on the timeline.
  const last = tiles(page).last();
  await last.scrollIntoViewIfNeeded();
  const box = (await last.getByRole("button").first().boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.click(x, box.y + box.height / 2);
  const head = page.locator("[data-playhead]");
  await expect.poll(async () => Math.abs((await head.boundingBox())!.x - x), { message: "the playhead is where the clip was clicked", timeout: 10_000 }).toBeLessThan(2);
});

test("highlights: what's added is where the playhead goes, and Space plays and pauses whatever has focus", async ({ page }) => {
  const { store } = await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  const items = () => (([...store.rows.values()][0]?.content as unknown as { items: Array<{ id: string }> })?.items ?? []).length;
  const head = page.locator("[data-playhead]");
  const playheadAt = async (box: { x: number }) => Math.abs((await head.boundingBox())!.x - box.x);

  // A play from the list: it lands on the timeline with the playhead on its first frame.
  const before = items();
  const row = page.getByRole("region", { name: "Plays" }).getByRole("button", { name: /^Add / }).first();
  await row.click();
  await expect.poll(items, { timeout: 10_000 }).toBe(before + 1);
  const added = page.locator('[data-clip-id][data-selected]');
  await expect(added).toHaveCount(1);
  await expect.poll(async () => playheadAt((await added.getByRole("button").first().boundingBox())!) , { message: "the playhead at the new clip's start", timeout: 10_000 }).toBeLessThan(3);

  // Space with the row still focused plays and pauses; it doesn't add the play again.
  const play = page.getByRole("button", { name: /^(Play|Pause)$/ });
  await page.keyboard.press(" ");
  await expect(play).toHaveAccessibleName("Pause");
  await page.keyboard.press(" ");
  await expect(play).toHaveAccessibleName("Play");
  expect(items()).toBe(before + 1);

  // A text card from the video settings: selected, and the playhead on its start.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Text card" }).click();
  const card = page.locator("[data-card-id][data-selected]");
  await expect(card).toHaveCount(1);
  await expect.poll(async () => playheadAt((await card.getByRole("button").first().boundingBox())!), { message: "the playhead at the new card's start", timeout: 10_000 }).toBeLessThan(3);
  // Space still plays with the card's button focused.
  await card.getByRole("button").first().focus();
  await page.keyboard.press(" ");
  await expect(play).toHaveAccessibleName("Pause");
  await page.keyboard.press(" ");
});

test("highlights: the timeline zooms around the playhead by key and button, around the pointer by ⌘-scroll, and no further out than Fit", async ({ page }) => {
  await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  const view = page.locator("[data-pps]");
  const pps = async () => Number(await view.getAttribute("data-pps"));
  const playheadX = async () => (await page.locator("[data-playhead]").boundingBox())!.x;
  /** Waits for an animated zoom to come to rest, then gives the playhead's x. */
  const settled = async () => {
    let last = NaN;
    await expect.poll(async () => {
      const x = await playheadX();
      const still = Math.abs(x - last) < 0.5;
      last = x;
      return still;
    }, { timeout: 5_000, intervals: [120] }).toBe(true);
    return last;
  };
  const fit = await pps();
  const zoomOut = page.getByRole("button", { name: "Zoom out on the timeline" });
  await expect(zoomOut, "the whole video is as far out as it goes").toBeDisabled();

  // The playhead at 60 % of the view: zooming in by button and by key keeps it where it is.
  const vb = (await view.boundingBox())!;
  await page.mouse.click(vb.x + vb.width * 0.6, (await page.locator('[aria-label="Ruler"]').boundingBox())!.y + 10);
  const x0 = await settled();
  await page.getByRole("button", { name: "Zoom in on the timeline" }).click();
  await expect.poll(pps).toBeGreaterThan(fit * 1.4);
  expect(Math.abs((await settled()) - x0)).toBeLessThan(2);
  await page.keyboard.press("=");
  await expect.poll(pps).toBeGreaterThan(fit * 2.2);
  expect(Math.abs((await settled()) - x0)).toBeLessThan(2);
  await expect(zoomOut).toBeEnabled();

  // ⌘-scroll over another point: the second under the pointer holds still.
  const at = { x: vb.x + vb.width * 0.3, y: vb.y + 40 };
  const secondAt = () => view.evaluate((el, px) => (el.scrollLeft + px - 12) / Number(el.getAttribute("data-pps")), at.x - vb.x);
  const before = await secondAt();
  const ppsBefore = await pps();
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down("Meta");
  for (let k = 0; k < 4; k++) await page.mouse.wheel(0, -20);
  await page.keyboard.up("Meta");
  await expect.poll(pps).toBeGreaterThan(ppsBefore * 1.2);
  expect(Math.abs((await secondAt()) - before) * (await pps())).toBeLessThan(2);

  // − until it stops: the whole video, and no further; Shift+Z fits from anywhere.
  for (let k = 0; k < 12; k++) await page.keyboard.press("-");
  await expect.poll(pps).toBeCloseTo(fit, 1);
  await expect(zoomOut).toBeDisabled();
  await page.keyboard.press("=");
  await expect.poll(pps).toBeGreaterThan(fit * 1.4);
  await page.keyboard.press("Shift+Z");
  await expect.poll(pps).toBeCloseTo(fit, 1);
  await expect(view).toHaveJSProperty("scrollLeft", 0);
});

test("highlights: the timeline trims a clip by its end and splits it at the playhead", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store } = await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  const n = await tiles(page).count();
  const stored = () => [...store.rows.values()][0]?.content as unknown as { items: Array<{ id: string; in: number; out: number; source: { playKey: string | null } }> };
  const pps = Number(await page.locator("[data-pps]").getAttribute("data-pps"));
  expect(pps).toBeGreaterThan(0);

  // Select the first clip, then drag its end 40 px to the right: the clip is 40 px of seconds longer.
  const first = tiles(page).first();
  const id = (await first.getAttribute("data-clip-id"))!;
  await first.getByRole("button").first().click();
  const before = stored().items.find((i) => i.id === id)!;
  const end = first.getByRole("slider", { name: /^End of / });
  const box = (await end.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => stored().items.find((i) => i.id === id)?.out ?? 0, { message: "the longer end is saved", timeout: 10_000 }).toBeGreaterThan(before.out + 30 / pps);
  const trimmed = stored().items.find((i) => i.id === id)!;
  expect(trimmed.out).toBeLessThan(before.out + 50 / pps);
  expect(trimmed.in).toBe(before.in);

  // Click in the middle of the clip (the playhead goes there) and split it with S.
  const block = first.getByRole("button").first();
  const b2 = (await block.boundingBox())!;
  await page.mouse.click(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page.keyboard.press("s");
  await expect(tiles(page)).toHaveCount(n + 1);
  await expect.poll(() => stored().items.length, { message: "the split is saved", timeout: 10_000 }).toBe(n + 1);
  const [a, b] = stored().items;
  expect(a.id).toBe(id);
  expect(b.source.playKey).toBe(a.source.playKey);
  expect(b.in).toBeCloseTo(a.out, 6);
  expect(a.in).toBe(trimmed.in);
  expect(b.out).toBe(trimmed.out);
  await shot(page, name("timeline"));

  // ⌘Z puts it back in one piece.
  await page.keyboard.press("Meta+z");
  await expect(tiles(page)).toHaveCount(n);

  // Drag the last clip to the front: the others make room, and the new order is saved.
  const order = () => stored().items.map((i) => i.id);
  await expect.poll(() => stored().items.length, { message: "the undo is saved", timeout: 10_000 }).toBe(n);
  const was = order();
  const last = tiles(page).last().getByRole("button").first();
  const lb = (await last.boundingBox())!;
  const fb = (await tiles(page).first().boundingBox())!;
  await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await page.mouse.down();
  await page.mouse.move(fb.x + 4, lb.y + lb.height / 2, { steps: 24 });
  await page.waitForTimeout(250);
  await page.mouse.up();
  await expect.poll(() => order()[0], { message: "the moved clip is first", timeout: 10_000 }).toBe(was.at(-1));
  expect(order().slice(1)).toEqual(was.slice(0, -1));
  // A text selection must not follow the drag.
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
});

test("highlights: slow motion, a frame held with a spotlight, a slowed replay and text reach the video", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store } = await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  type Item = { id: string; in: number; out: number; slows?: unknown[]; drawings?: Array<{ shapes: unknown[] }>; replay?: { from: number; to: number; rate: number }; texts?: Array<{ role: string; text: string }>; hideAuto?: boolean };
  const stored = () => ([...store.rows.values()][0]?.content as unknown as { items: Item[] }).items;
  const first = tiles(page).first();
  const id = (await first.getAttribute("data-clip-id"))!;
  const item = () => stored().find((i) => i.id === id)!;
  await first.getByRole("button").first().click();

  await page.getByRole("button", { name: "Slow motion", exact: true }).click();
  await expect.poll(() => item().slows?.length ?? 0, { timeout: 10_000 }).toBe(1);
  await expect(first.locator('[data-effect="slow"]')).toHaveCount(1);
  // The new slow motion is selected on its own: its inspector, ⌘D copies it alone, Delete takes the copy out, Esc goes
  // back to the clip.
  await expect(page.locator('[data-effect-inspector="slow"]')).toBeVisible();
  await expect(first.locator('[role="button"][aria-pressed="true"][data-effect]')).toHaveCount(1);
  // Its sound: slowed with the picture (deeper) unless switched off.
  await expect(page.getByText("Slowed with the picture, so it sounds deeper.")).toBeVisible();
  await page.getByRole("switch", { name: "Game sound in slow motion" }).click();
  await expect.poll(() => (item().slows?.[0] as { muted?: boolean } | undefined)?.muted, { message: "the slow motion is silent", timeout: 10_000 }).toBe(true);
  await shot(page, name("slow-sound"));
  await expect(tiles(page).first()).not.toHaveAttribute("data-selected", "true");
  await page.keyboard.press("Meta+d");
  await expect.poll(() => item().slows?.length ?? 0, { message: "only the slow motion is copied", timeout: 10_000 }).toBe(2);
  await page.keyboard.press("Delete");
  await expect.poll(() => item().slows?.length ?? 0, { timeout: 10_000 }).toBe(1);
  await first.getByRole("button").first().click();

  await page.getByRole("switch", { name: "Slow-mo replay" }).click();
  await expect.poll(() => item().replay?.rate, { timeout: 10_000 }).toBe(0.5);
  await page.getByRole("switch", { name: "Game sound in the replay" }).click();
  await expect.poll(() => (item().replay as { muted?: boolean } | undefined)?.muted, { message: "the replay is silent", timeout: 10_000 }).toBe(true);
  await expect(first.locator('[data-effect="replay"]')).toHaveCount(1);

  // The replay on the timeline: its start dragged earlier makes it longer, its body dragged slides it (same length),
  // and ⌘Z takes the slide back.
  const drag = async (sel: string, dx: number) => {
    const b = (await first.locator(sel).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
  };
  const r0 = item().replay!;
  await drag('[data-replay-edge="start"]', -40);
  await expect.poll(() => item().replay!.from, { message: "the replay starts earlier", timeout: 10_000 }).toBeLessThan(r0.from - 0.05);
  expect(item().replay!.to).toBeCloseTo(r0.to, 3);
  const r1 = item().replay!;
  await drag('[data-effect="replay"] > span', -30);
  await expect.poll(() => item().replay!.to, { message: "the replay slid earlier", timeout: 10_000 }).toBeLessThan(r1.to - 0.05);
  expect(item().replay!.to - item().replay!.from).toBeCloseTo(r1.to - r1.from, 2);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => item().replay!.to, { timeout: 10_000 }).toBeCloseTo(r1.to, 3);
  expect(item().replay!.from).toBeGreaterThanOrEqual(item().in);

  // Freeze a frame and put a spotlight on it with the drawing tools, on the whole picture.
  await page.getByRole("button", { name: "Freeze and draw", exact: true }).click();
  const stage = page.locator('[data-stage-format="16:9"]');
  await expect(stage).toBeVisible();
  const box = (await stage.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await shot(page, name("drawing"));
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(() => item().drawings?.[0]?.shapes.length ?? 0, { message: "the drawing is saved", timeout: 10_000 }).toBe(1);
  await expect(page.locator('[data-stage-format="9:16"]')).toBeVisible();
  await expect(first.locator('[data-effect="freeze"]')).toHaveCount(1);

  // Text of their own, and the hook in their own words.
  await page.getByRole("button", { name: "Add text" }).click();
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await text.fill("Watch #7");
  await text.press("Enter");
  await expect.poll(() => item().texts?.find((x) => x.role === "text")?.text, { timeout: 10_000 }).toBe("Watch #7");
  const big = page.getByRole("textbox", { name: "Big line" });
  await big.fill("Career night");
  await big.press("Enter");
  await expect.poll(() => item().texts?.find((x) => x.role === "hook")?.text, { timeout: 10_000 }).toBe("Career night");
  await page.waitForTimeout(500);
  await shot(page, name("effects"));

  // Each clip picks its own graphic: the second clip gets name and stats too, then nothing, then its label back.
  const second = tiles(page).nth(1);
  const secondId = (await second.getAttribute("data-clip-id"))!;
  const graphicOf = () => (stored().find((i) => i.id === secondId) as Item & { graphic?: string }).graphic;
  await second.getByRole("button").first().click();
  const picker = page.getByRole("button", { name: "Graphic on the clip" });
  await expect(picker).toContainText("Play label");
  await picker.click();
  await page.getByRole("menuitemradio", { name: /^Name and stats/ }).click();
  await expect.poll(graphicOf, { timeout: 10_000 }).toBe("hook");
  await expect(page.getByRole("textbox", { name: "Big line" })).toBeVisible();
  await picker.click();
  await page.getByRole("menuitemradio", { name: /^None/ }).click();
  await expect.poll(graphicOf, { timeout: 10_000 }).toBe("none");
  await shot(page, name("graphic"));
  await first.getByRole("button").first().click();

  // Send to phone renders it all: the clip in pieces (slowed, held) with its graphics, then its replay at half speed.
  await page.route("**/rest/v1/highlight_shares*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "null" }));
  await page.getByRole("button", { name: "Send to phone" }).click();
  const exports = () => page.evaluate(() => (window as unknown as { __exports?: Array<Record<string, unknown>> }).__exports ?? []);
  await expect.poll(async () => (await exports()).length, { message: "the render starts", timeout: 15_000 }).toBe(1);
  type Piece = { speed: number; speed_to?: number; hold_seconds: number; muted?: boolean };
  const segs = (await exports())[0].segments as Array<{ kind: string; start: number; end: number; pieces?: Piece[]; overlays?: unknown[]; pitch_slow?: boolean }>;
  const [clip, replay] = segs;
  expect(clip.pieces?.some((x) => x.speed === 0.5), "slowed").toBe(true);
  // A highlight's slow motion eases in or out where it meets normal speed, its sound deeper, here switched off.
  expect(clip.pieces?.some((x) => x.speed_to !== undefined), "eased").toBe(true);
  expect(clip.pitch_slow, "the slowed sound drops in pitch").toBe(true);
  expect(clip.pieces?.some((x) => x.muted), "without its sound").toBe(true);
  expect(clip.pieces?.some((x) => x.hold_seconds > 0), "held").toBe(true);
  // The hook, the drawing and the user's text.
  expect(clip.overlays?.length).toBe(3);
  const r = item().replay!;
  expect(replay).toMatchObject({ kind: "clip", start: r.from, end: r.to });
  expect(replay.pieces?.every((x) => x.speed === 0.5 && x.speed_to === undefined && x.muted)).toBe(true);
});

test("highlights: a zoom on the player, its point put on the picture, moved on the timeline and sent to the export", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store } = await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  type Zoom = { id: string; from: number; to: number; scale: number; x: number; y: number };
  type Item = { id: string; in: number; out: number; zooms?: Zoom[] };
  const stored = () => ([...store.rows.values()][0]?.content as unknown as { items: Item[] }).items;
  const first = tiles(page).first();
  const id = (await first.getAttribute("data-clip-id"))!;
  const zooms = () => stored().find((i) => i.id === id)?.zooms ?? [];
  await first.getByRole("button").first().click();

  // Z: a zoom at the playhead, selected, with its frame over the picture.
  await page.keyboard.press("z");
  await expect.poll(() => zooms().length, { message: "the zoom is saved", timeout: 10_000 }).toBe(1);
  await expect(first.locator('[data-effect="zoom"]')).toHaveCount(1);
  const point = page.locator("[data-zoom-point]");
  await expect(point).toBeVisible();

  // Pressed on the right of the picture: the point goes there.
  const box = (await point.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.6);
  await expect.poll(() => zooms()[0]?.x ?? 0, { timeout: 10_000 }).toBeGreaterThan(0.7);
  expect(zooms()[0].y).toBeCloseTo(0.6, 1);
  await page.getByRole("radio", { name: "2×" }).click();
  await expect.poll(() => zooms()[0]?.scale, { timeout: 10_000 }).toBe(2);
  await shot(page, name("zoom-point"));

  // Dragged later on the clip: same length, another moment.
  const z0 = zooms()[0];
  const zb = (await first.locator('[data-effect="zoom"]').boundingBox())!;
  await page.mouse.move(zb.x + zb.width / 2, zb.y + zb.height / 2);
  await page.mouse.down();
  await page.mouse.move(zb.x + zb.width / 2 + 30, zb.y + zb.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => zooms()[0]?.from ?? 0, { message: "the zoom moved later", timeout: 10_000 }).toBeGreaterThan(z0.from + 0.1);
  expect(zooms()[0].to - zooms()[0].from).toBeCloseTo(z0.to - z0.from, 2);

  // Esc lets the zoom go (the picture zooms again); the export gets it from the clip's start.
  await page.keyboard.press("Escape");
  await expect(point).toHaveCount(0);
  await page.route("**/rest/v1/highlight_shares*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "null" }));
  await page.getByRole("button", { name: "Send to phone" }).click();
  const exports = () => page.evaluate(() => (window as unknown as { __exports?: Array<Record<string, unknown>> }).__exports ?? []);
  await expect.poll(async () => (await exports()).length, { message: "the render starts", timeout: 15_000 }).toBe(1);
  const asked = (await exports())[0] as { segments: Array<{ kind: string; start?: number; zooms?: Array<Omit<Zoom, "id">> }> };
  const item = stored().find((i) => i.id === id)!;
  const seg = asked.segments.find((sg) => sg.kind === "clip" && Math.abs((sg.start ?? -1) - item.in) < 0.01)!;
  const z = zooms()[0];
  expect(seg.zooms).toEqual([{ from: Math.round((z.from - item.in) * 1000) / 1000, to: Math.round((z.to - item.in) * 1000) / 1000, scale: 2, x: z.x, y: z.y }]);

  // Dragged to the clip's end, it holds to the cut: the preview is still zoomed in on the clip's last frame.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).pointerEvents)).not.toBe("none");
  const zb2 = (await first.locator('[data-effect="zoom"]').boundingBox())!;
  const clipBox = (await first.boundingBox())!;
  await page.mouse.move(zb2.x + zb2.width / 2, zb2.y + zb2.height / 2);
  await page.mouse.down();
  // Past the clip's end (it stops there), inside the window.
  const vw = page.viewportSize()!.width;
  await page.mouse.move(Math.min(vw - 4, clipBox.x + clipBox.width + 60), zb2.y + zb2.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => zooms()[0]?.to ?? 0, { message: "the zoom reaches the clip's end", timeout: 10_000 }).toBeCloseTo(item.out, 2);
  await page.keyboard.press("Escape");
  const ruler = (await page.getByLabel("Ruler").boundingBox())!;
  // A quarter second before the cut: eased out, it would be well under 2× there (about 1.7×).
  const pxPerSecond = clipBox.width / (item.out - item.in);
  await page.mouse.click(clipBox.x + clipBox.width - 0.25 * pxPerSecond, ruler.y + ruler.height / 2);
  const stageScale = () =>
    page.locator("[data-stage-zoom]").evaluate((el) => {
      const m = /scale\(([\d.]+)\)/.exec((el as HTMLElement).style.transform);
      return m ? Number(m[1]) : 1;
    });
  await expect.poll(stageScale, { message: "still zoomed in at the clip's end", timeout: 10_000 }).toBeGreaterThan(1.9);
});

test("highlights: the Effects lane adds slow motion and a zoom where it's pressed, and stretches them by their ends", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store } = await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  type Item = { id: string; in: number; out: number; slows?: Array<{ id: string; t: number; length: number }>; zooms?: Array<{ id: string; from: number; to: number }> };
  const stored = () => ([...store.rows.values()][0]?.content as unknown as { items: Item[] }).items;
  const first = tiles(page).first();
  const id = (await first.getAttribute("data-clip-id"))!;
  const item = () => stored().find((i) => i.id === id)!;
  const lane = page.locator(`[data-effects-lane="${id}"]`);
  await expect(lane).toBeVisible();

  // Hover a third of the way in: a + there adds slow motion at that moment.
  const lb = (await lane.boundingBox())!;
  const add = page.locator("[data-effects-add]");
  const addAtX = async (x: number, choice: string) => {
    await page.mouse.move(x - 6, lb.y + lb.height / 2);
    await page.mouse.move(x, lb.y + lb.height / 2, { steps: 3 });
    // The + shows once the pointer rests on clear lane.
    await expect(add).toBeVisible();
    await add.click();
    await page.getByRole("menuitem", { name: choice }).click();
  };
  await addAtX(lb.x + lb.width * 0.3, "Slow motion here");
  await expect.poll(() => item().slows?.length ?? 0, { message: "the slow motion is saved", timeout: 10_000 }).toBe(1);
  // The menu gone, the page still takes clicks (an open menu unmounted once left it ignoring every click).
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => getComputedStyle(document.body).pointerEvents)).not.toBe("none");
  await tiles(page).nth(1).getByRole("button").first().click();
  await expect(tiles(page).nth(1)).toHaveAttribute("data-selected", "true");
  await first.getByRole("button").first().click();
  const sl = item().slows![0];
  expect(sl.t - item().in).toBeGreaterThan((item().out - item().in) * 0.15);
  await expect(lane.locator('[data-effect="slow"]')).toHaveCount(1);

  // Its end dragged later makes it longer.
  const end = lane.locator('[data-effect="slow"] [data-effect-edge="end"]');
  const eb = (await end.boundingBox())!;
  await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2);
  await page.mouse.down();
  await page.mouse.move(eb.x + eb.width / 2 + 40, eb.y + eb.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => item().slows?.[0]?.length ?? 0, { message: "the slow motion is longer", timeout: 10_000 }).toBeGreaterThan(sl.length + 0.1);
  expect(item().slows![0].t).toBeCloseTo(sl.t, 2);

  // No + on a block or close to one: an end can always be reached for.
  const sbNow = (await lane.locator('[data-effect="slow"]').boundingBox())!;
  await page.mouse.move(sbNow.x + sbNow.width / 2, sbNow.y + sbNow.height / 2);
  await page.mouse.move(sbNow.x + sbNow.width + 8, sbNow.y + sbNow.height / 2, { steps: 3 });
  await page.waitForTimeout(300);
  await expect(add).toHaveCount(0);
  // A zoom after it, then dragged over it: the two stack on rows of their own.
  const laneNow = (await lane.boundingBox())!;
  await addAtX(Math.min(laneNow.x + laneNow.width - 14, sbNow.x + sbNow.width + 40), "Zoom here");
  await expect.poll(() => item().zooms?.length ?? 0, { message: "the zoom is saved", timeout: 10_000 }).toBe(1);
  await expect(page.locator("[data-zoom-point]")).toBeVisible();
  await page.keyboard.press("Escape");
  const slowBox = (await lane.locator('[data-effect="slow"]').boundingBox())!;
  const zoomBox = (await lane.locator('[data-effect="zoom"]').boundingBox())!;
  await page.mouse.move(zoomBox.x + zoomBox.width / 2, zoomBox.y + zoomBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(slowBox.x + slowBox.width / 2, zoomBox.y + zoomBox.height / 2, { steps: 10 });
  await page.mouse.up();
  const rowGap = async () => (await lane.locator('[data-effect="zoom"]').boundingBox())!.y - (await lane.locator('[data-effect="slow"]').boundingBox())!.y;
  await expect.poll(rowGap, { message: "the zoom moves to a row of its own", timeout: 10_000 }).toBeGreaterThan(8);
  await page.waitForTimeout(300);
  await shot(page, name("effects-lane"));
  // A page left ignoring clicks (as a menu taken away while open can leave it) takes them again on a scroll.
  await page.evaluate(() => { document.body.style.pointerEvents = "none"; });
  await page.mouse.wheel(0, 40);
  await expect.poll(() => page.evaluate(() => document.body.style.pointerEvents)).toBe("");
  // Nothing is drawn over the clip's own picture any more.
  await expect(first.locator('[role="button"][aria-pressed] [data-effect]')).toHaveCount(0);
});

test("highlights: a song under the video, the game's sound lowered under it and a clip muted", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store } = await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  type Doc = { music: { path: string; duckGame: boolean; at?: number; until?: number; offset: number } | null; items: Array<{ id: string; muted?: boolean }> };
  const doc = () => [...store.rows.values()][0]?.content as unknown as Doc;

  // Nothing selected: the whole video's sound, and a song of their own.
  await page.getByRole("button", { name: "Add music…" }).click();
  await expect.poll(() => doc().music?.path, { message: "the song is saved", timeout: 10_000 }).toBe("/tmp/probe-song.mp3");
  expect(doc().music?.duckGame).toBe(true);
  await expect(page.locator('[data-lane="music"]')).toContainText("probe-song.mp3");

  // The first clip without the game's sound.
  const first = tiles(page).first();
  const id = (await first.getAttribute("data-clip-id"))!;
  await first.getByRole("button").first().click();
  await page.getByRole("switch", { name: "Game sound on this clip" }).click();
  await expect.poll(() => doc().items.find((i) => i.id === id)?.muted, { timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(300);
  await shot(page, name("sound"));

  // The song on the timeline: its start cut later (the song keeps its place in time), its end cut earlier, then a
  // click on it shows its own settings.
  const song = page.locator('[data-lane="music"]');
  const dragOn = async (sel: string, dx: number) => {
    const b = (await page.locator(sel).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
  };
  await dragOn('[data-music-edge="start"]', 60);
  await expect.poll(() => doc().music?.at ?? 0, { message: "the song starts later", timeout: 10_000 }).toBeGreaterThan(0.5);
  expect(doc().music?.offset, "the cut-off part of the song is what goes").toBeCloseTo(doc().music!.at!, 2);
  await dragOn('[data-music-edge="end"]', -50);
  await expect.poll(() => doc().music?.until ?? null, { message: "the song stops before the end", timeout: 10_000 }).not.toBeNull();
  const placed = doc().music!;
  await song.click();
  await expect(page.getByLabel("Song", { exact: true })).toContainText("probe-song.mp3");
  await page.waitForTimeout(300);
  await shot(page, name("song"));
  await page.getByRole("button", { name: "Video", exact: true }).click();

  await page.route("**/rest/v1/highlight_shares*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "null" }));
  await page.getByRole("button", { name: "Send to phone" }).click();
  const exports = () => page.evaluate(() => (window as unknown as { __exports?: Array<Record<string, unknown>> }).__exports ?? []);
  await expect.poll(async () => (await exports()).length, { message: "the render starts", timeout: 15_000 }).toBe(1);
  const asked = (await exports())[0] as { music?: Record<string, number | string>; segments: Array<{ kind: string; volume?: number }> };
  expect(asked.music).toMatchObject({ path: "/tmp/probe-song.mp3", startSeconds: placed.offset, delaySeconds: placed.at, volume: 0.8, fadeInSeconds: 0.5, fadeOutSeconds: 1.5 });
  expect(Number(asked.music?.playSeconds)).toBeCloseTo(placed.until! - placed.at!, 2);
  const clips = asked.segments.filter((s) => s.kind === "clip");
  expect(clips[0].volume, "the muted clip").toBe(0);
  // The others: the game's sound lowered where the song plays over them, at its own level elsewhere.
  for (const c of clips.slice(1)) expect([0.35, 1]).toContain(c.volume);
  expect(clips.slice(1).some((c) => c.volume === 0.35)).toBe(true);
});

test("highlights: a recruiting tape opens on an intro card, takes a text card, renders wide and switches shape", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store, framed } = await setUp(page, { framing: false });
  await page.getByRole("button", { name: /Recruiting tape/ }).click();
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  type Item = { id: string; kind: string; seconds?: number; card?: { type: string; text?: string; fields?: Record<string, string> } };
  type Doc = { format: string; items: Item[] };
  const doc = () => [...store.rows.values()][0]?.content as unknown as Doc;
  expect(doc().format).toBe("16:9");
  await expect(page.locator('[data-stage-format="16:9"]')).toBeVisible();

  // The intro card comes first, with the player's name and number; the rest is theirs to fill in.
  const intro = page.locator('[data-card-type="intro"]');
  await expect(intro).toHaveCount(1);
  expect(doc().items[0]).toMatchObject({ kind: "card", card: { type: "intro" } });
  expect(doc().items[0].card?.fields?.name).toBeTruthy();
  await intro.getByRole("button").click();
  const position = page.getByRole("textbox", { name: "Position" });
  await position.fill("Guard");
  await position.press("Enter");
  await expect.poll(() => doc().items[0].card?.fields?.position, { timeout: 10_000 }).toBe("Guard");
  await page.getByRole("button", { name: "Increase card length" }).click();
  await expect.poll(() => doc().items[0].seconds, { timeout: 10_000 }).toBe(4.5);
  await expect(page.locator('[data-preview-card]')).toBeVisible({ timeout: 10_000 });
  await shot(page, name("recruiting-intro"));

  // A card of their own words goes in after the clip at the playhead.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Text card" }).click();
  await expect(page.locator('[data-card-type="text"]')).toHaveCount(1);
  const words = page.getByRole("textbox", { name: "Card text" });
  await words.fill("Defense");
  await words.press("Enter");
  await expect.poll(() => doc().items.find((i) => i.card?.type === "text")?.card?.text, { timeout: 10_000 }).toBe("Defense");

  // Rendered wide: the intro card is the first frame, painted at the app's 1280×720.
  await page.route("**/rest/v1/highlight_shares*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "null" }));
  await page.getByRole("button", { name: "Send to phone" }).click();
  const exports = () => page.evaluate(() => (window as unknown as { __exports?: Array<Record<string, unknown>> }).__exports ?? []);
  await expect.poll(async () => (await exports()).length, { message: "the render starts", timeout: 15_000 }).toBe(1);
  const asked = (await exports())[0] as { vertical: boolean; segments: Array<{ kind: string; png_base64?: string; duration_seconds?: number; crop_keyframes?: unknown[] }> };
  expect(asked.vertical).toBe(false);
  expect(asked.segments[0]).toMatchObject({ kind: "image", duration_seconds: 4.5 });
  const png = Buffer.from(asked.segments[0].png_base64!, "base64");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)], "the card's size").toEqual([1280, 720]);
  expect(asked.segments.filter((s) => s.kind === "image")).toHaveLength(3); // intro, text card, end card
  const dialog = page.getByRole("dialog", { name: "Send to your phone" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);

  // Vertical and back: each clip's window is kept, nothing is framed while it's wide.
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: "Vertical 9:16" }).click();
  await expect.poll(() => doc().format, { timeout: 10_000 }).toBe("9:16");
  await expect(page.locator('[data-stage-format="9:16"]')).toBeVisible();
  await page.keyboard.press("Meta+z");
  await expect.poll(() => doc().format, { timeout: 10_000 }).toBe("16:9");
  expect(framed(), "no framing calls").toBe(0);
});

test("highlights: framing a clip over the whole picture: click to place, Start, a point removed and undone", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store, framed } = await setUp(page, { framing: false });
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => tiles(page).count(), { timeout: 30_000 }).toBeGreaterThan(0);
  type Item = { id: string; in: number; out: number; crop: { mode: string; keyframes?: Array<{ t: number; cx: number }> } };
  const stored = () => ([...store.rows.values()][0]?.content as unknown as { items: Item[] }).items;
  const first = tiles(page).first();
  const id = (await first.getAttribute("data-clip-id"))!;
  const item = () => stored().find((i) => i.id === id)!;

  // The Follow lane opens the clip's framing over the whole picture.
  await first.locator("[data-follow]").click();
  const overlay = page.locator("[data-framing-overlay]");
  await expect(overlay).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-stage-format="16:9"]')).toBeVisible();

  // End, then a click on the left: one point, at the clip's end, for the whole clip.
  const box = (await overlay.boundingBox())!;
  await page.getByRole("button", { name: "End", exact: true }).click();
  await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.5);
  await expect.poll(() => item().crop.keyframes?.length ?? 0, { message: "the window is saved", timeout: 10_000 }).toBe(1);
  expect(item().crop.mode).toBe("manual");
  expect(item().crop.keyframes![0].cx).toBeLessThan(0.4);

  // Start, then a click on the right: a pan from the clip's first frame.
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.5);
  await expect.poll(() => item().crop.keyframes?.length ?? 0, { timeout: 10_000 }).toBe(2);
  expect(item().crop.keyframes![0].t).toBeCloseTo(item().in, 3);
  await expect(page.locator("[data-framing-point]")).toHaveCount(2);
  await page.waitForTimeout(400);
  await shot(page, name("framing"));

  // A point selected on the lane and removed; ⌘Z (the project's own undo) brings it back.
  await page.locator("[data-framing-point]").first().click();
  await page.keyboard.press("Delete");
  await expect.poll(() => item().crop.keyframes?.length ?? 0, { timeout: 10_000 }).toBe(1);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => item().crop.keyframes?.length ?? 0, { timeout: 10_000 }).toBe(2);

  // Enter is Done: back to the 9:16 video, the points kept.
  await page.keyboard.press("Enter");
  await expect(overlay).toHaveCount(0);
  expect(item().crop.keyframes?.length).toBe(2);
  await expect(page.locator('[data-stage-format="9:16"]')).toBeVisible();
  expect(framed(), "nothing was sent to be framed").toBe(0);
});

test("highlights: a coach in a club makes a team recap ending on the result, and a player of the game", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  // The club's writes are answered by the helper; its games are the account's own (read with the club's filter swapped).
  await addSecondSpace(page);
  let personalOrg: string | null = null;
  await page.route("**/rest/v1/matches*", async (route) => {
    const url = route.request().url();
    if (!url.includes(OTHER_SPACE.id) || !personalOrg) return route.fallback();
    return route.fallback({ url: url.split(OTHER_SPACE.id).join(personalOrg) });
  });
  await page.route((url) => /\.(mp4|mov|mkv|m4v)$/i.test(url.pathname) && !url.pathname.includes("/headless/fixtures/"), (route) =>
    route.fulfill({ status: 206, headers: { "Content-Range": "bytes 0-0/1000000", "Content-Type": "video/mp4" }, body: "0" }));
  let framed = 0;
  await page.route("**/functions/v1/highlight-frame", (route) => {
    framed++;
    return route.fulfill({ status: 500, body: "" });
  });
  const store = await projectStore(page);
  await page.goto("/highlights");
  await answerNative(page);
  await expect(page.getByRole("heading", { level: 1, name: "Highlights" })).toBeVisible({ timeout: 30_000 });
  const [own] = await selectRows<{ id: string }>(page, "organizations", "id", { is_personal: "true" } as never);
  personalOrg = own.id;
  await switchSpace(page, OTHER_SPACE.name);

  // No "Who are you?" in a club: whose plays is picked in the form, the whole team first.
  await expect(page.getByRole("button", { name: "Plays of" })).toContainText("The whole team", { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Team recap/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Player of the game/ })).toHaveCount(0);
  await shot(page, name("club"));

  // A team recap: the team's plays in the game's order, labels naming the player, the result last.
  await page.getByRole("button", { name: /^Team recap/ }).click();
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => page.locator("[data-clip-id]").count(), { timeout: 30_000 }).toBeGreaterThan(0);
  type Doc = { preset: string; subject: { kind: string }; items: Array<{ kind: string; in?: number; card?: { type: string; score?: string } }> };
  const doc = () => [...store.rows.values()].at(-1)?.content as unknown as Doc;
  expect(doc().preset).toBe("team_recap");
  expect(doc().subject.kind).toBe("team");
  expect(doc().items.at(-1)).toMatchObject({ kind: "card", card: { type: "result" } });
  const ins = doc().items.filter((i) => i.kind === "clip").map((i) => i.in!);
  expect(ins).toEqual([...ins].sort((a, b) => a - b));
  await expect(page.locator('[data-card-type="result"]')).toHaveCount(1);
  await page.waitForTimeout(500);
  await shot(page, name("team-recap"));

  // Back to the list, then one of the team's players: the kinds a coach makes of a player, Player of the game first.
  await page.getByRole("button", { name: "Highlights", exact: true }).click();
  await page.getByRole("button", { name: "New highlight" }).click();
  const dialog = page.getByRole("dialog", { name: "New highlight" });
  // "Plays of" opens a searchable list, the whole team first.
  await dialog.getByRole("button", { name: "Plays of" }).click();
  const playsOf = page.getByRole("listbox", { name: "Plays of" });
  await expect(playsOf.getByRole("option").first()).toHaveText(/The whole team/);
  await expect(page.getByRole("combobox", { name: "Name or number" })).toBeFocused();
  await page.waitForTimeout(300); // the popover settles in
  await shot(page, name("plays-of"));
  await playsOf.getByRole("option").nth(1).click();
  await expect(playsOf).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /^Player of the game/ })).toBeVisible();
  await dialog.getByRole("button", { name: /^Player of the game/ }).click();
  const create = dialog.getByRole("button", { name: "Create highlight" });
  if (await create.isDisabled()) {
    // This player has no game with a play to suggest: try the next one.
    await dialog.getByRole("button", { name: "Plays of" }).click();
    await page.getByRole("listbox", { name: "Plays of" }).getByRole("option").nth(2).click();
  }
  await create.click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect.poll(() => doc()?.preset, { timeout: 15_000 }).toBe("potg");
  expect(doc().subject.kind).toBe("player");
  expect(doc().items[0]).toMatchObject({ kind: "card", card: { type: "potg" } });
  await expect(page.locator('[data-card-type="potg"]')).toHaveCount(1);
  await page.waitForTimeout(500);
  await shot(page, name("potg"));
  expect(framed, "nothing was sent to be framed").toBe(0);
});

test("highlights: Review is the first view: the plays beside the preview, moved, removed and put back, more added, three switches", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store, framed } = await setUp(page, { framing: false });
  await pickView(page, "review");
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });

  const rows = page.locator("[data-review-row]");
  await expect.poll(() => rows.count(), { message: "the video's plays are listed", timeout: 30_000 }).toBeGreaterThan(2);
  await expect(page.locator('[data-view="review"]')).toBeVisible();
  await expect(page.getByRole("radio", { name: "Plays" })).toHaveAttribute("data-state", "on");
  await expect(tiles(page), "no timeline in Review").toHaveCount(0);
  // Primary is the phone in a personal space; the file is the quiet second.
  await expect(page.getByRole("button", { name: "Send to phone" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Save video" })).toBeEnabled();

  type Doc = { items: Array<{ id: string; replay?: unknown }>; labels?: boolean; audio: { gameVolume: number } };
  const doc = () => [...store.rows.values()][0]?.content as unknown as Doc | undefined;
  const order = () => rows.evaluateAll((els) => els.map((e) => e.closest("[data-row-key]")?.getAttribute("data-row-key") ?? ""));
  // The list is the video, item for item, in its order.
  expect(await order()).toEqual(doc()!.items.map((i) => i.id));
  await page.waitForTimeout(600); // the stills settle in
  await shot(page, name("review"));

  // ⌥↓ moves the selected play one down; its menu moves it back up.
  const firstId = (await order())[0];
  await rows.first().click();
  await expect(rows.first()).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(async () => (await order())[1], { message: "⌥↓ moved it down" }).toBe(firstId);
  await rows.nth(1).hover();
  await rows.nth(1).getByRole("button", { name: /^More for / }).click();
  await page.getByRole("menuitem", { name: /^Move up/ }).click();
  await expect.poll(async () => (await order())[0], { message: "Move up put it back" }).toBe(firstId);

  // Dragged two rows down, it lands below them.
  const a = (await rows.nth(0).boundingBox())!;
  const c = (await rows.nth(2).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, c.y + c.height - 4, { steps: 14 });
  await page.mouse.up();
  await expect.poll(async () => (await order()).indexOf(firstId), { message: "the drag moved it down", timeout: 5_000 }).toBeGreaterThan(0);
  await expect.poll(async () => JSON.stringify(doc()!.items.map((i) => i.id)), { message: "the new order is saved", timeout: 10_000 }).toBe(JSON.stringify(await order()));

  // Removed with its ×, put back where it was by the message's Undo.
  const before = await order();
  await rows.first().hover();
  await rows.first().getByRole("button", { name: /^Remove / }).click();
  await expect(rows).toHaveCount(before.length - 1);
  await page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" }).click();
  await expect.poll(order, { message: "Undo puts it back in its place" }).toEqual(before);

  // More of your plays: one added goes into the video.
  const more = page.getByRole("region", { name: "More of your plays" });
  if ((await more.getByRole("button").count()) > 0) {
    await more.getByRole("button", { name: /^Add / }).first().click();
    await expect(rows).toHaveCount(before.length + 1);
  }

  // The three switches change the video, and saving keeps them.
  await page.getByRole("switch", { name: "Slow-mo replay" }).click();
  await expect.poll(() => doc()!.items.filter((i) => i.replay).length, { message: "the best play gets a replay", timeout: 10_000 }).toBe(1);
  await page.getByRole("switch", { name: "Game sound" }).click();
  await expect.poll(() => doc()!.audio.gameVolume, { timeout: 10_000 }).toBe(0);
  await page.getByRole("switch", { name: "Text on plays" }).click();
  await expect.poll(() => doc()!.labels, { timeout: 10_000 }).toBe(false);

  // Playing, the view changes and the video plays on: the preview is the same element in both.
  const play = page.getByRole("button", { name: /^(Play|Pause)$/ });
  await play.click();
  await expect(play).toHaveAccessibleName("Pause");
  await page.getByRole("radio", { name: "Timeline" }).click();
  await expect.poll(() => tiles(page).count(), { message: "the timeline shows" }).toBeGreaterThan(0);
  await expect(play).toHaveAccessibleName("Pause");
  await page.getByRole("radio", { name: "Plays" }).click();
  await expect(rows.first()).toBeVisible();
  await expect(play).toHaveAccessibleName("Pause");
  await play.click();

  // The view is kept: the next highlight opens on Review again.
  await page.reload();
  await answerNative(page);
  await expect(page.locator('[data-view="review"]')).toBeVisible({ timeout: 30_000 });
  expect(framed(), "nothing was sent to be framed").toBe(0);
});

test("highlights: Review at the window's narrowest and in dark mode", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  await setUp(page, { framing: false });
  await pickView(page, "review");
  await page.getByRole("button", { name: "Create highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  const rows = page.locator("[data-review-row]");
  await expect.poll(() => rows.count(), { timeout: 30_000 }).toBeGreaterThan(2);
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.waitForTimeout(600);
  // Nothing in the toolbar is cut off: the switch, the title and both actions fit.
  await expect(page.getByRole("radio", { name: /Plays/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send to phone" })).toBeVisible();
  await shot(page, name("review-1024"));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(300);
  await shot(page, name("review-1024-dark"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
  await shot(page, name("review-dark"));
});

test("highlights: the page offers a highlight per game, the best large, and one click opens it playing in Review", async ({ page, browserName }) => {
  const name = (step: string) => `highlights-${browserName}-${step}`;
  const { store, framed } = await setUp(page, { framing: false });
  await page.keyboard.press("Escape"); // setUp leaves New highlight open
  await expect(page.getByRole("dialog", { name: "New highlight" })).toHaveCount(0);

  // The best game, large, while there is no highlight yet; the others as cards.
  const hero = page.locator("[data-suggestion-hero]");
  await expect(hero).toBeVisible({ timeout: 30_000 });
  await expect(hero.getByRole("button", { name: "Make my highlight" })).toBeVisible();
  await expect(page.getByText(/^Your plays as /)).toBeVisible();
  const heroGame = await hero.getAttribute("data-suggestion-hero");
  await page.waitForTimeout(600); // the stills settle in
  await shot(page, name("landing"));
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.waitForTimeout(300);
  await shot(page, name("landing-1024"));
  await page.emulateMedia({ colorScheme: "dark" });
  await shot(page, name("landing-1024-dark"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });

  // One click: the game recap is made and opens in Review, playing, whatever view was used last.
  await hero.getByRole("button", { name: "Make my highlight" }).click();
  await expect(page).toHaveURL(/\/highlights\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect(page.locator('[data-view="review"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^(Play|Pause)$/ })).toHaveAccessibleName("Pause", { timeout: 15_000 });
  type Doc = { preset: string; games: Array<{ matchId: string }> };
  const made = () => [...store.rows.values()][0]?.content as unknown as Doc | undefined;
  expect(made()?.preset).toBe("game_recap");
  expect(made()?.games.map((g) => g.matchId)).toEqual([heroGame]);
  await page.getByRole("button", { name: /^(Play|Pause)$/ }).click();

  // Back on the page: that game isn't offered again, and the highlight is under Your highlights.
  await page.goto("/highlights");
  await answerNative(page);
  await page.getByRole("option").first().click(); // who the account is isn't kept in this spec
  await expect(page.getByRole("region", { name: "Your highlights" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`[data-suggestion="${heroGame}"], [data-suggestion-hero="${heroGame}"]`)).toHaveCount(0);
  await expect(page.locator("[data-suggestion-hero]"), "no hero once there's a highlight").toHaveCount(0);
  await page.waitForTimeout(600);
  await shot(page, name("landing-library"));
  expect(framed(), "nothing was sent to be framed").toBe(0);
});
