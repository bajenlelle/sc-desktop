import { periodLabel } from "./events";

/**
 * The game strip's rules (the desktop's timeline under the footage): when it
 * draws a mark per play, where the words on its graph go, and what the
 * pointer is on. Pure: positions come in as the strip's own pixels.
 *
 * The strip is an overview, and the list beside it already names every play.
 * So it shows the game's landmarks (quarters, the score, runs, timeouts) and
 * brings the plays out only when they answer a question: a filter is on, or
 * the coach has zoomed into one quarter, where there is room to read them.
 */

/** Whether the strip draws a mark for each listed play. */
export function stripShowsPlays(state: { filtered: boolean; zoomed: boolean }): boolean {
  return state.filtered || state.zoomed;
}

export interface StripLegend {
  /** Where the team names start on the strip. */
  x: number;
  /** How far each side's name reaches from there, swatch included; 0 with no name. */
  home: number;
  away: number;
}

export interface StripRun {
  id: number;
  team: 1 | 2;
  points: number;
  x0: number;
  x1: number;
}

/**
 * The runs that are on the strip, each given a width that can be seen and
 * pointed at. Which are on it is asked of where they really are, before any
 * widening: with one quarter on the strip the scale parks every earlier run
 * at the left edge and every later one at the right, and those are not on it.
 */
export function runsOnStrip(runs: readonly StripRun[], width: number, minWidth = 4): StripRun[] {
  return runs.filter((r) => r.x1 > 0.5 && r.x0 < width - 0.5).map((r) => ({ ...r, x1: Math.max(r.x1, r.x0 + minWidth) }));
}

export interface PlacedRunLabel {
  id: number;
  team: 1 | 2;
  /** The middle of the printed score. */
  x: number;
  /** 0 on the graph's edge (the running side's), 1 a row further in. */
  row: 0 | 1;
}

/** The room a run's score ("17–0") takes on the graph, air included. */
export const RUN_LABEL_WIDTH = 34;
/** The room a timeout's mark takes. */
const TIMEOUT_MARK_WIDTH = 11;
/** The room the largest lead's figure ("+19") takes. */
const PEAK_LABEL_WIDTH = 28;

/** Whether something `size` wide around `x` stands on the side's team name. */
function onLegend(x: number, size: number, legend: StripLegend, team: 1 | 2): boolean {
  const reach = team === 1 ? legend.home : legend.away;
  return reach > 0 && x - size / 2 < legend.x + reach && x + size / 2 > legend.x;
}

/** How far in from a side's edge its first row of figures reaches, in px. */
const EDGE_ROW = 13;

/**
 * Whether a graph's line lies along a side's edge row all the way from x0 to
 * x1: a score printed on that edge would sit on it. `points` are the line's
 * corners from left to right, in the graph's own pixels (y down from the top,
 * `height` the graph's); `startY` is where the line stands before its first
 * corner. Between corners the line stays where the last one left it, so a
 * stretch with no corner on it is judged by the one before it. The home side's
 * edge is the top, the away side's the bottom.
 */
export function lineAlongEdge(
  points: readonly { x: number; y: number }[],
  startY: number,
  at: { team: 1 | 2; x0: number; x1: number; height: number },
): boolean {
  let y = startY;
  const along: number[] = [];
  for (const p of points) {
    if (p.x <= at.x0) y = p.y;
    else if (p.x <= at.x1) along.push(p.y);
    else break;
  }
  return [y, ...along].every((v) => (at.team === 1 ? v <= EDGE_ROW : v >= at.height - EDGE_ROW));
}

/**
 * Where each run's score is printed: over the middle of its stretch, kept
 * inside the strip, on the running side's edge. A score that would stand on
 * its side's team name goes a row further in, and so does one where the
 * graph's line lies along that edge (`lineOnEdge`: a side running while far
 * ahead has its line up there), so it stands under the line and not on it. Of two that would stand on each
 * other, the larger run keeps its score; the other is still drawn as a
 * stretch and named by the pointer. A run off the strip prints nothing.
 */
export function placeRunLabels(
  runs: readonly StripRun[],
  opts: { width: number; legend: StripLegend; labelWidth?: number; lineOnEdge?: (team: 1 | 2, x0: number, x1: number) => boolean },
): PlacedRunLabel[] {
  const size = opts.labelWidth ?? RUN_LABEL_WIDTH;
  const placed: (PlacedRunLabel & { team: 1 | 2 })[] = [];
  const bySize = runs.filter((r) => r.x1 > 0 && r.x0 < opts.width).sort((a, b) => b.points - a.points || a.x0 - b.x0);
  for (const run of bySize) {
    const x = Math.min(Math.max((run.x0 + run.x1) / 2, size / 2), opts.width - size / 2);
    const row = onLegend(x, size, opts.legend, run.team) || opts.lineOnEdge?.(run.team, x - size / 2, x + size / 2) ? 1 : 0;
    if (placed.some((p) => p.team === run.team && p.row === row && Math.abs(p.x - x) < size)) continue;
    placed.push({ id: run.id, x, row, team: run.team });
  }
  return placed.sort((a, b) => a.x - b.x || a.id - b.id).map(({ id, team, x, row }) => ({ id, team, x, row }));
}

export interface StripTimeout {
  id: number;
  /** 0 for the officials'. */
  team: 0 | 1 | 2;
  x: number;
}

/**
 * Which row each timeout's mark takes: its team's edge of the graph, or a
 * row further in where something of that side already stands on the edge:
 * the team's name, a figure (`words`: a run's score, the largest lead; a
 * timeout called to stop a run stands right at its score), or an earlier
 * timeout's mark. The officials' is on the middle line, where nothing is.
 * The mark gives way, not the figure: its hairline says where it is either way.
 */
export function placeTimeoutMarks(
  timeouts: readonly StripTimeout[],
  opts: { legend: StripLegend; words?: readonly { team: 1 | 2; x: number; width: number; row: 0 | 1 }[]; markWidth?: number },
): { id: number; row: 0 | 1 }[] {
  const size = opts.markWidth ?? TIMEOUT_MARK_WIDTH;
  const placed: { team: 1 | 2; x: number; row: 0 | 1 }[] = [];
  return timeouts.map((t) => {
    if (t.team === 0) return { id: t.id, row: 0 as const };
    const team = t.team;
    const edgeTaken =
      onLegend(t.x, size, opts.legend, team) ||
      (opts.words ?? []).some((w) => w.team === team && w.row === 0 && Math.abs(w.x - t.x) < (w.width + size) / 2 + 2) ||
      placed.some((p) => p.team === team && p.row === 0 && Math.abs(p.x - t.x) < size + 1);
    const row = edgeTaken ? 1 : 0;
    placed.push({ team, x: t.x, row });
    return { id: t.id, row };
  });
}

/**
 * Where the largest lead's figure is printed: over its peak, kept inside the
 * strip, just inside the leading side's area. It stays over the peak, where
 * the area is tallest: moved aside it would land on the line. That side's
 * runs' scores and timeouts' marks have the edge (`marks`; one with no width
 * is a timeout's), and the largest lead is often reached as a run ends, so
 * with one of them over the peak the figure takes the row under it. It is
 * the one that gives way, and where that row is taken as well it isn't
 * printed: the line under the track names the largest lead too.
 */
export function placePeakLabel(
  x: number,
  opts: { width: number; marks: readonly { x: number; row: 0 | 1; width?: number }[]; labelWidth?: number; markWidth?: number },
): { x: number; row: 0 | 1 } | null {
  const half = (opts.labelWidth ?? PEAK_LABEL_WIDTH) / 2;
  const over = Math.min(Math.max(x, half), opts.width - half);
  // How near a mark's middle the figure's middle may come: half of each, and 2 px of air.
  const near = opts.marks.filter((mark) => Math.abs(mark.x - over) < half + (mark.width ?? opts.markWidth ?? TIMEOUT_MARK_WIDTH) / 2 + 2);
  if (near.length === 0) return { x: over, row: 0 };
  // On the first row the figure stands a little in from the edge, so anything near it is in its way, on either row.
  return near.some((mark) => mark.row === 1) ? null : { x: over, row: 1 };
}

/** The strip's rows: the quarter bands, the score graph, and the lane under it where the play marks are. */
export type StripZone = "band" | "chart" | "lane";

export type StripTarget = { kind: "timeout"; id: number } | { kind: "play"; key: string } | { kind: "run"; id: number } | { kind: "time" };

/**
 * What the pointer is on, which is what a click means and what the line
 * under the track names. On the graph: a timeout within reach, else the run
 * whose stretch it is in. In the lane: the play mark it is on, while marks
 * are shown, or the dot of a play in the playlist (`dots`), which is always
 * there. Anything else is the second under the pointer: with no marks on
 * the strip a click never jumps to a play nobody can see.
 */
export function stripTargetAt(
  point: { x: number; zone: StripZone },
  on: {
    timeouts: readonly { id: number; x: number }[];
    runs: readonly { id: number; x0: number; x1: number }[];
    /** The listed play nearest the pointer, and how far away it is. */
    play: { key: string; distance: number } | null;
    playsShown: boolean;
    dots?: readonly { key: string; x: number }[];
    snapPx?: number;
    timeoutPx?: number;
    dotPx?: number;
  },
): StripTarget {
  if (point.zone === "chart") {
    const reach = on.timeoutPx ?? 6;
    let nearest: { id: number; distance: number } | null = null;
    for (const t of on.timeouts) {
      const distance = Math.abs(t.x - point.x);
      if (distance <= reach && (!nearest || distance < nearest.distance)) nearest = { id: t.id, distance };
    }
    if (nearest) return { kind: "timeout", id: nearest.id };
    const run = on.runs.find((r) => point.x >= r.x0 - 1 && point.x <= r.x1 + 1);
    if (run) return { kind: "run", id: run.id };
  }
  if (point.zone === "lane") {
    // The nearest of what is drawn there: a listed play's mark (while marks are shown) or a playlist play's dot.
    let nearest: { key: string; distance: number } | null = null;
    if (on.playsShown && on.play && on.play.distance <= (on.snapPx ?? 4)) nearest = on.play;
    for (const dot of on.dots ?? []) {
      const distance = Math.abs(dot.x - point.x);
      if (distance <= (on.dotPx ?? 5) && (!nearest || distance < nearest.distance)) nearest = { key: dot.key, distance };
    }
    if (nearest) return { kind: "play", key: nearest.key };
  }
  return { kind: "time" };
}


/**
 * From when to when a run went, for the line under the track: the quarter and
 * the two clocks, the quarter named again where the run crossed a break.
 */
export function runSpanText(from: { period: number; clock: string | null }, to: { period: number; clock: string | null }): string {
  const at = (p: { period: number; clock: string | null }) => [periodLabel(p.period), p.clock].filter(Boolean).join(" · ");
  if (to.period !== from.period) return `${at(from)} to ${at(to)}`;
  return from.clock && to.clock ? `${at(from)} to ${to.clock}` : at(from);
}

/**
 * The strip's layers a coach can hide for a calmer timeline ("Show on
 * timeline"), in the menu's order. The score graph, the quarters, the
 * playhead and what the coach asked for (a filter's marks, a player's stints,
 * the playlist's dots) are always drawn: hiding them would leave no timeline,
 * or hide an answer to a question just asked.
 */
export const TIMELINE_LAYERS = ["runs", "timeouts", "lead", "clutch"] as const;
export type TimelineLayer = (typeof TIMELINE_LAYERS)[number];

/** The layers kept hidden, from what was stored (a JSON list of names): anything unreadable hides nothing. */
export function readHiddenLayers(raw: string | null): ReadonlySet<TimelineLayer> {
  if (!raw) return new Set();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return new Set();
  }
  if (!Array.isArray(parsed)) return new Set();
  return new Set(TIMELINE_LAYERS.filter((layer) => parsed.includes(layer)));
}

/** Whether Page Up and Page Down stop at a place of this kind: not at a timeout or a run the strip doesn't show. */
export function jumpShown(kind: string, hidden: ReadonlySet<TimelineLayer>): boolean {
  if (kind === "timeout") return !hidden.has("timeouts");
  if (kind === "run") return !hidden.has("runs");
  return true;
}
