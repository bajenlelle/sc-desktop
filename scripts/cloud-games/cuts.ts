/**
 * The hard cuts in a cloud game's copy, found as the desktop finds them
 * (src-tauri video_frames.rs find_cuts: the same scene filter and threshold,
 * 15-minute pieces), four pieces at a time. Used by the job after a game is
 * in the libraries; `npx tsx scripts/cloud-games/cuts.ts <file>` runs it alone.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CUT_THRESHOLD } from "@scoutable/shared/lib/video-cut-scans-db";
import { DROPOUT_THUMB, withoutDropouts, type CutThumb } from "@scoutable/shared/lib/video-jumps";

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG ?? "ffmpeg";
const CUT_CHUNK_S = 900;

export function parseSceneCuts(stderr: string, offset: number): number[] {
  return stderr
    .split("\n")
    .map((line) => line.split("pts_time:")[1]?.trim().split(/\s+/)[0])
    .map((n) => Number(n))
    .filter((t) => Number.isFinite(t) && t >= 0)
    .map((t) => Math.round((t + offset) * 1000) / 1000);
}

async function piece(path: string, start: number, span: number): Promise<number[]> {
  let stderr = "";
  try {
    const r = await run(
      FFMPEG,
      ["-hide_banner", "-nostats", "-threads", "1", "-ss", start.toFixed(3), "-t", span.toFixed(3), "-i", path, "-an", "-sn", "-vf", `scale=160:-2,select='gt(scene,${CUT_THRESHOLD})',metadata=print`, "-f", "null", "-"],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    stderr = r.stderr;
  } catch (e) {
    stderr = (e as { stderr?: string }).stderr ?? "";
    if (!stderr) throw e;
  }
  return parseSceneCuts(stderr, start);
}

export async function scanCuts(path: string, durationS: number, concurrency = 4): Promise<number[]> {
  const starts = Array.from({ length: Math.ceil(durationS / CUT_CHUNK_S) }, (_, i) => i * CUT_CHUNK_S);
  const found: number[][] = new Array(starts.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, starts.length) }, async () => {
      for (;;) {
        const i = next++;
        if (i >= starts.length) return;
        found[i] = await piece(path, starts[i], Math.min(CUT_CHUNK_S, durationS - starts[i]));
      }
    }),
  );
  const sorted = found.flat().sort((a, b) => a - b);
  return sorted.filter((t, i) => i === 0 || t - sorted[i - 1] > 0.5);
}

/**
 * Small grey thumbnails over the stretch the times span, five a second (the times dropoutProbeTimes asks for,
 * near enough): one ffmpeg run per lone cut.
 */
async function thumbsOver(path: string, times: number[]): Promise<CutThumb[]> {
  if (times.length === 0) return [];
  const start = times[0];
  const span = times[times.length - 1] - start + 0.2;
  const { width, height } = DROPOUT_THUMB;
  const r = await run(
    FFMPEG,
    ["-hide_banner", "-nostats", "-v", "error", "-ss", start.toFixed(3), "-i", path, "-t", span.toFixed(3), "-an", "-sn",
      "-vf", `fps=5,scale=${width}:${height},format=gray`, "-f", "rawvideo", "-"],
    { encoding: "buffer", maxBuffer: 16 * 1024 * 1024 },
  );
  const frame = width * height;
  const out = r.stdout as unknown as Buffer;
  const thumbs: CutThumb[] = [];
  for (let i = 0; (i + 1) * frame <= out.length; i++) thumbs.push({ t: start + i * 0.2, px: out.subarray(i * frame, (i + 1) * frame) });
  return thumbs;
}

/** The cuts without the lone ones that are dropouts (lib/video-jumps.ts isDropout): what is recorded and shared. */
export function checkedCuts(path: string, cuts: readonly number[]): Promise<number[]> {
  return withoutDropouts(cuts, (times) => thumbsOver(path, times));
}

// Run alone: prints the cuts of a file.
async function cli(file: string) {
  const { stderr } = await run(FFMPEG, ["-hide_banner", "-i", file]).catch((e) => e as { stderr: string });
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr ?? "");
  if (!m) throw new Error("no duration");
  const duration = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  const t = Date.now();
  const found = await scanCuts(file, duration);
  const cuts = await checkedCuts(file, found);
  console.log(JSON.stringify({ duration, seconds: Math.round((Date.now() - t) / 1000), cuts, dropouts: found.filter((c) => !cuts.includes(c)) }));
}
if (process.argv[1]?.endsWith("cuts.ts") && process.argv[2]) {
  cli(process.argv[2]).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
