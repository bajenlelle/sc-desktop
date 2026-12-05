/**
 * Frames a highlight project's clips that are waiting for it (crop "pending") and writes each answer into the
 * project as the app's own change: the clip's pan, and its tighter ends unless the user trimmed it. A framed clip
 * keeps its pan in the saved project, so opening the project again sends nothing.
 *
 * A play is framed once, whoever asks: first the framings kept for the recording are looked up by its fingerprint
 * (highlight_framings, lib/highlight-framings-db.ts: a second computer, or a coach with the same replay, gets them
 * without a model call); only the plays not kept are framed with Claude (lib/highlight-framing.ts), and each answer
 * is kept for the next time. Answers are also kept by play for the session, so a clip put back with Undo takes its
 * answer from there.
 *
 * Framing never holds anything up: a clip waiting for it is shown and exported centred. With framing switched off
 * (VITE_HIGHLIGHT_FRAMING=off) kept framings still apply, nothing is sent to the model, and the rest are centred.
 */
import { useEffect, useRef, useState } from "react";
import { cropWidthFrac } from "@scoutable/shared/lib/crop-path";
import { framingWindow } from "@scoutable/shared/lib/highlight-games";
import type { HighlightCandidate } from "@scoutable/shared/lib/highlight-picks";
import { applyFraming, framingFailed, setCrop, type FramingResult, type HighlightProjectDoc } from "@scoutable/shared/lib/highlight-project";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { frameHighlightClips, type FrameJob, type FrameOutcome } from "@/lib/highlight-framing";
import { findHighlightFramings, keptToResult, saveHighlightFraming, type KeptFraming } from "@/lib/highlight-framings-db";
import { highlightFramingEnabled } from "@/lib/release-flags";
import { computeVideoFingerprint, type FingerprintedVideo } from "@/lib/video-fingerprint";
import { personKey as personKeyOf } from "@scoutable/shared/lib/events";

/** Answers by play, for the session. */
const answers = new Map<string, FramingResult>();
/** Why a play's framing failed, for the session: the tile says it. */
const failures = new Map<string, string>();
/** Each video's fingerprint, worked out once a session. */
const fingerprints = new Map<string, Promise<FingerprintedVideo | null>>();
/** The same, once worked out. */
const fingerprinted = new Map<string, FingerprintedVideo | null>();
/** The kept framings per video and player, looked up once a session: null when the lookup couldn't be made. */
const kept = new Map<string, Map<number, KeptFraming> | null>();
const looking = new Set<string>();

const isShot = (c: HighlightCandidate) => c.anchor.type === "2pt" || c.anchor.type === "3pt";

function fingerprintOf(file: string): Promise<FingerprintedVideo | null> {
  if (!fingerprints.has(file)) {
    fingerprints.set(
      file,
      computeVideoFingerprint(file)
        .catch(() => null)
        .then((fv) => {
          fingerprinted.set(file, fv);
          return fv;
        }),
    );
  }
  return fingerprints.get(file)!;
}

function result(outcome: Extract<FrameOutcome, { ok: true }>, c: HighlightCandidate): FramingResult {
  return {
    keyframes: outcome.clip.keyframes,
    window: outcome.clip.window,
    check: outcome.clip.check,
    shotMissing: isShot(c) && outcome.clip.observation.releaseImage == null,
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
  /** Whose plays these are (the feed's person id): kept framings are per player. */
  matchById: ReadonlyMap<string, StoredMatch>;
  candidateByKey: ReadonlyMap<string, HighlightCandidate>;
  missingVideo: ReadonlySet<string>;
  /** The clips' times are settled (the games' sync applied): frame only then. */
  ready: boolean;
  system: (change: (doc: HighlightProjectDoc) => HighlightProjectDoc) => void;
}): { framing: ReadonlySet<string>; failure: (playKey: string | null) => string | null } {
  const inflight = useRef(new Set<string>());
  const [framing, setFraming] = useState<ReadonlySet<string>>(new Set());
  const [lookedUp, setLookedUp] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const systemRef = useRef(system);
  systemRef.current = system;

  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    // Only a 9:16 video crops: a 16:9 one keeps its clips waiting (no calls) until it's switched to 9:16.
    if (!doc || !ready || doc.format !== "9:16") return;
    const pending = doc.items.flatMap((i) => (i.kind === "clip" && i.crop.mode === "pending" ? [i] : []));
    if (pending.length === 0) return;

    // Answers already here this session: no lookup, no call.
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

    // The kept framings of each video, looked up first; clips of a video still being looked up wait for it.
    const framable = pending.filter((c) => {
      const match = matchById.get(c.source.matchId);
      return !!match?.videoUrl && !missingVideo.has(match.id);
    });
    let waiting = false;
    const fromKept: { playKey: string; r: FramingResult }[] = [];
    const toFrame: typeof framable = [];
    for (const c of framable) {
      const file = matchById.get(c.source.matchId)!.videoUrl!;
      const candidate = candidateByKey.get(c.source.playKey!)!;
      // Kept per recording and per player: the play's own (a team's video has many).
      const pk = personKeyOf(candidate.anchor);
      const lookupKey = `${file}|${pk ?? ""}`;
      if (pk && !kept.has(lookupKey)) {
        waiting = true;
        if (!looking.has(lookupKey)) {
          looking.add(lookupKey);
          void fingerprintOf(file)
            .then((fv) => (fv ? findHighlightFramings(fv.fingerprint, pk) : null))
            .catch(() => null)
            .then((found) => {
              kept.set(lookupKey, found);
              looking.delete(lookupKey);
              setLookedUp((n) => n + 1);
            });
        }
        continue;
      }
      const hit = kept.get(lookupKey)?.get(candidate.anchor.eventId);
      const fv = fingerprinted.get(file);
      if (hit && fv) {
        const r = keptToResult(hit, cropWidthFrac(fv.probe.width, fv.probe.height), isShot(candidate));
        answers.set(candidate.key, r);
        fromKept.push({ playKey: candidate.key, r });
        continue;
      }
      toFrame.push(c);
    }
    if (fromKept.length > 0) {
      system((d) => fromKept.reduce((x, k) => applyToPlay(x, k.playKey, k.r), d));
      return;
    }
    if (waiting) return;

    if (!highlightFramingEnabled()) {
      system((d) => pending.reduce((x, c) => setCrop(x, c.id, { mode: "centre", reason: "off" }), d));
      return;
    }

    const jobs: FrameJob[] = [];
    const seen = new Set<string>();
    for (const c of toFrame) {
      const key = c.source.playKey!;
      if (inflight.current.has(key) || seen.has(key)) continue;
      const match = matchById.get(c.source.matchId)!;
      seen.add(key);
      jobs.push({ candidate: candidateByKey.get(key)!, videoPath: match.videoUrl!, window: framingWindow(c), teams: { home: match.homeTeam.name, away: match.awayTeam.name } });
    }
    if (jobs.length === 0) return;
    for (const j of jobs) inflight.current.add(j.candidate.key);
    setFraming(new Set(inflight.current));
    abort.current ??= new AbortController();
    const settle = (key: string) => {
      inflight.current.delete(key);
      setFraming(new Set(inflight.current));
    };
    const jobByKey = new Map(jobs.map((j) => [j.candidate.key, j]));
    void frameHighlightClips(jobs, {
      signal: abort.current.signal,
      onClip: (o) => {
        settle(o.key);
        const job = jobByKey.get(o.key)!;
        if (o.ok) {
          const r = result(o, job.candidate);
          answers.set(o.key, r);
          failures.delete(o.key);
          systemRef.current((d) => applyToPlay(d, o.key, r));
          // Kept for the next time, for anyone with this recording.
          const pk = personKeyOf(job.candidate.anchor);
          if (pk) {
            const keep: KeptFraming = { window: job.window, observation: o.clip.observation };
            kept.get(`${job.videoPath}|${pk}`)?.set(job.candidate.anchor.eventId, keep);
            void fingerprintOf(job.videoPath).then((fv) => (fv ? saveHighlightFraming(fv.fingerprint, pk, job.candidate.anchor.eventId, keep) : undefined)).catch(() => {});
          }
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
  }, [doc, ready, matchById, candidateByKey, missingVideo, system, lookedUp]);

  return { framing, failure: (playKey) => (playKey ? (failures.get(playKey) ?? null) : null) };
}
