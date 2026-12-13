import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { anchorFor, customClipEdit, customClipRestore, type CustomClip, type CustomClipEditChange } from "@scoutable/shared/lib/custom-clip";
import { timeCustomClips, type ClipBand, type ClipDraft, type TimedCustomClip } from "@scoutable/shared/lib/clip-composer";
import type { PlayByPlayEvent, SyncPoint } from "@/types/match";
import { trackEvent } from "@/lib/analytics";
import { createCustomClip, deleteCustomClip, listCustomClips, updateCustomClip } from "@/lib/custom-clips-db";
import { clearShippedCustomClip } from "@/lib/playlists-db";
import { Sentry } from "@/lib/sentry";
import type { CustomLabelTarget } from "@/lib/use-clip-labels";

/** One toast for a clip's save, change or delete: the latest replaces the one before, and its Undo is the only one on offer. */
export const CUSTOM_CLIP_TOAST = "custom-clip";
/** How long a deleted clip can be brought back: its Undo's toast. The delete is written once it has gone. */
const DELETE_GRACE_MS = 6000;

/** This session's last read of each game's clips, by `${orgId}|${matchId}`: a visit shows them at once and reads again behind. */
const lastRead = new Map<string, CustomClip[]>();

/** Forgets every game's clips, so another user signing in never sees this one's. */
export function forgetCustomClipsRead(): void {
  lastRead.clear();
}

/** What the clip's labels are written through: useClipLabels' `custom`. */
interface LabelWrites {
  set: (target: CustomLabelTarget, labelIds: readonly string[], write?: boolean) => Promise<void>;
  forget: (target: CustomLabelTarget) => void;
}

/**
 * A game's custom clips in the game view (docs/custom-clips.md): the coach's
 * own, in this space, where each is in the video now. A save shows at once and
 * is written behind it; a failed write is taken back and said. A delete hides
 * the clip at once and is written when its Undo has had its time (or when the
 * game is left), so Undo puts back everything: its playlists' rows and its
 * labels, which the database would have deleted with it.
 */
export function useCustomClips({
  orgId,
  matchId,
  events,
  sync,
  bands,
  enabled,
  labels,
  onRangeChanged,
  ourSide = null,
}: {
  /** The coach's team in this game, 1 home or 2 away: a clip's key play is taken from their side of a moment (anchorFor). */
  ourSide?: 1 | 2 | null;
  /**
   * A saved clip's range changed: the playlists whose shared file of it was let go (cut from the old stretch), for
   * the host to send again. Called after the change is saved.
   */
  onRangeChanged?: (clipId: string, playlistIds: string[]) => void;
  orgId: string | null;
  matchId: string;
  events: readonly PlayByPlayEvent[];
  sync: SyncPoint | null | undefined;
  bands: readonly ClipBand[];
  enabled: boolean;
  labels: LabelWrites;
}) {
  const cacheKey = `${orgId}|${matchId}`;
  const [clips, setClips] = useState<CustomClip[]>(() => (enabled ? (lastRead.get(cacheKey) ?? []) : []));
  /** The clips as they are now, for a save or an Undo that runs after the render that made it. */
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  /** Deletes waiting for their Undo's time, by clip id: hidden meanwhile, written when the time is up. */
  const pendingDeletes = useRef(new Map<string, { clip: CustomClip; timer: number }>());
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const onRangeChangedRef = useRef(onRangeChanged);
  onRangeChangedRef.current = onRangeChanged;

  useEffect(() => {
    if (!enabled || !orgId) {
      setClips([]);
      return;
    }
    setClips(lastRead.get(cacheKey) ?? []);
    let cancelled = false;
    void listCustomClips(orgId, [matchId]).then((list) => {
      if (!cancelled) setClips(list);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, orgId, matchId, cacheKey]);

  useEffect(() => {
    if (enabled && orgId) lastRead.set(cacheKey, clips);
  }, [enabled, orgId, cacheKey, clips]);

  /** Writes a waiting delete now. */
  const commitDelete = useCallback((id: string) => {
    const pending = pendingDeletes.current.get(id);
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingDeletes.current.delete(id);
    deleteCustomClip(id)
      .then(() => {
        setClips((prev) => prev.filter((c) => c.id !== id));
        labelsRef.current.forget({ matchId: pending.clip.matchId, clipId: id });
      })
      .catch((e) => {
        Sentry.captureException(e);
        setHidden((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        toast.error("Couldn't delete the clip", { id: CUSTOM_CLIP_TOAST, description: "Check the connection and try again." });
      });
  }, []);

  // Leaving the game writes the deletes still waiting: their Undo leaves with the page.
  useEffect(() => {
    const pending = pendingDeletes.current;
    return () => {
      for (const id of [...pending.keys()]) commitDelete(id);
    };
  }, [commitDelete]);

  const timed = useMemo(
    () => timeCustomClips(clips.filter((c) => !hidden.has(c.id)), events, sync, bands),
    [clips, hidden, events, sync, bands],
  );

  /**
   * Saves a new clip. Resolves to it once the server has it (a playlist add needs the row there), or null when the
   * save failed (said). Shown at once.
   */
  const create = useCallback(
    async (draft: ClipDraft, meta: { via: string; andAdd: boolean }): Promise<TimedCustomClip | null> => {
      if (!orgId) return null;
      const id = crypto.randomUUID();
      const anchor = anchorFor(draft.start, draft.end, events, sync, ourSide);
      // Edges the coach moved (or put at the playhead with I and O) were set against the footage: the clip keeps them.
      const inMoved = Math.abs(draft.start - draft.proposed.start) >= 0.25;
      const outMoved = Math.abs(draft.end - draft.proposed.end) >= 0.25;
      const edgesSet = inMoved || outMoved || draft.prefill === "io";
      const now = new Date().toISOString();
      const shown: CustomClip = {
        id,
        userId: "",
        orgId,
        matchId,
        start: draft.start,
        end: draft.end,
        ...anchor,
        edgesSet,
        name: draft.name.trim() || null,
        players: [...draft.players],
        createdAt: now,
        updatedAt: now,
      };
      setClips((prev) => [...prev, shown]);
      const target = { matchId, clipId: id };
      if (draft.labelIds.length > 0) void labelsRef.current.set(target, draft.labelIds, false);
      try {
        const saved = await createCustomClip({ id, orgId, matchId, start: draft.start, end: draft.end, ...anchor, edgesSet, name: draft.name, players: [...draft.players] });
        setClips((prev) => prev.map((c) => (c.id === id ? saved : c)));
        // The labels go on once the clip is there to hold them.
        if (draft.labelIds.length > 0) await labelsRef.current.set(target, draft.labelIds).catch(() => {
          toast.error("Couldn't label the clip", { description: "It's saved. Label it again from its row." });
        });
        trackEvent("custom_clip_created", {
          via: meta.via,
          prefill: draft.prefill,
          length_s: Math.round(draft.end - draft.start),
          in_moved: inMoved,
          out_moved: outMoved,
          labels: draft.labelIds.length,
          players: draft.players.length,
          named: draft.name.trim().length > 0,
          and_add: meta.andAdd,
        });
        return timeCustomClips([saved], events, sync, bands)[0];
      } catch (e) {
        Sentry.captureException(e);
        setClips((prev) => prev.filter((c) => c.id !== id));
        labelsRef.current.forget(target);
        toast.error("Couldn't save the clip", { id: CUSTOM_CLIP_TOAST, description: "Check the connection and try again." });
        return null;
      }
    },
    [orgId, matchId, events, sync, bands, ourSide],
  );

  /**
   * Writes a change to a clip: shown at once, put back if the save fails. A new range lets go of the files players
   * have (cut from the old stretch) and has them sent again. `undoable` offers an Undo that puts the clip back
   * exactly as it was stored (customClipRestore), its range, anchor and whether it follows the sync included.
   */
  const write = useCallback(
    async (
      before: CustomClip,
      change: CustomClipEditChange,
      rangeChanged: boolean,
      labels: { before: readonly string[]; after: readonly string[] },
      undoable: boolean,
    ): Promise<boolean> => {
      setClips((prev) => prev.map((c) => (c.id === before.id ? { ...c, ...change } : c)));
      const target = { matchId: before.matchId, clipId: before.id };
      const labelsChanged = labels.before.length !== labels.after.length || labels.before.some((id) => !labels.after.includes(id));
      try {
        const saved = await updateCustomClip(before, change);
        setClips((prev) => prev.map((c) => (c.id === saved.id ? saved : c)));
        // Files players have show the old stretch: let them go, and have them sent again (cut from the new one).
        let resent = 0;
        if (rangeChanged) {
          try {
            const ids = await clearShippedCustomClip(saved.id);
            resent = ids.length;
            if (ids.length > 0) onRangeChangedRef.current?.(saved.id, ids);
          } catch (e) {
            Sentry.captureException(e);
          }
        }
        if (labelsChanged) await labelsRef.current.set(target, labels.after);
        trackEvent("custom_clip_edited", {
          length_s: Math.round(saved.end - saved.start),
          range_changed: rangeChanged,
          labels: labels.after.length,
          players: saved.players.length,
          named: saved.name !== null,
        });
        if (undoable) {
          // It changes everywhere it is used: say so where players will see it.
          toast("Clip updated", {
            id: CUSTOM_CLIP_TOAST,
            duration: 4000,
            description:
              resent > 0 ? `Sent again to ${resent === 1 ? "the playlist you've shared it in" : `the ${resent} playlists you've shared it in`}.` : undefined,
            action: {
              label: "Undo",
              onClick: () => {
                const now = clipsRef.current.find((c) => c.id === before.id);
                if (!now) return;
                const back = customClipRestore(before);
                const moved = Math.abs(now.start - back.start) >= 0.01 || Math.abs(now.end - back.end) >= 0.01;
                void write(now, back, moved, { before: labels.after, after: labels.before }, false);
              },
            },
          });
        }
        return true;
      } catch (e) {
        Sentry.captureException(e);
        setClips((prev) => prev.map((c) => (c.id === before.id ? before : c)));
        if (labelsChanged) void labelsRef.current.set(target, labels.before).catch(() => {});
        toast.error("Couldn't save the clip", { id: CUSTOM_CLIP_TOAST, description: "Check the connection and try again." });
        return false;
      }
    },
    [],
  );

  /**
   * Saves the composer's draft over a clip: its range only when the coach moved it from where the clip is shown
   * (customClipEdit), its name, people and labels. Undo puts it back.
   */
  const update = useCallback(
    async (draft: ClipDraft, labelsBefore: readonly string[], opts: { edgesSet?: boolean } = {}): Promise<boolean> => {
      const before = clipsRef.current.find((c) => c.id === draft.clipId);
      if (!before || !orgId) return false;
      const { rangeChanged, change } = customClipEdit(before, draft, events, sync, ourSide, opts.edgesSet ?? true);
      return write(before, change, rangeChanged, { before: labelsBefore, after: draft.labelIds }, true);
    },
    [orgId, events, sync, ourSide, write],
  );

  /** Takes a clip away at once; it is deleted when its Undo has had its time. `inPlaylists` is how many playlists hold it. */
  const remove = useCallback(
    (clip: CustomClip, via: string, inPlaylists: number) => {
      if (pendingDeletes.current.has(clip.id)) return;
      setHidden((prev) => new Set(prev).add(clip.id));
      const timer = window.setTimeout(() => commitDelete(clip.id), DELETE_GRACE_MS);
      pendingDeletes.current.set(clip.id, { clip, timer });
      trackEvent("custom_clip_deleted", { via, in_playlists: inPlaylists });
      toast("Clip deleted", {
        id: CUSTOM_CLIP_TOAST,
        duration: DELETE_GRACE_MS,
        description:
          inPlaylists > 0 ? `It's also taken out of ${inPlaylists === 1 ? "the playlist that holds it" : `the ${inPlaylists} playlists that hold it`}.` : undefined,
        action: {
          label: "Undo",
          onClick: () => {
            const pending = pendingDeletes.current.get(clip.id);
            if (!pending) return;
            window.clearTimeout(pending.timer);
            pendingDeletes.current.delete(clip.id);
            setHidden((prev) => {
              const next = new Set(prev);
              next.delete(clip.id);
              return next;
            });
          },
        },
      });
    },
    [commitDelete],
  );

  /** Takes back a clip just saved (its toast's Undo): deleted at once, nothing else holds it yet. */
  const unsave = useCallback(async (clip: CustomClip) => {
    setClips((prev) => prev.filter((c) => c.id !== clip.id));
    try {
      await deleteCustomClip(clip.id);
      labelsRef.current.forget({ matchId: clip.matchId, clipId: clip.id });
    } catch (e) {
      Sentry.captureException(e);
      setClips((prev) => (prev.some((c) => c.id === clip.id) ? prev : [...prev, clip]));
      toast.error("Couldn't take the clip back", { id: CUSTOM_CLIP_TOAST, description: "Check the connection, then delete it from its row." });
    }
  }, []);

  return { clips: timed, create, update, remove, unsave };
}

export type CustomClips = ReturnType<typeof useCustomClips>;
