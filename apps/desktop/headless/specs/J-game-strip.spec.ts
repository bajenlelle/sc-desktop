/**
 * What the game's timeline draws (docs/game-view.md, "The player and its
 * timeline"): the story of the game (quarters, the score, runs with their
 * score printed, timeouts) and no mark per play, until a filter or a zoom
 * asks for the plays. A click means what is under it: a run, a timeout, a
 * play mark, or the second there. It writes nothing: it opens a league game
 * (four quarters, runs and timeouts on record, no footage on this computer)
 * and the sample game (one quarter, a run, footage from the network).
 */
import type { Locator, Page } from "@playwright/test";
import { PLAY_ROW, closeFilters, expect, filterSection, filterToken, giveSampleGameATimeout, openLibraryGame, openFilters, openSampleGame, patchGameReads, pickFilter, playRows, recordAnalytics, shot, showGameView, test, videoTime } from "../helpers";

const timeline = (page: Page) => page.getByRole("region", { name: "Game timeline" });
const track = (page: Page) => page.getByRole("slider", { name: "Position in the game" });
const list = (page: Page) => page.getByRole("list", { name: "Plays" });
const drawn = (page: Page, what: "play-mark" | "run" | "run-hatch" | "run-score" | "timeout" | "timeout-line" | "timeout-mark" | "peak" | "playhead" | "sync-part") =>
  timeline(page).locator(`[data-strip="${what}"]`);
const readout = (page: Page) => timeline(page).locator('[role="presentation"]');
/** The time in the video the line under the track gives, in seconds. */
async function saidInTheVideo(page: Page): Promise<number> {
  await expect(readout(page)).toContainText("in the video");
  const said = /(\d+):(\d\d) in the video/.exec(await readout(page).innerText());
  expect(said, "the line gives a time in the video").not.toBeNull();
  return Number(said![1]) * 60 + Number(said![2]);
}
/** The game's frame as the list shows it: under each period's header, how many timeouts it lists and whether its end closes it. */
const listFrame = (page: Page) =>
  list(page)
    .locator("[data-row-key]")
    .evaluateAll((rows) => {
      const out: Record<string, { timeouts: number; end: boolean }> = {};
      let period = "";
      for (const row of rows) {
        const key = row.getAttribute("data-row-key") ?? "";
        if (key.startsWith("period:")) out[(period = key)] = { timeouts: 0, end: false };
        else if (period && key.startsWith("timeout:")) out[period].timeouts++;
        else if (period && key.startsWith("end:")) out[period].end = true;
      }
      return out;
    });

/**
 * Chooses a moment in the Filter popover's When section (one at a time); null turns the moment that is on off,
 * by pressing it again (what the gone "All plays" chip did).
 */
async function setMoment(page: Page, name: string | null): Promise<void> {
  if (name) {
    await pickFilter(page, page, "When", name);
    await expect(filterToken(page, "When"), "the moment's token says it").toContainText(name);
    return;
  }
  const when = await filterSection(await openFilters(page), "When");
  const moments = when.getByRole("group", { name: "Moment" });
  await expect(moments.getByRole("option", { selected: true }), "a moment is on").toHaveCount(1);
  await moments.getByRole("option", { selected: true }).click();
  await expect(moments.getByRole("option", { selected: true }), "pressed again, it is off").toHaveCount(0);
  await closeFilters(page);
  await expect(filterToken(page, "When")).toHaveCount(0);
}

type Box = { x: number; y: number; width: number; height: number };

async function boxOf(locator: Locator, what: string): Promise<Box> {
  const box = await locator.boundingBox();
  expect(box, `${what} is on the page`).not.toBeNull();
  return box!;
}

/** The Library's first game on its Game view: a whole league game, with no footage here. */
async function openLeagueGame(page: Page): Promise<void> {
  await openLibraryGame(page, 0);
  await showGameView(page);
  await expect(track(page)).toBeVisible();
  // The game's marks (its timeouts) are read when the view opens.
  await expect(list(page).locator('[data-row-key^="timeout:"]').first(), "the first game has a timeout on record").toBeAttached({ timeout: 30_000 });
}

/** The quarter bands on the strip, as their widths. */
const bandWidths = (page: Page) =>
  timeline(page)
    .locator("svg rect[rx='4']")
    .evaluateAll((rects) => rects.map((r) => Number(r.getAttribute("width"))));

/** Gives the strip to one quarter, or to the whole game again, and waits for the zoom to come to rest. */
async function zoomTo(page: Page, option: string): Promise<void> {
  // The bands are the zoom: a double-click on a quarter's band goes into it, Whole game on the band row comes out.
  const out = page.locator('[data-strip="zoom-out"]');
  if (option === "Whole game") await out.click();
  else {
    // From one quarter to another by way of the whole game, where every band is there to be double-clicked.
    if (await out.count()) await zoomTo(page, "Whole game");
    await page.getByRole("region", { name: "Game timeline" }).locator("svg rect[rx='4']").nth(Number(option.slice(1)) - 1).dblclick({ force: true });
  }
  // The zoom is a spring: at rest the strip shows one band, or all of them, and they have stopped changing.
  const one = option !== "Whole game";
  let last = "";
  await expect
    .poll(
      async () => {
        const widths = (await bandWidths(page)).join(",");
        const still = widths !== "" && widths === last && (one ? !widths.includes(",") : widths.includes(","));
        last = widths;
        return still;
      },
      { message: `the strip has come to rest on ${option}`, intervals: [120], timeout: 5_000 },
    )
    .toBe(true);
}

test("the whole game shows its story: quarters, runs with their score, timeouts, and no mark per play", async ({ page, browserName }) => {
  await openLeagueGame(page);
  const runsListed = await list(page).locator('[data-row-key^="run:"]').count();
  const timeoutsListed = await list(page).locator('[data-row-key^="timeout:"]').count();
  expect(runsListed, "the first game has a run on record").toBeGreaterThan(0);

  await expect(drawn(page, "play-mark"), "no mark per play for the whole unfiltered game").toHaveCount(0);
  await expect(drawn(page, "run"), "each of the largest runs is a stretch on the graph").toHaveCount(Math.min(6, runsListed));
  const scores = await drawn(page, "run-score").allTextContents();
  expect(scores.length, "a run's score is printed on it").toBeGreaterThan(0);
  for (const score of scores) expect(score, "a run reads as its score").toMatch(/^\d+–0$/);
  await expect(drawn(page, "timeout"), "every timeout has its mark").toHaveCount(timeoutsListed);
  // The words on the graph stand clear of the timeouts' marks: the largest lead's figure and every run's score.
  const words = [...(await drawn(page, "peak").all()), ...(await drawn(page, "run-score").all())];
  const marks = await Promise.all((await drawn(page, "timeout-mark").all()).map((m) => boxOf(m, "a timeout's mark")));
  for (const word of words) {
    const w = await boxOf(word, "a figure on the graph");
    const under = marks.filter((m) => w.x < m.x + m.width && m.x < w.x + w.width && w.y < m.y + m.height && m.y < w.y + w.height);
    expect(under.length, `"${await word.textContent()}" isn't under a timeout's mark`).toBe(0);
  }
  // And a timeout's hairline is painted under them, so their rim breaks it and it doesn't strike them through.
  const lineOverWord = await timeline(page).evaluate((el) => {
    const lines = [...el.querySelectorAll('[data-strip="timeout-line"]')];
    const figures = [...el.querySelectorAll('[data-strip="peak"], [data-strip="run-score"]')];
    return lines.length === 0 || lines.some((line) => figures.some((word) => !!(word.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING)));
  });
  expect(lineOverWord, "every timeout's hairline is drawn before the figures").toBe(false);
  // Nor on each other.
  const boxes = await Promise.all(words.map(async (word) => ({ text: await word.textContent(), box: await boxOf(word, "a figure on the graph") })));
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      const meet = a.box.x < b.box.x + b.box.width && b.box.x < a.box.x + a.box.width && a.box.y < b.box.y + b.box.height && b.box.y < a.box.y + a.box.height;
      expect(meet, `"${a.text}" and "${b.text}" don't stand on each other`).toBe(false);
    }
  }
  expect(await timeline(page).locator("pattern[id$='-notch']").count(), "the breaks are gaps, not hatched fields").toBe(0);
  // The track is 104 px; the sync row (W-game-sync) adds 16 only while the sync is being checked.
  expect((await boxOf(track(page), "the timeline's track")).height, "the strip keeps its height").toBe(104);

  for (const scheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await shot(page, `${browserName}-J-strip-whole-${scheme}`);
  }
});

test("a filter brings out the plays it leaves, in one colour, and they go when it is cleared", async ({ page, browserName }) => {
  await openLeagueGame(page);
  const whole = await listFrame(page);
  await setMoment(page, "After timeouts");
  const listed = await playRows(page).count();
  expect(listed, "the filter leaves some plays").toBeGreaterThan(0);
  // The game's frame stays around the plays that are left: every period of the game, also one with no play
  // listed, keeps all its timeouts and its end.
  const left = await listFrame(page);
  expect(Object.keys(whole).length, "the game has periods").toBeGreaterThan(0);
  expect(left, "every period keeps its header, its timeouts and its end under the filter").toEqual(whole);
  for (const [period, frame] of Object.entries(left)) expect(frame.end, `${period} is closed by its end`).toBe(true);
  expect(Object.values(left).reduce((n, f) => n + f.timeouts, 0), "the timeouts are still in the list").toBeGreaterThan(0);
  await expect(drawn(page, "play-mark"), "the strip marks the plays the list shows").toHaveCount(listed);
  const fills = await drawn(page, "play-mark").evaluateAll((els) => [...new Set(els.map((el) => getComputedStyle(el).fill))]);
  expect(fills.length, "the marks are one colour").toBe(1);
  for (const scheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await shot(page, `${browserName}-J-strip-filtered-${scheme}`);
  }

  await setMoment(page, null);
  await expect(drawn(page, "play-mark"), "no filter, no marks").toHaveCount(0);
});

test("zoomed into a quarter the strip marks that quarter's plays, and zoomed out they are gone", async ({ page, browserName }) => {
  await openLeagueGame(page);
  // The second quarter's plays: the list's play rows between its header and the next quarter's.
  const inQuarter = await list(page)
    .locator("[data-row-key]")
    .evaluateAll((rows, playRow) => {
      const keys = rows.map((row) => ({ key: row.getAttribute("data-row-key") ?? "", play: row.matches(playRow) }));
      const from = keys.findIndex((k) => k.key === "period:2");
      const to = keys.findIndex((k) => k.key === "period:3");
      return keys.slice(from + 1, to).filter((k) => k.play).length;
    }, PLAY_ROW);
  expect(inQuarter, "the second quarter has plays").toBeGreaterThan(20);

  // Each frame from here: how many quarter bands the strip shows, and how many play marks.
  await page.evaluate(() => {
    const w = window as unknown as { __frames: { bands: number; widest: number; marks: number }[] };
    w.__frames = [];
    const until = performance.now() + 1500;
    const tick = () => {
      const region = document.querySelector('[aria-label="Game timeline"]');
      const widths = [...(region?.querySelectorAll("svg rect[rx='4']") ?? [])].map((r) => Number(r.getAttribute("width")));
      w.__frames.push({ bands: widths.length, widest: Math.max(0, ...widths), marks: region?.querySelectorAll('[data-strip="play-mark"]').length ?? 0 });
      if (performance.now() < until) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const before = Math.max(...(await bandWidths(page)));
  await zoomTo(page, "Q2");
  const after = Math.max(...(await bandWidths(page)));
  const frames = await page.evaluate(() => (window as unknown as { __frames: { bands: number; widest: number; marks: number }[] }).__frames);
  // The quarter grows to fill the strip: it is seen on the way, not only before and after (in at least two
  // frames; a busy machine, several browsers at once, draws fewer of them).
  const onTheWay = frames.filter((f) => f.widest > before + (after - before) * 0.1 && f.widest < after - (after - before) * 0.1);
  expect(onTheWay.length, "the zoom moves from the whole game to the quarter").toBeGreaterThan(1);
  // The quarter's marks ride along: there from the zoom's first frame, and never the whole game's.
  const moving = frames.filter((f) => f.widest > before + 1);
  expect(moving.length, "the zoom was seen").toBeGreaterThan(0);
  expect(moving.filter((f) => f.marks === 0).length, "the marks come with the quarter, not a moment after it").toBe(0);
  expect(Math.max(...frames.map((f) => f.marks)), "only the quarter's plays are ever marked").toBeLessThanOrEqual(inQuarter);
  // Every play the list shows in the quarter has its mark (one with no team stands on the lane's middle).
  await expect(drawn(page, "play-mark"), "the quarter's plays are marked").toHaveCount(inQuarter);
  for (const scheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await shot(page, `${browserName}-J-strip-zoomed-${scheme}`);
  }

  // A quarter shows its own runs only: one from another quarter is not on the strip, nor its score.
  const runsInThird = await list(page)
    .locator("[data-row-key]")
    .evaluateAll((rows) => {
      const keys = rows.map((row) => row.getAttribute("data-row-key") ?? "");
      return keys.slice(keys.indexOf("period:3") + 1, keys.indexOf("period:4")).filter((k) => k.startsWith("run:")).length;
    });
  await zoomTo(page, "Q3");
  await expect(drawn(page, "run"), "only the third quarter's runs are on its strip").toHaveCount(runsInThird);
  await expect(drawn(page, "run-score")).toHaveCount(runsInThird);

  await zoomTo(page, "Whole game");
  await expect(drawn(page, "play-mark"), "the whole game again: no marks").toHaveCount(0);
});

test("the line under the track names the run or the timeout the pointer is on", async ({ page }) => {
  await openLeagueGame(page);
  const run = await boxOf(drawn(page, "run").first(), "a run's stretch");
  await page.mouse.move(run.x + run.width / 2, run.y + run.height / 2);
  await expect(readout(page), "over a run").toContainText("Run");
  await expect(readout(page), "with its score").toContainText(/\d+–0/);

  const timeout = await boxOf(drawn(page, "timeout").last(), "a timeout's mark");
  await page.mouse.move(timeout.x + timeout.width / 2, run.y + run.height / 2);
  await expect(readout(page), "over a timeout").toContainText("Timeout");
});

test("a click on a timeout shows it in the list", async ({ page }) => {
  await openLeagueGame(page);
  const mark = drawn(page, "timeout").last();
  const id = await mark.getAttribute("data-id");
  const row = list(page).locator(`[data-row-key="timeout:${id}"]`);
  await expect(row, "the game's last timeout is far down the list").not.toBeInViewport();
  const box = await boxOf(mark, "the timeout's mark");
  const chart = await boxOf(drawn(page, "run").first(), "the graph");
  await page.mouse.click(box.x + box.width / 2, chart.y + chart.height / 2);
  await expect(row, "its row is brought into view").toBeInViewport();
});

test("a click on a run plays it from where it starts", { tag: "@smoke" }, async ({ page }) => {
  const tracked = await recordAnalytics(page);
  await openSampleGame(page);
  const seeks = async () =>
    (await tracked()).filter((e) => e.event === "game_view_seeked").map((e) => `${String(e.properties?.via)}/${String(e.properties?.kind)}`);
  const run = await boxOf(drawn(page, "run").first(), "the sample game's run");
  expect(run.width, "the run is a stretch wide enough to tell its start from its end").toBeGreaterThan(14);
  const row = list(page).locator('[data-row-key^="run:"]').first();

  // Near the run's end: the video goes to its start, not to the pointer.
  await page.mouse.click(run.x + run.width - 3, run.y + run.height / 2);
  await expect.poll(async () => (await seeks()).at(-1), { message: "the click is reported as a jump to a run" }).toBe("timeline/run");
  await expect(row, "the run's row is brought into view").toBeInViewport();
  await expect
    .poll(async () => (await boxOf(drawn(page, "playhead"), "the playhead")).x, { message: "the playhead stands at the run's start", timeout: 10_000 })
    .toBeLessThan(run.x + 4);
  await expect.poll(() => page.evaluate(() => document.querySelector("video")?.paused ?? true), { message: "and the run plays" }).toBe(false);
});

test("with no marks on the strip a click goes to the second under the pointer, never to a play", async ({ page }) => {
  const tracked = await recordAnalytics(page);
  await openSampleGame(page);
  await expect(drawn(page, "play-mark")).toHaveCount(0);
  const t = await boxOf(track(page), "the timeline's track");
  const run = await boxOf(drawn(page, "run").first(), "the sample game's run");
  // Along the graph, clear of the run: each is a click on a time.
  const xs = [0.12, 0.2, 0.28, 0.36, 0.44, 0.52, 0.6, 0.68, 0.76, 0.84].map((f) => t.x + t.width * f).filter((x) => x < run.x - 8 || x > run.x + run.width + 8);
  for (const x of xs) {
    await page.mouse.click(x, run.y + run.height / 2);
    await page.waitForTimeout(150);
  }
  const kinds = (await tracked()).filter((e) => e.event === "game_view_seeked" && e.properties?.via === "timeline").map((e) => String(e.properties?.kind));
  expect(kinds.length, "every click is reported").toBe(xs.length);
  expect(kinds.filter((k) => k !== "time"), "none of them jumped to a play").toEqual([]);
});

test("with marks on the strip, a click on one plays that play", async ({ page }) => {
  const tracked = await recordAnalytics(page);
  await openSampleGame(page);
  await setMoment(page, "Runs");
  await expect.poll(() => drawn(page, "play-mark").count(), { message: "the filter's plays are marked" }).toBeGreaterThan(0);
  const mark = await boxOf(drawn(page, "play-mark").first(), "a play's mark");
  await page.mouse.move(mark.x + mark.width / 2 - 20, mark.y + mark.height / 2);
  await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2);
  const said = await saidInTheVideo(page);
  await page.mouse.click(mark.x + mark.width / 2, mark.y + mark.height / 2);
  await expect
    .poll(async () => (await tracked()).filter((e) => e.event === "game_view_seeked").map((e) => `${String(e.properties?.via)}/${String(e.properties?.kind)}`).at(-1), {
      message: "the click is reported as a play chosen on the timeline",
    })
    .toBe("timeline/play");
  // The play starts from its run-up, and that is the time the line gave.
  await expect.poll(() => videoTime(page), { message: "the video is where the line said the click would go", timeout: 10_000 }).toBeGreaterThan(said - 1.5);
  expect(await videoTime(page), "and not past it").toBeLessThan(said + 4);
});

test("the line under the track is about the second the pointer is on, whatever the list is filtered to", async ({ page }) => {
  await openSampleGame(page);
  const t = await boxOf(track(page), "the timeline's track");
  const run = await boxOf(drawn(page, "run").first(), "the sample game's run");
  // A point on the graph well clear of the run, so it is a time and nothing else.
  const x = run.x - t.x > t.width / 2 ? t.x + t.width * 0.2 : t.x + t.width * 0.85;
  const y = run.y + run.height / 2;
  const said = async () => {
    await page.mouse.move(x - 40, y);
    await page.mouse.move(x, y);
    await expect(readout(page)).toBeVisible();
    return (await readout(page).innerText()).replace(/\s+/g, " ").trim();
  };
  const unfiltered = await said();
  expect(unfiltered, "the line names a quarter and a clock").toMatch(/Q\d/);

  await setMoment(page, "Runs");
  await expect.poll(() => drawn(page, "play-mark").count()).toBeGreaterThan(0);
  expect(await said(), "the same second, the same words, with a filter on").toBe(unfiltered);
});


test("a click on a run starts its first basket, exactly as its row in the list does", async ({ page }) => {
  await openSampleGame(page);
  const chosen = async () => `${await page.locator('[data-now="where"]').innerText()} ${await page.locator('[data-now="name"]').innerText()}`;
  const mark = drawn(page, "run").first();
  const id = await mark.getAttribute("data-id");

  // What the run's row in the list starts: its first basket, held as the play on screen through its run-up.
  await list(page).locator(`[data-row-key="run:${id}"]`).click();
  await page.keyboard.press("k");
  const fromRow = await chosen();
  // Another play, then the run on the strip: the same play is on screen again.
  await playRows(page).nth(6).click();
  await page.keyboard.press("k");
  await expect.poll(chosen, { message: "another play is on screen" }).not.toBe(fromRow);
  const run = await boxOf(mark, "the run's stretch");
  await page.mouse.click(run.x + run.width / 2, run.y + run.height / 2);
  await page.keyboard.press("k");
  await expect.poll(chosen, { message: "the run on the strip starts what its row does" }).toBe(fromRow);
});

test("the line under the track says where a click on a run will go, and a double-click goes there once", async ({ page }) => {
  const tracked = await recordAnalytics(page);
  await openSampleGame(page);
  const run = await boxOf(drawn(page, "run").first(), "the sample game's run");
  const x = run.x + run.width - 3;
  const y = run.y + run.height / 2;
  await page.mouse.move(x - 20, y);
  await page.mouse.move(x, y);
  await expect(readout(page)).toContainText("in the video");
  const said = /(\d+):(\d\d) in the video/.exec(await readout(page).innerText());
  expect(said, "the line gives a time in the video").not.toBeNull();
  const saidSeconds = Number(said![1]) * 60 + Number(said![2]);

  await page.mouse.dblclick(x, y);
  await expect.poll(() => videoTime(page), { message: "the video is where the line said the click would go", timeout: 10_000 }).toBeGreaterThan(saidSeconds - 1.5);
  expect(await videoTime(page), "at the run's start, not at the pointer").toBeLessThan(saidSeconds + 4);
  await page.waitForTimeout(600);
  const jumps = (await tracked()).filter((e) => e.event === "game_view_seeked" && e.properties?.kind === "run");
  expect(jumps.length, "the two clicks of a double-click are one jump").toBe(1);
});

test("the line under the track keeps inside the track", async ({ page }) => {
  await openLeagueGame(page);
  const t = await boxOf(track(page), "the timeline's track");
  // The line ends where the row's own control starts, when there is one, else at the track's end.
  const control = page.locator('[data-sync="status"]');
  const zoom = (await control.count()) ? await boxOf(control, "the sync's control") : { x: t.x + t.width };
  const run = await boxOf(drawn(page, "run").first(), "the graph");
  for (const at of [0.9, 0.97, 0.995]) {
    await page.mouse.move(t.x + t.width * at - 10, run.y + run.height / 2);
    await page.mouse.move(t.x + t.width * at, run.y + run.height / 2);
    await expect(readout(page)).toBeVisible();
    const r = await boxOf(readout(page), "the line under the track");
    expect(r.x + r.width, `pointing ${at} of the way along, the line ends before the row's end`).toBeLessThanOrEqual(zoom.x + 0.5);
  }
});

test("a press held on a run or a timeout asks the video for that place only, never for the pointer's second first", async ({ page }) => {
  // The sample game has the footage; the timeout is given to it in what the page reads.
  const timeoutId = await giveSampleGameATimeout(page);
  await openSampleGame(page);
  await expect(drawn(page, "timeout"), "the timeout is on the strip").toHaveCount(1);
  // Every place the video is asked to go to.
  await page.evaluate(() => {
    const w = window as unknown as { __seeks: number[] };
    w.__seeks = [];
    const video = document.querySelector("video")!;
    video.addEventListener("seeking", () => w.__seeks.push(video.currentTime));
  });
  const run = await boxOf(drawn(page, "run").first(), "the sample game's run");
  const mark = await boxOf(timeline(page).locator(`[data-strip="timeout"][data-id="${timeoutId}"]`), "the timeout's mark");
  const t = await boxOf(track(page), "the timeline's track");
  const y = run.y + run.height / 2;
  const places: [string, number][] = [
    ["the run, near its end", run.x + run.width - 3],
    ["the timeout", mark.x + mark.width / 2],
  ];
  for (const [what, x] of places) {
    // From somewhere else in the game, paused, and with the video at rest there: a seek still under way would
    // hold back the next one, and the press would never get to ask for anything.
    await page.mouse.click(t.x + t.width * 0.93, t.y + 6);
    await page.evaluate(() => document.querySelector("video")?.pause());
    await expect
      .poll(() => page.evaluate(() => { const v = document.querySelector("video"); return !!v && v.paused && !v.seeking; }), { message: "the video rests somewhere else", timeout: 15_000 })
      .toBe(true);
    await page.mouse.move(x - 20, y);
    await page.mouse.move(x, y);
    const said = await saidInTheVideo(page);
    await page.evaluate(() => {
      (window as unknown as { __seeks: number[] }).__seeks.length = 0;
    });
    // A press of an ordinary length: the release comes some frames after the press.
    await page.mouse.down();
    await page.waitForTimeout(150);
    await page.mouse.up();
    await expect.poll(() => videoTime(page), { message: `${what}: the video goes where the line said`, timeout: 10_000 }).toBeGreaterThan(said - 1.5);
    expect(await videoTime(page), `${what}: and plays on from there`).toBeLessThan(said + 4);
    const asked = await page.evaluate(() => (window as unknown as { __seeks: number[] }).__seeks);
    expect(asked.length, `${what}: the video was moved`).toBeGreaterThan(0);
    expect(asked.filter((s) => Math.abs(s - said) > 1.5).map((s) => Math.round(s)), `${what}: it was asked for that place and no other`).toEqual([]);
    await expect.poll(() => page.evaluate(() => document.querySelector("video")?.paused ?? true), { message: `${what}: and it plays` }).toBe(false);
  }
});

test("the two clicks of a double-click are one report, on a play's mark and on a second", async ({ page }) => {
  const tracked = await recordAnalytics(page);
  await openSampleGame(page);
  const reports = async (kind: string) => (await tracked()).filter((e) => e.event === "game_view_seeked" && e.properties?.via === "timeline" && e.properties?.kind === kind).length;
  await setMoment(page, "Runs");
  await expect.poll(() => drawn(page, "play-mark").count()).toBeGreaterThan(0);
  const mark = await boxOf(drawn(page, "play-mark").first(), "a play's mark");
  await page.mouse.dblclick(mark.x + mark.width / 2, mark.y + mark.height / 2);
  await page.waitForTimeout(600);
  expect(await reports("play"), "a double-click on a mark is one play chosen").toBe(1);

  // On the quarter's band a click is always a second.
  const t = await boxOf(track(page), "the timeline's track");
  await page.mouse.dblclick(t.x + t.width * 0.4, t.y + 6);
  await page.waitForTimeout(600);
  expect(await reports("time"), "a double-click on a second is one move").toBe(1);
});

test("zoomed into a quarter, a click at its left edge is a click on that second, not on the quarter before's last play", async ({ page }) => {
  const tracked = await recordAnalytics(page);
  await openLeagueGame(page);
  await zoomTo(page, "Q2");
  // The double-click that zoomed was on the band, a second in the game: the moves counted are the ones after it.
  const zoomed = (await tracked()).filter((e) => e.event === "game_view_seeked" && e.properties?.via === "timeline").length;
  const t = await boxOf(track(page), "the timeline's track");
  const lane = await boxOf(drawn(page, "play-mark").nth(3), "a play's mark");
  // Two pixels in: the quarter before ended just left of here, and its last play has no mark on this strip.
  await page.mouse.move(t.x + 12, lane.y + 2);
  await page.mouse.move(t.x + 2, lane.y + 2);
  const firstMark = await boxOf(drawn(page, "play-mark").first(), "the quarter's first mark");
  test.skip(firstMark.x - t.x < 7, "this game's second quarter has a play of its own at the edge");
  await page.mouse.click(t.x + 2, lane.y + 2);
  await expect
    .poll(async () => (await tracked()).filter((e) => e.event === "game_view_seeked" && e.properties?.via === "timeline").slice(zoomed).map((e) => String(e.properties?.kind)), {
      message: "the click is a move to a second",
    })
    .toEqual(["time"]);
  await expect(page.getByRole("region", { name: "Game timeline" }), "the strip is still the second quarter's").toHaveAttribute("data-zoom", "Q2");
});

test("after a double-click has zoomed the strip, the line under the track is about what is under the pointer now", async ({ page }) => {
  await openLeagueGame(page);
  const t = await boxOf(track(page), "the timeline's track");
  const x = t.x + t.width * 0.62;
  const y = t.y + 6;
  await page.mouse.move(x - 20, y);
  await page.mouse.move(x, y);
  await expect(readout(page)).toBeVisible();
  await page.mouse.dblclick(x, y);
  await expect.poll(async () => (await bandWidths(page)).length, { message: "the strip zooms to one quarter" }).toBe(1);
  await page.waitForTimeout(900);
  const words = async () => ((await readout(page).count()) ? (await readout(page).innerText()).replace(/\s+/g, " ").trim() : "");
  const still = await words();
  await page.mouse.move(x + 1, y);
  await page.mouse.move(x, y);
  await expect(readout(page)).toBeVisible();
  expect(still, "with the pointer still, the line says what it says once the pointer moves").toBe(await words());
});

test("the line under the track keeps its words inside itself, in the smallest window with long team names", async ({ page }) => {
  await patchGameReads(page, { names: ["Vintergatan Basketbollklubb Herrar", "Norrskenet Basketbollklubb Herrar"] });
  await page.setViewportSize({ width: 1024, height: 640 });
  await openLeagueGame(page);
  // The divider between the list and the footage, as far right as it goes: the footage's column at its narrowest.
  const divider = await boxOf(page.getByRole("separator").first(), "the divider");
  await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
  await page.mouse.down();
  await page.mouse.move(divider.x + 500, divider.y + divider.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  expect((await boxOf(page.getByRole("separator").first(), "the divider")).x, "the drag narrowed the footage's column").toBeGreaterThan(divider.x);
  const strip = await boxOf(track(page), "the timeline's track");
  const control = page.locator('[data-sync="status"]');
  const zoom = (await control.count()) ? await boxOf(control, "the sync's control") : { x: strip.x + strip.width };
  const run = await boxOf(drawn(page, "run").last(), "a run's stretch");
  const timeout = await boxOf(drawn(page, "timeout").last(), "a timeout's mark");
  for (const [what, x] of [["a run", run.x + run.width / 2], ["a timeout", timeout.x + timeout.width / 2]] as const) {
    await page.mouse.move(x - 12, run.y + run.height / 2);
    await page.mouse.move(x, run.y + run.height / 2);
    await expect(readout(page)).toBeVisible();
    const line = await readout(page).evaluate((el) => {
      const box = el.getBoundingClientRect();
      // The parts on show: one that is left out for want of room has no box.
      const parts = [...el.children]
        .filter((c) => c.getClientRects().length > 0)
        .map((c) => ({ part: c.getAttribute("data-readout") ?? "", right: c.getBoundingClientRect().right, cut: c.scrollWidth - c.clientWidth, width: c.getBoundingClientRect().width }));
      return { right: box.right, parts };
    });
    expect(line.right, `${what}: the line ends before the row's end`).toBeLessThanOrEqual(zoom.x + 0.5);
    expect(line.parts.filter((p) => p.right > line.right + 0.5).map((p) => p.part), `${what}: none of its words lie outside it`).toEqual([]);
    // What gives way is the team's name (and the time in the video, left out whole when there is no room for
    // it): what the line is about, its score, its quarter and clock stay whole.
    const whole = line.parts.filter((p) => p.part !== "name" && p.part !== "extra");
    expect(whole.map((p) => p.part), `${what}: the line says what it is and when`).toEqual(expect.arrayContaining(["head", "what"]));
    expect(whole.filter((p) => p.cut > 0 || p.width < 8).map((p) => p.part), `${what}: only the name is cut short`).toEqual([]);
  }
});

test("with two team colours that are close, the away side's runs are hatched as its area is", async ({ page }) => {
  // No game on the account has such colours: the page is told these two.
  await patchGameReads(page, { colors: ["#1d4ed8", "#1e40af"] });
  // Not every game has a run by the away side (the newest may not): the first of the account's league games that does.
  let away = 0;
  for (let row = 0; row < 4 && !away; row++) {
    await openLibraryGame(page, row);
    await showGameView(page);
    await expect(track(page)).toBeVisible();
    const runs = timeline(page).locator('[data-strip="run"][data-team="2"]');
    away = await runs.first().waitFor({ state: "attached", timeout: 5_000 }).then(() => runs.count(), () => 0);
  }
  expect(away, "one of the account's games has a run by the away side among those shown").toBeGreaterThan(0);
  await expect(drawn(page, "run-hatch"), "each of them is hatched").toHaveCount(away);
});

test("a play with no team side has its mark on the lane's middle, and is the play a click on it chooses", async ({ page }) => {
  const tracked = await recordAnalytics(page);
  // No game on the account has such a play: three of the second quarter's lose their side in what the page reads.
  await patchGameReads(page, { teamless: 3 });
  await openLeagueGame(page);
  await zoomTo(page, "Q2");
  const zoomed = (await tracked()).filter((e) => e.event === "game_view_seeked" && e.properties?.via === "timeline").length;
  const inQuarter = await list(page)
    .locator("[data-row-key]")
    .evaluateAll((rows, playRow) => {
      const keys = rows.map((row) => ({ key: row.getAttribute("data-row-key") ?? "", play: row.matches(playRow) }));
      return keys.slice(keys.findIndex((k) => k.key === "period:2") + 1, keys.findIndex((k) => k.key === "period:3")).filter((k) => k.play).length;
    }, PLAY_ROW);
  await expect(drawn(page, "play-mark"), "every play of the quarter has a mark, the three with no side too").toHaveCount(inQuarter);
  // Home marks stand above the lane's middle, away marks below: what is left stands on it.
  const ys = await drawn(page, "play-mark").evaluateAll((marks) => marks.map((m) => Number(m.getAttribute("y"))));
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  expect(ys.filter((y) => y > top && y < bottom).length, "three marks stand between the two sides").toBe(3);

  const middle = await boxOf(timeline(page).locator(`[data-strip="play-mark"][y="${ys.find((y) => y > top && y < bottom)}"]`).first(), "a mark on the middle");
  await page.mouse.move(middle.x - 10, middle.y + middle.height / 2);
  await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2);
  await expect(readout(page), "the line under the track names it").toBeVisible();
  await page.mouse.click(middle.x + middle.width / 2, middle.y + middle.height / 2);
  await expect
    .poll(async () => (await tracked()).filter((e) => e.event === "game_view_seeked" && e.properties?.via === "timeline").slice(zoomed).map((e) => String(e.properties?.kind)), { message: "the click chooses a play" })
    .toEqual(["play"]);
});

test("a drag that starts on a run is a scrub: the playhead follows the pointer, and the run is not jumped to", async ({ page }) => {
  const tracked = await recordAnalytics(page);
  await openSampleGame(page);
  const run = await boxOf(drawn(page, "run").first(), "the sample game's run");
  const t = await boxOf(track(page), "the timeline's track");
  const y = run.y + run.height / 2;
  const from = run.x + run.width / 2;
  const to = from + 70 < t.x + t.width - 10 ? from + 70 : from - 70;
  await page.mouse.move(from, y);
  await page.mouse.down();
  // Held on the run and not yet moved, the video is left where it is.
  await page.waitForTimeout(120);
  expect(Math.abs((await boxOf(drawn(page, "playhead"), "the playhead")).x - from), "the press alone does not bring the playhead").toBeGreaterThan(6);
  await page.mouse.move(to, y, { steps: 8 });
  await expect
    .poll(async () => Math.abs((await boxOf(drawn(page, "playhead"), "the playhead")).x - to), { message: "dragged, the playhead comes to the pointer" })
    .toBeLessThan(4);
  await page.mouse.up();
  await expect
    .poll(async () => (await tracked()).filter((e) => e.event === "game_view_seeked").map((e) => `${String(e.properties?.via)}/${String(e.properties?.kind)}`), {
      message: "it is reported as a drag, and no run was jumped to",
    })
    .toEqual(["timeline_drag/time"]);
});

test("a jump to a timeout marks the play it leads to at once, whichever way it is made", async ({ page }) => {
  const timeoutId = await giveSampleGameATimeout(page);
  await openSampleGame(page);
  const timeoutRow = list(page).locator(`[data-row-key="timeout:${timeoutId}"]`);
  // The play the timeout leads to: the one the After timeouts list puts under it.
  await setMoment(page, "After timeouts");
  await expect(timeoutRow).toBeVisible();
  const led = await list(page)
    .locator("[data-row-key]")
    .evaluateAll((rows, key) => {
      const keys = rows.map((row) => row.getAttribute("data-row-key"));
      return keys[keys.indexOf(key) + 1] ?? null;
    }, `timeout:${timeoutId}`);
  expect(led, "the timeout leads to a play").not.toBeNull();
  await setMoment(page, null);
  await expect(playRows(page).nth(8)).toBeVisible();
  // What the Now bar says of that play: what it says when the play's own row is clicked.
  const nowBar = async () => `${await page.locator('[data-now="where"]').innerText()} ${await page.locator('[data-now="name"]').innerText()}`;
  await list(page).locator(`[data-row-key="${led}"]`).click();
  await page.evaluate(() => document.querySelector("video")?.pause());
  const ledInNowBar = await nowBar();

  const lit = () =>
    list(page)
      .locator('[data-row-key][aria-current="true"]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-row-key")));
  /** Stops the video where the jump put it: nothing happens while the list is read. */
  const hold = async () => {
    await page.evaluate(() => document.querySelector("video")?.pause());
    await expect.poll(() => page.evaluate(() => { const v = document.querySelector("video"); return !!v && v.paused && !v.seeking; }), { timeout: 15_000 }).toBe(true);
  };
  const t = await boxOf(track(page), "the timeline's track");
  const elsewhere = async () => {
    await page.mouse.click(t.x + t.width * 0.93, t.y + 6);
    await hold();
    expect(await lit(), "somewhere else in the game, another play is the one on screen").not.toEqual([led]);
  };

  // On the strip.
  const mark = await boxOf(timeline(page).locator(`[data-strip="timeout"][data-id="${timeoutId}"]`), "the timeout's mark");
  const run = await boxOf(drawn(page, "run").first(), "the graph");
  await elsewhere();
  await page.mouse.click(mark.x + mark.width / 2, run.y + run.height / 2);
  await hold();
  expect(await lit(), "a click on the timeout in the timeline: the play it leads to is the one on screen").toEqual([led]);
  expect(await nowBar(), "and the Now bar names it, so A and the label keys act on it").toBe(ledInNowBar);
  const landed = await videoTime(page);

  // Gone back past where the jump landed, the play is let go: it is no longer what the video is heading for.
  await page.evaluate((to) => {
    document.querySelector("video")!.currentTime = to;
  }, landed - 2);
  await expect.poll(lit, { message: "two seconds before the jump's place, the mark has let go" }).not.toEqual([led]);

  // Page Down, from just before it.
  await page.keyboard.press("PageDown");
  await expect.poll(() => videoTime(page), { message: "Page Down stops at the timeout" }).toBeGreaterThan(landed - 0.5);
  expect(await videoTime(page)).toBeLessThan(landed + 0.5);
  await expect.poll(lit, { message: "Page Down to the timeout: the play it leads to is the one on screen" }).toEqual([led]);
  expect(await nowBar(), "named in the Now bar").toBe(ledInNowBar);

  // On its row in the list.
  await elsewhere();
  await timeoutRow.scrollIntoViewIfNeeded();
  await timeoutRow.click();
  await hold();
  expect(await lit(), "a click on the timeout's row: the play it leads to is the one on screen").toEqual([led]);
  expect(await nowBar(), "named in the Now bar").toBe(ledInNowBar);
});

test("Page Down to a run marks its first basket at once, as a click on the run does", async ({ page }) => {
  await openSampleGame(page);
  const lit = () =>
    list(page)
      .locator('[data-row-key][aria-current="true"]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-row-key")));
  const hold = async () => {
    await page.evaluate(() => document.querySelector("video")?.pause());
    await expect.poll(() => page.evaluate(() => { const v = document.querySelector("video"); return !!v && v.paused && !v.seeking; }), { timeout: 15_000 }).toBe(true);
  };
  const run = await boxOf(drawn(page, "run").first(), "the sample game's run");
  await page.mouse.click(run.x + run.width / 2, run.y + run.height / 2);
  await hold();
  const first = await lit();
  expect(first.length, "the run's first basket is the play on screen").toBe(1);
  const landed = await videoTime(page);
  await page.evaluate((to) => {
    document.querySelector("video")!.currentTime = to;
  }, landed - 2);
  await expect.poll(lit, { message: "before the run's start, another play is on screen" }).not.toEqual(first);
  await page.keyboard.press("PageDown");
  await expect.poll(() => videoTime(page), { message: "Page Down stops at the run" }).toBeGreaterThan(landed - 0.5);
  await expect.poll(lit, { message: "its first basket is the play on screen again" }).toEqual(first);
});

/** Show on timeline: the button at the start of the line under the track, and its menu. */
const layersButton = (page: Page) => timeline(page).locator('[data-strip="layers"]');
async function switchLayers(page: Page, names: readonly string[]): Promise<void> {
  await layersButton(page).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByText("Show on timeline"), "the menu names what it is for").toBeVisible();
  // The menu stays open while layers are switched, so the strip above shows each change as it is made.
  for (const name of names) await menu.getByRole("menuitemcheckbox", { name }).click();
  await expect(menu, "still open after the switches").toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
}

test("Show on timeline hides the runs, the timeouts, the largest lead and clutch time, and keeps it so", async ({ page }) => {
  const tracked = await recordAnalytics(page);
  await openLeagueGame(page);
  await expect(drawn(page, "run").first(), "the game has runs on the strip").toBeAttached();
  await expect(drawn(page, "timeout").first(), "and timeouts").toBeAttached();
  await expect(timeline(page).locator('[data-strip="layers-dot"]'), "nothing is hidden yet").toHaveCount(0);
  const timeoutRows = await list(page).locator('[data-row-key^="timeout:"]').count();

  await switchLayers(page, ["Runs", "Timeouts", "Largest lead", "Clutch time"]);
  for (const what of ["run", "run-score", "timeout", "timeout-line", "peak"] as const) await expect(drawn(page, what), `no ${what} on the strip`).toHaveCount(0);
  await expect(timeline(page).locator('[data-strip="clutch"]')).toHaveCount(0);
  await expect(timeline(page).locator('[data-strip="layers-dot"]'), "the button says something is hidden").toHaveCount(1);
  expect(await list(page).locator('[data-row-key^="timeout:"]').count(), "the list keeps its timeouts").toBe(timeoutRows);
  const toggled = (await tracked()).filter((e) => e.event === "game_timeline_layer_toggled").map((e) => `${String(e.properties?.layer)}/${String(e.properties?.shown)}/${String(e.properties?.via)}`);
  expect(toggled).toEqual(["runs/false/button", "timeouts/false/button", "lead/false/button", "clutch/false/button"]);
  await shot(page, "J-layers-hidden");

  // Kept on this computer: the game opened again still has them hidden.
  await page.reload();
  await showGameView(page);
  await expect(track(page)).toBeVisible();
  // The timeouts are read as the view opens: once the list has them, the strip would have them too.
  await expect(list(page).locator('[data-row-key^="timeout:"]').first()).toBeAttached({ timeout: 30_000 });
  await expect(timeline(page).locator('[data-strip="layers-dot"]'), "still hidden after a reload").toHaveCount(1);
  await expect(drawn(page, "run")).toHaveCount(0);
  await expect(drawn(page, "timeout")).toHaveCount(0);

  await switchLayers(page, ["Runs", "Timeouts", "Largest lead", "Clutch time"]);
  await expect(drawn(page, "run").first(), "the runs are back").toBeAttached();
  await expect(drawn(page, "timeout").first(), "and the timeouts").toBeAttached({ timeout: 30_000 });
  await expect(timeline(page).locator('[data-strip="layers-dot"]')).toHaveCount(0);
});

test("hidden runs and timeouts are not clicked or stopped at on the strip, and their rows in the list still go there", async ({ page }) => {
  const tracked = await recordAnalytics(page);
  const timeoutId = await giveSampleGameATimeout(page);
  await openSampleGame(page);
  const seeks = async () =>
    (await tracked()).filter((e) => e.event === "game_view_seeked").map((e) => `${String(e.properties?.via)}/${String(e.properties?.kind)}`);
  const settle = () =>
    expect.poll(() => page.evaluate(() => { const v = document.querySelector("video"); v?.pause(); return !!v && v.paused && !v.seeking; }), { timeout: 15_000 }).toBe(true);
  const goTo = (to: number) =>
    page.evaluate((t) => {
      const v = document.querySelector("video")!;
      v.pause();
      v.currentTime = t;
    }, to);
  const run = await boxOf(drawn(page, "run").first(), "the sample game's run");
  await expect(drawn(page, "timeout"), "the timeout is on the strip").toHaveCount(1);
  // Where the run starts in the video.
  await page.mouse.click(run.x + run.width / 2, run.y + run.height / 2);
  await expect.poll(async () => (await seeks()).at(-1)).toBe("timeline/run");
  await settle();
  const runStart = await videoTime(page);
  // Shown, Page Down from just before it stops there: the keys reach the view.
  await goTo(Math.max(0, runStart - 2));
  await page.keyboard.press("PageDown");
  await expect.poll(async () => (await seeks()).at(-1), { message: "Page Down stops at the shown run" }).toBe("key/run");
  await settle();

  await switchLayers(page, ["Runs", "Timeouts"]);
  await expect(drawn(page, "run")).toHaveCount(0);
  await expect(drawn(page, "timeout")).toHaveCount(0);
  const before = (await seeks()).length;
  await page.mouse.click(run.x + run.width / 2, run.y + run.height / 2);
  await expect.poll(async () => (await seeks()).at(-1), { message: "a click where the run was is on its second" }).toBe("timeline/time");
  await settle();

  await goTo(Math.max(0, runStart - 2));
  await page.keyboard.press("PageDown");
  await page.waitForTimeout(800);
  const after = (await seeks()).slice(before);
  expect(after.filter((s) => s === "key/run" || s === "key/timeout"), "Page Down passes the hidden run and timeout by").toEqual([]);

  // The list is not the timeline: the timeout's row still goes to it.
  const row = list(page).locator(`[data-row-key="timeout:${timeoutId}"]`);
  await row.scrollIntoViewIfNeeded();
  await row.click();
  await expect.poll(async () => (await seeks()).at(-1), { message: "a click on the timeout's row goes to it" }).toBe("marker/timeout");
});
