/**
 * Jumps in a game recording (docs/game-view.md, "Jumps in the video"): where a
 * dropped stream was joined back on, play is lost, and every later play is
 * off by as much until something places them again. The desktop finds the
 * recording's hard cuts in the background (ffmpeg's scene score, shared by
 * the recording's fingerprint: video_cut_scans); which of them are jumps
 * inside the game is worked out here, against the game's sync.
 *
 * Measured on nine downloaded games (2026-11-25): a dropped stream is a cut
 * on its own; a production's graphics in a break come as a run of cuts a few
 * seconds apart. So a jump is a cut with no other cut near it (a burst a
 * second or two long counts as one cut), inside a
 * quarter's play by the sync (not in a break, before the tip-off or after the
 * final play).
 *
 * A jump the coach has fixed is a cut in the sync (`SyncCut.jump`): plays
 * from it on are placed by it, and the plays the sync before it puts after
 * the jump were in the lost stretch: they are not in the video.
 */
import type { PlayByPlayEvent, SyncCheck, SyncCut, SyncPoint } from "../types/match";
import { computeVideoTime, formatVideoTime } from "./clip-timing";
import { withCuts } from "./period-sync";

/** A cut this far from any other is on its own: a jump, not a production's run of cuts. */
export const JUMP_ALONE_S = 30;
/**
 * Cuts this close together are one change of picture: a stream joined back on
 * can flash through a frame or two before it settles (Älmhult Beasts P16 vs
 * Södertälje, 2026-11-25: three cuts a second apart at 1:10:13). A production's
 * graphics are 3 s apart or more.
 */
export const CUT_BURST_S = 2;
/** A fix or a check this near a jump answers it. */
const ANSWERED_NEAR_S = 30;
/**
 * The play asked about is a basket at least this long after the jump by the
 * old sync: the plays just after it may be in what the drop lost (20–35 s in
 * the replays measured), and a lost play can't be found.
 */
export const JUMP_ASK_AFTER_S = 45;

/**
 * A dropout is not a jump: the picture goes black for a moment and comes back
 * to the same view (Uppsala Basket–KFUM Central, 2026-12-05, Q2 2:10: 0.7 s of
 * black during a stoppage, the clock on 2:23 before and after). A stream that
 * was dropped and joined back on cuts straight to another moment, with no black
 * (Lidingö–Aros, 551.8 s: another camera spot, the clock 6:04 → 4:11). So a
 * lone cut is looked at once found: small grey thumbnails from just before it
 * through DROPOUT_SPAN_S after it (dropoutProbeTimes), and it is a dropout when
 * the picture went dark in between and the last one is the picture before it.
 */
export const DROPOUT_SPAN_S = 3;
/** A thumbnail this dark (mean of 0–255) is the black of a dropout. */
export const DROPOUT_DARK = 30;
/** Pictures this close (mean absolute difference of 0–255) are the same view. */
export const DROPOUT_SAME = 12;
/** The thumbnails' size: enough to tell a view, small enough to grab a few dozen. */
export const DROPOUT_THUMB = { width: 32, height: 18 } as const;

/** When to look around a cut: half a second before it, then every 0.2 s up to DROPOUT_SPAN_S after. */
export function dropoutProbeTimes(cut: number): number[] {
  const times = [Math.max(0, cut - 0.5)];
  for (let t = 0.1; t <= DROPOUT_SPAN_S + 1e-9; t += 0.2) times.push(Math.round((cut + t) * 1000) / 1000);
  return times;
}

export interface CutThumb {
  /** Seconds into the video. */
  t: number;
  /** Grey levels, 0–255, row by row. */
  px: ArrayLike<number>;
}

const meanOf = (px: ArrayLike<number>) => {
  let sum = 0;
  for (let i = 0; i < px.length; i++) sum += px[i];
  return px.length ? sum / px.length : 0;
};

function difference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return Infinity;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

/** Whether the cut at `cut` is a dropout (black, then the same picture), by thumbnails around it. */
export function isDropout(cut: number, thumbs: readonly CutThumb[]): boolean {
  const sorted = [...thumbs].sort((a, b) => a.t - b.t);
  const before = [...sorted].reverse().find((f) => f.t < cut);
  const after = sorted.filter((f) => f.t > cut);
  const last = after[after.length - 1];
  if (!before || !last) return false;
  const wentDark = after.some((f) => meanOf(f.px) < DROPOUT_DARK);
  const back = meanOf(last.px) >= DROPOUT_DARK;
  return wentDark && back && difference(before.px, last.px) < DROPOUT_SAME;
}

/**
 * The cuts without the lone ones that are dropouts. `look` gives the thumbnails at the times asked for (an
 * empty list when the video can't be read there: the cut is kept).
 */
export async function withoutDropouts(
  cuts: readonly number[],
  look: (times: number[]) => Promise<CutThumb[]>,
): Promise<number[]> {
  const lone = isolatedCuts(cuts);
  const dropouts = new Set<number>();
  for (const cut of lone) {
    const thumbs = await look(dropoutProbeTimes(cut)).catch(() => []);
    if (isDropout(cut, thumbs)) dropouts.add(cut);
  }
  if (dropouts.size === 0) return [...cuts];
  // A burst counts as one cut at its last; a dropout takes its whole burst with it.
  return cuts.filter((c) => ![...dropouts].some((d) => c <= d && d - c < CUT_BURST_S));
}

/**
 * The cuts with no other cut within JUMP_ALONE_S. A burst of cuts under
 * CUT_BURST_S apart counts as one, at its last cut, where the picture after
 * the drop starts.
 */
export function isolatedCuts(cuts: readonly number[]): number[] {
  const bursts: { from: number; to: number }[] = [];
  for (const t of [...cuts].sort((a, b) => a - b)) {
    const last = bursts[bursts.length - 1];
    if (last && t - last.to < CUT_BURST_S) last.to = t;
    else bursts.push({ from: t, to: t });
  }
  return bursts
    .filter((b, i) => (i === 0 || b.from - bursts[i - 1].to > JUMP_ALONE_S) && (i === bursts.length - 1 || bursts[i + 1].from - b.to > JUMP_ALONE_S))
    .map((b) => b.to);
}

type JumpEvent = Pick<PlayByPlayEvent, "eventId" | "period" | "realWorldTime" | "gameClockTime" | "type" | "isSuccessful">;

/** A jump inside the game: where it is, the quarter it is in, and the first play after it. */
export interface VideoJump<E extends JumpEvent = JumpEvent> {
  /** Seconds into the video. */
  at: number;
  period: number;
  /** The play to ask about: the first made basket JUMP_ASK_AFTER_S after the jump by the sync, else the first one after it. */
  firstPlay: E;
  /** The first play the sync puts at or after the jump, which names where it is ("Q1 6:58"). */
  after: E;
  /** A fix starts at the jump, or a play after it has been seen in the right place: nothing left to ask. */
  answered: boolean;
}

const msOf = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : Number.NaN);

/**
 * The recording's jumps inside the game, by the sync: each isolated cut that
 * falls between a quarter's first and last play, after where the game's
 * footage starts. One the sync already answers (a cut within half a minute,
 * a check on a play after it before the next jump) is `answered`.
 */
export function videoJumps<E extends JumpEvent>(cuts: readonly number[], sync: SyncPoint, events: readonly E[]): VideoJump<E>[] {
  const timed = events
    .map((e) => ({ e, t: computeVideoTime(e, sync) }))
    .filter((p): p is { e: E; t: number } => p.t !== null && Number.isFinite(p.t) && !lostInJump(p.e, sync));
  const spans = new Map<number, { from: number; to: number }>();
  for (const { e, t } of timed) {
    const s = spans.get(e.period);
    spans.set(e.period, s ? { from: Math.min(s.from, t), to: Math.max(s.to, t) } : { from: t, to: t });
  }
  const start = sync.footageStart ?? 0;
  const found: VideoJump<E>[] = [];
  for (const at of isolatedCuts(cuts)) {
    if (at <= start + 2) continue;
    const period = [...spans.entries()].find(([, s]) => at > s.from && at < s.to)?.[0];
    if (period === undefined) continue;
    const later = timed.filter((p) => p.e.period === period && p.t >= at).sort((a, b) => a.t - b.t);
    const baskets = later.filter((p) => (p.e.type === "2pt" || p.e.type === "3pt") && p.e.isSuccessful === 1);
    const after = baskets.find((p) => p.t >= at + JUMP_ASK_AFTER_S) ?? baskets[0] ?? later[0];
    if (!after) continue;
    found.push({ at, period, firstPlay: after.e, after: later[0].e, answered: false });
  }
  found.sort((a, b) => a.at - b.at);
  const checks: SyncCheck[] = sync.checks ?? [];
  return found.map((j, i) => {
    const next = found[i + 1]?.at ?? Infinity;
    const fixed = (sync.cuts ?? []).some((c) => Math.abs(c.syncVideoTime - j.at) <= ANSWERED_NEAR_S);
    const seen = checks.some((c) => {
      const t = computeVideoTime(c, sync);
      return t !== null && Math.abs(t - c.videoTime) <= 0.05 && t >= j.at && t < next && c.period === j.period;
    });
    return { ...j, answered: fixed || seen };
  });
}

/**
 * The warning about a recording's jumps, naming each by where it is in the
 * video (`at`), so a coach can scrub there: "The video has a jump at 1:12:34.
 * Plays after it may be off." Not by game clock: the play the sync puts at a
 * jump is where it would be without the jump, which is not where the jump is.
 */
export function jumpsWarning(jumps: readonly Pick<VideoJump, "at">[]): string {
  if (jumps.length === 0) return "";
  if (jumps.length === 1) return `The video has a jump at ${formatVideoTime(jumps[0].at)}. Plays after it may be off.`;
  const times = jumps.map((j) => formatVideoTime(j.at));
  const shown = times.length > 3 ? [...times.slice(0, 3), `${times.length - 3} more`] : times;
  const where = `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  return `The video has ${jumps.length} jumps, at ${where}. Plays after a jump may be off.`;
}

/**
 * Whether a play was in the stretch a fixed jump lost: the sync before the
 * jump puts it at or after the jump, but it came before the jump's own sync
 * starts. Its footage is not in the recording.
 */
export function lostInJump(event: Pick<PlayByPlayEvent, "period" | "realWorldTime"> & { eventId?: number }, sync: SyncPoint): boolean {
  const jumps = (sync.cuts ?? []).filter((c) => c.jump && c.period === event.period);
  if (jumps.length === 0) return false;
  if (event.eventId != null && sync.playTimes?.[String(event.eventId)] !== undefined) return false;
  const at = msOf(event.realWorldTime);
  if (!Number.isFinite(at)) return false;
  const t = computeVideoTime(event, sync);
  if (t === null) return false;
  return jumps.some((j) => at < msOf(j.syncRealWorldTime) && t >= j.syncVideoTime);
}

/**
 * The fix for a jump: from the jump on, the video is placed by the play the
 * coach found after it (`event` at `foundS`), up to the next fix. The cut
 * starts at the jump itself (it is known to the frame, so nothing is narrowed
 * down), and is marked as one so the plays it lost are known.
 */
export function syncFromJump(
  sync: SyncPoint,
  jumpS: number,
  event: Pick<PlayByPlayEvent, "eventId" | "period" | "realWorldTime">,
  foundS: number,
): SyncPoint {
  const from = msOf(event.realWorldTime) - (foundS - jumpS) * 1000;
  const cut: SyncCut = {
    period: event.period,
    syncVideoTime: jumpS,
    syncRealWorldTime: new Date(Math.round(from)).toISOString(),
    eventId: event.eventId,
    jump: true,
  };
  // A fix already near the jump, or between it and the play, was a try at the same thing: this one replaces it.
  const others = (sync.cuts ?? []).filter((c) => {
    const t = msOf(c.syncRealWorldTime);
    return Math.abs(c.syncVideoTime - jumpS) > ANSWERED_NEAR_S && !(t >= from - 500 && t <= msOf(event.realWorldTime));
  });
  return withCuts(sync, [...others, cut]);
}

/** How many plays a sync leaves in lost stretches. */
export function lostPlays(events: readonly Pick<PlayByPlayEvent, "eventId" | "period" | "realWorldTime">[], sync: SyncPoint): number {
  return events.filter((e) => lostInJump(e, sync)).length;
}
