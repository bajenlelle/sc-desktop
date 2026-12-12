/**
 * Headless UI harness (docs/headless-ui.md): what every spec shares. Importing
 * this reads apps/desktop/.env.headless (HEADLESS_* only; the shell wins), so
 * the config, the global setup and the specs see the same port and account.
 * The default export is the global setup: one sign-in per run, saved as the
 * storage state every test starts from.
 *
 * Specs import `test` and `expect` from here, not from @playwright/test: this
 * `test` fails a test whose page logged a `headless:` line (an unmocked or
 * native Tauri call, even one the app swallowed) or threw an uncaught error.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as sidebarFs from "node:fs";
import { test as base, expect, webkit, type Locator, type Page, type Request, type Route } from "@playwright/test";
import { loadEnv } from "vite";
import type { GeniusFixture } from "@scoutable/shared/lib/genius";
import type { SeasonPayload } from "@scoutable/shared/lib/season-payload";

const HERE = path.dirname(fileURLToPath(import.meta.url));
Object.assign(process.env, loadEnv("headless", path.dirname(HERE), "HEADLESS_"));

export const PORT = Number(process.env.HEADLESS_PORT || 1430);
export const BASE_URL = `http://localhost:${PORT}`;
export const OUT_DIR = path.join(HERE, "out");
export const STATE_FILE = path.join(OUT_DIR, `state-${PORT}.json`);

/**
 * Who owns what a spec writes on the shared staging account: this worktree's
 * port and this worker's slot, `headless-<port>-<slot>`. The slot is
 * Playwright's parallelIndex (0 … workers-1): no two workers that run at the
 * same time share one, and a worker that replaces a crashed one takes its
 * slot, so its sweeps clear what the crashed one left. Outside a worker (the
 * global setup) it is 0.
 */
export const SLOT = Number(process.env.TEST_PARALLEL_INDEX ?? 0);
export const OWNER = `headless-${PORT}-${SLOT}`;

/**
 * Page errors that are the browser's, not the app's. PostHog's config fetch
 * is refused by WebKit's CORS checks on localhost; the app never sees it.
 * WebKit raises "ResizeObserver loop completed with undelivered notifications"
 * as an error event when an observer's callback changes layout (the Add clips
 * chips row measures its fade edges); it is a notice, and the app's Sentry
 * ignores it too (src/lib/sentry.ts).
 */
const BROWSER_NOISE = [/posthog\.com\/.*access control checks/, /ResizeObserver loop/];

/** The app's Supabase requests still in flight, per page (waitForQuiet). */
const inFlight = new WeakMap<Page, Set<Request>>();

function trackSupabaseReads(page: Page): void {
  const open = new Set<Request>();
  inFlight.set(page, open);
  const isSupabase = (r: Request) => r.url().includes(".supabase.co/");
  page.on("request", (r) => { if (isSupabase(r)) open.add(r); });
  page.on("requestfinished", (r) => open.delete(r));
  page.on("requestfailed", (r) => open.delete(r));
}

/**
 * Waits until the app has had no Supabase request in flight for 300 ms (at
 * most 15 s). Call it before a full page load or reload: WebKit reports each
 * fetch a navigation cancels as a page error ("… due to access control
 * checks"), which the shared `test` fails on; the app itself never reloads.
 */
export async function waitForQuiet(page: Page): Promise<void> {
  const open = inFlight.get(page);
  if (!open) return;
  const until = Date.now() + 15_000;
  let quietSince = open.size === 0 ? Date.now() : 0;
  while (Date.now() < until) {
    if (open.size > 0) quietSince = 0;
    else if (quietSince === 0) quietSince = Date.now();
    else if (Date.now() - quietSince >= 300) return;
    await page.waitForTimeout(50);
  }
  throw new Error(`headless: ${open.size} Supabase request(s) still open after 15 s: ${[...open].map((r) => r.url().slice(0, 120)).join(", ")}`);
}

/*
 * Running alone. Most tests only read the shared account, or write rows named
 * by their own OWNER, so they run side by side in several workers. A few
 * change what every other test sees (archive a game, link a game to the test
 * video, put labels on a game's plays): those carry the tag `@alone` (on the
 * test, or on its describe) and run with no other test of this worktree's run
 * in flight. Tests that only see each other's writes (presets, which the whole
 * space lists; reports, found by the made-up league's team ids) carry
 * `@alone:<group>` instead: one test of the group at a time, beside
 * everything else. Every test holds the account lock, shared or alone, for its
 * whole length, hooks included: a lock directory in the system's temp folder,
 * one file per holder named by its process, so a holder that died (a killed
 * worker, a stopped run) is noticed and cleared. An alone test that is waiting
 * keeps new tests from starting, so it never waits on a stream of short ones.
 */
const LOCK_DIR = path.join(tmpdir(), `scoutable-headless-lock-${PORT}`);
const ALONE_FILE = path.join(LOCK_DIR, "alone");

function holderAlive(file: string): boolean {
  let pid = 0;
  try {
    pid = Number(readFileSync(file, "utf8").split(" ")[0]);
  } catch {
    return false; // Gone between the listing and the read.
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** True when the file is held by a live process; a dead holder's file is removed. */
function heldByLive(file: string): boolean {
  if (!existsSync(file)) return false;
  if (holderAlive(file)) return true;
  rmSync(file, { force: true });
  return false;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Takes `file` once no live process holds it. */
async function takeFile(file: string, stamp: string): Promise<void> {
  for (;;) {
    try {
      writeFileSync(file, stamp, { flag: "wx" });
      return;
    } catch {
      heldByLive(file);
      await pause(200);
    }
  }
}

async function takeAccountLock(tags: readonly string[], title: string): Promise<() => void> {
  sidebarFs.mkdirSync(LOCK_DIR, { recursive: true });
  const stamp = `${process.pid} ${title}`;
  if (tags.includes("@alone")) {
    await takeFile(ALONE_FILE, stamp);
    // Wait for the tests already running to finish; new ones wait on ALONE_FILE.
    while (sidebarFs.readdirSync(LOCK_DIR).some((f) => f.startsWith("shared-") && heldByLive(path.join(LOCK_DIR, f)))) await pause(200);
    return () => rmSync(ALONE_FILE, { force: true });
  }
  // A group's turn first, then a place beside the others (never the other way round, so nothing waits in a circle).
  const groups = tags.filter((t) => t.startsWith("@alone:")).map((t) => path.join(LOCK_DIR, `group-${t.slice("@alone:".length)}`));
  for (const group of groups) await takeFile(group, stamp);
  const releaseGroups = () => groups.forEach((group) => rmSync(group, { force: true }));
  const mine = path.join(LOCK_DIR, `shared-${process.pid}`);
  for (;;) {
    if (heldByLive(ALONE_FILE)) {
      await pause(200);
      continue;
    }
    writeFileSync(mine, stamp);
    // An alone test may have taken its file between the check and the write: let it go first.
    if (!heldByLive(ALONE_FILE)) {
      return () => {
        rmSync(mine, { force: true });
        releaseGroups();
      };
    }
    rmSync(mine, { force: true });
  }
}

export const test = base.extend<{ accountLock: void; headlessProblems: void }>({
  accountLock: [
    async ({}, use, testInfo) => {
      const release = await takeAccountLock(testInfo.tags, testInfo.titlePath.join(" › "));
      try {
        await use();
      } finally {
        release();
      }
    },
    // The wait for the lock is not the test's: it has its own, long timeout.
    { auto: true, timeout: 20 * 60_000 },
  ],
  headlessProblems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        if (message.text().startsWith("headless:")) problems.push(`console.${message.type()}: ${message.text()}`);
      });
      page.on("pageerror", (error) => {
        if (!BROWSER_NOISE.some((noise) => noise.test(error.message))) problems.push(`pageerror: ${error.message}`);
      });
      trackSupabaseReads(page);
      await use();
      // A spec's route handler can still be waiting on route.fetch() when its test ends (more often with
      // several workers): that fetch then throws outside any test and takes the worker down. Let it go quietly.
      await page.unrouteAll({ behavior: "ignoreErrors" });
      if (problems.length > 0) {
        throw new Error(`headless: the page reported ${problems.length} problem(s):\n${problems.join("\n")}`);
      }
    },
    { auto: true },
  ],
});
export { expect };

/** The Main navigation is visible: the app is signed in and past its loading screens. */
const signedInTitle = (page: Page) => page.getByRole("navigation", { name: "Main" });

/** Signs in through the real login form with the staging test account from .env.headless. */
export async function signIn(page: Page): Promise<void> {
  const email = process.env.HEADLESS_EMAIL;
  const password = process.env.HEADLESS_PASSWORD;
  if (!email || !password) {
    throw new Error("headless: set HEADLESS_EMAIL and HEADLESS_PASSWORD in apps/desktop/.env.headless (docs/headless-ui.md)");
  }
  await page.goto("/auth/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // A space with no team answer asks "Which team do you coach?" once after sign-in.
  // The modal hides the page from the accessibility tree, so answer it first: Skip
  // is an answer the app keeps per space, so later specs never see the prompt.
  const skipTeam = page.getByRole("button", { name: "Skip for now" });
  if (await skipTeam.waitFor({ state: "visible", timeout: 10_000 }).then(() => true, () => false)) {
    await skipTeam.click();
  }
  await expect(signedInTitle(page), "signed in").toBeVisible({ timeout: 30_000 });
}

/** A full-page screenshot at headless/out/<port>-<name>.png; returns its path. */
export async function shot(page: Page, name: string): Promise<string> {
  const file = path.join(OUT_DIR, `${PORT}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

/**
 * Opens the first game in the Library and waits for its page: the Game view
 * when its video plays here and it is synced, else Details (a staging game's
 * video is usually on another computer), which is a game page all the same.
 * With `shotLibraryAs`, the loaded Library is screenshotted first under that
 * name. Returns the opened game's title as its Library row shows it.
 */
export async function openFirstGame(page: Page, options: { shotLibraryAs?: string } = {}): Promise<string> {
  await page.goto("/matches");
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible();
  const first = page.locator('a[href^="/matches/"]').first();
  await expect(first, "the test account has a game").toBeVisible();
  // The row's first text is the game's title (components/match-row.tsx).
  const title = (await first.locator("[data-game-title]").innerText()).trim();
  if (options.shotLibraryAs) await shot(page, options.shotLibraryAs);
  await first.click();
  await expect(page.getByRole("radiogroup", { name: "View" })).toBeVisible({ timeout: 30_000 });
  return title;
}

/**
 * Runs `body` in the page with one of the app's own modules (`/src/...`, the
 * same Vite URL the app imports, so the same signed-in Supabase client). For
 * setup and cleanup a spec can't reach through the UI, never for what it tests.
 */
export async function withAppModule<A, R>(page: Page, modulePath: string, body: string, arg: A): Promise<R> {
  return page.evaluate(
    async ({ modulePath, body, arg }) => {
      const mod = await import(/* @vite-ignore */ modulePath);
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      return new Function("mod", "arg", `return (async () => { ${body} })()`)(mod, arg);
    },
    { modulePath, body, arg },
  ) as Promise<R>;
}

/**
 * /playlists with its list loaded; stays put when already there. Leaving a page
 * while it still loads cancels its requests, and WebKit reports each cancelled
 * Supabase fetch as a page error ("… due to access control checks").
 */
export async function openPlaylists(page: Page): Promise<void> {
  if (new URL(page.url(), BASE_URL).pathname !== "/playlists" || page.url() === "about:blank") await page.goto("/playlists");
  // The list loads after the toolbar: a new playlist added before that would be dropped.
  await expect(page.locator("[data-playlist-id]").or(page.getByText("No playlists yet")).first()).toBeVisible({ timeout: 30_000 });
}

/** The account's own playlists whose names start with `prefix` (this worker's `headless-<port>-<slot> `, OWNER), deleted. Returns their names. */
export async function deletePlaylistsNamed(page: Page, prefix: string): Promise<string[]> {
  if (!prefix.startsWith(`${OWNER} `)) throw new Error(`headless: refusing to delete playlists outside "${OWNER} "`);
  if (page.url() === "about:blank") await openPlaylists(page);
  return withAppModule(page, "/src/lib/supabase/client.ts", `
    const sb = mod.createClient();
    const { data: u } = await sb.auth.getUser();
    if (!u.user) throw new Error("headless: not signed in");
    const { data, error } = await sb.from("playlists").delete().eq("user_id", u.user.id).like("name", arg + "%").select("name");
    if (error) throw new Error("headless: " + error.message);
    return (data ?? []).map((p) => p.name);
  `, prefix);
}

/** Reads rows through the app's signed-in client (read-only checks of what the UI saved). */
export async function selectRows<T = Record<string, unknown>>(
  page: Page,
  table: string,
  columns: string,
  eq: Record<string, string | number>,
): Promise<T[]> {
  return withAppModule(page, "/src/lib/supabase/client.ts", `
    let q = mod.createClient().from(arg.table).select(arg.columns);
    for (const [k, v] of Object.entries(arg.eq)) q = q.eq(k, v);
    const { data, error } = await q;
    if (error) throw new Error("headless: " + error.message);
    return data;
  `, { table, columns, eq });
}

/** A row of the Add clips list as text: everything it says, and its event badge. */
export interface SheetRowText { text: string; badge: string }

/**
 * Calls `visit` with the rows in the DOM at the top of the Add clips list and
 * after each step of 80% of the list's height down it, until a step no longer
 * moves it (the bottom; the last position is visited once more, after a step
 * that stayed put, for rows that arrive late). Stops at once when `visit`
 * returns true, and says so. Only the rows near the viewport are in the DOM,
 * and nothing here assumes how tall a row is. Without a stop the list is left
 * at the top.
 */
async function walkSheetList(sheet: Locator, visit: (grid: Locator) => Promise<boolean | void>): Promise<boolean> {
  await expect(sheet, "the Add clips sheet is open").toBeVisible();
  const grid = sheet.getByRole("grid", { name: "Events" });
  // A list with no plays (or no match for the filters) has no grid: nothing to visit.
  if ((await grid.count()) === 0) return false;
  // The grid's parent is what scrolls. A scroll is followed by two frames, so the list has drawn what it moved to.
  const scroller = grid.locator("xpath=..");
  const scroll = (to: number | "step") =>
    scroller.evaluate(async (el, to) => {
      el.scrollTop = to === "step" ? el.scrollTop + Math.max(1, Math.floor(el.clientHeight * 0.8)) : to;
      await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      return el.scrollTop;
    }, to);
  let at = await scroll(0);
  if (await visit(grid)) return true;
  for (;;) {
    const next = await scroll("step");
    if (await visit(grid)) return true;
    if (next === at) break;
    at = next;
  }
  await scroll(0);
  return false;
}

/**
 * Every row of the Add clips list by key, in list order, read by scrolling the
 * list through and back to the top: only rows near the viewport are in the DOM.
 * Empty when the list has no rows (wait for "Loading plays…" first). Call it
 * with no popover open (an open one hides the sheet from role queries).
 */
export async function readSheetRows(sheet: Locator): Promise<Map<string, SheetRowText>> {
  const rows = new Map<string, SheetRowText>();
  await walkSheetList(sheet, async (grid) => {
    const seen = await grid.locator("[role=row][data-row-key]").evaluateAll((els) =>
      els.map((el) => ({
        key: el.getAttribute("data-row-key")!,
        text: el.textContent ?? "",
        // The event's word: its cell carries it as a title (the row's first), whether or not the row is wide enough to show it.
        badge: el.querySelector("span[title]")?.getAttribute("title") ?? "",
      })),
    );
    for (const { key, ...row } of seen) if (!rows.has(key)) rows.set(key, row);
  });
  return rows;
}

/** Scrolls the Add clips list until the row with this key is in the DOM, and returns it. Throws when no row has the key. */
export async function sheetRow(sheet: Locator, key: string): Promise<Locator> {
  const row = sheet.getByRole("grid", { name: "Events" }).locator(`[role=row][data-row-key=${JSON.stringify(key)}]`);
  // Where the list is already scrolled to may have it: no need to move then.
  if ((await row.count()) > 0) return row;
  const found = await walkSheetList(sheet, async () => (await row.count()) > 0);
  if (!found) throw new Error(`headless: the Add clips list has no row ${key}`);
  return row;
}

/**
 * On /playlists: a new playlist named `name` (the toolbar's New playlist and
 * the inline name field), then Add clips with the given Events rows ticked
 * (`rowKeys`, `<matchId>:<eventId>`), or else the first `count`, and the
 * sheet closed. Returns the playlist's row keys in the editor.
 */
export async function newPlaylistWithClips(
  page: Page,
  name: string,
  options: { count?: number; pick?: (rowKeys: string[]) => Promise<string[]> | string[] } = {},
): Promise<string[]> {
  await openPlaylists(page);
  await expect(listNewPlaylist(page)).toBeEnabled({ timeout: 30_000 });
  await listNewPlaylist(page).click();
  const field = page.locator("input:focus");
  await field.fill(name);
  await field.press("Enter");
  await expect(page.locator("[data-playlist-id]").filter({ hasText: name }), "the new playlist is in the list").toBeVisible();
  const addClips = page.getByRole("button", { name: "Add clips", exact: true }).first();
  await expect(addClips).toBeVisible({ timeout: 15_000 });
  await addClips.click();
  const sheet = page.getByRole("dialog");
  const grid = sheet.getByRole("grid", { name: "Events" });
  await expect(grid.getByRole("row").first()).toBeVisible({ timeout: 30_000 });
  const all = [...(await readSheetRows(sheet)).keys()];
  const keys = options.pick ? await options.pick(all) : all.slice(0, options.count ?? 2);
  expect(keys.length, "Add clips lists the rows the spec wants").toBeGreaterThan(0);
  await addSheetRows(sheet, keys);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  const editorRows = page.locator("[role=row][data-row-key]");
  await expect(editorRows).toHaveCount(keys.length);
  return keys;
}

/** The selection's bar: the count line over a list of plays while plays are selected (the game view, Teams' Plays, Add clips), or the editor's pill. */
export const selectionPill = (scope: Page | Locator) => scope.getByRole("toolbar", { name: "Selection" });

/**
 * In Add clips: selects these rows (⌘-click, as a coach does) and adds them with the selection bar's Add, which
 * lets go of the selection. Each row is reached by scrolling the windowed list (sheetRow).
 */
export async function addSheetRows(sheet: Locator, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    const row = await sheetRow(sheet, key);
    // The clock, left of everything a press on the row could hit instead (labels, +).
    await row.locator("span.nums").first().click({ modifiers: ["Meta"] });
    await expect(row).toHaveAttribute("aria-selected", "true");
  }
  const pill = selectionPill(sheet);
  await expect(pill).toContainText(String(keys.length));
  await pill.getByRole("button", { name: /^Add \d+ plays? to / }).click();
  await expect(pill).toBeHidden();
}

/** This worktree's test video: what the dialog mock picks for Locate file…. */
export const FIXTURE_VIDEO = path.join(HERE, "fixtures", "game.mp4");

/**
 * The open link's journal, written before Locate file… changes a staging game
 * and removed once the game's own video_url is back. It lives in the system's
 * temp folder: anything under apps/desktop is in Vite's watch, and removing a
 * file there reloads the open page (mid-test, that cancels the app's own
 * requests); out/ is also emptied when a run starts.
 */
export const VIDEO_LINK_JOURNAL = path.join(tmpdir(), `scoutable-headless-video-link-${PORT}-${SLOT}.json`);

/** A game linked to the test video for a spec, and what to put back. */
export interface FixtureLink {
  matchId: string;
  previous: string | null;
}

/**
 * Links the game on the editor's stage to this worktree's test video through
 * the player's "Locate file…" (the dialog mock picks FIXTURE_VIDEO). Before
 * the click it notes the game's own video_url, journals it, and hands the link
 * to `track`, so afterEach can restore it even when a wait below fails.
 * Refuses a game already pointing at a fixture (another worktree's link, or a
 * crashed run whose journal is gone). Pair with restoreGameVideo in afterEach
 * and restoreJournalledVideoLink in beforeEach.
 */
export async function linkStageGameToFixture(page: Page, matchId: string, track: (link: FixtureLink) => void): Promise<FixtureLink> {
  const [before] = await selectRows<{ video_url: string | null }>(page, "matches", "video_url", { id: matchId });
  expect(before, "the game is readable").toBeTruthy();
  expect(before.video_url ?? "", "the game isn't already linked to a headless fixture").not.toContain("/headless/fixtures/");
  const link: FixtureLink = { matchId, previous: before.video_url };
  writeFileSync(VIDEO_LINK_JOURNAL, JSON.stringify(link));
  track(link);
  await page.getByRole("button", { name: "Locate file…" }).click();
  await expect(page.getByText("This game's video file can't be found")).toBeHidden({ timeout: 15_000 });
  await expect(async () => {
    const [after] = await selectRows<{ video_url: string | null }>(page, "matches", "video_url", { id: matchId });
    expect(after.video_url).toBe(FIXTURE_VIDEO);
  }).toPass({ timeout: 10_000 });
  return link;
}

/**
 * Puts a linked game's own video_url back, only while it still points at this
 * worktree's test video, then removes the journal. Throws when that
 * compare-and-set matched nothing and the game doesn't hold its own value
 * either (someone else changed it meanwhile).
 */
export async function restoreGameVideo(page: Page, link: FixtureLink): Promise<void> {
  if (page.url() === "about:blank") await openPlaylists(page);
  const restored = await withAppModule<FixtureLink & { linked: string }, number>(page, "/src/lib/supabase/client.ts", `
    const { data, error } = await mod.createClient().from("matches").update({ video_url: arg.previous })
      .eq("id", arg.matchId).eq("video_url", arg.linked).select("id");
    if (error) throw new Error("headless: " + error.message);
    return data.length;
  `, { ...link, linked: FIXTURE_VIDEO });
  if (restored === 0) {
    // Nothing matched: fine only if the link never landed (a failure before the write).
    const [now] = await selectRows<{ video_url: string | null }>(page, "matches", "video_url", { id: link.matchId });
    if (now?.video_url !== link.previous) {
      throw new Error(`headless: couldn't restore ${link.matchId}: its video_url is ${JSON.stringify(now?.video_url)}, not this worktree's fixture or ${JSON.stringify(link.previous)}`);
    }
  }
  rmSync(VIDEO_LINK_JOURNAL, { force: true });
}

/** A link a crashed run left in the journal, restored; for beforeEach. Returns it, or null. */
export async function restoreJournalledVideoLink(page: Page): Promise<FixtureLink | null> {
  if (!existsSync(VIDEO_LINK_JOURNAL)) return null;
  const link = JSON.parse(readFileSync(VIDEO_LINK_JOURNAL, "utf8")) as FixtureLink;
  await restoreGameVideo(page, link);
  return link;
}

/** The id of the account's playlist named `name`, from its row in the playlist list. */
export async function playlistIdNamed(page: Page, name: string): Promise<string> {
  const id = await page.locator("[data-playlist-id]").filter({ hasText: name }).first().getAttribute("data-playlist-id");
  expect(id, `the playlist list has "${name}"`).toBeTruthy();
  return id!;
}

/**
 * A point on the open sheet's dim scrim: beside the sheet if there is room,
 * else under it, never in the title-bar strip.
 */
export async function sheetScrimPoint(page: Page): Promise<{ x: number; y: number }> {
  const box = await page.locator("[data-slot=sheet-content]").boundingBox();
  if (!box) throw new Error("headless: no sheet is open");
  const viewport = page.viewportSize()!;
  if (box.x >= 12) return { x: box.x / 2, y: box.y + box.height / 2 };
  const below = viewport.height - (box.y + box.height);
  if (below >= 8) return { x: viewport.width / 2, y: box.y + box.height + below / 2 };
  throw new Error("headless: the sheet leaves no scrim to click");
}

/** A name for something a spec creates on the shared account: `headless-<port>-<slot> <what>` (OWNER). */
export const owned = (what: string) => `${OWNER} ${what}`;

/** What a play row of the game view's list is, as a selector: not a period header, not a marker row (those are buttons). */
export const PLAY_ROW = 'div[data-row-key]:not([data-row-key^="period:"])';

/** The play rows of the game view's list (not the period headers or the marker rows). */
export const playRows = (page: Page) => page.getByRole("list", { name: "Plays" }).locator(PLAY_ROW);

/**
 * Opens the Library's nth game from inside the app (the toolbar's Library
 * button when there is one, so the app's session memory survives; a load of
 * /matches otherwise) and waits for its page. Returns its id and title.
 */
export async function openLibraryGame(page: Page, index: number): Promise<{ id: string; title: string }> {
  const library = page.locator("header").getByRole("button", { name: "Games", exact: true });
  if (await library.isVisible()) await library.click();
  // Already loaded at /matches (a spec's cleanup ran there): no second load.
  else if (new URL(page.url(), BASE_URL).pathname !== "/matches" || !page.url().startsWith(BASE_URL)) await page.goto("/matches");
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible({ timeout: 30_000 });
  const row = page.locator('a[href^="/matches/"]').nth(index);
  await expect(row, `the test account has a game at Games row ${index}`).toBeVisible({ timeout: 30_000 });
  const id = (await row.getAttribute("href"))!.replace("/matches/", "");
  const title = (await row.locator("[data-game-title]").innerText()).trim();
  await row.click();
  await expect(page.getByRole("radiogroup", { name: "View" })).toBeVisible({ timeout: 30_000 });
  return { id, title };
}

/** Puts the open game on its Game view (a staging game usually opens on Details) and waits for the play list. */
export async function showGameView(page: Page): Promise<void> {
  const game = page.getByRole("radio", { name: "Game" });
  if ((await game.getAttribute("aria-checked")) !== "true") await game.click();
  await expect(game).toHaveAttribute("aria-checked", "true");
  await expect(playRows(page).first()).toBeVisible({ timeout: 30_000 });
}

/**
 * In the game view, makes a new playlist the "Adding to" target through the
 * toolbar's picker (its search field names the new playlist).
 */
export async function chooseNewTarget(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: /^(Choose the playlist to add plays to|Adding to .*\. Change playlist)$/ }).click();
  await page.getByPlaceholder("Search or create…").fill(name);
  await page.getByRole("button", { name: `Create “${name}”` }).click();
  await expect(page.getByRole("button", { name: `Adding to ${name}. Change playlist` })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
}

/** The count chip of the toolbar's "Adding to {name}" control, on its own (the control's text also holds the name). */
export const addingCount = (page: Page, name: string) =>
  page.getByRole("button", { name: `Adding to ${name}. Change playlist` }).locator("span").last();

/**
 * Deletes the test account's playlists with exactly these names through the
 * app's own signed-in Supabase client (Vite serves its modules). For a spec's
 * cleanup: every name must be this worker's (`owned(…)`, `headless-<port>-<slot> …`),
 * anything else is refused. Returns how many went.
 */
export async function deleteOwnedPlaylists(page: Page, names: readonly string[]): Promise<number> {
  const outside = names.filter((n) => !n.startsWith(`${OWNER} `));
  if (outside.length > 0) throw new Error(`headless: refusing to delete playlists outside "${OWNER} …": ${outside.join(", ")}`);
  if (!page.url().startsWith(BASE_URL)) await page.goto("/matches");
  return page.evaluate(async (names) => {
    const { createClient } = await import("/src/lib/supabase/client.ts" as string);
    const sb = createClient();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) throw new Error("headless: not signed in for the cleanup");
    const { data, error } = await sb.from("playlists").delete().eq("user_id", auth.user.id).in("name", names).select("id");
    if (error) throw new Error(`headless: cleanup failed: ${error.message}`);
    return (data ?? []).length;
  }, [...names]);
}

/** The clips of the test account's playlist of that name, as the server holds them; null when there is no such playlist. */
export async function playlistClips(page: Page, name: string): Promise<{ matchId: string; eventId: number }[] | null> {
  return page.evaluate(async (name) => {
    const { createClient } = await import("/src/lib/supabase/client.ts" as string);
    const sb = createClient();
    const { data: auth } = await sb.auth.getUser();
    const { data, error } = await sb
      .from("playlists")
      .select("id, playlist_clips(item_type, match_id, event_id, position)")
      .eq("user_id", auth.user!.id)
      .eq("name", name);
    if (error) throw new Error(`headless: playlist read failed: ${error.message}`);
    if (!data || data.length === 0) return null;
    const rows = (data[0].playlist_clips ?? []) as { item_type: string; match_id: string; event_id: number; position: number }[];
    return rows
      .filter((r) => r.item_type === "clip")
      .sort((a, b) => a.position - b.position)
      .map((r) => ({ matchId: r.match_id, eventId: r.event_id }));
  }, name);
}

/**
 * The helpers below write through the app's own signed-in Supabase client, in
 * the page: the module Vite serves the app (lib/supabase/client.ts), so it is
 * the same instance and session. The page has to be on the app's origin first.
 */
async function onAppOrigin(page: Page): Promise<void> {
  if (!page.url().startsWith(BASE_URL)) await page.goto("/");
}

/**
 * Creates a playlist in the active space (the first one the account belongs
 * to when none is stored) and returns its id. Name it `headless-<port>-<slot> …` and
 * delete it in the same spec (deleteOwnRowsNamed).
 */
export async function createPlaylist(page: Page, name: string): Promise<string> {
  await onAppOrigin(page);
  return page.evaluate(async (playlistName) => {
    const { createClient } = await import("/src/lib/supabase/client.ts" as string);
    const sb = createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) throw new Error("headless: not signed in");
    let orgId = localStorage.getItem("scoutable_active_org_id");
    if (!orgId) {
      const { data } = await sb.from("org_memberships").select("org_id").eq("user_id", user.id).limit(1);
      orgId = data?.[0]?.org_id ?? null;
    }
    const { data, error } = await sb.from("playlists").insert({ user_id: user.id, name: playlistName, org_id: orgId }).select("id").single();
    if (error || !data) throw new Error(`headless: couldn't create the playlist: ${error?.message}`);
    return data.id as string;
  }, name);
}

/**
 * Deletes the signed-in account's rows in `table` (playlists, filter_presets)
 * whose name starts with `prefix`: a spec's own `headless-<port>-<slot> …` rows, in
 * its afterEach, so a failed run leaves nothing behind. Returns how many.
 */
export async function deleteOwnRowsNamed(page: Page, table: "playlists" | "filter_presets", prefix: string): Promise<number> {
  if (!prefix.startsWith(`${OWNER} `)) throw new Error(`headless: only delete what this worker created (${OWNER} …)`);
  await onAppOrigin(page);
  return page.evaluate(async ({ table, prefix }) => {
    const { createClient } = await import("/src/lib/supabase/client.ts" as string);
    const sb = createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return 0;
    const { data, error } = await sb.from(table).delete().eq("user_id", user.id).like("name", `${prefix}%`).select("id");
    if (error) throw new Error(`headless: couldn't delete ${table}: ${error.message}`);
    return (data ?? []).length;
  }, { table, prefix });
}

/** The names of the signed-in account's rows in `table` that start with `prefix` (to wait on a write). */
export async function ownRowNames(page: Page, table: "playlists" | "filter_presets", prefix: string): Promise<string[]> {
  return page.evaluate(async ({ table, prefix }) => {
    const { createClient } = await import("/src/lib/supabase/client.ts" as string);
    const sb = createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return [];
    const { data } = await sb.from(table).select("name").eq("user_id", user.id).like("name", `${prefix}%`);
    return ((data ?? []) as { name: string }[]).map((r) => r.name).sort();
  }, { table, prefix });
}

/** The Add clips sheet (it is a dialog; so are the popovers opened inside it). */
export const addClipsSheet = (page: Page) =>
  page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Add clips", exact: true }) });

/**
 * Goes to a sidebar page the way a coach does, without a full page load
 * (see waitForQuiet). Already on that page (the app opens on Playlists, where
 * a press on its row hides the list instead), it loads the page afresh, so it
 * reads what was made since.
 */
export async function goViaSidebar(page: Page, link: "Playlists" | "Games" | "Teams"): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" });
  const row = nav.getByRole("link", { name: link, exact: true });
  if (!page.url().startsWith(BASE_URL) || !(await nav.isVisible()) || (await row.getAttribute("aria-current")) === "page") {
    await waitForQuiet(page);
    await page.goto(link === "Games" ? "/matches" : link === "Playlists" ? "/playlists" : "/teams");
    return;
  }
  await row.click();
}

/**
 * Forgets where the coach was on this computer: the page the app reopens on
 * (`scoutable_last_page:*`) and every list of what was opened last
 * (`scoutable_recent_opens:*`), from which Playlists reopens the playlist
 * opened last. For a spec that needs a fresh start: the app opening on
 * Playlists, and Playlists loading with nothing open. Goes to the app first
 * when the page is elsewhere.
 */
export async function forgetLastPlaces(page: Page): Promise<void> {
  await onAppOrigin(page);
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("scoutable_last_page:") || key.startsWith("scoutable_recent_opens:")) localStorage.removeItem(key);
    }
  });
}

/**
 * Opens the playlist on a freshly loaded Playlists page and its Add clips
 * sheet; returns the sheet. The sheet reads the plays of the games it shows
 * itself, so nothing the page loads replaces them; the fresh load starts each
 * spec with no plays in memory (the app's plays cache lives in the page).
 */
export async function openAddClips(page: Page, playlistId: string) {
  await waitForQuiet(page);
  await page.goto("/playlists");
  const row = page.locator(`[data-playlist-id="${playlistId}"]`).first();
  await expect(row, "the spec's playlist is listed").toBeVisible({ timeout: 30_000 });
  await row.click();
  await page.getByRole("button", { name: "Add clips", exact: true }).first().click();
  const sheet = addClipsSheet(page);
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The sheet's count line: how many plays the filters leave. */
export async function eventCount(sheet: Locator): Promise<number> {
  // The count line: "432 plays", or "24 of 432 plays" while filters narrow the list; "· 1 clip" after it for the coach's own clips.
  const text = await sheet.getByText(/^\d+ (of \d+ )?plays?( · \d+ clips?)?$/).innerText();
  return Number(text.split(" ")[0]);
}

/**
 * Waits until the chosen games' plays are listed: no "Loading plays…" and at
 * least one event. Only for filters that leave some plays.
 */
export async function waitForPlays(sheet: Locator): Promise<number> {
  await expect(sheet.getByText("Loading plays…")).toBeHidden({ timeout: 30_000 });
  await expect.poll(() => eventCount(sheet), { message: "the chosen games' plays are listed", timeout: 30_000 }).toBeGreaterThan(0);
  return eventCount(sheet);
}

/** The Game picker's trigger (its accessible name is "Game"; its text is the choice). */
export const gameTrigger = (sheet: Locator) => sheet.getByRole("button", { name: "Game", exact: true });

/** Picks one game alone in the Game picker (a row press) and waits for its plays. */
export async function pickOnlyGame(page: Page, sheet: Locator, title: string): Promise<void> {
  await gameTrigger(sheet).click();
  const list = page.getByRole("listbox", { name: "Games" });
  await expect(list).toBeVisible();
  await page.getByRole("combobox", { name: "Search games or teams" }).fill(title);
  const option = list.getByRole("option").filter({ hasText: title }).first();
  await expect(option, `the test account has the game "${title}"`).toBeVisible();
  // The row's middle is its title: pressing it picks that game alone (the checkbox is on the left).
  await option.getByText(title, { exact: true }).click();
  await expect(list).toBeHidden();
  await expect(gameTrigger(sheet)).toHaveText(title);
  await waitForPlays(sheet);
}

// ---------------------------------------------------------------------------
// The filter bar over every list of plays (components/plays/plays-filter-bar.tsx): the scope, Filter and
// Presets; the event chips ("Event type"); a token per filter that is on ("Filters on").

/** The bar's Filter button: "Filters", or "Filters, N on" while something in its popover is on. */
export const filterButton = (scope: Page | Locator) => scope.getByRole("button", { name: /^Filters(, \d+ on)?$/ });

/** The open Filter menu (portalled to the page, so found there): the one with the "Search filters" field. */
export const filterPopover = (page: Page) =>
  page.locator('[data-slot="popover-content"]').filter({ has: page.getByLabel("Search filters", { exact: true }) });

/** The menu's search: on the fields it finds values across every field; on a field's page it narrows that field. */
export const filterSearch = (page: Page) => filterPopover(page).getByLabel("Search filters", { exact: true });

/** Opens the Filter menu of the bar in `scope` (the page, or the Add clips sheet), unless it is open; returns it. */
export async function openFilters(page: Page, scope: Page | Locator = page): Promise<Locator> {
  const popover = filterPopover(page);
  if (!(await popover.isVisible())) await filterButton(scope).click();
  await expect(popover, "the Filter menu opens").toBeVisible();
  return popover;
}

/** Closes the Filter menu: Escape goes back from a field's page to the fields, and then closes. */
export async function closeFilters(page: Page): Promise<void> {
  for (let i = 0; i < 3 && (await filterPopover(page).isVisible()); i++) await page.keyboard.press("Escape");
  await expect(filterPopover(page), "Escape closes the Filter menu").toBeHidden();
}

/** The menu's fields, as they are named on their rows. Any other section name is a team: its players are on Player's page. */
export const FILTER_FIELDS = ["Player", "Team", "Shot type", "Situation", "When", "Labels"] as const;
const fieldOf = (section: string) => ((FILTER_FIELDS as readonly string[]).includes(section) ? section : "Player");
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The menu's list: the fields, or a field's values (named by the field while its page is open). */
export const filterList = (popover: Locator) => popover.getByRole("listbox");

/** Opens a field's page in the open menu (back to the fields first, when another page is open). */
export async function openFilterPage(popover: Locator, field: string): Promise<void> {
  const list = filterList(popover);
  if ((await list.getAttribute("aria-label")) === field) return;
  const back = popover.getByRole("button", { name: "Back to all filters" });
  if (await back.isVisible()) await back.click();
  await filterList(popover).getByRole("option", { name: new RegExp(`^${escapeRe(field)}(,|$)`) }).click();
  await expect(list, `the menu shows ${field}`).toHaveAttribute("aria-label", field);
}

/**
 * Where a section's values are, with its page open: a field's whole list, or a team's group on Player's page.
 * Its rows are `option`s named as they read ("#7 Ada Lind", "Layup"), `aria-selected` while on.
 */
export async function filterSection(popover: Locator, section: string): Promise<Locator> {
  const field = fieldOf(section);
  await openFilterPage(popover, field);
  return field === section ? filterList(popover) : filterList(popover).getByRole("group", { name: section, exact: true });
}

/** Whether the menu lists a field at all (Labels only with labels, Team only with several teams…). */
export async function hasFilterField(popover: Locator, field: string): Promise<boolean> {
  const back = popover.getByRole("button", { name: "Back to all filters" });
  if (await back.isVisible()) await back.click();
  return (await filterList(popover).getByRole("option", { name: new RegExp(`^${escapeRe(field)}(,|$)`) }).count()) > 0;
}

/** The teams on Player's page, in order (it stays open). */
export async function playerSectionNames(popover: Locator): Promise<string[]> {
  await openFilterPage(popover, "Player");
  return filterList(popover).getByRole("group").evaluateAll((all) => all.map((g) => g.getAttribute("aria-label") ?? ""));
}

/** A section's values in order, as they read ("#7 Ada Lind", "Layup"), and whether each is on (its page stays open). */
export async function sectionChips(popover: Locator, section: string): Promise<{ label: string; pressed: boolean }[]> {
  const area = await filterSection(popover, section);
  return area
    .getByRole("option")
    .evaluateAll((all) => all.map((o) => ({ label: o.getAttribute("aria-label") ?? "", pressed: o.getAttribute("aria-selected") === "true" })));
}

/**
 * Turns one value of a section on or off in the Filter menu of the bar in `scope` (its first that can be chosen,
 * without `value`), checks that it flipped, and closes the menu. Returns the value as it reads ("#7 Ada Lind").
 */
export async function pickFilter(page: Page, scope: Page | Locator, section: string, value?: string | RegExp): Promise<string> {
  const popover = await openFilters(page, scope);
  const area = await filterSection(popover, section);
  await expect(area.getByRole("option").first(), `the Filter menu lists ${section}`).toBeVisible({ timeout: 30_000 });
  const option =
    value === undefined
      ? area.locator('[role="option"]:not([aria-disabled="true"])').first()
      : area.getByRole("option", { name: value, exact: typeof value === "string" });
  const was = await option.getAttribute("aria-selected");
  const label = (await option.getAttribute("aria-label")) ?? "";
  await option.click();
  await expect(option, `"${label}" in ${section} is ${was === "true" ? "off" : "on"}`).toHaveAttribute("aria-selected", was === "true" ? "false" : "true");
  await closeFilters(page);
  return label;
}

/** The token of a filter that is on, by what it filters ("Player", "Shot type", "Team", "Label", "Quarter", "When"). */
export const filterToken = (scope: Page | Locator, name: string) => scope.getByRole("group", { name: `${name} filter`, exact: true });

export default async function globalSetup(): Promise<void> {
  if (!process.env.HEADLESS_DEVICE_ID) {
    throw new Error("headless: set HEADLESS_DEVICE_ID in apps/desktop/.env.headless, one per worktree (docs/headless-ui.md)");
  }
  execFileSync(path.join(HERE, "make-fixture.sh"), { stdio: "inherit" });
  const browser = await webkit.launch();
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await signIn(await context.newPage());
    await context.storageState({ path: STATE_FILE });
  } finally {
    await browser.close();
  }
}

/**
 * Runs `body` in a second page of the test's context, on /playlists, then
 * closes it: for beforeEach sweeps (deletePlaylistsNamed,
 * restoreJournalledVideoLink). The test's own page starts fresh afterwards,
 * so it never shows a swept row or a game's old link, and errors from
 * requests the closed page leaves behind don't count against the test.
 */
export async function inScratchPage<R>(page: Page, body: (scratch: Page) => Promise<R>): Promise<R> {
  const scratch = await page.context().newPage();
  try {
    await openPlaylists(scratch);
    return await body(scratch);
  } finally {
    await scratch.close();
  }
}

// ---------------------------------------------------------------------------
// The playlists sidebar (group A, specs/A-*): kept together, appended last
// ---------------------------------------------------------------------------

/** A saved playlist's sidebar row (a temp row has no data-playlist-id), by its exact name. */
export function playlistRow(page: Page, name: string): Locator {
  return page.locator("[data-playlist-id]").filter({ has: page.getByText(name, { exact: true }) });
}

/** A folder's sidebar header row by its exact name (a temp folder's id starts with "temp-"). */
export function folderRow(page: Page, name: string): Locator {
  return page.locator("[data-folder-id]:not([data-folder-id^='temp-'])").filter({ has: page.getByText(name, { exact: true }) });
}

/** A Sonner toast by its text. */
export function toastWith(page: Page, text: string | RegExp): Locator {
  return page.locator("[data-sonner-toast]").filter({ hasText: text });
}

/** The focused element's value and selection, when it is a text field. */
export async function focusedField(page: Page): Promise<{ value: string; start: number | null; end: number | null } | null> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!(el instanceof HTMLInputElement)) return null;
    return { value: el.value, start: el.selectionStart, end: el.selectionEnd };
  });
}

/**
 * The playlist list's own New playlist, in its header beside New folder: there whether or not a playlist is
 * open (the toolbar's and the empty states' share its name, so it is found through its header).
 */
export function listNewPlaylist(page: Page): Locator {
  return page
    .getByLabel("Search playlists")
    .locator("xpath=ancestor::div[.//button[@aria-label='New folder']][1]")
    .getByRole("button", { name: "New playlist", exact: true });
}

/** Opens /playlists and waits until the list has loaded (its New playlist is enabled once loading ends). */
export async function openPlaylistsSidebar(page: Page): Promise<void> {
  await page.goto("/playlists");
  await expect(listNewPlaylist(page)).toBeEnabled({ timeout: 30_000 });
}

/**
 * The playlist list's New playlist (or, with `folder`, the New folder button), named
 * through the field it opens. Waits for the saved row. Inherits the selected
 * playlist's folder, like the button does.
 */
export async function createInSidebar(page: Page, kind: "playlist" | "folder", name: string): Promise<Locator> {
  if (kind === "playlist") await listNewPlaylist(page).click();
  else await page.getByRole("button", { name: "New folder", exact: true }).click();
  const field = page.locator("input:focus");
  await expect(field).toHaveValue(kind === "playlist" ? "New Playlist" : "New Folder");
  await field.fill(name);
  await field.press("Enter");
  const row = kind === "playlist" ? playlistRow(page, name) : folderRow(page, name);
  await expect(row, `the new ${kind} "${name}" is saved`).toBeVisible({ timeout: 15_000 });
  return row;
}

const SIDEBAR_SUPABASE = loadEnv("headless", path.dirname(HERE), "VITE_SUPABASE_");

/**
 * The signed-in account's own rows over Supabase REST, for a spec's bookkeeping
 * (reading what was saved, and cleaning up), never for the step under test.
 * The token is the page's session, else the saved storage state's.
 */
async function sidebarRest(page: Page, method: "GET" | "DELETE", pathAndQuery: string): Promise<unknown> {
  const url = SIDEBAR_SUPABASE.VITE_SUPABASE_URL;
  const key = SIDEBAR_SUPABASE.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("headless: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY missing from .env.headless");
  const storageKey = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  let session = await page.evaluate((k) => localStorage.getItem(k), storageKey).catch(() => null);
  if (!session) {
    const state = JSON.parse(sidebarFs.readFileSync(STATE_FILE, "utf8")) as { origins: { localStorage: { name: string; value: string }[] }[] };
    session = state.origins.flatMap((o) => o.localStorage).find((l) => l.name === storageKey)?.value ?? null;
  }
  const token = session ? (JSON.parse(session) as { access_token?: string }).access_token : undefined;
  if (!token) throw new Error("headless: no signed-in session to read or clean up with");
  const response = await page.request.fetch(`${url}/rest/v1/${pathAndQuery}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${token}`, Prefer: "return=representation" },
  });
  if (!response.ok()) throw new Error(`headless: ${method} ${pathAndQuery} answered ${response.status()}: ${await response.text()}`);
  return response.json();
}

type SidebarTable = "playlists" | "playlist_folders";

/** The account's playlists or folders whose name starts with `prefix`, as stored. */
export async function sidebarRowsNamed(page: Page, table: SidebarTable, prefix: string): Promise<Record<string, unknown>[]> {
  return (await sidebarRest(page, "GET", `${table}?select=*&name=like.${encodeURIComponent(`${prefix}*`)}`)) as Record<string, unknown>[];
}

/**
 * Deletes the account's playlists, then folders, whose name starts with
 * `prefix` (this worker's prefix, `headless-<port>-<slot> `, so only what a spec made).
 * Returns how many rows went.
 */
export async function deleteSidebarRowsNamed(page: Page, prefix: string): Promise<number> {
  if (!prefix.startsWith(`${OWNER} `)) throw new Error(`headless: refusing to delete rows outside "${OWNER} …"`);
  let removed = 0;
  for (const table of ["playlists", "playlist_folders"] as const) {
    removed += ((await sidebarRest(page, "DELETE", `${table}?name=like.${encodeURIComponent(`${prefix}*`)}`)) as unknown[]).length;
  }
  return removed;
}

/*
 * Archive helpers (group E). The archive spec is the one spec that changes a
 * game it didn't create: it archives one and brings it back in the same test.
 * These read and write through the app's own signed-in Supabase client (the
 * module the app imports, so the same session); the page has to be on the
 * app's origin.
 */

/** Runs `body` in the page with the app's Supabase client as `sb` and the signed-in user as `user`. */
async function archiveWithClient<A, R>(page: Page, body: string, arg: A): Promise<R> {
  if (!page.url().startsWith(BASE_URL)) await page.goto("/");
  return page.evaluate(
    async ({ body, arg }) => {
      const mod = await import(/* @vite-ignore */ "/src/lib/supabase/client.ts" as string);
      const sb = mod.createClient();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) throw new Error("headless: not signed in");
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      return new Function("sb", "user", "arg", `return (async () => { ${body} })()`)(sb, user, arg);
    },
    { body, arg },
  ) as Promise<R>;
}

/** The game's `archived_at` as the server has it (null: in the Library). */
export async function archiveStateOnServer(page: Page, matchId: string): Promise<string | null> {
  return archiveWithClient(page, `
    const { data, error } = await sb.from("matches").select("archived_at").eq("id", arg).single();
    if (error) throw new Error("headless: " + error.message);
    return data.archived_at;
  `, matchId);
}

/**
 * Puts an archived game back in the Library through the app's client when the
 * UI didn't (a failed step), then polls the server until it reads null. Safe
 * to call when the game is already back.
 */
export async function archiveRestoreGame(page: Page, matchId: string): Promise<void> {
  if ((await archiveStateOnServer(page, matchId)) !== null) {
    await archiveWithClient(page, `
      const { error } = await sb.from("matches").update({ archived_at: null }).eq("id", arg);
      if (error) throw new Error("headless: " + error.message);
    `, matchId);
  }
  await expect.poll(() => archiveStateOnServer(page, matchId), { message: "the game is back on the server", timeout: 15_000 }).toBeNull();
}

/**
 * Creates an empty playlist in the active space and returns its id. Name it
 * `headless-<port>-<slot> …`; archiveDeletePlaylistsNamed removes it.
 */
export async function archiveCreatePlaylist(page: Page, name: string): Promise<string> {
  return archiveWithClient(page, `
    let orgId = localStorage.getItem("scoutable_active_org_id");
    if (!orgId) {
      const { data } = await sb.from("org_memberships").select("org_id").eq("user_id", user.id).limit(1);
      orgId = data?.[0]?.org_id ?? null;
    }
    const { data, error } = await sb.from("playlists").insert({ user_id: user.id, name: arg, org_id: orgId }).select("id").single();
    if (error || !data) throw new Error("headless: couldn't create the playlist: " + error?.message);
    return data.id;
  `, name);
}

/** Deletes the account's own playlists whose names start with `prefix` (this worker's `headless-<port>-<slot> `). Returns their names. */
export async function archiveDeletePlaylistsNamed(page: Page, prefix: string): Promise<string[]> {
  if (!prefix.startsWith(`${OWNER} `)) throw new Error(`headless: refusing to delete playlists outside "${OWNER} "`);
  return archiveWithClient(page, `
    const { data, error } = await sb.from("playlists").delete().eq("user_id", user.id).like("name", arg + "%").select("name");
    if (error) throw new Error("headless: " + error.message);
    return (data ?? []).map((p) => p.name);
  `, prefix);
}

/** The account's own playlists whose names start with `prefix`. */
export async function archivePlaylistNames(page: Page, prefix: string): Promise<string[]> {
  return archiveWithClient(page, `
    const { data, error } = await sb.from("playlists").select("name").eq("user_id", user.id).like("name", arg + "%");
    if (error) throw new Error("headless: " + error.message);
    return (data ?? []).map((p) => p.name);
  `, prefix);
}

/** The Games toolbar subtitle, "N games", as a number. */
export async function libraryGameCount(page: Page): Promise<number> {
  const text = await page.getByText(/^\d+ games$/).innerText();
  return Number(text.split(" ")[0]);
}

export const videoTime = (page: Page) => page.evaluate(() => document.querySelector("video")?.currentTime ?? -1);
export const videoDuration = (page: Page) => page.evaluate(() => document.querySelector("video")?.duration ?? NaN);

/** The sample game on its Game view, with its footage ready to seek. */
export async function openSampleGame(page: Page): Promise<number> {
  await page.goto("/matches");
  await expect(page.getByRole("heading", { level: 1, name: "Games" })).toBeVisible({ timeout: 30_000 });
  const row = page.locator('a[href^="/matches/"]').filter({ hasText: "Sample game" }).first();
  await expect(row, "the test account has the sample game").toBeVisible({ timeout: 30_000 });
  await row.click();
  await expect(page.getByRole("radiogroup", { name: "View" })).toBeVisible({ timeout: 30_000 });
  await showGameView(page);
  await expect.poll(() => videoDuration(page), { message: "the sample game's video has loaded", timeout: 45_000 }).toBeGreaterThan(0);
  return videoDuration(page);
}

/**
 * Records what the app reports to analytics. PostHog drops every event from an
 * automated browser, so nothing reaches the network to read; the app's one
 * analytics module (src/lib/analytics.ts) is replaced at its edge with one
 * that keeps the calls on the page. Call before the first navigation.
 */
export async function recordAnalytics(page: Page): Promise<() => Promise<{ event: string; properties?: Record<string, unknown> }[]>> {
  await page.route("**/src/lib/analytics.ts*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: `
        export function initAnalytics() {}
        export function identifyUser() {}
        export function resetUser() {}
        export function trackEvent(event, properties) { (window.__tracked ??= []).push({ event, properties }); }
      `,
    }),
  );
  return () => page.evaluate(() => (window as unknown as { __tracked?: { event: string; properties?: Record<string, unknown> }[] }).__tracked ?? []);
}

/**
 * Makes a press on a window drag region behave as it does in the real app.
 * There Tauri's own script takes the mousedown on an element carrying
 * `data-tauri-drag-region` (it stops the event where it stands and starts a
 * native window drag), and the drag swallows the release: the page gets a
 * pointerdown and nothing after it, no mouseup and no click. Call before the
 * first navigation.
 */
export async function emulateWindowDragRegions(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let dragging = false;
    const isDragRegion = (target: EventTarget | null) => {
      const attr = target instanceof Element ? target.getAttribute("data-tauri-drag-region") : null;
      return attr !== null && attr !== "false";
    };
    // Tauri's listener: on the document, registered before any of the page's.
    document.addEventListener("mousedown", (e) => {
      if (!isDragRegion(e.target) || e.button !== 0) return;
      dragging = true;
      e.preventDefault();
      e.stopImmediatePropagation();
    });
    // The native drag: the release never reaches the page.
    for (const type of ["pointerup", "mouseup", "click"]) {
      window.addEventListener(
        type,
        (e) => {
          if (!dragging) return;
          e.stopImmediatePropagation();
          e.preventDefault();
          if (type === "click") dragging = false;
        },
        true,
      );
    }
  });
}

/** What `patchGameReads` changes in the games the page reads. */
export interface GameReadPatch {
  /** Both teams' names, home then away. */
  names?: [string, string];
  /** Both teams' colours, home then away. */
  colors?: [string, string];
  /** This many plays of the second quarter (turnovers and fouls) lose their team side. */
  teamless?: number;
  /** A home-side timeout on one game: when it was called and when play went on, as wall-clock moments of one of its quarters, and the game clock then. */
  timeout?: { matchId: string; eventId: number; period: number; clock: string; realWorldTime: string; resumeRealWorldTime: string };
  /** null: every game read loses its video, as if none were linked on this computer; a path: every game read has that video. */
  videoUrl?: string | null;
  /** The feed's team codes on every play, home then away. */
  teamCodes?: [string, string];
  /** Every play is in this period (5 = the first overtime). */
  period?: number;
}

/**
 * Changes what the page is told about its games: the answers to its own reads, rewritten in the browser. The
 * account is never written to. For what the test account's games don't have (a timeout on the game with footage,
 * team colours that are close, a play with no team side). Call before the game is opened.
 */
export async function patchGameReads(page: Page, patch: GameReadPatch): Promise<void> {
  const unteam = (events: Record<string, unknown>[]) => {
    let done = 0;
    for (const e of events) {
      if (done >= (patch.teamless ?? 0)) break;
      if (e.period !== 2 || (e.type !== "turnover" && e.type !== "foul")) continue;
      e.event_team = null;
      e.player = null;
      done++;
    }
  };
  const recode = (events: Record<string, unknown>[]) => {
    for (const e of events) {
      const team = e.event_team as { teamCode?: string; teamNumber?: number } | null;
      if (patch.teamCodes && team && (team.teamNumber === 1 || team.teamNumber === 2)) team.teamCode = patch.teamCodes[team.teamNumber - 1];
      if (patch.period !== undefined) e.period = patch.period;
    }
  };
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    if (o.home_team && typeof o.home_team === "object" && o.away_team && typeof o.away_team === "object") {
      const home = o.home_team as { name: string; color: string };
      const away = o.away_team as { name: string; color: string };
      if (patch.names) [home.name, away.name] = patch.names;
      if (patch.videoUrl !== undefined && "video_url" in o) o.video_url = patch.videoUrl;
      if (patch.colors) [home.color, away.color] = patch.colors;
      if (patch.timeout && o.id === patch.timeout.matchId) {
        const t = patch.timeout;
        o.game_marks = {
          v: 1,
          source: "genius",
          periods: {},
          timeouts: [
            {
              eventId: t.eventId,
              period: t.period,
              clock: t.clock,
              realWorldTime: t.realWorldTime,
              resumeRealWorldTime: t.resumeRealWorldTime,
              kind: "team",
              teamNumber: 1,
              scoreHome: null,
              scoreAway: null,
            },
          ],
        };
      }
    }
    if (patch.teamless && Array.isArray(o.play_by_play_events)) unteam(o.play_by_play_events as Record<string, unknown>[]);
    if (Array.isArray(o.play_by_play_events)) recode(o.play_by_play_events as Record<string, unknown>[]);
    for (const v of Object.values(o)) walk(v);
  };
  const rewrite = (change: (body: unknown) => void) => async (route: Route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return route.fulfill({ response });
    }
    change(body);
    await route.fulfill({ response, json: body });
  };
  await page.route("**/rest/v1/matches*", rewrite(walk));
  if (patch.teamless || patch.teamCodes || patch.period !== undefined) {
    await page.route(
      "**/rest/v1/play_by_play_events*",
      rewrite((body) => {
        if (!Array.isArray(body)) return;
        if (patch.teamless) unteam(body as Record<string, unknown>[]);
        recode(body as Record<string, unknown>[]);
      }),
    );
  }
}

/** The page's reads of plays: GETs of `matches` that embed `play_by_play_events` (the game list's reads don't). */
const PLAYS_READS = "**/rest/v1/matches*";
const isPlaysRead = (route: Route) =>
  route.request().method() === "GET" && route.request().url().includes("play_by_play_events");

/** Makes the page's reads of plays fail (HTTP 500) until the returned function is called. */
export async function failPlaysReads(page: Page): Promise<() => Promise<void>> {
  const handler = async (route: Route) => {
    if (!isPlaysRead(route)) return route.fallback();
    await route.fulfill({ status: 500, json: { code: "XX000", message: "plays read failed on purpose", details: null, hint: null } });
  };
  await page.route(PLAYS_READS, handler);
  return () => page.unroute(PLAYS_READS, handler);
}

/**
 * Answers the genius function's `season` action (the Stats view's season
 * context) with `answer(matchId)`, where `matchId` is the Genius id of the game
 * open in the page (`/matches/<id>`); "fail" answers as an upstream failure
 * does (as does a page with no Genius game open), "unknown" as a function that
 * predates the action. Every other genius action goes through. Call before the
 * first navigation.
 */
export async function mockSeason(page: Page, answer: (matchId: number) => SeasonPayload | "fail" | "unknown"): Promise<void> {
  // Each game's Genius id, by its own id, from every read of games: the Games list's and the open game's own. Which
  // game is the newest doesn't matter: the season is answered for the game the page has open.
  const geniusIds = new Map<string, number>();
  page.on("response", async (response) => {
    const request = response.request();
    if (request.method() !== "GET" || !request.url().includes("/rest/v1/matches")) return;
    try {
      const body = await response.json();
      for (const row of Array.isArray(body) ? body : [body]) {
        if (typeof row?.id === "string" && typeof row.source_game_id === "string" && /^\d+$/.test(row.source_game_id)) {
          geniusIds.set(row.id, Number(row.source_game_id));
        }
      }
    } catch {
      // Not JSON (a failed read): nothing to learn.
    }
  });
  const openGame = () => /^\/matches\/([^/]+)/.exec(new URL(page.url()).pathname)?.[1] ?? null;
  await page.route("**/functions/v1/genius", async (route) => {
    const body = route.request().postDataJSON() as { action?: string } | null;
    if (body?.action !== "season") return route.fallback();
    // The season is asked for once the game is open, so it has been read; wait out the response handler.
    let matchId: number | null = null;
    for (let i = 0; i < 100; i++) {
      const id = openGame();
      matchId = id === null ? null : (geniusIds.get(id) ?? null);
      if (matchId !== null) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const result = matchId === null ? "fail" : answer(matchId);
    if (result === "fail") return route.fulfill({ status: 502, json: { error: "upstream_failed" } });
    // A genius function deployed before the season action.
    if (result === "unknown") return route.fulfill({ status: 400, json: { error: "unknown_action" } });
    return route.fulfill({ status: 200, json: result });
  });
}

/**
 * Answers the genius function's `season` and `fixtures` actions (the Teams
 * pages and the game's Stats view) from `answer`, and fails its `match` action
 * for a made-up game (id 9,000,001 and up), so the import page never asks
 * Genius for one. "fail" answers as an upstream failure does, "unknown" as a
 * function that predates the season action. Call before the first navigation;
 * a second call replaces the first.
 */
export async function mockLeague(
  page: Page,
  answer: { season: SeasonPayload | "fail" | "unknown"; fixtures: GeniusFixture[] | "fail"; matches?: (matchId: number) => unknown | null },
): Promise<void> {
  await page.unroute("**/functions/v1/genius");
  await page.route("**/functions/v1/genius", async (route) => {
    const body = route.request().postDataJSON() as { action?: string; matchId?: number | string } | null;
    if (body?.action === "season") {
      if (answer.season === "fail") return route.fulfill({ status: 502, json: { error: "upstream_failed" } });
      if (answer.season === "unknown") return route.fulfill({ status: 400, json: { error: "unknown_action" } });
      return route.fulfill({ status: 200, json: answer.season });
    }
    if (body?.action === "fixtures") {
      if (answer.fixtures === "fail") return route.fulfill({ status: 502, json: { error: "upstream_failed" } });
      return route.fulfill({ status: 200, json: { fixtures: answer.fixtures } });
    }
    if (body?.action === "match" && answer.matches) {
      const match = answer.matches(Number(body.matchId));
      if (match) return route.fulfill({ status: 200, json: match });
    }
    if (body?.action === "match" && Number(body.matchId) >= 9_000_001) {
      return route.fulfill({ status: 502, json: { error: "upstream_failed" } });
    }
    return route.fallback();
  });
}

/** Answers the read of a team's roster (league_player_teams) with `rows`. */
export async function mockRoster(page: Page, rows: { source_person_id: string; shirt_number: string | null }[]): Promise<void> {
  await page.route("**/rest/v1/league_player_teams*", (route) => route.fulfill({ status: 200, json: rows }));
}

/** Holds the page's reads of plays back by `ms` until the returned function is called. */
export async function delayPlaysReads(page: Page, ms: number): Promise<() => Promise<void>> {
  const handler = async (route: Route) => {
    if (!isPlaysRead(route)) return route.fallback();
    await new Promise((resolve) => setTimeout(resolve, ms));
    // The page may have gone meanwhile (the test ended): nothing is left to answer.
    await route.fallback().catch(() => {});
  };
  await page.route(PLAYS_READS, handler);
  return () => page.unroute(PLAYS_READS, handler);
}

/**
 * Gives the sample game (the one game with footage here) a home-side timeout, in what the page reads of it, as a
 * real one falls: after a play, past the game's first third, that is followed twelve seconds or more later by a
 * shot, a turnover or a foul (the play the timeout leads to), with the restart six seconds after that play. So a
 * jump to the timeout lands nine seconds or more before the play it leads to happens, with nothing in between.
 * Leaves the page on the Library. Returns the timeout's id.
 */
export async function giveSampleGameATimeout(page: Page): Promise<number> {
  await page.goto("/matches");
  const row = page.locator('a[href^="/matches/"]').filter({ hasText: "Sample game" }).first();
  await expect(row, "the test account has the sample game").toBeVisible({ timeout: 30_000 });
  const matchId = (await row.getAttribute("href"))!.replace("/matches/", "");
  const events = (
    await selectRows<{ period: number; type: string; real_world_time: string | null; game_clock_time: string | null }>(
      page,
      "play_by_play_events",
      "period, type, real_world_time, game_clock_time",
      { match_id: matchId },
    )
  )
    .filter((e) => e.real_world_time)
    .map((e) => ({ ...e, at: new Date(e.real_world_time!).getTime() }))
    .sort((a, b) => a.at - b.at);
  expect(events.length, "the sample game has plays with a time").toBeGreaterThan(10);
  // What ends a possession (packages/shared/lib/game-flow.ts): the play a timeout leads to is the first of these after it.
  const ends = new Set(["2pt", "3pt", "turnover", "foul"]);
  let best = -1;
  for (let i = Math.floor(events.length / 3); i < events.length - 1; i++) {
    if (events[i + 1].period !== events[i].period || !ends.has(events[i + 1].type)) continue;
    if (best < 0 || events[i + 1].at - events[i].at > events[best + 1].at - events[best].at) best = i;
  }
  expect(best, "the sample game has a play followed by a shot, a turnover or a foul, after its first third").toBeGreaterThanOrEqual(0);
  const before = events[best];
  expect(events[best + 1].at - before.at, "with a wait of twelve seconds between the two").toBeGreaterThanOrEqual(12_000);
  const eventId = 900_001;
  await patchGameReads(page, {
    timeout: {
      matchId,
      eventId,
      period: before.period,
      // The game's marks keep a clock as "MM:SS"; a play's has hundredths after it.
      clock: (before.game_clock_time ?? "").replace(/^(\d+):(\d+):\d+$/, "$1:$2"),
      realWorldTime: new Date(before.at + 1_000).toISOString(),
      resumeRealWorldTime: new Date(before.at + 6_000).toISOString(),
    },
  });
  return eventId;
}

/** The space `addSecondSpace` adds: a club the account isn't in, so staging holds nothing of it. */
export const OTHER_SPACE = { id: "00000000-0000-4000-8000-00000000c1ab", name: `headless-${PORT} other club` } as const;

/**
 * Tells the page the account is in a second space, a club it coaches (the test
 * account has one space only). The read of its orgs (get_my_orgs) gets the club
 * added, and the read of its team answers says it skipped the team question
 * there, so no prompt covers the page. The account's own space stays the open
 * one until the spec switches (switchSpace). Every write that names the club (the
 * sample-game seeding, any other) is answered here and never reaches staging;
 * its reads go to staging, which has nothing of it. Returns the writes answered,
 * as "METHOD url". Call it before the page loads.
 */
export async function addSecondSpace(page: Page): Promise<string[]> {
  const answered: string[] = [];
  await page.route(
    (url) => url.hostname.endsWith(".supabase.co"),
    async (route: Route) => {
      const request = route.request();
      const names = request.url().includes(OTHER_SPACE.id) || (request.postData() ?? "").includes(OTHER_SPACE.id);
      // A get_* function is a read sent as a POST.
      if (request.method() === "GET" || request.url().includes("/rpc/get_") || !names) return route.fallback();
      answered.push(`${request.method()} ${request.url()}`);
      if (request.url().includes("/rpc/")) return route.fulfill({ status: 200, json: null });
      return route.fulfill({ status: 204, body: "" });
    },
  );
  await page.route("**/rpc/get_my_orgs*", async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await route.fetch();
    const rows = (await response.json()) as Record<string, unknown>[];
    const club = { ...rows[0], org_id: OTHER_SPACE.id, org_name: OTHER_SPACE.name, role: "coach", is_personal: false, is_nt_org: false, expires_at: null };
    // The app opens a club before a personal space when none is stored: keep the account's own space the open one.
    const own = rows[0]?.org_id;
    if (typeof own === "string") await page
      .evaluate((id) => {
        if (!localStorage.getItem("scoutable_active_org_id")) localStorage.setItem("scoutable_active_org_id", id);
      }, own)
      .catch(() => {});
    await route.fulfill({ response, json: [...rows, club] });
  });
  await page.route("**/rest/v1/space_team_choices*", async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const rows = (await response.json()) as Record<string, unknown>[];
    const skipped = { org_id: OTHER_SPACE.id, unlisted_team: null, updated_at: new Date().toISOString(), league_teams: null };
    await route.fulfill({ response, json: Array.isArray(rows) ? [...rows, skipped] : rows });
  });
  return answered;
}

/** Switches to the space named `name` through the sidebar's space menu. */
export async function switchSpace(page: Page, name: string): Promise<void> {
  await page.locator("aside button").filter({ has: page.locator(".lucide-chevrons-up-down") }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem").filter({ hasText: name }).click();
  await expect(menu).toBeHidden();
}
