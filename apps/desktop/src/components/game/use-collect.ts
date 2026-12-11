import { createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { reportPath } from "@/pages/report";
import { patchDraft } from "@/components/report/use-report-draft";
import { placeClips } from "@scoutable/shared/lib/report-draft";
import { toast } from "sonner";
import { itemKey } from "@scoutable/shared/lib/playlist-edits";
import { heldForPlayers, playlistIsShared, type HeldPlaylist } from "@scoutable/shared/lib/playlist-sharing";
import type { TimedPlay } from "@scoutable/shared/lib/game-timeline";
import type { TimedCustomClip } from "@scoutable/shared/lib/clip-composer";
import { mergeEventsIntoMatches } from "@scoutable/shared/lib/playlist-matches";
import { isClipItem, isReportClips, isVideoItem, type Playlist, type PlaylistClipItem, type PlaylistCustomItem, type PlaylistItem, type StoredMatch } from "@/types/match";
import { trackEvent } from "@/lib/analytics";
import { announcePlaylistsChanged } from "@/lib/playlist-events";
import { allPlaylistWritesSettled, enqueuePlaylistWrite, forgetPlaylistWrites, playlistWritesSettled } from "@/lib/playlist-write-queue";
import { listEventsForMatches, listMatchesByIds } from "@/lib/matches-db";
import { appendClips, createPlaylist, listPlaylists, writePlaylistItems } from "@/lib/playlists-db";
import { getCollectTarget, setAddClipsScope, setCollectTarget } from "@/lib/prefs";
import { MAX_BROWSER_GAMES } from "@scoutable/shared/lib/add-clips-games";
import { Sentry } from "@/lib/sentry";
import { DEFAULT_POST_ROLL, DEFAULT_PRE_ROLL, demoShipBlockReason, eventLookup, shipPlaylistClips } from "@/lib/ship-clips";
import { emitUploaded, onUploaded, shipScheduler, useShipStatuses } from "@/lib/background-ship";
import { unsendableClips, withUploadedFiles, type UnsendableReason } from "@scoutable/shared/lib/held-clips";
import { isCustomClipKey } from "@scoutable/shared/lib/clip-key";
import type { ShipJob } from "@scoutable/shared/lib/ship-scheduler";

/** Where an add came from: a row's plus, the Now bar (or A), "Add all", a row's menu, the selected plays, or the clip composer's "Save and add". */
export type CollectVia = "row" | "now_bar" | "bulk" | "menu" | "selection" | "composer";

/** What can be collected: a play, or one of the coach's own clips (docs/custom-clips.md). Both are keyed as their playlist rows are. */
export type Collectable = TimedPlay | TimedCustomClip;
export const isCustomCollectable = (c: Collectable): c is TimedCustomClip => "clip" in c;

/** The playlist row a collectable becomes. */
function itemOf(c: Collectable): PlaylistClipItem | PlaylistCustomItem {
  return isCustomCollectable(c) ? { type: "custom", matchId: c.clip.matchId, clipId: c.clip.id } : { type: "clip", matchId: matchOfKey(c.key), eventId: c.event.eventId };
}

/** Why clips can't be sent from here, and what the coach does about it. */
const UNSENDABLE: Record<UnsendableReason, string> = {
  sync: "Their game isn't synced yet. Set the tip-off in the game's Details, then send them.",
  video: "Their game's video isn't on this computer. Link it in the game, then send them.",
  play: "Their plays couldn't be read. Check the connection and send them again.",
};

/** One toast for the whole view: the latest add replaces the one before, and its Undo is the only one on offer. */
const COLLECT_TOAST = "game-collect";

/** This session's last playlists read, by `${orgId}|${includeUnscoped}`: the next visit shows them at once and reads again behind. */
let lastList: { key: string; list: Playlist[] } | null = null;

/** Forgets the last read, so another user signing in never sees this one's playlists. */
export function forgetPlaylistsRead(): void {
  lastList = null;
  forgetPlaylistWrites();
}

/**
 * Collecting a game's plays into a playlist from the game view: one target,
 * chosen once, then one press per play.
 *
 * Every add shows at once and is written behind it, one write after another
 * per playlist, so plays added in quick succession land in the order they
 * were pressed, here or in the game a tab switch just left. A failed write is
 * taken back and said. Undo (the toast's, or a row's menu) removes what this
 * visit added: a clip that was in the playlist before may carry notes, a
 * trim or an upload, and this view has no history to put those back from.
 *
 * A row's menu adds to any playlist once (`addToPlaylist`, `createAndAddTo`)
 * without changing the target.
 *
 * The playlists start from this session's last read in the same space (no
 * flash of "Choose playlist…" on a tab switch) and are read again behind.
 * Writes wait for that fresh read: what the server holds is the only base a
 * write goes from, and adds shown on the earlier list are shown again on the
 * fresh one.
 *
 * When players already have a playlist, its new clips go out by themselves:
 * an add schedules the send (`lib/background-ship.ts`), which runs after a
 * quiet spell, on a change of target, or as the game is left. `held` counts
 * the clips players don't have yet per shared playlist, `shipStatuses` says
 * where each send stands, and `send` sends one now. `openPlaylist` opens a
 * playlist in the editor, with the way back to this game.
 */
/**
 * Where plays are collected from: one game in the game view, a team's games
 * in its Plays view. The target is remembered under `key`.
 */
export interface CollectScope {
  /** What the target is remembered under: a game's id, or `team:${competitionId}:${teamId}`. */
  key: string;
  /** The games whose plays are collected here. */
  games: readonly StoredMatch[];
  /** A new playlist's suggested name. */
  title: string;
  /** On every collecting event. */
  surface: "game_view" | "team_plays";
}

/** A clip key's game: `${matchId}:${eventId}`. */
const matchOfKey = (key: string) => key.slice(0, key.lastIndexOf(":"));

export function useCollect({
  scope,
  orgId,
  includeUnscoped,
}: {
  scope: CollectScope;
  orgId: string | null;
  includeUnscoped: boolean;
}) {
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const gameIdsKey = scope.games.map((m) => m.id).join(",");
  const navigate = useNavigate();
  const key = `${orgId}|${includeUnscoped}`;
  const [playlists, setPlaylists] = useState<Playlist[] | null>(() => (lastList?.key === key ? lastList.list : null));
  /** This space's read has landed: until then the list shown may be the earlier one. */
  const [readLanded, setReadLanded] = useState(false);
  /** The space the shown list was read in, so a list is never kept under another's key. */
  const listKey = useRef<string | null>(playlists ? key : null);
  /** Changes shown before the read landed, made again on the list it brings; null once it has. */
  const early = useRef<((list: Playlist[] | null) => Playlist[] | null)[] | null>([]);
  /** Settles once the read has set `saved`: every write waits for it. */
  const loadedRef = useRef<Promise<void>>(Promise.resolve());
  /** The playlists this space's read found; null until it lands (or when it failed). */
  const readIds = useRef<ReadonlySet<string> | null>(null);
  /** The space this hook is in now; a read for an earlier one doesn't touch `saved`. */
  const keyNow = useRef(key);
  keyNow.current = key;
  const [targetId, setTargetId] = useState<string | null>(() => getCollectTarget(scope.key));
  const targetIdRef = useRef(targetId);
  targetIdRef.current = targetId;
  const [pickerOpen, setPickerOpenState] = useState(false);
  /** The control that asked for the picker (a row's plus, the Now bar's Add): it opens from there. Null: from its own button. */
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
  /** `${playlistId}|${clipKey}` of every clip this visit added. */
  const [addedHere, setAddedHere] = useState<ReadonlySet<string>>(() => new Set());
  const [addedTotal, setAddedTotal] = useState(0);
  /** Shared playlists this visit scheduled a send for: they go out at once when the visit ends. */
  const scheduledHere = useRef(new Set<string>());
  const pendingRef = useRef<{ plays: readonly Collectable[]; via: CollectVia; moment: string | null; onAdded?: () => void } | null>(null);
  /** What the server holds for each playlist: the base every write goes from. */
  const saved = useRef(new Map<string, PlaylistItem[]>());
  const saidHeld = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const cached = lastList?.key === key ? lastList.list : null;
    listKey.current = cached ? key : null;
    early.current = [];
    readIds.current = null;
    setReadLanded(false);
    setPlaylists(cached);
    // After the writes still in flight (from the game just left, too): never a base about to change.
    const read = allPlaylistWritesSettled()
      .then(() => listPlaylists(orgId ?? undefined, { includeUnscoped }))
      .then((list) => {
        // Set even when the page has gone, so writes made before it left still land. Merged: a playlist made
        // here while the read was out keeps its entry.
        if (keyNow.current === key) {
          for (const p of list) saved.current.set(p.id, p.items);
          readIds.current = new Set(list.map((p) => p.id));
        }
        if (cancelled) return;
        const edits = early.current ?? [];
        early.current = null;
        listKey.current = key;
        setPlaylists(edits.reduce<Playlist[] | null>((l, change) => change(l), list));
        setReadLanded(true);
      });
    loadedRef.current = read.catch(() => {});
    read.catch(() => {
      if (cancelled) return;
      early.current = null;
      listKey.current = null;
      setPlaylists([]);
    });
    return () => {
      cancelled = true;
    };
  }, [key, orgId, includeUnscoped]);

  // Leaving the game (another tab, another page) sends what this visit added to shared playlists now.
  useEffect(() => {
    const ids = scheduledHere.current;
    return () => {
      for (const id of ids) void shipScheduler.flush(id, "leave");
    };
  }, []);

  // Kept current through every add, for the next visit.
  useEffect(() => {
    if (playlists && listKey.current) lastList = { key: listKey.current, list: playlists };
  }, [playlists]);

  const target = useMemo(() => playlists?.find((p) => p.id === targetId) ?? null, [playlists, targetId]);

  // A remembered playlist that is gone (deleted, or in another space) is forgotten; an earlier list can't say so.
  useEffect(() => {
    if (readLanded && playlists && targetId && !playlists.some((p) => p.id === targetId)) {
      setTargetId(null);
      setCollectTarget(scope.key, null);
    }
  }, [readLanded, playlists, targetId, scope.key]);

  /** Changes the shown list; before the read lands, also made again on the list it brings. */
  const edit = useCallback((change: (list: Playlist[] | null) => Playlist[] | null) => {
    early.current?.push(change);
    setPlaylists(change);
  }, []);

  const mutate = useCallback(
    (playlistId: string, change: (items: PlaylistItem[]) => PlaylistItem[]) => {
      edit((prev) => prev?.map((p) => (p.id === playlistId ? { ...p, items: change(p.items) } : p)) ?? prev);
    },
    [edit],
  );

  // Files any send put up (this view's, an earlier game view's still running, the editor's): the shown and the
  // saved copies learn them, so `held` counts down and no later send cuts them again.
  useEffect(
    () =>
      onUploaded((playlistId, uploaded) => {
        const base = saved.current.get(playlistId);
        if (base) saved.current.set(playlistId, withUploadedFiles(base, uploaded));
        edit((prev) => prev?.map((p) => (p.id === playlistId ? { ...p, items: withUploadedFiles(p.items, uploaded) } : p)) ?? prev);
      }),
    [edit],
  );

  /** A playlist made here, first in the list (once: the read may already bring it). */
  const addCreated = useCallback(
    (created: Playlist) => edit((prev) => (prev?.some((p) => p.id === created.id) ? prev : [created, ...(prev ?? [])])),
    [edit],
  );

  // A playlist's writes wait for each other app-wide (lib/playlist-write-queue.ts), and for this page's read: never from the earlier list.
  const enqueue = useCallback((playlistId: string, job: () => Promise<void>) => {
    void enqueuePlaylistWrite(playlistId, job, loadedRef.current);
  }, []);

  const undo = useCallback(
    (playlist: Pick<Playlist, "id" | "name">, keys: readonly string[], via: "toast" | "row") => {
      const gone = new Set(keys);
      const isGone = (i: PlaylistItem) => isVideoItem(i) && gone.has(itemKey(i));
      let removed: PlaylistItem[] = [];
      mutate(playlist.id, (items) => {
        removed = items.filter(isGone);
        return items.filter((i) => !isGone(i));
      });
      setAddedHere((prev) => new Set([...prev].filter((k) => !gone.has(k.slice(playlist.id.length + 1)))));
      enqueue(playlist.id, async () => {
        const base = saved.current.get(playlist.id) ?? [];
        const without = base.filter((i) => !isGone(i));
        if (without.length === base.length) return; // the add itself never reached the server
        try {
          await writePlaylistItems(playlist.id, base, without);
          saved.current.set(playlist.id, without);
          setAddedTotal((n) => Math.max(0, n - (base.length - without.length)));
          trackEvent("collect_undone", { via, clips: base.length - without.length });
        } catch (e) {
          Sentry.captureException(e);
          mutate(playlist.id, (items) => [...items, ...removed]);
          setAddedHere((prev) => new Set([...prev, ...keys.map((k) => `${playlist.id}|${k}`)]));
          toast.error("Couldn't remove the clip", { id: COLLECT_TOAST, description: "Check the connection and try again." });
        }
      });
      toast(keys.length === 1 ? `Removed from ${playlist.name}` : `${keys.length} clips removed from ${playlist.name}`, {
        id: COLLECT_TOAST,
        duration: 3000,
      });
    },
    [mutate, enqueue],
  );

  /**
   * The send of a shared playlist's clips with no file, for the scheduler.
   * It reads what to send when it runs (after the writes still out), so a
   * clip taken back meanwhile is never cut. Quiet when it works: the control
   * shows a small ring while it runs, and nothing says "sent". A failure is
   * said as the editor says it, on the page or wherever the coach went.
   */
  const shipJob = useCallback(
    (playlist: Playlist): ShipJob =>
      async ({ trigger, report }) => {
        try {
          await playlistWritesSettled(playlist.id);
          // What the server holds, so a clip whose add is still out is never cut without its row.
          const items = saved.current.get(playlist.id) ?? playlist.items;
          const count = items.filter((i) => isVideoItem(i) && !i.r2Url).length;
          if (count === 0) return "sent";
          trackEvent("collect_sent", { clips: count, target: playlist.id === targetIdRef.current, trigger });
          const toShip: Playlist = { ...playlist, items };
          // Every game in the playlist read now, this one too: a sync fixed while the clips waited is the one they are cut with.
          const ids = [...new Set(items.filter(isVideoItem).map((c) => c.matchId))];
          const read = mergeEventsIntoMatches(await listMatchesByIds(ids), await listEventsForMatches(ids));
          const games = [...scopeRef.current.games.filter((m) => !read.some((r) => r.id === m.id)), ...read];
          const matchLookup = new Map(games.map((m) => [m.id, m]));
          const demoBlock = demoShipBlockReason(toShip, matchLookup);
          if (demoBlock) {
            toast.error("Couldn't send the clips", { description: demoBlock });
            return "failed";
          }
          const eventByKey = eventLookup(games);
          // Clips no cut here can make (no sync, no video, no play) would be left behind in silence: said, and the send counts as failed.
          const stuck = unsendableClips(items, matchLookup, (k) => eventByKey.has(k) || isCustomClipKey(k));
          const result = await shipPlaylistClips(toShip, {
            matchLookup,
            eventByKey,
            preRoll: DEFAULT_PRE_ROLL,
            postRoll: DEFAULT_POST_ROLL,
            quiet: true,
            onProgress: report,
            onUploaded: (uploaded) => {
              // This visit's saved copy learns the files even once the page has gone; the shown copies (here and in
              // any other game view or the editor) learn them through the bus.
              const base = saved.current.get(playlist.id);
              if (base) saved.current.set(playlist.id, withUploadedFiles(base, uploaded));
              emitUploaded(playlist.id, uploaded);
            },
          });
          if (stuck.count > 0) {
            toast.error(`${stuck.count} ${stuck.count === 1 ? "clip" : "clips"} in ${playlist.name} can't be sent yet`, {
              description: UNSENDABLE[stuck.reason ?? "play"],
            });
            return "failed";
          }
          return result && result.failures.length === 0 ? "sent" : "failed";
        } catch (e) {
          Sentry.captureException(e);
          toast.error("Couldn't send the clips", { description: e instanceof Error ? e.message : String(e) });
          return "failed";
        }
      },
    [mutate],
  );

  /** A shared playlist's new clips go out after a quiet spell (or when the coach moves on). */
  const scheduleShip = useCallback(
    (playlist: Playlist) => {
      if (!playlistIsShared(playlist)) return;
      scheduledHere.current.add(playlist.id);
      shipScheduler.schedule(playlist.id, shipJob(playlist));
    },
    [shipJob],
  );

  /**
   * Adds plays to one playlist. Never touches the target: the target's adds and a menu's one-time adds both come through here.
   * `toTarget` says which, from the caller: the add that sets the target runs before `targetId` has caught up.
   */
  const addToPlaylist = useCallback(
    (playlist: Playlist, plays: readonly Collectable[], via: CollectVia, moment: string | null, toTarget = false, toName?: string) => {
      const name = toName ?? playlist.name;
      const present = new Set(playlist.items.filter(isVideoItem).map(itemKey));
      const fresh: (PlaylistClipItem | PlaylistCustomItem)[] = [];
      for (const p of plays) {
        if (present.has(p.key)) continue;
        present.add(p.key);
        fresh.push(itemOf(p));
      }
      if (fresh.length === 0) {
        toast(plays.length === 1 ? `Already in ${name}` : `All ${plays.length} are already in ${name}`, {
          id: COLLECT_TOAST,
          duration: 2000,
        });
        return;
      }
      const keys = fresh.map(itemKey);
      // Made again on the fresh list, which may already hold a clip added elsewhere meanwhile.
      mutate(playlist.id, (items) => {
        const there = new Set(items.filter(isVideoItem).map(itemKey));
        return [...items, ...fresh.filter((c) => !there.has(itemKey(c)))];
      });
      setAddedHere((prev) => new Set([...prev, ...keys.map((k) => `${playlist.id}|${k}`)]));
      enqueue(playlist.id, async () => {
        const base = saved.current.get(playlist.id);
        // The read landed without it: deleted (or moved) since the earlier list was shown.
        const gone = !base && readIds.current !== null && !readIds.current.has(playlist.id);
        try {
          // The read failed: the server's copy is unknown, and a write from a guess could misplace the clips.
          if (!base) throw new Error("Playlist not read");
          const added = await appendClips({ id: playlist.id, items: base }, fresh);
          saved.current.set(playlist.id, [...base, ...added]);
          setAddedTotal((n) => n + added.length);
          for (const clip of added) {
            trackEvent("clip_added_to_playlist", {
              playlist_id: playlist.id,
              match_id: clip.matchId,
              custom: clip.type === "custom",
              surface: scopeRef.current.surface,
              via,
              moment,
              to_target: toTarget,
            });
          }
          if (added.length > 0) announcePlaylistsChanged();
          // The editor's Add clips starts on this game next time.
          setAddClipsScope(playlist.id, { gameIds: [...new Set(fresh.map((c) => c.matchId))].slice(0, MAX_BROWSER_GAMES), teams: [] });
        } catch (e) {
          if (!gone) Sentry.captureException(e);
          const failed = new Set(keys);
          mutate(playlist.id, (items) => items.filter((i) => !(isVideoItem(i) && failed.has(itemKey(i)))));
          setAddedHere((prev) => new Set([...prev].filter((k) => !failed.has(k.slice(playlist.id.length + 1)))));
          if (gone) {
            toast.error("That playlist is gone", { id: COLLECT_TOAST, description: "It was deleted or moved elsewhere." });
            return;
          }
          toast.error(fresh.length === 1 ? "Couldn't add the clip" : "Couldn't add the clips", {
            id: COLLECT_TOAST,
            description: "Check the connection and try again.",
          });
        }
      });
      scheduleShip(playlist);
      // Players already have this playlist: say once when they get the new clips.
      const sayHeld = playlistIsShared(playlist) && !saidHeld.current;
      // Plays the selection held that the playlist had already: said, so the count adds up.
      const already = plays.length - fresh.length;
      if (sayHeld) saidHeld.current = true;
      toast(fresh.length === 1 ? `Added to ${name}` : `${fresh.length} clips added to ${name}`, {
        id: COLLECT_TOAST,
        // Sonner's own description grey is unreadable on the dark themes.
        description:
          sayHeld || already > 0
            ? createElement(
                "span",
                { className: "text-muted-foreground" },
                [already > 0 ? `${already} ${already === 1 ? "was" : "were"} already there.` : null, sayHeld ? "Players get new clips automatically." : null]
                  .filter(Boolean)
                  .join(" "),
              )
            : undefined,
        action: { label: "Undo", onClick: () => undo(playlist, keys, "toast") },
      });
    },
    [mutate, enqueue, undo, scheduleShip],
  );

  /**
   * Adds plays to a report, into one of its sections (the play menu's "Add to
   * report ▸ AIK ▸ Keys"; docs/game-view.md): the clips go into the report's
   * own clips as any add does, then the draft places them there
   * (`placeClips`, through `patchDraft`, which never writes over an edit the
   * report hasn't saved). A play the report has in another section moves.
   * `section` null lets each clip go to its player, as the target's add does.
   * A coach's own clip goes the same way, under its key "<match>:c:<id>"; it
   * follows the first person in its Who where nothing places it.
   */
  const addToReport = useCallback(
    (report: Playlist, items: readonly Collectable[], section: { id: string; label: string } | null, moment: string | null) => {
      if (items.length === 0) return;
      addToPlaylist(report, items, "menu", moment, false, section ? `${report.name} · ${section.label}` : report.name);
      if (!section) return;
      const plays = items.filter((c): c is TimedPlay => !isCustomCollectable(c));
      const own = items.filter(isCustomCollectable);
      const keys = items.map((c) => c.key);
      const events = new Map(plays.map((p) => [p.key, p.event] as const));
      const customClips = new Map(own.map((c) => [c.clip.id, c.clip] as const));
      void patchDraft(report.id, (d) => placeClips(d, keys, section.id, events, customClips)).then((ok) => {
        if (!ok) toast.error(`Couldn't put the clips in ${section.label}`, { description: "They're in the report. Move them there from the report." });
      });
      trackEvent("scouting_report_clips_added", { clips: items.length, to: "section", from: "game_menu", own_clips: own.length });
    },
    [addToPlaylist],
  );

  /**
   * Adds plays to the target; with none chosen yet, opens the picker (from
   * `anchor`, the control that was pressed, or its own button when null) and
   * adds them once one is. `onAdded` runs once the plays went in: at once
   * with a target, after the choice without one, never when the picker is
   * dismissed (a selection they came from stays).
   */
  const add = useCallback(
    (plays: readonly Collectable[], via: CollectVia, moment: string | null = null, anchor: HTMLElement | null = null, onAdded?: () => void) => {
      if (plays.length === 0) return;
      if (target) {
        addToPlaylist(target, plays, via, moment, true);
        onAdded?.();
        return;
      }
      pendingRef.current = { plays, via, moment, onAdded };
      setPickerAnchor(anchor);
      setPickerOpenState(true);
    },
    [target, addToPlaylist],
  );

  /** The picker's own button and its dismissal: opened here it belongs to that button, and closing drops what was waiting. */
  const setPickerOpen = useCallback((open: boolean) => {
    if (!open) pendingRef.current = null;
    else setPickerAnchor(null);
    setPickerOpenState(open);
  }, []);

  const chooseTarget = useCallback(
    (playlist: Playlist, source: "existing" | "new") => {
      const pending = pendingRef.current;
      pendingRef.current = null;
      // Moving on from a playlist sends what waits in it now, before it is out of sight.
      if (targetId && targetId !== playlist.id) void shipScheduler.flush(targetId, "switch");
      setTargetId(playlist.id);
      setCollectTarget(scope.key, playlist.id);
      setPickerOpenState(false);
      trackEvent("collect_target_set", { source, shared: playlistIsShared(playlist), via: pending?.via ?? "toolbar" });
      if (pending) {
        addToPlaylist(playlist, pending.plays, pending.via, pending.moment, true);
        pending.onAdded?.();
      }
    },
    [scope.key, addToPlaylist, targetId],
  );

  const createTarget = useCallback(
    async (name: string) => {
      const created = await createPlaylist(name, undefined, orgId ?? undefined);
      trackEvent("playlist_created", { playlist_id: created.id, in_folder: false, surface: scopeRef.current.surface });
      announcePlaylistsChanged();
      saved.current.set(created.id, []);
      addCreated(created);
      chooseTarget(created, "new");
    },
    [orgId, addCreated, chooseTarget],
  );

  /** A new playlist with these plays in it, once: the target stays as it is. Throws when the create fails. */
  const createAndAddTo = useCallback(
    async (name: string, plays: readonly Collectable[], via: CollectVia, moment: string | null) => {
      const created = await createPlaylist(name, undefined, orgId ?? undefined);
      trackEvent("playlist_created", { playlist_id: created.id, in_folder: false, surface: scopeRef.current.surface });
      announcePlaylistsChanged();
      saved.current.set(created.id, []);
      addCreated(created);
      addToPlaylist(created, plays, via, moment, false);
    },
    [orgId, addCreated, addToPlaylist],
  );

  /** The clip keys in the target, for the rows' checks. */
  const inTarget = useMemo(
    () => new Set((target?.items ?? []).filter(isVideoItem).map(itemKey)),
    [target],
  );

  /** "added": this visit put it there (it can be taken back here). "in": it was there already. */
  const statusOf = useCallback(
    (key: string): "none" | "in" | "added" => {
      if (!target || !inTarget.has(key)) return "none";
      return addedHere.has(`${target.id}|${key}`) ? "added" : "in";
    },
    [target, inTarget, addedHere],
  );

  const removeAdded = useCallback(
    (play: Collectable) => {
      if (target && addedHere.has(`${target.id}|${play.key}`)) undo(target, [play.key], "row");
    },
    [target, addedHere, undo],
  );

  /**
   * Shared playlists whose players are waiting for clips (no uploaded file):
   * the target's, and any other holding this game's. Derived from the
   * playlists, so it survives leaving the page.
   */
  const held = useMemo(() => {
    // The target's, and any other holding clips of a game here, once each.
    const out = new Map<string, HeldPlaylist<Playlist>>();
    for (const id of gameIdsKey.split(",")) for (const h of heldForPlayers(playlists ?? [], id, targetId)) out.set(h.playlist.id, h);
    // As heldForPlayers orders one game's: the target first, then the most held.
    return [...out.values()].sort((a, b) => Number(b.playlist.id === targetId) - Number(a.playlist.id === targetId) || b.count - a.count);
  }, [playlists, gameIdsKey, targetId]);

  /**
   * A coach's own clip changed its range (docs/custom-clips.md): its files in these playlists were let go on the
   * server (they showed the old stretch). This visit's copies forget them too, and the shared ones are sent again,
   * cut from the new stretch.
   */
  const resendCustomClip = useCallback(
    (clipId: string, playlistIds: readonly string[]) => {
      const forget = (items: PlaylistItem[]) => items.map((i) => (i.type === "custom" && i.clipId === clipId ? { ...i, r2Url: undefined } : i));
      for (const id of playlistIds) {
        const base = saved.current.get(id);
        if (base) saved.current.set(id, forget(base));
        mutate(id, forget);
        const playlist = playlists?.find((p) => p.id === id);
        if (playlist) scheduleShip({ ...playlist, items: forget(playlist.items) });
      }
    },
    [mutate, playlists, scheduleShip],
  );

  /** Opens a playlist in the editor; its Back comes back here (lib/nav-history.ts). */
  const openPlaylist = useCallback(
    (playlistId: string) => {
      navigate("/playlists", { state: { restore: { playlistId } } });
    },
    [navigate],
  );

  /**
   * Sends a shared playlist's waiting clips now, through the scheduler, so it
   * never runs beside a send already going for that playlist (the control's
   * "Send n clips", and a click on "n clips waiting").
   */
  const send = useCallback(
    async (playlistId: string) => {
      const playlist = playlists?.find((p) => p.id === playlistId);
      if (!playlist) return;
      shipScheduler.schedule(playlist.id, shipJob(playlist));
      await shipScheduler.flush(playlist.id, "manual");
    },
    [playlists, shipJob],
  );

  /** Where each playlist's send stands (waiting, sending, failed), for the control. */
  const shipStatuses = useShipStatuses(held.map((h) => h.playlist.id));

  // A report's own clips open as the report (its page), never in the editor.
  const openTarget = useCallback(() => {
    if (!target) return;
    if (isReportClips(target)) navigate(reportPath(target.id));
    else openPlaylist(target.id);
  }, [target, openPlaylist, navigate]);

  /** The playlists to choose from: those that already hold this game's clips first. */
  const candidates = useMemo(() => {
    const list = playlists ?? [];
    const here = new Set(gameIdsKey.split(","));
    const ofGame = (p: Playlist) => p.items.filter((i) => isClipItem(i) && here.has(i.matchId)).length;
    return [...list].sort((a, b) => ofGame(b) - ofGame(a));
  }, [playlists, gameIdsKey]);

  return {
    loading: playlists === null,
    candidates,
    target,
    inTarget,
    statusOf,
    add,
    addToPlaylist,
    addToReport,
    createAndAddTo,
    removeAdded,
    chooseTarget,
    createTarget,
    pickerOpen,
    pickerAnchor,
    setPickerOpen,
    held,
    shipStatuses,
    send,
    openPlaylist,
    openTarget,
    resendCustomClip,
    /** How many clips this visit added (net of undos), for the closing event. */
    addedTotal,
    suggestedName: scope.title,
  };
}

export type Collect = ReturnType<typeof useCollect>;
