import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { sideOf } from "@scoutable/shared/lib/team-video";
import { teamPath } from "@/components/entity-link";
import { useLeagues } from "@/lib/use-leagues";
import { useGameTeams } from "./use-game-teams";
import { Check, Pencil, Play, Tag, Trash2, VideoOff } from "lucide-react";
import { eventLabel, formatGameClock, hasGameClock, periodLabel, playClock } from "@scoutable/shared/lib/events";
import { clipAnchor, FIXED_CLIP_TAIL_SECONDS, placeTimeouts, placeWhistles, possessionAround } from "@scoutable/shared/lib/possession";
import {
  clipRangeWords,
  clockAt,
  clockWords,
  customClipTitle,
  lengthWords,
  draftWho,
  spansPossessions,
  newDraft,
  periodAt,
  personOf,
  setEdgeAt,
  type ClipDraft,
  type ClipPrefill,
  type TimedCustomClip,
} from "@scoutable/shared/lib/clip-composer";
import { CUSTOM_CLIP_MAX_SECONDS, CUSTOM_CLIP_MIN_SECONDS, keyPlayAmong, keyPlayOf, personKeyOf, type CustomClipPerson } from "@scoutable/shared/lib/custom-clip";
import { customClipsEnabled } from "@/lib/release-flags";
import { GAME_MOMENTS, afterTimeoutPlays, gameFlow, gameMoments, onCourtStints, scoreAfter, type GameMoment } from "@scoutable/shared/lib/game-flow";
import { EMPTY_GAME_FILTERS, gameFiltersActive, gameRows, keepCustomClip, keepPlay, type GameFilters } from "@scoutable/shared/lib/game-list";
import { playerKey, playersByTeam } from "@scoutable/shared/lib/clip-filters";
import { activeGroups } from "@scoutable/shared/lib/play-filters";
import { buildGameTimeline, momentAt, PERIOD_LEAD_SECONDS, visibleOrder, type TimedPlay } from "@scoutable/shared/lib/game-timeline";
import { jumpShown } from "@scoutable/shared/lib/game-strip";
import { useHiddenLayers } from "@/lib/timeline-layers";
import { videoLooksCut } from "@scoutable/shared/lib/period-sync";
import { NUDGE_FAR_SECONDS, NUDGE_SECONDS, nextShuttleRate, resolvePlayerKey } from "@scoutable/shared/lib/player-keys";
import { labelForKey, labelKeySlot } from "@scoutable/shared/lib/label-keys";
import { toastNoLabelOnKey } from "@/lib/label-keys";
import { clickSelection, extendSelection, moveFocus, pruneSelection, selectAll, selectAllState, toggleKey, type FocusMove } from "@scoutable/shared/lib/list-selection";
import { defaultPreRoll } from "@scoutable/shared/lib/provider";
import { cutShiftSeconds, partChecked, partOf } from "@scoutable/shared/lib/sync-check";
import { applyPresetFilters, presetLabelsGone, type FilterPreset } from "@scoutable/shared/lib/filter-presets";
import { PLAYER_DOCK_HEIGHT, PlayerStage, type PlayerStageHandle } from "@/components/editor/player-stage";
import { PlaysSelectionActions } from "@/components/plays/plays-selection-bar";
import { usePersistentVideo } from "@/components/editor/use-persistent-video";
import { usePlayLabelKeys } from "@/components/plays/use-play-label-keys";
import { useStageFit } from "@/components/plays/use-stage-fit";
import { LabelPickerPopover } from "@/components/labels/LabelPickerPopover";
import { FilterPresetsMenu } from "@/components/filter-presets-menu";
import { Page } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { AutoHeight } from "@/components/ui/auto-height";
import { Button } from "@/components/ui/button";
import { quietControl } from "@/components/ui/filter-button";
import { Callout } from "@/components/ui/group";
import { useStatsCheck } from "@/lib/use-stats-check";
import { feedCheckSummary } from "@scoutable/shared/lib/feed-check";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { trackEvent } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import { useSpaceTeam } from "@/lib/use-my-team-ids";
import { teamSideIn } from "@scoutable/shared/lib/league-teams";
import { GAMES_FALLBACK, GameTitle } from "@/components/game/game-toolbar-parts";
import { recallGamePosition, recallGameView, rememberGamePosition, rememberGameView } from "@/lib/game-tabs";
import { useHotkeys, useKeyScope, useSpaceToPlay } from "@/lib/key-scope";
import { togglePlayerMuted } from "@/lib/player-sound";
import { getGameTimelineTipSeen, setGameTimelineTipSeen } from "@/lib/prefs";
import { isLocalPath, resolveVideoInput, streamFileSrc, useVideoSrc } from "@/lib/stream";
import { useVideoCuts } from "@/lib/video-cut-scan";
import { useKeepLibrarySummary } from "@/lib/use-library-check";
import { useClipLabels } from "@/lib/use-clip-labels";
import { useFilterPresets } from "@/lib/use-filter-presets";
import { useGameMarks } from "@/lib/use-game-marks";
import { usePlayerFullscreen } from "@/lib/use-player-fullscreen";
import { videoBasename, type VideoFileStatus } from "@/lib/video-probe";
import { cn } from "@/lib/utils";
import type { PlayByPlayEvent, StoredMatch, SyncPoint } from "@/types/match";
import { jumpsWarning } from "@scoutable/shared/lib/video-jumps";
import { CollectControl } from "./collect-control";
import { GameFilterBar, type GamePerson } from "./game-filters";
import { GameLabelKeys } from "./game-label-keys";
import { GameNowBar, betweenPlays } from "./game-now-bar";
import { GameSyncBar } from "./game-sync-bar";
import { GamePlayList, type MarkerRow } from "./game-play-list";
import { ClipComposerBar, ClipComposerStrip, CustomClipNowBar, WhoPicker, type ClipPersonOption, type ComposerMode } from "./clip-composer";
import { CUSTOM_CLIP_TOAST, useCustomClips } from "./use-custom-clips";
import { playDetails } from "./game-play-row";
import { GamePlayMenuContent } from "./game-play-menu";
import { GAME_SYNC_ROW_HEIGHT, GAME_TIMELINE_HEIGHT, GameTimelineStrip, type GameTimelineHandle, type StripLandmark, type StripSyncPart } from "./game-timeline-strip";
import { SyncCue } from "./sync-cue";
import { SyncFindStrip } from "./sync-find-strip";
import { SyncFixesMenu } from "./sync-fixes-menu";
import { isCustomCollectable, useCollect, type Collectable, type CollectScope } from "./use-collect";
import { useGamePlayback } from "./use-game-playback";
import { useGameSync } from "./use-game-sync";
import { useStableCallback } from "@/hooks/use-stable-callback";
import { useWheelScrub } from "./use-wheel-scrub";

/** The players' remembered speed, shared with the playlist watch view. */
const SPEED_KEY = "scoutable_watch_speed";
/** Under the stage, in its column: the player's controls, the Now bar with its air, then the timeline. */
const UNDER_STAGE = PLAYER_DOCK_HEIGHT + 52 + GAME_TIMELINE_HEIGHT;
/** The sync's panel over the footage (game-sync-bar.tsx: 104 px with its two lines of what to do) takes the Now bar's 52 under it, and this much more. */
const SYNC_PANEL_EXTRA = 52;
/** Under the sync's frame (drawn 8 px outside the column): the same room as over it, so a window short enough to
    leave the footage no more height doesn't cut the frame's foot off. */
const SYNC_FRAME_ROOM = 16;
/** Where a game opens: this long before tip-off, so the jump ball is seen. */
const TIPOFF_LEAD_SECONDS = 5;
/** How far the footage runs ahead of a recording's clip before the clip catches up (the strip draws it at the playhead). */
const RECORDING_STEP_SECONDS = 1;

function readSpeed(): number {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY));
    return v > 0 ? v : 1;
  } catch {
    return 1;
  }
}

/** A stage-sized panel that says why there is no footage and what to do about it. */
function StagePanel({ title, body, action }: { title: string; body: string; action: ReactNode }) {
  return (
    <div className="dark absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-black/85 p-6 text-center text-white" onClick={(e) => e.stopPropagation()}>
      <VideoOff className="mb-1 size-6 text-white/60" aria-hidden />
      <p className="text-headline">{title}</p>
      <p className="max-w-sm text-callout text-white/70">{body}</p>
      <div className="mt-3">{action}</div>
    </div>
  );
}

/**
 * The game page's Game view: the whole game on one page. The player is one
 * column: the footage with its own scrubber, the Now bar under it, and under
 * that the game's timeline at the footage's width, the story of the score and
 * a way through the game. Beside it the plays, in a list that follows
 * playback (docs/game-view.md). From here a coach collects plays into a
 * playlist and labels them without leaving the game.
 *
 * Everything but the footage works without footage: a game whose video
 * isn't on this computer, or isn't synced yet, still shows its score graph,
 * its plays and its moments, and its plays can still be collected and
 * labelled.
 */

export function GameWatchView({
  match,
  videoStatus,
  viewSwitch,
  entry,
  startEventId,
  startFilters,
  autoPlay = false,
  startComposer = false,
  startEditClipId = null,
  onOpenDetails,
  onSyncChange,
  onStatsUpdated,
}: {
  match: StoredMatch;
  /** "ok": the video plays here. "missing" / "unreadable": a local file that doesn't. "none": no video linked. */
  videoStatus: VideoFileStatus | "none";
  viewSwitch: ReactNode;
  /** The open games' tabs are the row above the toolbar (there with one game too). */
  /** How the coach got here, for analytics. */
  entry: string;
  /** A play to open on (a link from elsewhere). */
  startEventId: number | null;
  /** Filters to open with instead of the remembered ones: the plays behind a number in the Stats view. */
  startFilters?: GameFilters | null;
  /** Play from the start play at once: a number in Stats was clicked to watch its plays. */
  autoPlay?: boolean;
  /** Open the clip composer on the start play (or where the game opens): the editor's "New clip from game…". */
  startComposer?: boolean;
  /** Open the clip composer on this clip of the coach's own: the editor's Edit clip…. */
  startEditClipId?: string | null;
  onOpenDetails: (opts?: { openQuarters?: boolean }) => void;
  /** The game's sync was changed here (Check sync, Fix sync): the page's copy of the game follows. */
  onSyncChange: (next: SyncPoint) => void;
  /** The game's plays were taken again from the league (Update game): the page reads the game afresh. */
  onStatsUpdated: () => void;
}) {
  const { user, activeOrgId, activeOrgIsPersonal } = useAuth();
  const video = usePersistentVideo();
  const stageHandle = useRef<PlayerStageHandle | null>(null);
  const timelineHandle = useRef<GameTimelineHandle | null>(null);
  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const playerFs = usePlayerFullscreen();
  const [speed, setSpeedState] = useState(readSpeed);
  const [duration, setDuration] = useState<number | null>(null);
  // How this game was left on an earlier visit; a link to a play opens without it, so the play is in the list.
  const [remembered] = useState(() => (startEventId === null ? recallGameView(match.id) : null));
  // The Stats view's plays come with their own filter, also when they open on a play.
  const [filters, setFilters] = useState<GameFilters>(() => startFilters ?? remembered?.filters ?? EMPTY_GAME_FILTERS);
  const [zoomPeriod, setZoomPeriod] = useState<number | null>(() => remembered?.zoomPeriod ?? null);
  useEffect(() => rememberGameView(match.id, { filters, zoomPeriod }), [match.id, filters, zoomPeriod]);
  const [labelPickerFor, setLabelPickerFor] = useState<string | null>(null);
  // The play the Now bar's label picker was opened for: it stays that play however long the choosing takes.
  const [nowLabelFor, setNowLabelFor] = useState<Collectable | null>(null);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [followSignal, setFollowSignal] = useState(0);
  const [reveal, setReveal] = useState<{ key: string; nonce: number } | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const [tipSeen, setTipSeen] = useState(() => getGameTimelineTipSeen(user?.id));
  const searchRef = useRef<HTMLInputElement | null>(null);

  const synced = !!match.syncPoint;
  const playable = videoStatus === "ok" && match.videoUrl && synced ? match.videoUrl : null;
  // A cloud game's src arrives once its URL is signed; the page is laid out for footage meanwhile.
  const src = useVideoSrc(playable);
  const footage = playable !== null;

  // ---- The game, read ------------------------------------------------------
  const { marks, reading: readingMarks } = useGameMarks(match);
  const flow = useMemo(() => gameFlow(match.events), [match.events]);
  const timeline = useMemo(
    () =>
      buildGameTimeline({
        matchId: match.id,
        events: match.events,
        sync: match.syncPoint,
        marks,
        durationSeconds: footage ? duration : null,
        preRoll: defaultPreRoll(match),
      }),
    [match, marks, duration, footage],
  );
  const moments = useMemo(() => gameMoments(flow, marks), [flow, marks]);
  const playByEvent = useMemo(() => new Map(timeline.plays.map((p) => [p.event.eventId, p])), [timeline]);
  const teams = useMemo(() => ({ home: match.homeTeam.name || "Home", away: match.awayTeam.name || "Away" }), [match.homeTeam.name, match.awayTeam.name]);
  const stripTeams = useMemo(
    () => ({ home: { name: teams.home, color: match.homeTeam.color }, away: { name: teams.away, color: match.awayTeam.color } }),
    [teams, match.homeTeam.color, match.awayTeam.color],
  );

  const hasClock = useMemo(() => hasGameClock(match.events), [match.events]);
  const people = useMemo(() => {
    const byId = new Map<number, GamePerson>();
    for (const e of match.events) {
      if (!e.player || byId.has(e.player.playerId)) continue;
      const name = `${e.player.firstName} ${e.player.familyName}`.trim();
      if (!name) continue;
      byId.set(e.player.playerId, { id: e.player.playerId, key: playerKey(e) ?? `name:${name}`, name, number: e.player.pno ? String(e.player.pno) : null, side: e.player.teamNumber === 2 ? 2 : 1 });
    }
    return [...byId.values()].sort((a, b) => a.side - b.side || (Number(a.number) || 999) - (Number(b.number) || 999));
  }, [match.events]);

  // The Filter popover's players: by team, keyed as every list keys them (playerKey).
  const playerGroups = useMemo(() => playersByTeam(match.events), [match.events]);

  const momentCounts = useMemo(() => {
    const counts = Object.fromEntries(GAME_MOMENTS.map((m) => [m, 0])) as Record<GameMoment, number>;
    for (const set of moments.values()) for (const m of set) counts[m]++;
    return counts;
  }, [moments]);

  // ---- Labels, the playlist, the filters ------------------------------------
  const labelGames = useMemo(() => [match.id], [match.id]);
  const labels = useClipLabels(activeOrgId, labelGames, "game_view");

  // ---- The coach's own clips (docs/custom-clips.md) ---------------------------------
  // Made from the footage and kept in its seconds: with no footage here there is nothing to clip, or to play one from.
  const clipsOn = useMemo(() => customClipsEnabled(), []) && !!activeOrgId && footage && timeline.axis === "video";
  // The coach's team in this game ("Your team" of the space): a clip of their steal is their "Steal".
  const spaceTeam = useSpaceTeam();
  const ourSide = useMemo(() => teamSideIn(match, spaceTeam?.name), [match, spaceTeam?.name]);
  const customClips = useCustomClips({
    ourSide,
    orgId: activeOrgId,
    matchId: match.id,
    events: match.events,
    sync: match.syncPoint,
    bands: timeline.bands,
    enabled: clipsOn,
    labels: labels.custom,
    // Its shared files showed the old stretch: sent again (collect is made below; read when the change lands).
    onRangeChanged: (clipId, ids) => resendRef.current(clipId, ids),
  });
  const resendRef = useRef<(clipId: string, ids: string[]) => void>(() => {});
  // The game on the axis with its timeouts and whistles: what a stretch of play is read from, and the clock.
  const whistles = useMemo(() => placeWhistles(marks?.whistles, timeline.timeOf), [marks, timeline]);
  const possessionTimeline = useMemo(
    () => ({ ...timeline, timeouts: placeTimeouts(marks?.timeouts, timeline.timeOf), whistles }),
    [timeline, marks, whistles],
  );
  const where = useMemo(
    () => ({
      periodAt: (t: number) => periodAt(timeline.bands, t),
      clockAt: (t: number, period: number) => clockAt(t, period, timeline.plays, whistles),
    }),
    [timeline, whistles],
  );
  const clockWordsAt = useCallback(
    (t: number) => {
      const period = where.periodAt(t);
      const c = period === null ? null : where.clockAt(t, period);
      return c === null ? null : clockWords(c);
    },
    [where],
  );
  // Presets are shared with Add clips. One keeps plays, shot types, situations and labels, never the
  // team or players (lib/filter-presets.ts): applying it leaves the Both/home/away control, the chosen
  // players, "on court", the search, the moment and the quarters as they are.
  const presets = useFilterPresets(activeOrgId, "game_view");
  const labelIds = useMemo(() => labels.labels.map((l) => l.id), [labels.labels]);
  const applyPreset = (p: FilterPreset) => {
    setFilters((f) => ({ ...f, play: applyPresetFilters(f.play, p.filters, labelIds) }));
    presets.applied(p);
    if (presetLabelsGone(p.filters, labelIds)) toast("This preset's labels no longer exist, so they weren't applied");
  };
  const collectScope = useMemo<CollectScope>(
    () => ({ key: match.id, games: [match], title: match.title, surface: "game_view" }),
    [match],
  );
  const collect = useCollect({ scope: collectScope, orgId: activeOrgId, includeUnscoped: activeOrgIsPersonal });
  resendRef.current = collect.resendCustomClip;
  // A play's team, from its row's menu: "Go to {team}" (docs/navigation.md), once the season says where its page is.
  const navigate = useNavigate();
  const gameTeams = useGameTeams(match, useLeagues());
  const goToTeamOf = (event: PlayByPlayEvent) => {
    const side = sideOf(event);
    const team = side === 1 ? gameTeams.home : side === 2 ? gameTeams.away : null;
    if (!team) return undefined;
    const name = (side === 1 ? match.homeTeam.name : match.awayTeam.name) || (side === 1 ? "Home" : "Away");
    return [{ label: `Go to ${name}`, onSelect: () => navigate(teamPath(team), { state: { from: "game" } }) }];
  };

  // One player chosen: their stints on the floor, for the strip and the "while on the floor" switch.
  const chosenPlayer = filters.play.players.size === 1 ? (people.find((p) => p.key === [...filters.play.players][0]) ?? null) : null;
  const stints = useMemo(() => (chosenPlayer ? onCourtStints(flow, chosenPlayer.id) : null), [flow, chosenPlayer]);
  const onCourtIds = useMemo(() => {
    if (!filters.onCourt || !stints || stints.length === 0) return null;
    const ids = new Set<number>();
    for (const s of stints) {
      const from = flow.indexOf.get(s.fromEventId) ?? 0;
      const to = flow.indexOf.get(s.toEventId) ?? -1;
      for (let i = from; i <= to; i++) ids.add(flow.order[i].eventId);
    }
    return ids;
  }, [filters.onCourt, stints, flow]);

  const keep = useMemo(() => keepPlay(filters, { moments, labelsOf: labels.labelsOf, onCourtIds }), [filters, moments, labels.labelsOf, onCourtIds]);
  const keepCustom = useMemo(() => keepCustomClip(filters, { labelsOf: labels.labelsOf }), [filters, labels.labelsOf]);
  const order = useMemo(() => visibleOrder(timeline, keep), [timeline, keep]);
  const rows = useMemo(
    () => gameRows({ timeline, keep, filters, flow, marks, customs: customClips.clips, keepCustom }),
    [timeline, keep, filters, flow, marks, customClips.clips, keepCustom],
  );
  const filtered = gameFiltersActive(filters);
  /** What the list holds that can be picked and added: its plays and the coach's own clips, in list order. */
  const listed = useMemo(
    () => rows.flatMap((r): Collectable[] => (r.kind === "play" ? [r.play] : r.kind === "custom" ? [r.clip] : [])),
    [rows],
  );
  const addable = useMemo(() => listed.filter((c) => collect.statusOf(c.key) === "none").length, [listed, collect]);

  // ---- Playback --------------------------------------------------------------
  const trackSeek = useCallback((via: string, kind: string, period: number | null) => {
    trackEvent("game_view_seeked", { via, kind, period });
  }, []);
  const playback = useGamePlayback({ video, plays: timeline.plays, order, allOrder: timeline.byTime, bands: timeline.bands, canPlay: footage, onSeek: trackSeek });
  // The play on screen, whatever the list is filtered to: the Now bar names it, A adds it, G labels it.
  const nowPlay = useMemo(() => (playback.nowKey ? (timeline.plays.find((p) => p.key === playback.nowKey) ?? null) : null), [timeline, playback.nowKey]);
  const refollow = useCallback(() => setFollowSignal((n) => n + 1), []);
  /** Brings a row to the top of the list: the quarter or the marker a key jumped to. */
  const revealRow = useCallback((key: string) => setReveal((prev) => ({ key, nonce: (prev?.nonce ?? 0) + 1 })), []);

  const playPlay = useCallback(
    (play: TimedPlay, via = "row") => {
      playback.playPlay(play, via);
      refollow();
    },
    [playback, refollow],
  );
  const seekTo = useCallback(
    (t: number, via: string, kind = "time", play = false) => {
      trackSeek(via, kind, null);
      playback.seekTo(t, { play, jump: true });
      refollow();
    },
    [playback, trackSeek, refollow],
  );

  // ---- The coach's own clip on screen ------------------------------------------------
  // A clip started from its row (or just saved) is the one on screen while the video is inside it: the Now bar names
  // it, its row is current, and A, G, E and the label keys act on it. It lets go once the video leaves it. Watched on
  // the video's own time updates, never as state: a render of the whole view on each one is what made it stutter.
  const [customNowKey, setCustomNowKey] = useState<string | null>(null);
  const customNow = useMemo(() => (customNowKey ? (customClips.clips.find((c) => c.key === customNowKey) ?? null) : null), [customNowKey, customClips.clips]);
  useEffect(() => {
    if (!clipsOn || !customNow) return;
    const check = () => {
      if (video.seeking) return;
      const t = video.currentTime;
      if (t < customNow.start - 1 || t > customNow.end + 0.25) setCustomNowKey(null);
    };
    check();
    video.addEventListener("timeupdate", check);
    video.addEventListener("seeked", check);
    return () => {
      video.removeEventListener("timeupdate", check);
      video.removeEventListener("seeked", check);
    };
  }, [clipsOn, customNow, video]);
  const playCustom = useCallback(
    (clip: TimedCustomClip) => {
      setCustomNowKey(clip.key);
      trackSeek("row", "custom", clip.period);
      playback.seekTo(clip.start, { play: true, jump: true });
      refollow();
    },
    [playback, trackSeek, refollow],
  );
  /** The list's current row: the clip on screen, else the play. */
  const listActiveKey = customNow?.key ?? playback.activeKey;

  // ---- The sync, checked and fixed on this video (docs/game-view.md, "Sync") -----------------
  const syncSeek = useCallback(
    (t: number, play: boolean) => {
      if (!play) video.pause();
      playback.seekTo(t, { play, jump: true });
      refollow();
    },
    [playback, video, refollow],
  );
  // The recording's hard cuts, found in the background and shared by its fingerprint (lib/video-cut-scan.ts).
  const { cuts, scanning: scanningCuts } = useVideoCuts(footage && match.syncPoint && match.videoUrl ? match.videoUrl : null);
  // What the Games page shows about the game before it opens (lib/library-summary.ts), kept as the view sees it.
  useKeepLibrarySummary({ match, marks, duration, footage, cuts, scanning: scanningCuts });
  const sync = useGameSync({ match, timeline, flow, video, duration, footage, seek: syncSeek, onSyncChange, cuts });

  // ---- The selection: plays picked to add together, as the editor's list picks clips (list-selection.ts) ----
  // The anchor is where Shift ranges grow from, the focus where the last Shift move landed; a plain arrow lets go of both.
  const anchorRef = useRef<string | null>(null);
  const extendFocusRef = useRef<string | null>(null);
  const orderKeys = useMemo(() => listed.map((c) => c.key), [listed]);
  /** Every play and clip of the game by key, listed or not. */
  const itemByKey = useMemo(() => {
    const out = new Map<string, Collectable>(timeline.plays.map((p) => [p.key, p]));
    for (const c of customClips.clips) out.set(c.key, c);
    return out;
  }, [timeline, customClips.clips]);
  /** The selected plays and clips in list order. */
  const selectedPlays = useMemo(
    () => orderKeys.filter((k) => selected.has(k)).flatMap((k) => itemByKey.get(k) ?? []),
    [orderKeys, selected, itemByKey],
  );
  /** The listed plays the target has already: select all leaves them out. */
  const blockedKeys = useMemo(() => new Set(orderKeys.filter((k) => collect.statusOf(k) !== "none")), [orderKeys, collect]);
  // A filter that hides a play takes it out of the selection: what is picked is always what is listed.
  useEffect(() => setSelected((prev) => pruneSelection(prev, orderKeys)), [orderKeys]);

  /** A click on a row: plain plays it (the selection stays), ⌘ toggles, Shift ranges. */
  function onPress(play: Collectable, { shift, toggle }: { shift: boolean; toggle: boolean }) {
    const next = clickSelection({
      order: orderKeys,
      selected,
      anchor: anchorRef.current ?? listActiveKey,
      focus: extendFocusRef.current,
      key: play.key,
      shift,
      toggle,
      // A list with checks: a plain click plays and leaves the picked plays picked (list-selection.ts).
      keepOnPlain: true,
    });
    setSelected(next.selected);
    anchorRef.current = next.anchor;
    extendFocusRef.current = next.focus;
    if (!shift && !toggle) {
      if (isCustomCollectable(play)) playCustom(play);
      else playPlay(play);
    }
  }
  /** Shift+arrows: select from the anchor to the play there, and play it. */
  function extendTo(move: FocusMove) {
    const from = extendFocusRef.current ?? listActiveKey;
    const to = moveFocus(orderKeys, from, move);
    if (to === null) return;
    const shown = (key: string | null): key is string => key !== null && orderKeys.includes(key);
    const anchor = shown(anchorRef.current) ? anchorRef.current : shown(from) ? from : to;
    setSelected((prev) => extendSelection({ order: orderKeys, selected: prev, anchor, previousFocus: shown(from) ? from : null, focus: to }));
    anchorRef.current = anchor;
    extendFocusRef.current = to;
    const item = itemByKey.get(to);
    if (item && to !== listActiveKey) {
      if (isCustomCollectable(item)) playCustom(item);
      else playPlay(item, "key");
    }
  }
  function clearSelection() {
    setSelected(new Set());
    anchorRef.current = null;
    extendFocusRef.current = null;
  }
  // Playback drives the current row: once it moves on (playing through, a marker, a quarter, the timeline), Shift+arrows
  // extend from the play it reached, not from where the last click or Shift move left off.
  useEffect(() => {
    if (listActiveKey !== extendFocusRef.current) {
      anchorRef.current = null;
      extendFocusRef.current = null;
    }
  }, [listActiveKey]);

  const setSpeed = useCallback((next: number) => {
    setSpeedState(next);
    try {
      localStorage.setItem(SPEED_KEY, String(next));
    } catch {
      // Remembering the speed is a convenience.
    }
  }, []);

  // The file's own length, once the video knows it.
  useEffect(() => {
    const update = () => setDuration(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null);
    video.addEventListener("loadedmetadata", update);
    video.addEventListener("durationchange", update);
    update();
    return () => {
      video.removeEventListener("loadedmetadata", update);
      video.removeEventListener("durationchange", update);
    };
  }, [video]);

  // Where the game opens, once: the play a link named, else where this visit's
  // last look left it, else just before tip-off. Paused, except for plays
  // opened from a number in Stats (`autoPlay`), which play at once.
  const resumeAt = useRef(recallGamePosition(match.id));
  const placed = useRef(false);
  /** The period the game opened in (null before tip-off, in a break or after): arriving there isn't a crossing. */
  const placedPeriod = useRef<number | null>(null);
  const firstBandStart = timeline.bands[0]?.start ?? null;
  useEffect(() => {
    if (!footage || placed.current || duration === null) return;
    placed.current = true;
    const linked = startEventId !== null ? playByEvent.get(startEventId) : undefined;
    const at = linked ? linked.start : (resumeAt.current ?? (firstBandStart !== null ? Math.max(0, firstBandStart - TIPOFF_LEAD_SECONDS) : 0));
    const to = Math.min(at, Math.max(0, duration - 1));
    const opened = momentAt(timeline, to, PERIOD_LEAD_SECONDS);
    placedPeriod.current = opened.phase === "live" ? opened.period : null;
    // A linked play is held as the current one through its lead-in, as a click on its row holds it: the play the
    // coach asked for is what is lit and named, not the one before it.
    if (linked) playback.seekTo(to, { hold: linked, play: autoPlay });
    else video.currentTime = to;
    // `playback` is stable enough: the placement runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [footage, duration, startEventId, playByEvent, firstBandStart, timeline, video]);

  // Remember where the coach was, for coming back from Details or the editor.
  // Kept as playback goes: by the time this view is torn down the video has
  // already given its decoder back and no longer knows where it was.
  useEffect(() => {
    if (!footage) return;
    let last = 0;
    let written = 0;
    const save = () => {
      if (last > 0) rememberGamePosition(match.id, last);
    };
    const note = () => {
      if (!placed.current || video.currentTime <= 0) return;
      last = video.currentTime;
      const now = performance.now();
      if (now - written > 3000) {
        written = now;
        save();
      }
    };
    video.addEventListener("timeupdate", note);
    video.addEventListener("seeked", note);
    video.addEventListener("pause", save);
    return () => {
      video.removeEventListener("timeupdate", note);
      video.removeEventListener("seeked", note);
      video.removeEventListener("pause", save);
      save();
    };
  }, [video, footage, match.id]);

  // ---- Full screen -----------------------------------------------------------
  const toggleFullscreen = useCallback(() => {
    if (!playerFs.active && !footage) return;
    playerFs.toggle();
  }, [playerFs, footage]);
  useEffect(() => {
    const onToggle = () => toggleFullscreen();
    window.addEventListener("player-fullscreen-toggle", onToggle);
    return () => window.removeEventListener("player-fullscreen-toggle", onToggle);
  }, [toggleFullscreen]);
  const fsRef = useRef(playerFs);
  fsRef.current = playerFs;
  useEffect(
    () => () => {
      if (fsRef.current.active) void fsRef.current.exit();
    },
    [],
  );

  // ---- Analytics -------------------------------------------------------------
  const closing = useRef({ clips: 0, labels: 0, played: 0, since: null as number | null });
  closing.current.clips = collect.addedTotal;
  closing.current.labels = labels.applied;
  useEffect(() => {
    trackEvent("game_view_opened", {
      plays: timeline.plays.length,
      synced,
      video: videoStatus === "ok" && match.videoUrl && !isLocalPath(match.videoUrl) ? "remote" : videoStatus,
      score: flow.source,
      timeouts: marks?.timeouts.length ?? 0,
      entry,
      restored: !!remembered && (gameFiltersActive(remembered.filters) || remembered.zoomPeriod !== null),
      is_demo: !!match.isDemo,
    });
    const c = closing.current;
    const onPlay = () => {
      c.since = performance.now();
    };
    const onPause = () => {
      if (c.since !== null) c.played += (performance.now() - c.since) / 1000;
      c.since = null;
    };
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    return () => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      onPause();
      trackEvent("game_view_closed", { seconds_played: Math.round(c.played), clips_added: c.clips, labels_applied: c.labels });
    };
    // Once per visit: what the game looked like when it opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A filter change is one event once the coach has stopped changing it.
  const firstFilter = useRef(true);
  useEffect(() => {
    if (firstFilter.current) {
      firstFilter.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      trackEvent("game_view_filtered", {
        team: filters.team,
        moment: filters.play.moment,
        groups: activeGroups(filters.play),
        on_court: filters.onCourt,
        picked: filters.picked !== null,
        visible: order.length,
      });
    }, 800);
    return () => window.clearTimeout(timer);
    // The count rides along; it isn't what changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  // ---- Moving through the game ----------------------------------------------
  /**
   * The places Page Up and Page Down stop at: each period's start, each timeout's restart, each run's first basket.
   * `hold` is the play a place leads to (the play out of a timeout, a run's first basket): the play on screen from
   * the moment the video goes there, whichever way it goes (a key, the timeline, the row in the list).
   */
  const hiddenLayers = useHiddenLayers();
  const jumps = useMemo(() => {
    const list: { time: number; kind: string; period: number; row: string; hold: TimedPlay | null }[] = [];
    for (const b of timeline.bands) list.push({ time: Math.max(0, b.start - PERIOD_LEAD_SECONDS), kind: "period", period: b.period, row: `period:${b.period}`, hold: null });
    const ledTo = new Map(afterTimeoutPlays(flow, marks).map(({ timeout, eventId }) => [timeout.eventId, eventId === null ? null : (playByEvent.get(eventId) ?? null)]));
    for (const t of marks?.timeouts ?? []) {
      const at = timeline.timeOf(t.resumeRealWorldTime ?? t.realWorldTime, t.period);
      if (at !== null) list.push({ time: Math.max(0, at - 3), kind: "timeout", period: t.period, row: `timeout:${t.eventId}`, hold: ledTo.get(t.eventId) ?? null });
    }
    for (const run of flow.runs) {
      const first = playByEvent.get(run.fromEventId);
      if (first) list.push({ time: first.start, kind: "run", period: run.period, row: `run:${run.fromEventId}`, hold: first });
    }
    return list.sort((a, b) => a.time - b.time);
  }, [timeline, marks, flow, playByEvent]);

  const jump = useCallback(
    (direction: 1 | -1) => {
      if (!footage) return;
      const now = video.currentTime;
      // Not at a timeout or a run hidden from the timeline (Show on timeline); a click on its row in the list still goes there.
      const stops = jumps.filter((j) => jumpShown(j.kind, hiddenLayers));
      const target = direction > 0 ? stops.find((j) => j.time > now + 0.5) : [...stops].reverse().find((j) => j.time < now - 3);
      if (!target) return;
      trackSeek("key", target.kind, target.period);
      playback.seekTo(target.time, { play: !video.paused, jump: true, hold: target.hold });
      refollow();
      revealRow(target.row);
    },
    [footage, video, jumps, hiddenLayers, playback, trackSeek, refollow, revealRow],
  );

  /**
   * A click on a run or a timeout on the timeline, with its row shown in the list. A run starts its first basket
   * exactly as its row in the list does: from that basket's pre-roll with footage, chosen without. A timeout goes to
   * the place Page Down stops at for it, with the play it leads to as the play on screen. The video is asked for
   * that place once: the press that made the click left it where it was.
   */
  const toLandmark = useCallback(
    (landmark: StripLandmark) => {
      const row = `${landmark.kind}:${landmark.id}`;
      revealRow(row);
      if (landmark.kind === "run") {
        const first = playByEvent.get(landmark.id);
        if (!first) return;
        playback.playPlay(first, "timeline", "run");
        refollow();
        return;
      }
      const target = jumps.find((j) => j.row === row);
      if (!target || !footage) return;
      trackSeek("timeline", target.kind, target.period);
      playback.seekTo(target.time, { play: true, jump: true, hold: target.hold });
      refollow();
    },
    [footage, jumps, playByEvent, playback, trackSeek, refollow, revealRow],
  );
  /** Where that click goes in the video, for the line under the track. */
  const landmarkTime = useCallback(
    (landmark: StripLandmark) => (footage ? (jumps.find((j) => j.row === `${landmark.kind}:${landmark.id}`)?.time ?? null) : null),
    [footage, jumps],
  );

  const toPeriod = useCallback(
    (period: number, via: string) => {
      const band = timeline.bands.find((b) => b.period === period);
      if (!band || !footage) return;
      trackSeek(via, "period", period);
      playback.seekTo(Math.max(0, band.start - PERIOD_LEAD_SECONDS), { play: true, jump: true });
      refollow();
      revealRow(`period:${period}`);
    },
    [timeline, footage, playback, trackSeek, refollow, revealRow],
  );

  const onMarker = useCallback(
    (row: MarkerRow) => {
      if (row.kind === "run") {
        const first = playByEvent.get(row.run.fromEventId);
        if (first) playPlay(first, "marker");
        return;
      }
      if (!footage) return;
      if (row.kind === "timeout") {
        // The same place, and the same play on screen, as its mark on the timeline and Page Down give.
        const target = jumps.find((j) => j.row === row.key);
        if (!target) return;
        trackSeek("marker", "timeout", null);
        playback.seekTo(target.time, { play: true, jump: true, hold: target.hold });
        refollow();
        return;
      }
      const band = timeline.bands.find((b) => b.period === row.period);
      if (band) seekTo(Math.max(band.start, band.end - 10), "marker", "period", true);
    },
    [footage, timeline, jumps, playByEvent, playback, playPlay, seekTo, trackSeek, refollow],
  );

  // Zoomed into a quarter, the strip turns the page when playback does.
  const livePeriod = playback.moment?.phase === "live" ? playback.moment.period : null;
  // A zoom brought back from an earlier visit stays: where the game opens isn't playback crossing a period.
  const zoomRestored = useRef(zoomPeriod !== null);
  useEffect(() => {
    if (livePeriod === null) return;
    if (zoomRestored.current) {
      // Before the game is placed the playhead isn't where it opens yet.
      if (!placed.current) return;
      zoomRestored.current = false;
      if (livePeriod === placedPeriod.current) return;
    }
    if (zoomPeriod !== null && livePeriod !== zoomPeriod) setZoomPeriod(livePeriod);
    // Only playback crossing into another period turns the page, not the coach choosing one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [livePeriod]);

  const dismissTip = useCallback(() => {
    if (tipSeen) return;
    setTipSeen(true);
    setGameTimelineTipSeen(user?.id);
  }, [tipSeen, user?.id]);

  // ---- Adding and labelling the play on screen ---------------------------------
  const between = footage && playback.moment !== null && playback.moment.phase !== "live";
  // A quarter has no play of its own until its first one: the last play of the quarter before isn't "now".
  const stale =
    footage && nowPlay !== null && nowPlay.reach === "in" && playback.moment?.phase === "live" && playback.moment.period !== null && nowPlay.event.period < playback.moment.period;
  const current = between || stale ? null : nowPlay;

  // ---- The clip composer (docs/custom-clips.md) ----------------------------------------
  // A clip being made or changed: the Now bar and the timeline make way for its line and its strip, and the footage
  // loops over it. Opened by Clip (C), a play's "Clip whole possession", I or O (that edge at the playhead), X (the
  // play's own clip), or a saved clip's Edit (E).
  const [draft, setDraft] = useState<ClipDraft | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const composerMeta = useRef<{ via: string; since: number; labelsBefore: readonly string[] }>({ via: "key", since: 0, labelsBefore: [] });
  const [saving, setSaving] = useState(false);
  const [draftLabelsOpen, setDraftLabelsOpen] = useState(false);
  const [whoOpen, setWhoOpen] = useState(false);
  /** An edge is held: the footage follows the handle, and the loop rests. */
  const edgeHeld = useRef(false);
  /**
   * Recording: I put the start at the playhead and the end follows the footage as it plays, past the stretch of
   * play, past the plays, until O puts it at the playhead (or a handle takes it, or ten minutes, the most a clip
   * runs). The loop rests meanwhile.
   */
  const [recording, setRecordingState] = useState(false);
  const recordingRef = useRef(false);
  const setRecording = useCallback((on: boolean) => {
    recordingRef.current = on;
    setRecordingState(on);
  }, []);
  /** A recording's clip brought up to where the footage is (it moves a second at a time while it plays). */
  const catchUpRecording = useCallback(() => {
    const d = draftRef.current;
    if (!d || !recordingRef.current) return;
    const t = Math.min(video.currentTime, d.start + CUSTOM_CLIP_MAX_SECONDS, duration ?? Infinity);
    if (t > d.end) setDraft((x) => (x ? { ...x, end: t } : x));
  }, [video, duration]);
  const composing = draft !== null;
  // What the strip's frames are read from: the file on this computer, or a cloud game's signed copy (ffmpeg reads
  // it over https), signed when the composer opens.
  const [stripFile, setStripFile] = useState<string | null>(null);
  useEffect(() => {
    const url = match.videoUrl;
    if (!composing || !url) return;
    if (isLocalPath(url)) {
      setStripFile(url);
      return;
    }
    let cancelled = false;
    resolveVideoInput(url)
      .then((signed) => !cancelled && setStripFile(signed))
      .catch(() => !cancelled && setStripFile(null));
    return () => {
      cancelled = true;
    };
  }, [composing, match.videoUrl]);
  // The play the clip being made is about: it names the clip until the coach does, and its player is Who until
  // the coach says who (draftWho).
  const draftKey = useMemo(() => (draft ? keyPlayAmong(timeline.plays, draft.start, draft.end, ourSide) : null), [draft, timeline.plays, ourSide]);
  // Over more than one possession (an I/O recording, say) nobody is suggested: the coach adds whoever it's about.
  const draftSpans = useMemo(
    () => (draft && !draft.whoSet ? spansPossessions(possessionTimeline, draft, draftKey) : false),
    [draft, draftKey, possessionTimeline],
  );
  const shownDraft = useMemo(
    () => (draft && !draft.whoSet ? { ...draft, players: draftWho(draft, draftSpans ? null : (draftKey?.event ?? null)) } : draft),
    [draft, draftKey, draftSpans],
  );
  const shownDraftRef = useRef(shownDraft);
  shownDraftRef.current = shownDraft;


  const openComposer = useCallback(
    (prefill: ClipPrefill, range: { start: number; end: number }, via: string, fields: Partial<Pick<ClipDraft, "clipId" | "name" | "players" | "labelIds">> = {}) => {
      if (!clipsOn || sync.active) return;
      const max = duration ?? Infinity;
      const start = Math.max(0, Math.min(range.start, max - 1));
      const end = Math.max(start + 1, Math.min(range.end, max));
      setDraft(newDraft(prefill, { start, end }, fields));
      composerMeta.current = { via, since: performance.now(), labelsBefore: fields.labelIds ?? [] };
      setNowLabelFor(null);
      setLabelPickerFor(null);
      // The clip plays at once, from its start, and loops while it is made.
      playback.seekTo(start, { play: true, jump: true });
    },
    // `sync.active` and the setters are read as they are now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clipsOn, sync.active, duration, playback],
  );
  /** Clip (C): the stretch of play around the play on screen, or around the playhead once it is well past it. */
  const clipHere = useCallback(
    (via: string) => {
      const at = clipAnchor(current, video.currentTime);
      if (!at) return;
      const w = possessionAround(possessionTimeline, at);
      openComposer(w.kind === "fixed" ? "fixed" : "possession", w, via);
    },
    [current, video, possessionTimeline, openComposer],
  );
  const clipPlay = useCallback(
    (play: TimedPlay, via: string) => {
      const w = possessionAround(possessionTimeline, { play });
      openComposer(w.kind === "fixed" ? "fixed" : "possession", w, via);
    },
    [possessionTimeline, openComposer],
  );
  // The editor's "New clip from game…": once the footage is placed, the composer opens on the play it came from.
  const composerStarted = useRef(false);
  useEffect(() => {
    if (!startComposer || composerStarted.current || !clipsOn || duration === null || !placed.current) return;
    composerStarted.current = true;
    const linked = startEventId !== null ? playByEvent.get(startEventId) : undefined;
    if (linked) clipPlay(linked, "editor");
    else clipHere("editor");
  }, [startComposer, clipsOn, duration, startEventId, playByEvent, clipPlay, clipHere]);
  /** I or O with no clip being made: the stretch around the playhead, with that edge at the playhead. */
  const clipFromEdge = useCallback(
    (edge: "start" | "end") => {
      const t = video.currentTime;
      const w = possessionAround(possessionTimeline, { time: t });
      openComposer("io", setEdgeAt(w, edge, t, duration), "io");
      // I starts a recording: the clip runs on from here, past the stretch of play, until O.
      if (edge === "start") setRecording(true);
    },
    [video, possessionTimeline, openComposer, duration, setRecording],
  );
  /** X: the play on screen's own clip, its pre-roll to a moment after it. */
  const clipAroundPlay = useCallback(() => {
    if (!current || current.reach !== "in") return;
    openComposer("play", { start: current.start, end: current.time + FIXED_CLIP_TAIL_SECONDS }, "play");
  }, [current, openComposer]);
  const editClip = useCallback(
    (clip: TimedCustomClip) => {
      const labelIds = [...(labels.assignments.get(clip.key) ?? [])];
      openComposer("edit", clip, "edit", { clipId: clip.clip.id, name: clip.clip.name ?? "", players: clip.clip.players, labelIds });
    },
    [labels.assignments, openComposer],
  );
  // The editor's Edit clip…: once the footage is placed and the clip is read, the composer opens on it.
  const editStarted = useRef(false);
  useEffect(() => {
    if (!startEditClipId || editStarted.current || !clipsOn || duration === null || !placed.current) return;
    const clip = customClips.clips.find((c) => c.clip.id === startEditClipId);
    if (!clip) return;
    editStarted.current = true;
    editClip(clip);
  }, [startEditClipId, clipsOn, duration, customClips.clips, editClip]);
  const closeComposer = useCallback(() => {
    setDraft(null);
    setDraftLabelsOpen(false);
    setWhoOpen(false);
    setRecording(false);
    edgeHeld.current = false;
  }, [setRecording]);
  const cancelComposer = useCallback(() => {
    const d = draftRef.current;
    if (!d) return;
    // Work the coach did (an edge moved, a name, labels, who) is one Undo away: Escape is pressed out of habit.
    const changed =
      Math.abs(d.start - d.proposed.start) >= 0.25 ||
      Math.abs(d.end - d.proposed.end) >= 0.25 ||
      (!d.clipId && (d.name.trim() !== "" || d.labelIds.length > 0 || d.whoSet));
    trackEvent("custom_clip_cancelled", { prefill: d.prefill, seconds_open: Math.round((performance.now() - composerMeta.current.since) / 1000), changed });
    const meta = composerMeta.current;
    closeComposer();
    if (!changed) return;
    toast(d.clipId ? "Changes discarded" : "Clip discarded", {
      id: CUSTOM_CLIP_TOAST,
      duration: 5000,
      action: {
        label: "Undo",
        onClick: () => {
          setDraft(d);
          composerMeta.current = meta;
          playback.seekTo(d.start, { play: true, jump: true });
          trackEvent("custom_clip_restored");
        },
      },
    });
  }, [closeComposer, playback]);

  // The footage loops over the clip being made: past its end it starts again from its start. Read every frame while
  // it plays, so the loop lands on the end and not a quarter of a second past it.
  useEffect(() => {
    if (!composing || !footage) return;
    let raf = 0;
    let last = video.currentTime;
    const tick = () => {
      const d = draftRef.current;
      const t = video.currentTime;
      if (d && recordingRef.current) {
        // Recording: no loop; the end follows the footage, up to ten minutes. The strip draws it at the playhead every
        // frame itself; the clip here moves a second at a time (the line's length reads whole seconds), since each
        // move draws the view again, and catches up when the footage stops.
        if (!edgeHeld.current && !video.seeking && t > d.end + RECORDING_STEP_SECONDS) {
          const cap = Math.min(d.start + CUSTOM_CLIP_MAX_SECONDS, duration ?? Infinity);
          setDraft((x) => (x ? { ...x, end: Math.min(t, cap) } : x));
          if (t >= d.start + CUSTOM_CLIP_MAX_SECONDS) {
            setRecording(false);
            video.pause();
            toast("A clip runs ten minutes at most", { id: CUSTOM_CLIP_TOAST, description: "It ends here. Save it, then press I to start the next one." });
          }
        }
      } else if (d && !edgeHeld.current && !video.seeking && last < d.end && t >= d.end) video.currentTime = d.start;
      last = video.currentTime;
      raf = requestAnimationFrame(tick);
    };
    const sync = () => {
      last = video.currentTime;
      if (!video.paused && !raf) raf = requestAnimationFrame(tick);
      if (video.paused && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      if (video.paused) catchUpRecording();
    };
    sync();
    video.addEventListener("play", sync);
    video.addEventListener("pause", sync);
    video.addEventListener("seeked", sync);
    return () => {
      video.removeEventListener("play", sync);
      video.removeEventListener("pause", sync);
      video.removeEventListener("seeked", sync);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [composing, footage, video, duration, setRecording, catchUpRecording]);

  /** A handle taken or let go: held, the footage waits on the frame under it; let go, it plays the edge it was. */
  const wasPlayingAtGrab = useRef(false);
  const onEdgeDrag = useCallback(
    (edge: "start" | "end" | null, released?: "start" | "end") => {
      if (edge) {
        edgeHeld.current = true;
        // A handle takes the end from a recording: the coach sets it now, from where the footage has got to.
        if (edge === "end") {
          catchUpRecording();
          setRecording(false);
        }
        wasPlayingAtGrab.current = !video.paused;
        video.pause();
        return;
      }
      edgeHeld.current = false;
      const d = draftRef.current;
      if (!d || !wasPlayingAtGrab.current) return;
      // The start plays from itself; the end from a moment before it, so the clip is seen to end there.
      playback.seekTo(released === "end" ? Math.max(d.start, d.end - 3) : d.start, { play: true });
    },
    [video, playback, setRecording, catchUpRecording],
  );

  const saveDraft = useCallback(
    async (andAdd: boolean) => {
      const held = draftRef.current;
      if (!held || saving) return;
      // Saved while recording: it ends where the footage is.
      const d =
        recordingRef.current && video.currentTime > held.start + 1
          ? { ...held, end: Math.min(video.currentTime, held.start + CUSTOM_CLIP_MAX_SECONDS, duration ?? Infinity) }
          : held;
      setRecording(false);
      if (d.clipId) {
        setSaving(true);
        const ok = await customClips.update(d, composerMeta.current.labelsBefore);
        setSaving(false);
        if (ok) {
          closeComposer();
          setCustomNowKey(customClips.clips.find((c) => c.clip.id === d.clipId)?.key ?? null);
          if (andAdd) {
            const clip = customClips.clips.find((c) => c.clip.id === d.clipId);
            // After the frame that swaps the composer for the clip's Now bar: its Add is where the picker grows from.
            if (clip) requestAnimationFrame(() => collect.add([{ ...clip, start: d.start, end: d.end }], "composer", filters.play.moment, addButtonRef.current));
          }
        }
        return;
      }
      // A new clip is shown at once: the composer closes and its row is there, and the server's answer follows.
      closeComposer();
      const saved = await customClips.create(d.whoSet ? d : { ...d, players: shownDraftRef.current?.players ?? [] }, { via: composerMeta.current.via, andAdd });
      if (!saved) return;
      setCustomNowKey(saved.key);
      if (andAdd) {
        // As above: once the clip's Now bar has replaced the play's, so the picker grows from the Add on screen.
        requestAnimationFrame(() => collect.add([saved], "composer", filters.play.moment, addButtonRef.current));
        return;
      }
      toast("Clip saved", {
        id: CUSTOM_CLIP_TOAST,
        duration: 4000,
        action: { label: "Undo", onClick: () => void customClips.unsave(saved.clip) },
      });
    },
    [saving, customClips, closeComposer, collect, filters.play.moment, video, duration, setRecording],
  );

  /**
   * The mode menu (and [ ]): propose the stretch again as the whole possession or around the play it is about, or
   * take in the possession before or after it. A new clip's proposal moves with it, so it still counts as one.
   */
  const composerMode = useCallback(
    (mode: ComposerMode) => {
      const d = draftRef.current;
      if (!d) return;
      const max = duration ?? Infinity;
      let range: { start: number; end: number } | null = null;
      let prefill: ClipPrefill = d.prefill;
      if (mode === "possession") {
        const w = possessionAround(possessionTimeline, draftKey ? { play: draftKey } : { time: (d.start + d.end) / 2 });
        range = { start: w.start, end: w.end };
        prefill = w.kind === "fixed" ? "fixed" : "possession";
      } else if (mode === "play") {
        if (!draftKey) return;
        range = { start: draftKey.start, end: draftKey.time + FIXED_CLIP_TAIL_SECONDS };
        prefill = "play";
      } else if (mode === "before") {
        const w = possessionAround(possessionTimeline, { time: Math.max(0, d.start - 1.5) });
        range = { start: Math.min(w.start, d.start), end: d.end };
      } else {
        const w = possessionAround(possessionTimeline, { time: d.end + 1.5 });
        range = { start: d.start, end: Math.max(w.end, d.end) };
      }
      const start = Math.max(0, Math.min(range.start, max - 1));
      const end = Math.min(Math.max(start + 1, range.end), max, start + CUSTOM_CLIP_MAX_SECONDS);
      setDraft({ ...d, start, end, ...(d.clipId ? {} : { prefill, proposed: { start, end } }) });
      setRecording(false);
      trackEvent("custom_clip_mode", { mode });
      playback.seekTo(start, { play: true, jump: true });
    },
    [duration, possessionTimeline, draftKey, playback, setRecording],
  );

  // What the composer and the clips' rows say.
  const draftRange = useMemo(() => (draft ? clipRangeWords(draft, where) : ""), [draft, where]);
  const labelNameById = useMemo(() => new Map(labels.labels.map((l) => [l.id, l.name])), [labels.labels]);
  const customWords = useCallback(
    (c: TimedCustomClip) => {
      const names = [...(labels.assignments.get(c.key) ?? [])].flatMap((id) => labelNameById.get(id) ?? []).sort();
      const key = keyPlayOf(c.clip, match.events);
      const period = c.period;
      // Dated as a play is, so the column lines up where it is listed (where it ends): its key play's clock, else
      // the clock where it ends.
      const endClock = key || period === null ? null : where.clockAt(c.end, period);
      return {
        clock: key ? formatGameClock(key.gameClockTime) : endClock !== null ? clockWords(endClock).padStart(5, "0") : period !== null ? periodLabel(period) : "",
        title: customClipTitle(c.clip, key ? eventLabel(key) : null, names),
        titleIsLabels: !c.clip.name?.trim() && names.length > 0,
        length: lengthWords(c.end - c.start),
        keyPlay: key,
      };
    },
    [labels.assignments, labelNameById, where, match.events],
  );

  // Who can be in a clip: everyone the plays name, once each; the ones in the clip's own plays first.
  const personOptions = useMemo<ClipPersonOption[]>(() => {
    const byKey = new Map<string, ClipPersonOption>();
    for (const e of match.events) {
      const person = personOf(e);
      if (!person || byKey.has(personKeyOf(person))) continue;
      byKey.set(personKeyOf(person), { person, team: person.teamNumber === 2 ? teams.away : teams.home });
    }
    return [...byKey.values()].sort((a, b) => a.person.teamNumber - b.person.teamNumber || (a.person.pno ?? 999) - (b.person.pno ?? 999));
  }, [match.events, teams]);
  // The plays inside the clip being made: the list tints them, so it reads as the map of what the clip holds.
  // Read from the clip's edges alone (a name typed or a label chosen leaves it be), and the same set as long as it holds
  // the same plays, so the list isn't drawn again for an edge that moved between two plays.
  const draftStart = draft?.start ?? null;
  const draftEnd = draft?.end ?? null;
  const lastDraftKeys = useRef<ReadonlySet<string> | undefined>(undefined);
  const draftPlayKeys = useMemo(() => {
    if (draftStart === null || draftEnd === null) return (lastDraftKeys.current = undefined);
    const next = new Set(timeline.plays.filter((p) => p.time >= draftStart && p.time <= draftEnd).map((p) => p.key));
    const prev = lastDraftKeys.current;
    if (prev && prev.size === next.size && [...next].every((k) => prev.has(k))) return prev;
    return (lastDraftKeys.current = next);
  }, [draftStart, draftEnd, timeline.plays]);
  // The list's tint follows a dragged edge when there is time for it: never ahead of the handle.
  const listInClip = useDeferredValue(draftPlayKeys);
  const inDraft = useMemo(() => {
    const out = new Set<string>();
    if (!draft) return out;
    for (const p of timeline.plays) {
      if (p.time < draft.start || p.time > draft.end) continue;
      const person = personOf(p.event);
      if (person) out.add(personKeyOf(person));
    }
    return out;
  }, [draft, timeline.plays]);
  const toggleDraftPerson = useCallback((person: CustomClipPerson) => {
    // From who it shows (its key play's player until now): the coach has said who from here on.
    const shown = shownDraftRef.current?.players ?? [];
    setDraft((d) => {
      if (!d) return d;
      const players = d.whoSet ? d.players : shown;
      const key = personKeyOf(person);
      const on = players.some((p) => personKeyOf(p) === key);
      return { ...d, whoSet: true, players: on ? players.filter((p) => personKeyOf(p) !== key) : [...players, person] };
    });
  }, []);
  const toggleDraftLabel = useCallback((labelId: string) => {
    setDraft((d) => (d ? { ...d, labelIds: d.labelIds.includes(labelId) ? d.labelIds.filter((id) => id !== labelId) : [...d.labelIds, labelId] } : d));
  }, []);

  /** Deletes a clip, with Undo; says how many playlists it leaves. */
  const deleteClip = useCallback(
    (clip: TimedCustomClip, via: string) => {
      const inPlaylists = collect.candidates.filter((p) => p.items.some((i) => i.type === "custom" && i.clipId === clip.clip.id)).length;
      if (customNowKey === clip.key) setCustomNowKey(null);
      setSelected((prev) => {
        if (!prev.has(clip.key)) return prev;
        const next = new Set(prev);
        next.delete(clip.key);
        return next;
      });
      customClips.remove(clip.clip, via, inPlaylists);
    },
    [collect.candidates, customNowKey, customClips],
  );

  // A picker that has to open (no playlist chosen yet) grows from the control that asked: the Now bar's Add
  // (for the A key too), the "Add all" button, a row's plus.
  // A and the Now bar's Add: the selection when plays are selected, else the play on screen.
  // What is on screen for A, G and the label keys: the coach's own clip while it plays, else the play.
  const nowItem: Collectable | null = customNow ?? current;
  const addCurrent = useCallback(() => {
    if (selectedPlays.length > 0) {
      collect.add(selectedPlays, "selection", filters.play.moment, addButtonRef.current, clearSelection);
      return;
    }
    if (nowItem && collect.statusOf(nowItem.key) === "none") collect.add([nowItem], "now_bar", filters.play.moment, addButtonRef.current);
    // clearSelection is a plain function of this render; the selection it clears is the one read here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nowItem, collect, filters.play.moment, selectedPlays]);
  const addAll = useCallback(
    (anchor: HTMLElement) => {
      collect.add(
        listed.filter((c) => collect.statusOf(c.key) === "none"),
        "bulk",
        filters.play.moment,
        anchor,
      );
    },
    [listed, collect, filters.play.moment],
  );
  // A row's +: the selection when the row is in it (Finder's rule, as the row's menu), else that play.
  const addOne = useCallback(
    (play: Collectable, anchor: HTMLElement) => {
      if (selected.has(play.key) && selectedPlays.length > 1) collect.add(selectedPlays, "selection", filters.play.moment, anchor, clearSelection);
      else collect.add([play], "row", filters.play.moment, anchor);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [collect, filters.play.moment, selected, selectedPlays],
  );
  const openRowLabels = useCallback((play: Collectable) => setLabelPickerFor(play.key), []);

  // The label keys (⌥1–⌥9, ⇧G, Option held) act on the play on screen (or the clip), as on Teams' Plays.
  const labelTargets = useCallback(
    () =>
      customNow
        ? [{ key: customNow.key, matchId: customNow.clip.matchId, clipId: customNow.clip.id }]
        : current
          ? [{ key: current.key, matchId: match.id, eventId: current.event.eventId }]
          : [],
    [customNow, current, match.id],
  );
  const labelsOfPlay = useCallback((key: string) => labels.assignments.get(key), [labels.assignments]);
  const openNowPicker = useCallback(() => setNowLabelFor(nowItem), [nowItem]);
  const {
    lastLabel,
    labelAgain,
    labelByKey,
    keysShown: labelKeysShown,
  } = usePlayLabelKeys({
    scope: "game",
    labels: labels.labels,
    labelsOf: labelsOfPlay,
    targets: labelTargets,
    handlers: labels.handlers,
    custom: labels.custom,
    openPicker: openNowPicker,
  });

  // Choosing a label holds the footage: the label goes on the play it was asked for, and nothing
  // goes by unseen meanwhile. It carries on by itself when the picker closes.
  const labelling = nowLabelFor !== null || labelPickerFor !== null;
  const resumeAfterLabel = useRef(false);
  useEffect(() => {
    if (!footage) return;
    if (labelling) {
      // A swipe still coming to rest is over: the footage holds from here, and carries on when the picker closes.
      timelineHandle.current?.endScrub();
      if (!video.paused) {
        resumeAfterLabel.current = true;
        video.pause();
      }
    } else if (resumeAfterLabel.current) {
      resumeAfterLabel.current = false;
      video.play().catch(() => {});
    }
  }, [labelling, footage, video]);

  const labelPicker = (play: Collectable, trigger: ReactElement, open: boolean, onOpenChange: (open: boolean) => void, side: "top" | "bottom") => (
    <LabelPickerPopover
      open={open}
      onOpenChange={onOpenChange}
      trigger={trigger}
      side={side}
      align="end"
      labels={labels.labels}
      assignedAllIds={new Set(labels.assignments.get(play.key) ?? [])}
      onToggle={(labelId, state) =>
        isCustomCollectable(play)
          ? labels.custom.toggle({ matchId: play.clip.matchId, clipId: play.clip.id }, labelId, state)
          : labels.handlers.onToggleClip(match.id, play.event.eventId, labelId, state)
      }
      onCreate={labels.handlers.onCreate}
      onRename={labels.handlers.onRename}
      onRecolor={labels.handlers.onRecolor}
      onDelete={labels.handlers.onDelete}
      onSetKey={labels.handlers.onSetKey}
      onSeedDefaults={labels.handlers.onSeedDefaults}
    />
  );
  const renderRowLabelPicker = (play: Collectable) =>
    labelPicker(
      play,
      <button
        type="button"
        aria-label={isCustomCollectable(play) ? "Label this clip" : "Label this play"}
        className="flex size-6 shrink-0 items-center justify-center rounded-md bg-fill-2 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-selection [&_svg]:size-3.5"
      >
        <Tag />
      </button>,
      true,
      (open) => {
        if (!open) setLabelPickerFor(null);
      },
      "bottom",
    );

  // ---- Keys ---------------------------------------------------------------------
  useKeyScope("game", true);
  // Space plays and pauses whatever has focus (a button such as the fixes menu would otherwise take it), except in a
  // field, an open menu or a dialog (lib/key-scope.ts); the handler below never sees it.
  useSpaceToPlay("game", () => {
    if (footage) stageHandle.current?.togglePlay();
  });
  useHotkeys("game", (e) => {
    // While a play is being checked or found, Return answers and Escape steps back out; the keys that would leave
    // the play (another play, a quarter, adding, labelling) rest, and the ones that move the footage work as ever.
    if (sync.active) {
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
      if (plain && (e.code === "Enter" || e.code === "NumpadEnter")) {
        // A focused button answers for itself.
        if (!(e.target instanceof HTMLElement && e.target.closest("button, a"))) {
          e.preventDefault();
          sync.actions.primary();
        }
        return;
      }
      if (plain && e.code === "Escape" && !playerFs.active) {
        e.preventDefault();
        sync.actions.escape();
        return;
      }
      const moving = resolvePlayerKey(e);
      if (moving === "replay" && sync.mode.kind === "ask") {
        e.preventDefault();
        sync.actions.replay();
        return;
      }
      // Finding a moment wants a finer step than moving through a game does: a second, not two.
      if (sync.mode.kind === "find" && (moving === "nudge-back" || moving === "nudge-forward")) {
        e.preventDefault();
        playback.seekTo(video.currentTime + (moving === "nudge-back" ? -1 : 1));
        refollow();
        return;
      }
      const stays = moving !== null && (moving === "toggle-play" || moving === "toggle-mute" || moving === "fullscreen" || moving === "escape" || moving.startsWith("nudge-") || moving.startsWith("shuttle-"));
      if (!stays) return;
    }
    // While a clip is made, Return saves it, A saves and adds it, Escape (or ⌥X) leaves it, I and O set its edges at
    // the playhead, G and the label keys label it; the keys that move the footage work as ever, and the ones that
    // would leave the clip (another play, a quarter, a marker) rest.
    if (draft) {
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
      const onControl = e.target instanceof HTMLElement && !!e.target.closest("button, a");
      if (plain && (e.code === "Enter" || e.code === "NumpadEnter") && !onControl) {
        e.preventDefault();
        void saveDraft(false);
        return;
      }
      if (plain && e.code === "Escape" && !playerFs.active) {
        e.preventDefault();
        cancelComposer();
        return;
      }
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.code === "KeyX") {
        e.preventDefault();
        cancelComposer();
        return;
      }
      if (plain && e.code === "KeyA") {
        e.preventDefault();
        void saveDraft(true);
        return;
      }
      // [ and ] take in the possession before or after (the keys, whichever keyboard types them).
      if (!e.metaKey && !e.ctrlKey && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        composerMode(e.key === "[" ? "before" : "after");
        return;
      }
      if (plain && (e.code === "KeyI" || e.code === "KeyO")) {
        e.preventDefault();
        const t = video.currentTime;
        const isIn = e.code === "KeyI";
        // I starts a recording from the playhead (the end runs on with the footage); O ends it at the playhead.
        // A recording's end isn't kept to the stretch: O can be anywhere after the start.
        setDraft((d) => {
          if (!d) return d;
          if (!isIn && t > d.start) return { ...d, end: Math.min(Math.max(t, d.start + CUSTOM_CLIP_MIN_SECONDS), d.start + CUSTOM_CLIP_MAX_SECONDS) };
          return { ...d, ...setEdgeAt(d, isIn ? "start" : "end", t, duration) };
        });
        setRecording(isIn);
        if (isIn && video.paused) void video.play().catch(() => {});
        return;
      }
      if (plain && e.code === "KeyG") {
        e.preventDefault();
        setDraftLabelsOpen(true);
        return;
      }
      const slot = labelKeySlot(e);
      if (slot !== null) {
        e.preventDefault();
        if (e.repeat) return;
        const label = labelForKey(labels.labels, slot);
        if (label) toggleDraftLabel(label.id);
        else toastNoLabelOnKey(slot);
        return;
      }
      const moving = resolvePlayerKey(e);
      const stays = moving !== null && (moving === "toggle-play" || moving === "toggle-mute" || moving === "fullscreen" || moving === "escape" || moving.startsWith("nudge-") || moving.startsWith("shuttle-"));
      if (!stays) return;
    }
    // The view's own keys: add, label, clip, the markers, the quarters, the player search.
    if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !draft) {
      if (e.code === "KeyA") {
        e.preventDefault();
        addCurrent();
        return;
      }
      if (e.code === "KeyG") {
        e.preventDefault();
        if (nowItem) setNowLabelFor(nowItem);
        return;
      }
      if (clipsOn && e.code === "KeyC") {
        e.preventDefault();
        clipHere("key");
        return;
      }
      if (clipsOn && (e.code === "KeyI" || e.code === "KeyO")) {
        e.preventDefault();
        clipFromEdge(e.code === "KeyI" ? "start" : "end");
        return;
      }
      if (clipsOn && e.code === "KeyX") {
        e.preventDefault();
        clipAroundPlay();
        return;
      }
      if (customNow && e.code === "KeyE") {
        e.preventDefault();
        editClip(customNow);
        return;
      }
      if (customNow && (e.code === "Backspace" || e.code === "Delete")) {
        e.preventDefault();
        deleteClip(customNow, "key");
        return;
      }
      // Return picks the play on screen (or the clip), or lets it go, as in Add clips.
      if (e.key === "Enter" && nowItem && collect.statusOf(nowItem.key) === "none" && !(e.target instanceof HTMLElement && e.target.closest("button, a, input, textarea"))) {
        e.preventDefault();
        setSelected((prev) => toggleKey(prev, nowItem.key));
        anchorRef.current = nowItem.key;
        return;
      }
      if (e.code === "PageDown" || e.code === "PageUp") {
        e.preventDefault();
        jump(e.code === "PageDown" ? 1 : -1);
        return;
      }
      const digit = /^Digit([1-9])$/.exec(e.code);
      if (digit) {
        e.preventDefault();
        toPeriod(Number(digit[1]), "quarter");
        return;
      }
    }
    if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.code === "KeyG") {
      e.preventDefault();
      labelAgain();
      return;
    }
    const labelKey = labelKeySlot(e);
    if (labelKey !== null) {
      e.preventDefault();
      // A held key would put the label on and take it off again.
      if (!e.repeat) labelByKey(labelKey);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyF") {
      e.preventDefault();
      setFilterSheetOpen(true);
      window.setTimeout(() => searchRef.current?.focus(), 50);
      return;
    }

    const action = resolvePlayerKey(e);
    if (!action) return;
    const nudge = (delta: number) => {
      if (!footage) return;
      playback.seekTo(video.currentTime + delta);
      refollow();
    };
    switch (action) {
      case "next":
        e.preventDefault();
        playback.next("key");
        refollow();
        anchorRef.current = null;
        extendFocusRef.current = null;
        return;
      case "prev":
        e.preventDefault();
        playback.prev("key");
        refollow();
        anchorRef.current = null;
        extendFocusRef.current = null;
        return;
      case "first":
      case "last":
        e.preventDefault();
        playback.toEnd(action);
        refollow();
        anchorRef.current = null;
        extendFocusRef.current = null;
        return;
      case "extend-next":
        e.preventDefault();
        extendTo(1);
        return;
      case "extend-prev":
        e.preventDefault();
        extendTo(-1);
        return;
      case "extend-first":
        e.preventDefault();
        extendTo("first");
        return;
      case "extend-last":
        e.preventDefault();
        extendTo("last");
        return;
      case "select-all":
        if (orderKeys.length > 0) {
          e.preventDefault();
          // Every listed play the target can still take.
          setSelected(selectAll(orderKeys, blockedKeys));
          anchorRef.current = orderKeys[0];
          extendFocusRef.current = orderKeys[orderKeys.length - 1];
        }
        return;
      case "toggle-play":
        e.preventDefault();
        if (footage) stageHandle.current?.togglePlay();
        return;
      case "toggle-mute":
        e.preventDefault();
        togglePlayerMuted({ announce: true });
        return;
      case "replay":
        e.preventDefault();
        playback.replay();
        refollow();
        return;
      case "nudge-back":
        e.preventDefault();
        nudge(-NUDGE_SECONDS);
        return;
      case "nudge-forward":
        e.preventDefault();
        nudge(NUDGE_SECONDS);
        return;
      case "nudge-back-far":
        e.preventDefault();
        nudge(-NUDGE_FAR_SECONDS);
        return;
      case "nudge-forward-far":
        e.preventDefault();
        nudge(NUDGE_FAR_SECONDS);
        return;
      case "shuttle-back":
        // WebKit has no reverse playback; stepping back is the honest version.
        e.preventDefault();
        nudge(-5);
        return;
      case "shuttle-pause":
        e.preventDefault();
        // A swipe still coming to rest would start the video again: it is over now.
        timelineHandle.current?.endScrub();
        video.pause();
        return;
      case "shuttle-forward":
        e.preventDefault();
        setSpeed(nextShuttleRate(speed));
        if (footage && video.paused) video.play().catch(() => {});
        return;
      case "fullscreen":
        e.preventDefault();
        toggleFullscreen();
        return;
      case "escape":
        // Full screen lets go first; then the selection.
        if (playerFs.active) {
          e.preventDefault();
          void playerFs.exit();
        } else if (selected.size > 0) {
          e.preventDefault();
          clearSelection();
        }
        return;
      default:
        return;
    }
  });

  // A sideways swipe over the footage scrubs as one over the timeline does, in full screen too.
  useWheelScrub(stageWrapRef, {
    enabled: footage,
    onScrub: (px) => timelineHandle.current?.scrubBy(px),
    onEnd: () => timelineHandle.current?.endScrub(),
  });

  // ---- The stage's size: as large as the column allows, 16:9 --------------------
  // A game whose sync can be checked has the sync row under its timeline.
  const { ref: stageBoxRef, width: stageWidth } = useStageFit(
    UNDER_STAGE + (sync.active ? SYNC_PANEL_EXTRA + SYNC_FRAME_ROOM + (sync.parts.length > 0 ? GAME_SYNC_ROW_HEIGHT : 0) : 0),
  );

  // ---- What stands in the way of the footage, and of its timing -----------------
  const fileName = match.videoUrl ? videoBasename(match.videoUrl) : null;
  const stagePanel = !footage ? (
    videoStatus === "none" ? (
      <StagePanel
        title="No video yet"
        body="Add the game’s video to watch the plays. The score and the play-by-play are already here."
        action={<Button size="sm" onClick={() => onOpenDetails()}>Choose video…</Button>}
      />
    ) : videoStatus === "missing" ? (
      <StagePanel
        title={`Can’t find ${fileName ?? "the video"}`}
        body="It may have been moved or renamed, or it’s on another computer. The plays and the score still work."
        action={<Button size="sm" onClick={() => onOpenDetails()}>Locate…</Button>}
      />
    ) : videoStatus === "unreadable" ? (
      <StagePanel
        title={`Can’t read ${fileName ?? "the video"}`}
        body="Scoutable isn’t allowed to read the file. Choose it again to grant access."
        action={<Button size="sm" onClick={() => onOpenDetails()}>Choose video…</Button>}
      />
    ) : (
      <StagePanel
        title="Set the tip-off to line up the plays"
        body="Find the moment the ball goes up, once. Every play, the score graph and this list then follow the video."
        action={<Button size="sm" onClick={() => onOpenDetails()}>Set tip-off</Button>}
      />
    )
  ) : null;

  const looksCut = useMemo(
    () => (footage && match.syncPoint ? videoLooksCut({ durationSeconds: duration, events: match.events, sync: match.syncPoint }).cut : false),
    [footage, match.syncPoint, match.events, duration],
  );
  const pastEndWords = `${timeline.pastEnd} ${timeline.pastEnd === 1 ? "play falls" : "plays fall"} past the end of the video until they are fixed.`;
  // Jumps lose play, so a video with jumps is shorter than the game: that, not skipped breaks, is why plays fall past its end.
  const banner = !footage ? null : timeline.pastEnd > 0 && sync.jumpsLeft.length > 0 && !sync.active ? (
    <Callout tone="warning" action={<Button variant="outline" size="sm" onClick={sync.startJumps}>Check the jumps</Button>}>
      {`${jumpsWarning(sync.jumpsLeft)} ${pastEndWords}`}
    </Callout>
  ) : timeline.pastEnd > 0 ? (
    <Callout tone="warning" action={<Button variant="outline" size="sm" onClick={() => onOpenDetails({ openQuarters: true })}>Set quarters</Button>}>
      {looksCut
        ? `This video skips the breaks, so ${timeline.pastEnd} ${timeline.pastEnd === 1 ? "play falls" : "plays fall"} past its end. Set each quarter to line them up.`
        : `${timeline.pastEnd} ${timeline.pastEnd === 1 ? "play falls" : "plays fall"} past the end of the video. The sync may be off.`}
    </Callout>
  ) : sync.jumpsLeft.length > 0 && !sync.active ? (
    <Callout tone="warning" action={<Button variant="outline" size="sm" onClick={sync.startJumps}>Check the jumps</Button>}>
      {jumpsWarning(sync.jumpsLeft)}
    </Callout>
  ) : timeline.overlaps && !sync.active && sync.progress.left > 0 ? (
    <Callout tone="warning" action={<Button variant="outline" size="sm" onClick={() => sync.startCheck("banner")}>Check sync</Button>}>
      Two quarters overlap in the video, so some plays are in the wrong place.
    </Callout>
  ) : timeline.beforeStart > 0 ? (
    <Callout>
      {match.syncPoint?.footageStart !== undefined ? "The start of the game isn’t in the video" : "The recording starts after tip-off"}: the first{" "}
      {timeline.beforeStart} {timeline.beforeStart === 1 ? "play isn’t" : "plays aren’t"} in it.
    </Callout>
  ) : null;

  // The league's stats, whatever the footage: a feed cut short by the scorer's table (lib/feed-check.ts), or one
  // the table has finished since this copy was imported, which Update game takes in.
  const stats = useStatsCheck(match, onStatsUpdated);
  const statsOutdated = !!stats.check?.issues.some((i) => i.kind === "outdated");
  const updateStats = useCallback(() => {
    stats.update().catch((e) => {
      console.warn("[game] stats update failed", e);
      toast.error("Couldn't update the game. Check your connection and try again.");
    });
  }, [stats]);
  const statsBanner = !stats.check || stats.check.ok ? null : statsOutdated && !stats.own ? (
    <Callout tone="warning">The league has updated the stats since this game was imported. The coach who imported it can update it.</Callout>
  ) : statsOutdated ? (
    <Callout
      tone="warning"
      action={
        <Button variant="outline" size="sm" onClick={updateStats} disabled={stats.updating}>
          {stats.updating ? "Updating…" : "Update game"}
        </Button>
      }
    >
      The league has updated the stats since this game was imported.
    </Callout>
  ) : (
    <Callout tone="warning">{`${feedCheckSummary(stats.check)} Plays the league didn't record can't be found here.`}</Callout>
  );

  // ---- The sync on the timeline: its row, its line of what to do, and the way in ------------
  const stripSyncParts = useMemo<StripSyncPart[]>(() => {
    const on = sync.event ? partOf(sync.parts, sync.event) : null;
    return sync.parts.map((part) => ({
      index: part.index,
      period: part.period,
      cutAt: part.cut ? part.cut.syncVideoTime : null,
      cutShift: part.cut && match.syncPoint ? cutShiftSeconds(match.syncPoint, part.cut) : null,
      name: part.name,
      state: on === part ? "current" : partChecked(part) ? "checked" : "open",
      checks: part.checks.flatMap((c) => {
        const play = playByEvent.get(c.eventId);
        return play ? [play.time] : [];
      }),
    }));
  }, [sync.parts, sync.event, playByEvent, match.syncPoint]);
  const quietLink = "shrink-0 rounded-sm text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-selection";
  // Under the sync's panel, beside what to do: the clip again, or another play.
  const syncLinks =
    sync.mode.kind === "ask" ? (
      <>
        <button type="button" className={quietLink} onClick={sync.actions.replay}>
          Replay
        </button>
        {sync.mode.purpose !== "narrow" && (
          <button type="button" className={quietLink} onClick={sync.actions.another}>
            Try another play
          </button>
        )}
      </>
    ) : null;
  const syncControl = !footage || sync.parts.length === 0 || sync.active ? null : (
    <>
      <SyncFixesMenu fixes={sync.fixes} playOf={(id) => playByEvent.get(id)?.event} onRemove={(fix) => void sync.removeFix(fix)} disabled={sync.busy} />
      {sync.progress.left === 0 ? (
        <span data-sync="status" className="flex h-6 items-center gap-1 px-1.5 text-callout text-muted-foreground">
          <Check className="size-3.5 text-success" aria-hidden />
          Sync checked
        </span>
      ) : (
        <button
          type="button"
          data-sync="status"
          className={cn(quietControl, "h-6 px-1.5 text-callout text-foreground")}
          onClick={() => sync.startCheck("button")}
          title="Look at one play in each part of the game: a quarter, or the stretch of one between two fixes. Nothing moves unless a play is off."
        >
          <span className="size-2 rounded-full border border-dashed border-muted-foreground" aria-hidden />
          {/* Once some of the game is checked, what is left is named: a count alone said nothing of what a part is. */}
          {sync.progress.checked === 0
            ? "Check sync"
            : sync.progress.left === 1
              ? `Check sync · ${sync.parts.find((p) => !partChecked(p))?.name ?? "1 part left"}`
              : `Check sync · ${sync.progress.left} parts left`}
        </button>
      )}
    </>
  );

  // ---- The Now bar's words ---------------------------------------------------------
  const currentScore = current ? scoreAfter(flow, current.event.eventId) : null;
  const momentPeriod = playback.moment?.period ?? null;
  // A break stands at the score its period ended on; a period that has only just started, at the one before it.
  const breakTotals =
    momentPeriod === null
      ? undefined
      : playback.moment?.phase === "live"
        ? flow.periods.filter((p) => p.period < momentPeriod).at(-1)
        : flow.periods.find((p) => p.period === momentPeriod);
  const skip =
    playback.moment?.phase === "before"
      ? () => seekTo(Math.max(0, (firstBandStart ?? 0) - PERIOD_LEAD_SECONDS), "now_bar", "period", true)
      : playback.moment?.phase === "break" && playback.moment.next !== null
        ? () => toPeriod(playback.moment!.next!, "now_bar")
        : null;
  const breakScore = breakTotals ? { home: breakTotals.homeTotal, away: breakTotals.awayTotal } : null;
  // What the full-screen controls say, where the Now bar is out of sight: the Now bar's own words. Between plays
  // (before tip-off, a break, a quarter's start) that is where the video is; else the play's quarter, clock and score.
  const nowBetween = betweenPlays({ play: current, footage, moment: playback.moment, breakScore });
  const readout = nowBetween
    ? nowBetween.text
    : current
      ? [periodLabel(current.event.period), current.event.gameClockTime && formatGameClock(current.event.gameClockTime), currentScore ? `${currentScore.home}–${currentScore.away}` : null]
          .filter(Boolean)
          .join(" · ")
      : undefined;

  // ---- The list's handlers --------------------------------------------------------
  // The same functions from render to render: the rows are memoised, and a new handler would draw all of them again
  // (hundreds, on every time update). They run the latest of what they stand for (useStableCallback).
  const listPress = useStableCallback(onPress);
  const listAdd = useStableCallback(addOne);
  const listRemove = useStableCallback(collect.removeAdded);
  const listMarker = useStableCallback(onMarker);
  const listLeave = useStableCallback((list: { top: number; following: boolean }) => rememberGameView(match.id, { list }));
  const clearFilters = useCallback(() => setFilters(EMPTY_GAME_FILTERS), []);
  const stablePicker = useStableCallback(renderRowLabelPicker);
  // While a row's picker is open the list is drawn with each render, so the picker follows what it shows; closed,
  // nothing it draws depends on it.
  const listLabelPicker = labelPickerFor ? renderRowLabelPicker : stablePicker;
  // Finder's rule: an action on a selected item acts on the whole selection.
  const listRowMenu = useStableCallback((play: TimedPlay, anchor: HTMLElement) => (
    <GamePlayMenuContent
      plays={selected.has(play.key) ? selectedPlays : [play]}
      collect={collect}
      moment={filters.play.moment}
      anchor={anchor}
      onDone={selected.has(play.key) ? clearSelection : undefined}
      onFixSync={footage && play.reach === "in" && !selected.has(play.key) ? () => sync.fixPlay(play.event, "menu") : undefined}
      onClip={clipsOn && play.reach === "in" && !selected.has(play.key) ? () => clipPlay(play, "row") : undefined}
      onPutBack={
        play.own && !selected.has(play.key)
          ? () => void sync.removeFix({ kind: "own", period: play.event.period, realWorldTime: play.event.realWorldTime, eventId: play.event.eventId })
          : undefined
      }
      goTo={selected.has(play.key) ? undefined : goToTeamOf(play.event)}
    />
  ));
  const listCustomMenu = useStableCallback((clip: TimedCustomClip, anchor: HTMLElement) => (
    <GamePlayMenuContent
      plays={selected.has(clip.key) ? selectedPlays : [clip]}
      noun={selected.has(clip.key) && selectedPlays.some((c) => !isCustomCollectable(c)) ? "items" : "clips"}
      collect={collect}
      moment={filters.play.moment}
      anchor={anchor}
      onDone={selected.has(clip.key) ? clearSelection : undefined}
      extra={
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => editClip(clip)}>
            <Pencil />
            Edit clip…
          </ContextMenuItem>
          <ContextMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={() => deleteClip(clip, "menu")}>
            <Trash2 />
            Delete clip
          </ContextMenuItem>
        </>
      }
    />
  ));
  const listCustom = useMemo(
    () =>
      clipsOn
        ? {
            words: customWords,
            onPress: listPress,
            onAdd: listAdd,
            onRemove: listRemove,
            onLabel: openRowLabels,
            renderLabelPicker: listLabelPicker,
            menu: listCustomMenu,
          }
        : undefined,
    [clipsOn, customWords, listPress, listAdd, listRemove, openRowLabels, listLabelPicker, listCustomMenu],
  );

  return (
    <Page>
      <Toolbar
        variant="static"
        compactBelow="auto"
        title={<GameTitle title={match.title} />}
        back={GAMES_FALLBACK}
        leading={viewSwitch}
        actions={<CollectControl collect={collect} highlight={!tipSeen} />}
      />
      <ResizablePanelGroup direction="horizontal" autoSaveId="game-view" className="min-h-0 flex-1">
        {/* The list on the left and the play on the right, as in Teams' Plays, Add clips and the editor. The ids keep each panel's saved size. */}
        <ResizablePanel id="plays" defaultSize="34" minSize="26" maxSize="48">
          {/* While a play is checked or found the list stands back: a click in it would take the video away from the play. */}
          <div className="relative h-full min-h-0">
          {sync.active && (
            <div data-sync="list-paused" className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-4">
              <span className="rounded-full bg-material-popover px-3 py-1.5 text-callout text-foreground shadow-menu ring-1 ring-separator backdrop-blur-xl">
                Paused while you check the sync
              </span>
            </div>
          )}
          <div className={cn("flex h-full min-h-0 flex-col transition-opacity duration-200", sync.active && "pointer-events-none opacity-40")} inert={sync.active}>
            <GameFilterBar
              filters={filters}
              onChange={setFilters}
              teams={teams}
              momentCounts={momentCounts}
              timeouts={marks && marks.timeouts.length > 0 ? "ready" : readingMarks ? "reading" : "none"}
              clock={hasClock}
              periods={timeline.bands.map((b) => b.period)}
              players={playerGroups}
              labels={labels.labels}
              visible={listed.filter((c) => !("clip" in c)).length}
              visibleClips={listed.filter((c) => "clip" in c).length}
              total={timeline.byTime.length}
              clips={clipsOn ? customClips.clips.length : undefined}
              filtered={filtered}
              addable={addable}
              targetName={collect.target?.name ?? null}
              onAddAll={addAll}
              selection={{
                state: selectAllState(orderKeys, selected, blockedKeys),
                selected: selected.size,
                selectable: orderKeys.length - blockedKeys.size,
                onSelectAll: () => {
                  setSelected(selectAll(orderKeys, blockedKeys));
                  anchorRef.current = orderKeys[0] ?? null;
                },
                onClear: clearSelection,
                actions: <PlaysSelectionActions count={selected.size} collect={collect} plays={() => selectedPlays} moment={filters.play.moment} onClear={clearSelection} />,
              }}
              searchRef={searchRef}
              sheetOpen={filterSheetOpen}
              onSheetOpenChange={setFilterSheetOpen}
              presetsMenu={activeOrgId ? (
                <FilterPresetsMenu
                  presets={presets.presets}
                  current={filters.play}
                  onApply={applyPreset}
                  onSave={(name) => presets.save(name, filters.play)}
                  onRename={presets.rename}
                  onDelete={presets.remove}
                />
              ) : undefined}
            />
            <GamePlayList
              rows={rows}
              hasPlays={timeline.plays.length > 0}
              activeKey={listActiveKey}
              selected={selected}
              inClip={listInClip}
              playing={footage}
              showTeam={filters.team === 0}
              flow={flow}
              teams={teams}
              labels={labels.labels}
              assignments={labels.assignments}
              statusOf={collect.statusOf}
              targetName={collect.target?.name ?? null}
              labelPickerFor={labelPickerFor}
              renderLabelPicker={listLabelPicker}
              followSignal={followSignal}
              reveal={reveal}
              restoreScroll={remembered?.list ?? null}
              onLeave={listLeave}
              onPress={listPress}
              onAdd={listAdd}
              onRemove={listRemove}
              onLabel={openRowLabels}
              onMarker={listMarker}
              onClearFilters={clearFilters}
              rowMenu={listRowMenu}
              selecting={selected.size > 0}
              yoursOnly={filters.kind === "custom"}
              custom={listCustom}
            />
          </div>
          </div>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel id="player" defaultSize="66" minSize="45">
          {/* Never wider than its panel: a sideways scrollbar would take height from the footage, which then fits a
              narrower column, which changes what fits in it: the column shook between two sizes. */}
          <div className="flex h-full min-h-0 flex-col overflow-x-clip px-4 pt-4">
            <div ref={stageBoxRef} className="flex min-h-0 flex-1 flex-col items-center">
              {/* While the sync is checked or fixed the column is one object with a frame round it: a mode, not playback. */}
              <div
                data-sync-frame={sync.active ? "on" : undefined}
                className={cn(
                  "@container/player flex flex-col rounded-[14px] outline-2 outline-offset-[6px] transition-[outline-color] duration-300",
                  sync.active ? "outline-primary/45" : "outline-transparent",
                )}
                style={{ width: stageWidth || "100%", outlineStyle: "solid" }}
              >
                {sync.active && !playerFs.active && <GameSyncBar sync={sync} links={syncLinks} />}
                <div className={playerFs.active ? "fixed inset-0 z-50 flex flex-col bg-black" : "contents"}>
                  <div ref={stageWrapRef} className={playerFs.active ? "relative min-h-0 flex-1" : "relative w-full"}>
                    <PlayerStage
                      handleRef={stageHandle}
                      video={video}
                      src={src}
                      fileMissing={!footage}
                      fullscreen={playerFs.active}
                      onToggleFullscreen={toggleFullscreen}
                      onExitFullscreen={() => void playerFs.exit()}
                      title={match.title}
                      // In a window the Now bar under the footage says where the game is; in full screen the stage has to.
                      readout={playerFs.active ? readout : undefined}
                      // The game's timeline under the Now bar is this player's scrubber; the controls say the video's time.
                      // While a play is checked, they get that play's clip as a scrubber, with the moment the sync has it at marked.
                      // While a clip is made, the scrubber is the clip's.
                      clipWindow={sync.clip ? { start: sync.clip.start, end: sync.clip.end } : draft ? { start: draft.start, end: draft.end } : null}
                      timeReadout={!sync.clip && !draft}
                      scrubLabel="Position in the clip"
                      ticks={sync.clip ? [sync.clip.mark] : undefined}
                      // A drag seeks once a frame; it is reported once, when it is let go.
                      onSeek={(t) => {
                        playback.seekTo(t);
                        refollow();
                      }}
                      onSeekEnd={() => trackSeek("scrubber", "time", null)}
                      transport={{
                        canPrev: playback.canPrev,
                        canNext: playback.canNext,
                        isQueueActive: playback.started,
                        onPrev: () => {
                          playback.prev("transport");
                          refollow();
                        },
                        onNext: () => {
                          playback.next("transport");
                          refollow();
                        },
                        onReplay: () => {
                          playback.replay();
                          refollow();
                        },
                        onStop: () => video.pause(),
                        onPlayAll: () => void video.play().catch(() => {}),
                        labels: { prev: "Previous play", next: "Next play", replay: "Replay play" },
                        hideStop: true,
                      }}
                      speed={speed}
                      onSpeedChange={setSpeed}
                    >
                      {stagePanel}
                      {sync.mode.kind === "ask" && sync.cue && <SyncCue video={video} at={sync.mode.at} cue={sync.cue} label={eventLabel(sync.mode.event)} />}
                      {footage && !playback.started && !sync.active && (
                        <div className="absolute inset-0 z-10 flex items-center justify-center">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void video.play().catch(() => {});
                            }}
                            className="dark flex items-center gap-2 rounded-full bg-black/55 px-5 py-2.5 text-sm font-medium text-white shadow-menu ring-1 ring-white/15 backdrop-blur-xl transition-[background-color,transform] duration-100 hover:bg-black/70 active:scale-[0.97]"
                          >
                            <Play className="size-4 fill-current" />
                            {resumeAt.current !== null && startEventId === null ? "Resume" : "Play"}
                          </button>
                        </div>
                      )}
                      {/* On the footage, so it is there in full screen too and clear of the controls under it. */}
                      {labelKeysShown && <GameLabelKeys labels={labels.labels} on={current ? labels.assignments.get(current.key) : undefined} />}
                    </PlayerStage>
                  </div>
                </div>
                {!sync.active && shownDraft && (
                  <ClipComposerBar
                    recording={recording}
                    whoSuggested={!!draft && !draft.whoSet && shownDraft.players.length > 0}
                    // What the row will say until it is named: its labels, else its key play's kind (customClipTitle).
                    autoName={
                      shownDraft.labelIds.length > 0
                        ? shownDraft.labelIds.flatMap((id) => labelNameById.get(id) ?? []).sort().join(", ") || null
                        : draftKey
                          ? eventLabel(draftKey.event)
                          : null
                    }
                    onName={(name) => setDraft((d) => (d ? { ...d, name } : d))}
                    onMode={composerMode}
                    canAroundPlay={!!draftKey}
                    draft={shownDraft}
                    range={draftRange}
                    labels={labels.labels}
                    labelButton={(trigger) => (
                      <LabelPickerPopover
                        open={draftLabelsOpen}
                        onOpenChange={setDraftLabelsOpen}
                        trigger={trigger}
                        side="top"
                        align="end"
                        labels={labels.labels}
                        assignedAllIds={new Set(shownDraft.labelIds)}
                        onToggle={async (labelId) => toggleDraftLabel(labelId)}
                        onCreate={labels.handlers.onCreate}
                        onRename={labels.handlers.onRename}
                        onRecolor={labels.handlers.onRecolor}
                        onDelete={labels.handlers.onDelete}
                        onSetKey={labels.handlers.onSetKey}
                        onSeedDefaults={labels.handlers.onSeedDefaults}
                      />
                    )}
                    whoButton={(trigger) => (
                      <WhoPicker
                        trigger={trigger}
                        options={personOptions}
                        inClip={inDraft}
                        chosen={shownDraft.players}
                        onToggle={toggleDraftPerson}
                        open={whoOpen}
                        onOpenChange={setWhoOpen}
                      />
                    )}
                    targetName={collect.target?.name ?? null}
                    saving={saving}
                    onSave={() => void saveDraft(false)}
                    onSaveAndAdd={() => void saveDraft(true)}
                    onCancel={cancelComposer}
                  />
                )}
                {!sync.active && !draft && customNow && (
                  <CustomClipNowBar
                    title={customWords(customNow).title}
                    range={clipRangeWords(customNow, where)}
                    labels={[...(labels.assignments.get(customNow.key) ?? [])].flatMap((id) => labels.labels.filter((l) => l.id === id))}
                    collect={collect.statusOf(customNow.key)}
                    targetName={collect.target?.name ?? null}
                    labelButton={(trigger) => {
                      const target = nowLabelFor ?? customNow;
                      return labelPicker(target, trigger, nowLabelFor !== null, (open) => setNowLabelFor(open ? customNow : null), "top");
                    }}
                    addRef={addButtonRef}
                    onAdd={addCurrent}
                    onEdit={() => editClip(customNow)}
                  />
                )}
                {!sync.active && !draft && !customNow && (
                <GameNowBar
                  play={current}
                  footage={footage}
                  moment={playback.moment}
                  score={currentScore}
                  breakScore={breakScore}
                  details={current ? playDetails(current, flow) : []}
                  labels={current ? [...(labels.assignments.get(current.key) ?? [])].flatMap((id) => labels.labels.filter((l) => l.id === id)) : []}
                  collect={current ? collect.statusOf(current.key) : "none"}
                  targetName={collect.target?.name ?? null}
                  labelButton={(trigger) => {
                    const target = nowLabelFor ?? current;
                    return target ? labelPicker(target, trigger, nowLabelFor !== null, (open) => setNowLabelFor(open ? current : null), "top") : trigger;
                  }}
                  lastLabel={lastLabel}
                  onLabelAgain={labelAgain}
                  addRef={addButtonRef}
                  onAdd={addCurrent}
                  addCount={selected.size}
                  onSkip={skip}
                  onFixSync={footage && current && current.reach === "in" ? () => sync.fixPlay(current.event, "now_bar") : undefined}
                  onClip={clipsOn ? () => clipHere("button") : undefined}
                />
                )}
                {/* The game's timeline belongs to the player: right under it, as wide as the footage. While a play is
                    being found, a close-up of the video around it takes its place. */}
                {sync.mode.kind === "find" || sync.mode.kind === "confirm" ? (
                  <SyncFindStrip
                    video={video}
                    event={sync.mode.event}
                    mapped={sync.mode.mapped}
                    frozen={sync.mode.kind === "confirm" ? sync.mode.found : null}
                    plays={timeline.plays}
                    flow={flow}
                    duration={duration}
                    onSeek={(t) => {
                      playback.seekTo(t);
                      refollow();
                    }}
                    hint={null}
                  />
                ) : draft ? (
                  <ClipComposerStrip
                    video={video}
                    file={stripFile}
                    draft={draft}
                    duration={duration}
                    plays={timeline.plays}
                    clockWordsAt={clockWordsAt}
                    recording={recording}
                    onRange={(range) => setDraft((d) => (d ? { ...d, ...range } : d))}
                    onSeek={(t) => playback.seekTo(t)}
                    onEdgeDrag={onEdgeDrag}
                  />
                ) : (
                <GameTimelineStrip
                  timeline={timeline}
                  flow={flow}
                  marks={marks}
                  moments={moments}
                  teams={stripTeams}
                  video={footage ? video : null}
                  order={order}
                  filtered={filtered}
                  inTarget={collect.inTarget}
                  activeKey={playback.nowKey}
                  stints={stints}
                  stintName={chosenPlayer?.name ?? null}
                  zoomPeriod={zoomPeriod}
                  onZoom={setZoomPeriod}
                  onPlay={(play) => {
                    dismissTip();
                    playPlay(play, "timeline");
                  }}
                  onSeek={(t) => {
                    dismissTip();
                    playback.seekTo(t);
                    refollow();
                  }}
                  onLandmark={(landmark) => {
                    dismissTip();
                    toLandmark(landmark);
                  }}
                  landmarkTime={landmarkTime}
                  onScrubEnd={(via) => trackSeek(via, "time", null)}
                  hidden={hiddenLayers}
                  handleRef={timelineHandle}
                  hint={
                    sync.active || tipSeen || timeline.plays.length === 0
                      ? null
                      : "Drag the timeline to move through the game. Double-click a quarter to zoom in."
                  }
                  band={!sync.active && customNow ? { from: customNow.start, to: customNow.end } : null}
                  // The sync row is for checking and fixing: it is there while that goes on, and out of the way otherwise.
                  syncParts={sync.active ? stripSyncParts : undefined}
                  onCheckPart={sync.mode.kind === "ask" && sync.mode.purpose === "check" ? (index) => sync.startCheck("lane", index) : undefined}
                  syncControl={syncControl}
                />
                )}
              </div>
            </div>
            {/* A warning about the sync opens its own room at the foot of the column: the footage gives way, it doesn't jump. */}
            <AutoHeight className="shrink-0">
              {(statsBanner || banner) && (
                <div className="flex flex-col gap-2 pb-3">
                  {statsBanner}
                  {banner}
                </div>
              )}
            </AutoHeight>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </Page>
  );
}
