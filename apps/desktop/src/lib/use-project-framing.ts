/**
 * Frames a highlight project's clips that are waiting for it (crop "pending"), with Claude through
 * lib/highlight-framing.ts, and writes each answer into the project as the app's own change: the clip's pan, and
 * its tighter ends unless the user trimmed it. A framed clip keeps its pan in the saved project, so opening the
 * project again sends nothing.
 *
 * Answers are also kept by play for the session: a clip put back with Undo, or added again, takes its answer from
 * here instead of asking again. Framing never holds anything up: a clip waiting for it is shown and exported
 * centred. With framing switched off (VITE_HIGHLIGHT_FRAMING=off) every waiting clip is set centred and nothing
 * is sent.
 */
import { useEffect, useRef, useState } from "react";
import type { HighlightCandidate } from "@scoutable/shared/lib/highlight-picks";
import { applyFraming, framingFailed, setCrop, type FramingResult, type HighlightProjectDoc } from "@scoutable/shared/lib/highlight-project";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { frameHighlightClips, type FrameJob, type FrameOutcome } from "@/lib/highlight-framing";
import { highlightFramingEnabled } from "@/lib/release-flags";

/** Answers by play, for the session. */
const answers = new Map<string, FramingResult>();
/** Why a play's framing failed, for the session: the tile says it. */
const failures = new Map<string, string>();

function result(outcome: Extract<FrameOutcome, { ok: true }>, c: HighlightCandidate): FramingResult {
  const shot = c.anchor.type === "2pt" || c.anchor.type === "3pt";
  return {
    keyframes: outcome.clip.keyframes,
    window: outcome.clip.window,
    check: outcome.clip.check,
    shotMissing: shot && outcome.clip.observation.releaseImage == null,
  };
}

/** The pending clips of a play, all framed with one answer. */
function applyToPlay(doc: HighlightProjectDoc, playKey: string, r: FramingResult): HighlightProjectDoc {
  return doc.items.reduce((d, i) => (i.kind === "clip" && i.source.playKey === playKey && i.crop.mode === "pending" ? applyFraming(d, i.id, r) : d), doc);
}

function failPlay(doc: HighlightProjectDoc, playKey: string): HighlightProjectDoc {
  return doc.items.reduce((d, i) => (i.kind === "clip" && i.source.playKey === playKey && i.crop.mode === "pending" ? framingFailed(d, i.id) : d), doc);
}

export function useProjectFraming({
  doc,
  matchById,
  candidateByKey,
  missingVideo,
  ready,
  system,
}: {
  doc: HighlightProjectDoc | null;
  matchById: ReadonlyMap<string, StoredMatch>;
  candidateByKey: ReadonlyMap<string, HighlightCandidate>;
  missingVideo: ReadonlySet<string>;
  /** The clips' times are settled (the games' sync applied): frame only then. */
  ready: boolean;
  system: (change: (doc: HighlightProjectDoc) => HighlightProjectDoc) => void;
}): { framing: ReadonlySet<string>; failure: (playKey: string | null) => string | null } {
  const inflight = useRef(new Set<string>());
  const [framing, setFraming] = useState<ReadonlySet<string>>(new Set());
  const abort = useRef<AbortController | null>(null);
  const systemRef = useRef(system);
  systemRef.current = system;

  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    if (!doc || !ready) return;
    const pending = doc.items.flatMap((i) => (i.kind === "clip" && i.crop.mode === "pending" ? [i] : []));
    if (pending.length === 0) return;

    if (!highlightFramingEnabled()) {
      system((d) => pending.reduce((x, c) => setCrop(x, c.id, { mode: "centre", reason: "off" }), d));
      return;
    }
    // Answers already here: no call.
    const known = pending.filter((c) => c.source.playKey && answers.has(c.source.playKey));
    if (known.length > 0) {
      system((d) => known.reduce((x, c) => applyToPlay(x, c.source.playKey!, answers.get(c.source.playKey!)!), d));
      return;
    }
    // A stretch the user cut (no play) isn't framed: it stays centred until they frame it by hand.
    const unframeable = pending.filter((c) => !c.source.playKey || !candidateByKey.has(c.source.playKey));
    if (unframeable.length > 0) {
      system((d) => unframeable.reduce((x, c) => framingFailed(x, c.id), d));
      return;
    }

    const jobs: FrameJob[] = [];
    const seen = new Set<string>();
    for (const c of pending) {
      const key = c.source.playKey!;
      if (inflight.current.has(key) || seen.has(key)) continue;
      const match = matchById.get(c.source.matchId);
      if (!match?.videoUrl || missingVideo.has(match.id)) continue;
      seen.add(key);
      jobs.push({ candidate: candidateByKey.get(key)!, videoPath: match.videoUrl, window: { start: c.in, end: c.out }, teams: { home: match.homeTeam.name, away: match.awayTeam.name } });
    }
    if (jobs.length === 0) return;
    for (const j of jobs) inflight.current.add(j.candidate.key);
    setFraming(new Set(inflight.current));
    abort.current ??= new AbortController();
    const settle = (key: string) => {
      inflight.current.delete(key);
      setFraming(new Set(inflight.current));
    };
    void frameHighlightClips(jobs, {
      signal: abort.current.signal,
      onClip: (o) => {
        settle(o.key);
        const c = candidateByKey.get(o.key)!;
        if (o.ok) {
          const r = result(o, c);
          answers.set(o.key, r);
          failures.delete(o.key);
          systemRef.current((d) => applyToPlay(d, o.key, r));
        } else {
          failures.set(o.key, o.error);
          systemRef.current((d) => failPlay(d, o.key));
        }
      },
    }).then((outcomes) => {
      // Jobs that never started (switched off, the daily limit): marked so the tile says why. Left the page: kept waiting.
      for (const o of outcomes) {
        if (!inflight.current.has(o.key)) continue;
        settle(o.key);
        if (!o.ok && o.error !== "cancelled") {
          failures.set(o.key, o.error);
          systemRef.current((d) => failPlay(d, o.key));
        }
      }
    });
  }, [doc, ready, matchById, candidateByKey, missingVideo, system]);

  return { framing, failure: (playKey) => (playKey ? (failures.get(playKey) ?? null) : null) };
}
