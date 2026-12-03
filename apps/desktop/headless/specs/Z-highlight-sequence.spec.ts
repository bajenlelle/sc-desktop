/**
 * The highlight editor's sequence player (lib/sequence-player.ts) in the real 9:16 stage, on the test video and
 * nothing else: no game is read, nothing is written, no frame is grabbed and no model is called. The sequence lab
 * (pages/highlight-sequence-lab.tsx) takes its sequence from this spec:
 *   a whole clip, a clip split in two (played straight through), a slow section, a card, a cut, a held frame and
 *   a closing card.
 * Checked: the run reaches the end in about the sequence's own time, every clip stops within a few frames of its
 * end, the split has no seek, the hold lasts as long as asked, and the 9:16 stage shows the crop window (the
 * frame moved sideways) while 16:9 shows the whole frame.
 * Screenshots: sequence-<browser>-playing, -done.
 */
import { expect, FIXTURE_VIDEO, shot, test } from "../helpers";

type Measure =
  | { kind: "cut"; how: string; itemId: string; ms: number; firstFrameOffsetMs: number | null }
  | { kind: "out"; itemId: string; lastFrameVsEndFrames: number | null; by: string }
  | { kind: "hold"; itemId: string; wantedMs: number; actualMs: number }
  | { kind: "run"; wantedMs: number; actualMs: number };

test("highlight sequence: clips, a split, slow motion, a hold and cards play as one run", async ({ page, browserName }) => {
  const name = (step: string) => `sequence-${browserName}-${step}`;
  let framed = 0;
  await page.route("**/functions/v1/highlight-frame", (route) => {
    framed++;
    return route.abort();
  });

  await page.addInitScript((file) => {
    const clip = (id: string, a: number, b: number, extra: Record<string, unknown> = {}) => ({ kind: "clip", id, file, in: a, out: b, ...extra });
    const pan = (a: number, b: number) => [{ t: a, cx: 0.3 }, { t: b, cx: 0.7 }];
    (globalThis as unknown as { __sequenceLab: unknown }).__sequenceLab = {
      stills: false,
      items: [
        clip("whole", 10, 13),
        clip("split-1", 20, 21.5),
        clip("split-2", 21.5, 23),
        clip("slow", 30, 34, { slows: [{ t: 31.5, length: 2, rate: 0.5 }] }),
        { kind: "card", id: "card", seconds: 1 },
        clip("cut", 50, 52),
        clip("hold", 60, 64, { drawings: [{ id: "h", t: 62, hold: 1 }] }),
        { kind: "card", id: "end-card", seconds: 1 },
      ],
      pans: { whole: pan(10, 13), "split-1": pan(20, 23), "split-2": pan(20, 23), slow: pan(30, 34), cut: pan(50, 52), hold: pan(60, 64) },
    };
  }, FIXTURE_VIDEO);

  await page.goto("/highlights/sequence-lab");
  const stage = page.locator('[data-stage-format="9:16"]');
  await expect(stage).toBeVisible({ timeout: 30_000 });
  const measures = () => page.evaluate(() => ((globalThis as unknown as { __sequenceLab: { player?: { measures: unknown[] } } }).__sequenceLab.player?.measures ?? []) as unknown[]) as Promise<Measure[]>;
  const frameX = () => page.locator("[data-stage-frame]").evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41);

  await page.getByRole("button", { name: "Play", exact: true }).click();
  // Mid-run, in the first clip: the frame is wider than the stage and moved left to show the crop window.
  await expect(page.locator('[data-lab-mode="play"]')).toBeVisible({ timeout: 15_000 });
  await expect.poll(frameX, { message: "the 9:16 stage shows the crop window", timeout: 10_000 }).toBeLessThan(-20);
  await shot(page, name("playing"));

  // The sequence is 21 s long (3 + 3 + 6 + 1 + 2 + 5 + 1).
  await expect.poll(async () => (await measures()).some((m) => m.kind === "run"), { message: "the run reaches the end", timeout: 45_000 }).toBe(true);
  const all = await measures();
  const run = all.find((m): m is Extract<Measure, { kind: "run" }> => m.kind === "run")!;
  expect(run.wantedMs).toBe(21_000);
  expect(run.actualMs - run.wantedMs, "the run takes the sequence's own time, plus the cuts").toBeLessThan(4_000);
  expect(run.actualMs - run.wantedMs).toBeGreaterThan(-500);

  const cuts = all.filter((m): m is Extract<Measure, { kind: "cut" }> => m.kind === "cut");
  expect(cuts.filter((c) => c.how === "seamless").map((c) => c.itemId), "the split plays straight through").toEqual(["split-2"]);
  for (const c of cuts.filter((c) => c.how !== "seamless")) expect(c.ms, `${c.itemId} (${c.how}) shows its first frame`).toBeLessThan(3_000);

  const outs = all.filter((m): m is Extract<Measure, { kind: "out" }> => m.kind === "out");
  expect(outs.length, "every stretch of video reached its out point").toBeGreaterThanOrEqual(8);
  for (const o of outs) {
    if (o.lastFrameVsEndFrames === null) continue;
    expect(o.lastFrameVsEndFrames, `${o.itemId} stops at its end`).toBeGreaterThan(-4);
    expect(o.lastFrameVsEndFrames, `${o.itemId} doesn't run past its end`).toBeLessThan(4);
  }

  const hold = all.find((m): m is Extract<Measure, { kind: "hold" }> => m.kind === "hold")!;
  expect(hold.wantedMs).toBe(1_000);
  expect(Math.abs(hold.actualMs - hold.wantedMs), "the held frame lasts as long as asked").toBeLessThan(250);

  await expect(page.locator("[data-lab-results]")).toContainText("Whole run");
  await shot(page, name("done"));

  // 16:9 shows the whole frame, unmoved.
  await page.getByRole("radio", { name: "16:9" }).click();
  await expect(page.locator('[data-stage-format="16:9"]')).toBeVisible();
  await expect.poll(frameX, { timeout: 5_000 }).toBe(0);
  expect(framed, "no framing was asked for").toBe(0);
});
