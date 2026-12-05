/**
 * The highlight editor's Review view (the plays in the video, more of the subject's plays, three switches): the
 * choices it offers, kept here so the views and the tests read the same rules.
 */
import type { HighlightCandidate } from "./highlight-picks";
import { defaultReplay, playKeysInProject, setGameVolume, setReplay, type HighlightClipItem, type HighlightProjectDoc } from "./highlight-project";

/** The second a clip's still is taken at: just before its play, inside the clip. */
export function clipPosterTime(clip: Pick<HighlightClipItem, "in" | "out" | "source">): number {
  const at = (clip.source.anchorAt ?? (clip.in + clip.out) / 2) - 0.8;
  return Math.min(clip.out, Math.max(clip.in, at));
}

/**
 * The best of the subject's plays that aren't in the video yet, best first, at most `n`: plays with a candidate
 * (a basket, a block, a steal) whose game can be cut from. Ties go to the later play, as the suggestions do.
 */
export function nextBestPlays<T extends { key: string; candidate: HighlightCandidate | null }>(
  doc: HighlightProjectDoc,
  plays: readonly T[],
  placeable: (play: T & { candidate: HighlightCandidate }) => boolean,
  n = 5,
): (T & { candidate: HighlightCandidate })[] {
  const inVideo = playKeysInProject(doc);
  const order = new Map(plays.map((p, i) => [p.key, i]));
  return plays
    .filter((p): p is T & { candidate: HighlightCandidate } => !!p.candidate && !inVideo.has(p.key))
    .filter((p) => placeable(p))
    .sort((a, b) => b.candidate.score - a.candidate.score || order.get(b.key)! - order.get(a.key)!)
    .slice(0, n);
}

/** The clip of the best play in the video: the highest score, the first of equals; else the first clip. */
export function bestClipId(doc: HighlightProjectDoc, scoreOf: (playKey: string) => number | undefined): string | null {
  let best: { id: string; score: number } | null = null;
  let first: string | null = null;
  for (const item of doc.items) {
    if (item.kind !== "clip") continue;
    first ??= item.id;
    const score = item.source.playKey ? scoreOf(item.source.playKey) : undefined;
    if (score !== undefined && (!best || score > best.score)) best = { id: item.id, score };
  }
  return best?.id ?? first;
}

function bestClip(doc: HighlightProjectDoc, scoreOf: (playKey: string) => number | undefined): HighlightClipItem | null {
  const id = bestClipId(doc, scoreOf);
  return (doc.items.find((i): i is HighlightClipItem => i.kind === "clip" && i.id === id) ?? null);
}

/** The best play has its slow-mo replay. */
export function bestReplayOn(doc: HighlightProjectDoc, scoreOf: (playKey: string) => number | undefined): boolean {
  return !!bestClip(doc, scoreOf)?.replay;
}

/** The best play's slow-mo replay put in (as the editor's own default) or taken out. */
export function setBestReplay(doc: HighlightProjectDoc, on: boolean, scoreOf: (playKey: string) => number | undefined): HighlightProjectDoc {
  const clip = bestClip(doc, scoreOf);
  if (!clip || on === !!clip.replay) return doc;
  return setReplay(doc, clip.id, on ? defaultReplay(clip) : null);
}

export function gameSoundOn(doc: HighlightProjectDoc): boolean {
  return doc.audio.gameVolume > 0;
}

/** Game sound off, or back on: at full level from silence, kept at the level it has otherwise. */
export function setGameSound(doc: HighlightProjectDoc, on: boolean): HighlightProjectDoc {
  if (on === gameSoundOn(doc)) return doc;
  return setGameVolume(doc, on ? 1 : 0);
}
