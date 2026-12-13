/**
 * The desktop report's presentation mode (docs/scouting-reports.md, "The desktop"): the report's clips played one
 * after another in full screen, a section at a time (▶ on a section) or the whole report (Play report). Pure, so
 * the order is tested here: which sections take part, where it starts, what the next and previous clip are, how
 * a section is skipped to, and that a clip with nothing to play is passed over.
 *
 * A spot is a section (an index into the presented sections) and a clip in it (an index into that section's
 * clips), or no clip: the section's end card. Clips that can't play stay in their section, so the strip of the
 * section's clips can say which were passed over, and are never landed on.
 */

/** One clip as the presenter sees it: whether it has anything to play (its source isn't "none"). */
export interface PresenterClip {
  key: string;
  playable: boolean;
}

export interface PresenterSection {
  id: string;
  clips: PresenterClip[];
}

/** A section at a time (its end card offers the next one), or the whole report (its sections run on). */
export type PresenterScope = "section" | "report";

/** A clip in a section; `clip` null is the section's end card. */
export interface PresenterSpot {
  section: number;
  clip: number | null;
}

/**
 * The sections a presentation goes through, in reading order: those with clips. A section hidden from players
 * stays out, unless it is the one the coach started from (its own ▶, or a clip in it).
 */
export function presenterSections<S extends { id: string; hidden: boolean; clips: readonly unknown[] }>(sections: readonly S[], startId: string | null = null): S[] {
  return sections.filter((s) => s.clips.length > 0 && (!s.hidden || s.id === startId));
}

function firstPlayable(section: PresenterSection, from = 0): number | null {
  for (let i = Math.max(0, from); i < section.clips.length; i++) if (section.clips[i].playable) return i;
  return null;
}

function lastPlayable(section: PresenterSection, before = section.clips.length): number | null {
  for (let i = Math.min(before, section.clips.length) - 1; i >= 0; i--) if (section.clips[i].playable) return i;
  return null;
}

/** The next section after `index` with something to play, or null. */
export function nextPlayableSection(sections: readonly PresenterSection[], index: number): number | null {
  for (let s = index + 1; s < sections.length; s++) if (firstPlayable(sections[s]) !== null) return s;
  return null;
}

/** The section before `index` with something to play, or null. */
export function previousPlayableSection(sections: readonly PresenterSection[], index: number): number | null {
  for (let s = Math.min(index, sections.length) - 1; s >= 0; s--) if (firstPlayable(sections[s]) !== null) return s;
  return null;
}

/**
 * Where a presentation starts: the section `sectionId`, at `clipKey` (a tile's full screen) or its first clip,
 * passing over clips with nothing to play. A section with nothing to play at all starts on its end card; for the
 * whole report the presentation goes on to the next section that has something. Null: the section isn't
 * presented, or (the whole report) nothing in it can play.
 */
export function presenterStart(
  sections: readonly PresenterSection[],
  scope: PresenterScope,
  sectionId: string,
  clipKey: string | null = null,
): PresenterSpot | null {
  const s = sections.findIndex((x) => x.id === sectionId);
  if (s < 0) return null;
  const at = clipKey ? sections[s].clips.findIndex((c) => c.key === clipKey) : 0;
  const here = firstPlayable(sections[s], at < 0 ? 0 : at) ?? (at > 0 ? firstPlayable(sections[s]) : null);
  if (here !== null) return { section: s, clip: here };
  if (scope === "section") return { section: s, clip: null };
  const next = nextPlayableSection(sections, s);
  return next === null ? null : { section: next, clip: firstPlayable(sections[next]) };
}

/**
 * After `spot` (a clip ended, or →): the section's next clip that can play. At the section's end, a section at a
 * time stops on its end card; the whole report goes on to the next section that has something, and stops on the
 * last section's end card. On an end card, → goes on as the card's Next does (`nextPlayableSection`), else stays.
 */
export function presenterNext(sections: readonly PresenterSection[], spot: PresenterSpot, scope: PresenterScope): PresenterSpot {
  const section = sections[spot.section];
  if (!section) return spot;
  if (spot.clip === null) {
    const next = nextPlayableSection(sections, spot.section);
    return next === null ? spot : { section: next, clip: firstPlayable(sections[next]) };
  }
  const here = firstPlayable(section, spot.clip + 1);
  if (here !== null) return { section: spot.section, clip: here };
  if (scope === "section") return { section: spot.section, clip: null };
  const next = nextPlayableSection(sections, spot.section);
  return next === null ? { section: spot.section, clip: null } : { section: next, clip: firstPlayable(sections[next]) };
}

/**
 * Before `spot` (←): the section's previous clip that can play. On an end card, the section's last clip. At a
 * section's first clip the whole report goes back to the previous section's last clip; a section at a time stays.
 */
export function presenterPrevious(sections: readonly PresenterSection[], spot: PresenterSpot, scope: PresenterScope): PresenterSpot {
  const section = sections[spot.section];
  if (!section) return spot;
  const here = lastPlayable(section, spot.clip ?? section.clips.length);
  if (here !== null) return { section: spot.section, clip: here };
  if (spot.clip === null || scope === "section") return spot;
  const previous = previousPlayableSection(sections, spot.section);
  return previous === null ? spot : { section: previous, clip: lastPlayable(sections[previous]) };
}

/**
 * ⇧→ and ⇧←: the first clip of the next or previous section that has something to play, in either scope (a
 * section at a time then presents that section). Null: there is none that way.
 */
export function presenterJump(sections: readonly PresenterSection[], spot: PresenterSpot, direction: 1 | -1): PresenterSpot | null {
  const to = direction > 0 ? nextPlayableSection(sections, spot.section) : previousPlayableSection(sections, spot.section);
  return to === null ? null : { section: to, clip: firstPlayable(sections[to]) };
}

/** Whether there is a clip before `spot` to go back to (the transport's Previous). */
export function presenterCanGoBack(sections: readonly PresenterSection[], spot: PresenterSpot, scope: PresenterScope): boolean {
  const back = presenterPrevious(sections, spot, scope);
  return back.section !== spot.section || back.clip !== spot.clip;
}

/** Whether → leads anywhere from `spot`: another clip, or the end card. */
export function presenterCanGoOn(sections: readonly PresenterSection[], spot: PresenterSpot, scope: PresenterScope): boolean {
  const on = presenterNext(sections, spot, scope);
  return on.section !== spot.section || on.clip !== spot.clip;
}

/** "3 of 12": the clip's place among the section's clips that play (null on the end card). */
export function presenterPosition(section: PresenterSection, clip: number | null): { index: number; total: number } | null {
  const playable = section.clips.filter((c) => c.playable).length;
  if (clip === null || !section.clips[clip]?.playable) return null;
  return { index: section.clips.slice(0, clip).filter((c) => c.playable).length, total: playable };
}

/** How many of the section's clips are passed over, having nothing to play. */
export function skippedClips(section: PresenterSection): number {
  return section.clips.filter((c) => !c.playable).length;
}
