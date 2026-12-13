import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Film, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { parseISO } from "date-fns";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { DeleteMatchDialog } from "@/components/delete-match-dialog";
import { EmptyState } from "@/components/empty-state";
import { SyncHelpPopover } from "@/components/sync-help-popover";
import { formatMSSd, SyncPointPicker, type SeekRequest } from "@/components/sync-point-picker";
import { formatSpan, QuarterSyncPanel, quarterCopy } from "@/components/quarter-sync";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trackEvent } from "@/lib/analytics";
import { matchProvider } from "@scoutable/shared/lib/provider";
import { newestRequest } from "@scoutable/shared/lib/latest";
import { computeVideoTime } from "@scoutable/shared/lib/clip-timing";
import { describePlay, periodLabel, playClock } from "@scoutable/shared/lib/events";
import {
  clearAllPeriodSyncs,
  clearSyncCut,
  firstPlayOfCut,
  describePeriodSyncs,
  setPeriodSync,
  videoLooksCut,
  withBasket,
  withTipoff,
} from "@scoutable/shared/lib/period-sync";
import { gameSetup, relinkVerdict, syncSummary, type RelinkVerdict } from "@scoutable/shared/lib/game-setup";
import { finalScore } from "@scoutable/shared/lib/library-summary";
import { crestLookup } from "@scoutable/shared/lib/team-crests";
import { isSuggestionPending, offeredSeconds, TipoffSuggestionStrip } from "@/components/tipoff-suggestion-strip";
import { FirstBasketPanel, FirstBasketSwitch, useFirstBasket } from "@/components/first-basket";
import { firstScoreAfterS } from "@scoutable/shared/lib/sync-anchor";
import { isNotOwnGameError } from "@scoutable/shared/lib/matches-db";
import { DetailsHero } from "@/components/game/details/details-hero";
import { FrameStill, frameRequest } from "@/components/game/details/frame-still";
import { GameProperties } from "@/components/game/details/game-properties";
import { Rosters, type RosterEntry } from "@/components/game/details/rosters";
import { SetupStep } from "@/components/game/details/setup-step";
import { VideoStep, type MovedSearch, type VideoFacts } from "@/components/game/details/video-step";
import { Page, PageContent } from "@/components/shell/page";
import { GAMES_FALLBACK, GameTitle } from "@/components/game/game-toolbar-parts";
import { Toolbar } from "@/components/shell/toolbar";
import { DelayedSpinner } from "@/components/ui/delayed-spinner";
import { Button } from "@/components/ui/button";
import { FormRow, GroupRow, GroupedList } from "@/components/ui/group";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth-context";
import { findMovedVideo } from "@/lib/find-moved-video";
import { usePageTitle } from "@/lib/nav-history";
import { formatDate } from "@/lib/format-date";
import { getMatch, listMatchesLight, updateMatchMeta, updateSyncPoint, updateVideoUrl } from "@/lib/matches-db";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { useTeamCatalog } from "@/lib/my-team";
import { listPlaylists } from "@/lib/playlists-db";
import { isLocalPath } from "@/lib/stream";
import { useSpaceTeam } from "@/lib/use-my-team-ids";
import { useGameMarks } from "@/lib/use-game-marks";
import { PROFIXIO_IMPORT, useLeagues } from "@/lib/use-leagues";
import { useTipoffSuggestion } from "@/lib/use-tipoff-suggestion";
import { forgetLoadedGame } from "@/lib/game-tabs";
import { cn } from "@/lib/utils";
import { probeVideo } from "@/lib/video-frames";
import { probeMatches, probeVideoDuration, probeVideoPath, videoBasename, type VideoFileStatus } from "@/lib/video-probe";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import type { StoredMatch, SyncPoint } from "@/types/match";
import { afterSyncChange } from "@/lib/sync-change";

/**
 * A sync change re-cuts the clips it moves in the background (see
 * afterSyncChange). Uploads from before clips recorded where they were cut
 * can't be compared, so those were invalidated (r2_url cleared): recipients
 * can't see them again until the coach re-uploads them.
 */
function notifyClearedShippedClips(count: number) {
  if (count === 0) return;
  toast.info(`${count} older shared clip${count === 1 ? " from this game is" : "s from this game are"} hidden until uploaded again`, {
    description: "They were shared before clips recorded where they're cut. In Shared playlists, use Upload missing clips.",
    duration: 10000,
  });
}

function parseMMSS(value: string): number | null {
  const parts = value.trim().split(":");
  if (parts.length !== 2) return null;
  const m = parseInt(parts[0], 10);
  const s = parseInt(parts[1], 10);
  if (isNaN(m) || isNaN(s) || s >= 60) return null;
  return m * 60 + s;
}

function formatMMSS(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = Math.round(totalSeconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Fields that sit inside a grouped row: no field chrome until focused. */
const inlineField =
  "h-8 border-0 bg-transparent px-1.5 shadow-none ring-0 focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-selection";

/** "4:12 shorter", "38 s longer": how far a new file's length is from the one the sync was made on. */
function lengthGap(deltaS: number): string {
  const a = Math.abs(deltaS);
  return `${a < 60 ? `${a} s` : formatSpan(a)} ${deltaS < 0 ? "shorter" : "longer"}`;
}

/** No plays yet: one empty list, so the first-basket hook sees the same one each render. */
const NO_EVENTS: [] = [];

/**
 * The game page's Details view: where a game gets ready to watch. The route (pages/game.tsx) shows it when the
 * game isn't ready yet, or when asked, and hands it the view switch for its toolbar.
 *
 * Top to bottom: the game as one picture with where it stands and the one thing to do next
 * (components/game/details/details-hero.tsx, read from lib/game-setup.ts); the two steps, the video (choose,
 * locate a moved file, found nearby first) and the sync (the tip-off picker, the quarters, the fixes from the
 * editor), numbered, done steps folded to their result; then, folded, the game's title, date and colours and
 * the rosters; and Delete.
 */
export function MatchDetailPage({
  viewSwitch,
  knownTitle,
  onOpenGame,
}: {
  viewSwitch?: ReactNode;
  /** The game's name as the page already knows it, for the toolbar while Details reads the game. */
  knownTitle?: string;
  /** Shows the Game view of this game (the page's switch does the same). */
  onOpenGame?: () => void;
} = {}) {
  const { id } = useParams<{ id: string }>();
  const matchId = id!;
  const navigate = useNavigate();
  const location = useLocation();
  const { activeOrgId, activeOrgIsPersonal } = useAuth();

  const [storedMatch, setStoredMatch] = useState<StoredMatch | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [clipCount, setClipCount] = useState(0);

  const [title, setTitle] = useState("");
  // The name the next page's back button gives this game (as saved, not as being typed).
  usePageTitle(storedMatch?.title);
  const [date, setDate] = useState("");
  const [homeColor, setHomeColor] = useState("");
  const [awayColor, setAwayColor] = useState("");
  const [syncInput, setSyncInput] = useState("");
  const [homeRoster, setHomeRoster] = useState<RosterEntry[]>([]);
  const [awayRoster, setAwayRoster] = useState<RosterEntry[]>([]);
  const [saveState, setSaveState] = useState<"saved" | "error" | null>(null);
  /** Adjusting a tip-off that is already set reveals the picker. */
  const [adjustingTipoff, setAdjustingTipoff] = useState(false);
  /** Which moment the picker sets: 1 = the game's sync point, 2+ = a quarter's own. */
  const [activePeriod, setActivePeriod] = useState(1);
  const [quarterSeek, setQuarterSeek] = useState<SeekRequest | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  /** Typed quarter times, for a game whose video isn't on this computer. */
  const [periodInputs, setPeriodInputs] = useState<Record<string, string>>({});
  /** The typed tip-off, opened from the sync step when the video can't be watched here. */
  const [typing, setTyping] = useState(false);
  /** The file's length and frame rate, read once it plays here. */
  const [facts, setFacts] = useState<VideoFacts | null>(null);
  /** A missing file looked for near where it was, before the coach is asked. */
  const [moved, setMoved] = useState<MovedSearch>({ state: "idle" });
  /** Other games in this space whose files can't be found either: Find missing videos takes them all. */
  const [otherMissing, setOtherMissing] = useState<StoredMatch[]>([]);
  /** A newly linked file against the one the sync was made on (lib/game-setup.ts relinkVerdict). */
  const [relinked, setRelinked] = useState<RelinkVerdict | null>(null);
  const syncRef = useRef<HTMLElement>(null);
  const reduced = useReducedMotionSafe();

  // The picture's words: crests from the league catalogue, the space's team for Won or Lost, the league's name.
  const { teams: catalog } = useTeamCatalog();
  const crestOf = useMemo(() => crestLookup(catalog), [catalog]);
  const teamName = useSpaceTeam()?.name ?? null;
  const leagues = useLeagues({ withProfixio: PROFIXIO_IMPORT });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [dbMatch, loadedPlaylists] = await Promise.all([
          getMatch(matchId),
          listPlaylists(activeOrgId ?? undefined, { includeUnscoped: activeOrgIsPersonal }),
        ]);
        if (cancelled) return;
        if (!dbMatch) {
          setNotFound(true);
          return;
        }
        setStoredMatch(dbMatch);
        // Another game in the same page: what was found about the last one's file doesn't carry over.
        setRelinked(null);
        setTyping(false);
        setTitle(dbMatch.title);
        setDate(dbMatch.date);
        setHomeColor(dbMatch.homeTeam.color);
        setAwayColor(dbMatch.awayTeam.color);
        setSyncInput(dbMatch.syncPoint ? formatMMSS(dbMatch.syncPoint.syncVideoTime) : "");
        setHomeRoster(dbMatch.homeRoster.length ? dbMatch.homeRoster : [{ jerseyNumber: "", playerName: "" }]);
        setAwayRoster(dbMatch.awayRoster.length ? dbMatch.awayRoster : [{ jerseyNumber: "", playerName: "" }]);
        setClipCount(
          loadedPlaylists
            .flatMap((p) => p.items.filter((i) => i.type === "clip"))
            .filter((c) => (c as { matchId: string }).matchId === matchId).length,
        );
      } catch {
        setNotFound(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId, activeOrgId]);

  // Is the referenced local file actually on this machine?
  const [videoStatus, setVideoStatus] = useState<VideoFileStatus | null>(null);

  // "Set quarters" from the import dialog or the editor's banner: the page
  // opens with the picker on the first unset quarter, once the video is known
  // to play here. The request is cleared so a reload doesn't repeat it.
  const openQuartersRequested = !!(location.state as { openQuarters?: boolean } | null)?.openQuarters;
  useEffect(() => {
    const s = storedMatch?.syncPoint;
    if (!openQuartersRequested || !storedMatch || !s) return;
    const url = storedMatch.videoUrl;
    if (url && isLocalPath(url) && videoStatus === null) return; // the file probe hasn't answered yet
    navigate(location.pathname, { replace: true, state: null });
    const pickable = !!url && (!isLocalPath(url) || videoStatus === "ok");
    if (!pickable) return;
    // The coach said the video holds the whole game: land here, flip nothing.
    if (s.breaksCut === false) return;
    if (s.breaksCut !== true) void toggleBreaksCut(true);
    else openPeriod(nextUnset(1, s) ?? 2, s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openQuartersRequested, storedMatch?.id, storedMatch?.syncPoint, videoStatus]);
  // When the game's first quarter started on the wall clock: what a tip-off, a basket or the first points are
  // measured from. A game with no sync yet (a cloud game whose broadcast lost the tip-off) takes it from the
  // league's game marks, read here when the game doesn't have them yet, as the game view does.
  const gameMarks = useGameMarks(storedMatch);
  const q1Start =
    storedMatch?.syncPoint?.syncRealWorldTime ||
    storedMatch?.syncPoint?.marks?.["1"]?.anchor.realWorldTime ||
    gameMarks.marks?.periods?.["1"]?.startRealWorldTime ||
    null;
  /**
   * Q1's start on the clock for a sync about to be saved: the one the page has, else one more read of the league's
   * marks. Null when there is none to have: a sync saved without it places no play at all, so it isn't saved.
   */
  async function tipoffClock(what: "Tip-off" | "Basket"): Promise<string | null> {
    const clock = q1Start ?? (await gameMarks.readNow())?.periods?.["1"]?.startRealWorldTime ?? null;
    if (!clock) {
      toast.error(`${what} not saved`, {
        description: gameMarks.canRead
          ? "Couldn't read this game's times from the league, and its plays are placed from them. Check your connection and set it again."
          : "The league has no start time for this game, and its plays are placed from it.",
      });
    }
    return clock;
  }
  // A Profixio game syncs on its first basket: its protocol has no tip-off (lib/profixio-import.ts).
  const basketFirst = !!storedMatch && matchProvider(storedMatch) === "profixio";
  // Shared hints for the linked recording; the detector only runs while the game has no tip-off.
  // Never for a basket-first game: a tip-off found in its video would be paired with its first basket.
  const tipoffSuggestion = useTipoffSuggestion(
    !basketFirst && storedMatch?.videoUrl && isLocalPath(storedMatch.videoUrl) && videoStatus === "ok" ? storedMatch.videoUrl : null,
    storedMatch?.sourceGameId,
    {
      surface: "game_page",
      autoDetect: !storedMatch?.syncPoint,
      existingSeconds: storedMatch?.syncPoint?.syncVideoTime,
      firstScoreAfterS: q1Start && storedMatch ? firstScoreAfterS(storedMatch.events, q1Start) : null,
    },
  );
  // The tip-off isn't in the video: the first basket the coach can see places the game (components/first-basket.tsx).
  const firstBasket = useFirstBasket({
    events: storedMatch?.events ?? NO_EVENTS,
    tipoffRealWorldTime: q1Start,
    videoPath: storedMatch?.videoUrl ?? null,
    surface: "game_page",
    tipoffEstimate: storedMatch?.syncPoint?.syncVideoTime ?? offeredSeconds(tipoffSuggestion.state),
    seek: useCallback((seconds: number) => setQuarterSeek({ seconds, nonce: Date.now(), play: false }), []),
    basketFirst,
  });
  // The recording's length tells whether the play-by-play runs past its end (a video that skips the breaks).
  const probeUrl = storedMatch?.videoUrl && isLocalPath(storedMatch.videoUrl) && videoStatus === "ok" ? storedMatch.videoUrl : null;
  useEffect(() => {
    setVideoDuration(null);
    if (!probeUrl) return;
    let cancelled = false;
    void probeVideoDuration(probeUrl).then((d) => {
      if (!cancelled) setVideoDuration(d);
    });
    return () => {
      cancelled = true;
    };
  }, [probeUrl]);
  useEffect(() => {
    const url = storedMatch?.videoUrl;
    if (!url || !isLocalPath(url)) {
      setVideoStatus(url ? "ok" : null);
      return;
    }
    let cancelled = false;
    void probeVideoPath(url).then(({ status }) => {
      if (!cancelled) setVideoStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, [storedMatch?.videoUrl]);

  // What the file is (length, frame rate), for its row; nothing for remote footage.
  useEffect(() => {
    setFacts(null);
    if (!probeUrl) return;
    let cancelled = false;
    probeVideo(probeUrl)
      .then((p) => {
        if (!cancelled) setFacts({ durationS: p.durationMs > 0 ? p.durationMs / 1000 : null, fps: p.fps > 1 && p.fps < 241 ? p.fps : null });
      })
      .catch(() => {
        /* the row shows the file without them */
      });
    return () => {
      cancelled = true;
    };
  }, [probeUrl]);

  // A missing file: look near where it was first (lib/find-moved-video.ts), and see which other games of the
  // space have lost theirs too, so one folder can bring them all back.
  const missingUrl = storedMatch?.videoUrl && isLocalPath(storedMatch.videoUrl) && videoStatus === "missing" ? storedMatch.videoUrl : null;
  /** The length of the recording the game was synced on, as the Games page last read it. */
  const lengthBefore = storedMatch?.syncPoint ? (storedMatch.librarySummary?.durationS ?? null) : null;
  useEffect(() => {
    setMoved({ state: "idle" });
    setOtherMissing([]);
    if (!missingUrl) return;
    let cancelled = false;
    setMoved({ state: "searching" });
    void findMovedVideo(missingUrl, lengthBefore)
      .then((found) => {
        if (!cancelled) setMoved(found ? { state: "found", ...found } : { state: "none" });
      })
      .catch(() => {
        if (!cancelled) setMoved({ state: "none" });
      });
    void listMatchesLight(activeOrgId ?? undefined, { ownOnly: true })
      .then(async (games) => {
        const others = games.filter((g) => g.id !== matchId && !g.archivedAt && !!g.videoUrl && isLocalPath(g.videoUrl));
        const status = await probeMatches(others);
        if (!cancelled) setOtherMissing(others.filter((g) => status.get(g.id) === "missing"));
      })
      .catch(() => {
        /* the bulk relink is only offered */
      });
    return () => {
      cancelled = true;
    };
  }, [missingUrl, matchId, activeOrgId, lengthBefore]);

  /**
   * Links a file to the game. A game synced on another file is checked against it by length (Final Cut's
   * relink does the same): the same recording keeps its sync and says so; another length asks for a look.
   */
  const linkVideo = useCallback(
    async (path: string) => {
      if (!storedMatch) return;
      try {
        await updateVideoUrl(matchId, path);
      } catch (e) {
        toast.error("Couldn't link the video", { description: e instanceof Error ? e.message : String(e) });
        return;
      }
      forgetLoadedGame(matchId);
      const before = storedMatch.syncPoint ? (storedMatch.librarySummary?.durationS ?? null) : null;
      setStoredMatch((m) => (m ? { ...m, videoUrl: path } : m));
      setVideoStatus("ok");
      setRelinked(null);
      trackEvent("game_video_linked", { surface: "game_page", relink: !!storedMatch.videoUrl, found_nearby: moved.state === "found" && moved.path === path });
      if (!storedMatch.syncPoint) return;
      const after = await probeVideo(path)
        .then((p) => (p.durationMs > 0 ? p.durationMs / 1000 : null))
        .catch(() => null);
      const verdict = relinkVerdict(before, after);
      setRelinked(verdict);
      trackEvent("game_relink_checked", { surface: "game_page", verdict: verdict.kind, delta_s: verdict.kind === "different" ? verdict.deltaS : null });
      if (verdict.kind === "same") toast("Same recording", { description: "The sync still holds." });
      else if (verdict.kind === "different")
        toast.warning(`This file is ${lengthGap(verdict.deltaS)}`, { description: "Check the tip-off: it may not be where it was." });
    },
    [matchId, storedMatch, moved],
  );

  const handlePickVideoFile = useCallback(async () => {
    const result = await openFileDialog({
      multiple: false,
      filters: [{ name: "Video", extensions: ["mp4", "mov", "avi", "mkv", "webm", "m4v"] }],
    });
    if (typeof result !== "string") return;
    await linkVideo(result);
  }, [linkVideo]);

  const flashSaved = (state: "saved" | "error") => {
    setSaveState(state);
    window.setTimeout(() => setSaveState((s) => (s === state ? null : s)), state === "saved" ? 1500 : 2500);
  };

  async function saveField(updates: Parameters<typeof updateMatchMeta>[1]) {
    try {
      await updateMatchMeta(matchId, updates);
      forgetLoadedGame(matchId);
      flashSaved("saved");
    } catch {
      flashSaved("error");
    }
  }

  /** Saves a new sync for the game; its clips in the coach's playlists follow in the background. */
  async function saveSync(next: SyncPoint) {
    if (!storedMatch) return false;
    const before = storedMatch.syncPoint;
    try {
      const { clearedShippedClips } = await updateSyncPoint(matchId, next);
      // The game view's copy from before this save would show the old sync on a tab switch back to it.
      forgetLoadedGame(matchId);
      const updated = { ...storedMatch, syncPoint: next };
      setStoredMatch((m) => (m ? { ...m, syncPoint: next } : m));
      flashSaved("saved");
      notifyClearedShippedClips(clearedShippedClips);
      void afterSyncChange(updated, before);
      return true;
    } catch (e) {
      // Another coach's copy (opened from a playlist they shared): the flash alone wouldn't say why.
      if (isNotOwnGameError(e)) toast.error("Couldn’t save the sync", { description: "This game belongs to the coach who imported it." });
      flashSaved("error");
      return false;
    }
  }

  async function saveSyncPoint(secs: number) {
    if (!storedMatch) return false;
    const clock = await tipoffClock("Tip-off");
    if (!clock) return false;
    return saveSync(withTipoff(storedMatch.syncPoint, secs, clock));
  }

  if (notFound || !storedMatch) {
    return (
      <Page>
        <Toolbar
          compactBelow="auto"
          // While it reads, the same toolbar as when it has: the switch holds still between views.
          title={!notFound && knownTitle ? <GameTitle title={knownTitle} /> : "Game"}
          back={GAMES_FALLBACK}
          leading={notFound ? undefined : viewSwitch}
        />
        <PageContent width="narrow" scrollSlot="game-details">
          {notFound ? (
            <EmptyState
              icon={<Film />}
              title="Game not found"
              body="It may have been deleted, or it belongs to another space."
              action={
                <Button variant="outline" size="sm" onClick={() => navigate("/matches")}>
                  Back to Games
                </Button>
              }
            />
          ) : (
            <DelayedSpinner label="Loading…" />
          )}
        </PageContent>
      </Page>
    );
  }

  const videoFileName = storedMatch.videoUrl ? videoBasename(storedMatch.videoUrl) : null;
  const canPick = !!storedMatch.videoUrl && (!isLocalPath(storedMatch.videoUrl) || videoStatus === "ok");
  const syncHint = storedMatch.syncPoint?.syncRealWorldTime
    ? (() => {
        const d = new Date(storedMatch.syncPoint.syncRealWorldTime);
        return isNaN(d.getTime()) ? null : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      })()
    : null;
  const tipoffSet = !!storedMatch.syncPoint;
  /** The basket the game was synced on, when the tip-off wasn't in the video. */
  const syncedBasket = storedMatch.syncPoint?.basket ?? null;
  const showPicker = canPick && (!tipoffSet || adjustingTipoff);
  const manualSecs = parseMMSS(syncInput);

  // Quarter by quarter, for a video that skips the breaks between quarters.
  const sync = storedMatch.syncPoint;
  const cutDetection = sync ? videoLooksCut({ durationSeconds: videoDuration, events: storedMatch.events, sync }) : null;
  const breaksCut = sync?.breaksCut ?? cutDetection?.cut ?? false;
  const periodRows = sync ? describePeriodSyncs(sync, storedMatch.events) : [];
  const activeRow = adjustingTipoff && breaksCut && activePeriod >= 2 ? (periodRows.find((r) => r.period === activePeriod) ?? null) : null;

  // Where the game stands (lib/game-setup.ts): a file on this computer is "pending" until the probe answers.
  const url = storedMatch.videoUrl;
  const setup = gameSetup(storedMatch, !url ? null : isLocalPath(url) ? (videoStatus ?? "pending") : "ok");
  const crests: [string | null, string | null] = [
    crestOf(storedMatch.homeTeam.name, storedMatch.leagueId),
    crestOf(storedMatch.awayTeam.name, storedMatch.leagueId),
  ];
  const leagueName = storedMatch.leagueId ? (leagues.find((l) => l.id === storedMatch.leagueId)?.name ?? null) : null;
  // A game not yet summarised by the Games page still has its score in its plays.
  const heroMatch = { ...storedMatch, date, finalScore: storedMatch.finalScore ?? finalScore(storedMatch.events) };
  /** The moment the game was synced on, in the video: the basket's, else the tip-off's. */
  const syncAt = syncedBasket?.videoTime ?? sync?.syncVideoTime ?? null;
  const moment = syncedBasket || basketFirst ? "basket" : "tip-off";
  // A minute and a half into play for the picture; ten minutes in while there is no sync.
  const heroStill = frameRequest(canPick ? url : null, syncAt !== null ? syncAt + 90 : 600);
  const showQuarters = tipoffSet && periodRows.length > 0 && (adjustingTipoff || !!cutDetection?.cut || breaksCut);

  const openGame = () => (onOpenGame ? onOpenGame() : navigate(`/matches/${matchId}?view=game`));
  /** The hero's Sync the game: the sync step comes into view, its picker open. */
  function goToSync() {
    if (canPick && tipoffSet && !adjustingTipoff) openPeriod(1);
    syncRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  }

  /** Opens the picker on a moment: at its set time, else a beat before where it should be. */
  function openPeriod(period: number, s: SyncPoint | undefined = sync) {
    setActivePeriod(period);
    setAdjustingTipoff(true);
    if (!s || !storedMatch) return;
    const row = period >= 2 ? describePeriodSyncs(s, storedMatch.events).find((r) => r.period === period) : null;
    const target =
      period <= 1
        ? s.syncVideoTime
        : row?.set
          ? row.videoTime
          : row?.suggested != null
            ? Math.max(0, row.suggested - 2)
            : (row?.videoTime ?? null);
    if (target !== null) setQuarterSeek({ seconds: target, nonce: Date.now() });
  }

  function closePicker() {
    setAdjustingTipoff(false);
    setActivePeriod(1);
  }

  async function savePeriod(period: number, secs: number) {
    const row = periodRows.find((r) => r.period === period);
    if (!sync || !row?.anchor) return false;
    const next: SyncPoint = { ...setPeriodSync(sync, period, secs, row.anchor), breaksCut: true };
    if (!(await saveSync(next))) return false;
    trackEvent("period_sync_set", {
      surface: "game_page",
      period,
      anchor_kind: row.anchor.kind,
      predicted_delta_s: row.suggested !== null ? Math.round((secs - row.suggested) * 10) / 10 : null,
    });
    return next;
  }

  /** The next quarter without its own sync after `period`, if any. */
  function nextUnset(period: number, s: SyncPoint) {
    return describePeriodSyncs(s, storedMatch!.events).find((r) => r.period > period && !r.set)?.period ?? null;
  }

  async function toggleBreaksCut(on: boolean) {
    if (!sync) return;
    trackEvent("sync_cut_mode_toggled", { surface: "game_page", on, detected: !!cutDetection?.cut });
    if (on) {
      const next: SyncPoint = { ...sync, breaksCut: true };
      if ((await saveSync(next)) && canPick) {
        const first = nextUnset(1, next);
        if (first !== null) openPeriod(first, next);
      }
    } else if (sync.periods && Object.keys(sync.periods).length > 0) {
      setConfirmClearOpen(true);
    } else {
      closePicker();
      void saveSync({ ...sync, breaksCut: false });
    }
  }

  /** Removes one "From this play on" fix: the plays after it follow the quarter's sync again. */
  async function removeCut(realWorldTime: string) {
    if (!sync) return;
    if (await saveSync(clearSyncCut(sync, realWorldTime))) trackEvent("sync_cut_removed", { surface: "game_page" });
  }

  type Cut = NonNullable<SyncPoint["cuts"]>[number];

  /** The play a cut remembers being fixed from, while it is still in the game. */
  function cutPlay(cut: Cut) {
    return cut.eventId !== undefined ? storedMatch!.events.find((e) => e.eventId === cut.eventId) : undefined;
  }

  /** "From Q2 05:12": a cut, named by the play it was fixed from, else the first play it moves. */
  function cutLabel(cut: Cut): string {
    const play = cutPlay(cut) ?? firstPlayOfCut(cut, storedMatch!.events);
    return play ? `From ${playClock(play)}` : `From ${periodLabel(cut.period)}`;
  }

  /** "Fixed from #7 Ida Andersson, 3PT Made · at 12:44 in the video"; an older cut only says where it starts. */
  function cutDescription(cut: Cut): string {
    const play = cutPlay(cut);
    const at = play && sync ? computeVideoTime(play, sync) : null;
    return play && at !== null
      ? `Fixed from ${describePlay(play)} · at ${formatMMSS(at)} in the video`
      : `At ${formatMMSS(cut.syncVideoTime)} in the video`;
  }

  async function clearQuarters() {
    setConfirmClearOpen(false);
    if (!sync) return;
    if (await saveSync({ ...clearAllPeriodSyncs(sync), breaksCut: false })) {
      trackEvent("period_sync_cleared", { surface: "game_page", period: "all" });
      closePicker();
    }
  }

  const pickerCopy = activeRow ? quarterCopy(activeRow) : firstBasket.active ? firstBasket.copy : undefined;

  return (
    <Page>
      <Toolbar
        compactBelow="auto"
        title={<GameTitle title={title || storedMatch.title} />}
        subtitle={[`${storedMatch.homeTeam.name} – ${storedMatch.awayTeam.name}`, date ? formatDate(parseISO(date)) : null]
          .filter(Boolean)
          .join(" · ")}
        back={GAMES_FALLBACK}
        leading={viewSwitch}
        actions={
          <AnimatePresence>
            {saveState && (
              <motion.span
                key={saveState}
                // Comes and goes: the toolbar's fit leaves it out (components/shell/toolbar.tsx).
                data-toolbar-transient
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className={cn("text-callout", saveState === "saved" ? "text-muted-foreground" : "text-destructive")}
              >
                {saveState === "saved" ? "Saved" : "Couldn't save"}
              </motion.span>
            )}
          </AnimatePresence>
        }
      />
      <PageContent width="wide" scrollSlot="game-details">
        <DetailsHero
          match={heroMatch}
          setup={setup}
          crests={crests}
          teamName={teamName}
          leagueName={leagueName}
          clipsInPlaylists={clipCount}
          still={heroStill}
          fileName={videoFileName}
          actions={{
            chooseVideo: () => void handlePickVideoFile(),
            // Only a file of the same length is the main action: names repeat.
            useFound: moved.state === "found" && moved.verified ? () => void linkVideo(moved.path) : null,
            relinkGap: relinked?.kind === "different" ? lengthGap(relinked.deltaS) : null,
            adjustSync: () => {
              if (!adjustingTipoff) openPeriod(1);
              if (syncedBasket) firstBasket.openAt(syncedBasket.eventId);
              syncRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
            },
            sync: goToSync,
            openGame,
            checkSync: openGame,
            // The way on from here: this page sets the game up, the editor is where its clips are watched.
            buildPlaylist: () => navigate("/playlists", { state: { createNew: true, addClipsFrom: matchId, highlight: "add-clips" } }),
          }}
        />

        <div className="mt-9">
          <VideoStep
            match={storedMatch}
            state={setup.video}
            status={videoStatus}
            facts={facts}
            lengthBefore={storedMatch.librarySummary?.durationS ?? null}
            search={moved}
            otherMissing={otherMissing}
            onChoose={() => void handlePickVideoFile()}
            onUse={(path) => void linkVideo(path)}
            onReveal={() => url && void revealItemInDir(url).catch(() => {})}
            onRelinkedAll={() => {
              forgetLoadedGame(matchId);
              void getMatch(matchId).then((m) => m && setStoredMatch(m));
            }}
          />

          <SetupStep
            ref={syncRef}
            n={2}
            state={setup.sync}
            data-step="sync"
            title={
              tipoffSet ? (
                <>
                  {moment === "basket" ? "Basket" : "Tip-off"} at <span className="nums">{formatMSSd(syncAt ?? 0)}</span>
                </>
              ) : moment === "basket" ? (
                "Set the first basket"
              ) : (
                "Set the tip-off"
              )
            }
            meta={
              relinked?.kind === "different" ? (
                <span className="flex items-center gap-1.5 text-amber-600 dark:text-amber-400" data-relink-warning>
                  <TriangleAlert className="size-3.5 shrink-0" />
                  This file is {lengthGap(relinked.deltaS)} than the one you synced
                </span>
              ) : tipoffSet ? (
                syncSummary(sync, periodRows, moment)
              ) : !url ? (
                "Comes after the video"
              ) : syncHint ? (
                `The game started at ${syncHint}`
              ) : (
                "Places every play in the video"
              )
            }
            picture={
              tipoffSet && canPick ? (
                <FrameStill
                  request={frameRequest(url, syncAt)}
                  className="aspect-video w-[4.5rem] shrink-0 rounded-md"
                  fallback={<Film className="size-4 text-muted-foreground" />}
                />
              ) : undefined
            }
            actions={
              <>
                {canPick && <SyncHelpPopover />}
                {canPick && tipoffSet && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (adjustingTipoff) return closePicker();
                      openPeriod(1);
                      // Synced on a basket: adjust the basket, where it was set.
                      if (syncedBasket) firstBasket.openAt(syncedBasket.eventId);
                    }}
                  >
                    {adjustingTipoff ? "Done" : "Adjust"}
                  </Button>
                )}
                {!canPick && !storedMatch.isDemo && setup.stage !== "checking" && (
                  <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setTyping((t) => !t)}>
                    {typing ? "Done" : "Type the time…"}
                  </Button>
                )}
              </>
            }
          >
            <AnimatePresence initial={false}>
              {showPicker && (
                <motion.div
                  key="picker"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0, transition: springs.exit }}
                  transition={springs.standard}
                  className="overflow-hidden"
                  data-sync-workspace
                >
                  <div className="mt-4 rounded-xl bg-fill-1/60 p-4">
                    {/* One picker for the game's sync point and each quarter's own. */}
                    <SyncPointPicker
                      layout="split"
                      sideInFlow
                      videoPath={storedMatch.videoUrl!}
                      tipoffHint={syncHint ?? undefined}
                      initialSeconds={storedMatch.syncPoint?.syncVideoTime}
                      copy={pickerCopy}
                      note={activeRow?.anchor ? `Look for ${activeRow.anchor.label}.` : undefined}
                      momentKey={activeRow?.period ?? (firstBasket.active ? `basket-${firstBasket.index}` : 1)}
                      confirmedSeconds={
                        activeRow
                          ? activeRow.set
                            ? activeRow.videoTime
                            : null
                          : firstBasket.active
                            ? firstBasket.confirmedFor(storedMatch.syncPoint?.syncVideoTime ?? null)
                            : (storedMatch.syncPoint?.syncVideoTime ?? null)
                      }
                      seekRequest={activeRow ? quarterSeek : newestRequest(quarterSeek, tipoffSuggestion.seekRequest)}
                      onUserAction={activeRow ? undefined : tipoffSuggestion.noteUserAction}
                      alternative={activeRow ? undefined : <FirstBasketSwitch fb={firstBasket} />}
                      belowSet={activeRow ? undefined : <FirstBasketPanel fb={firstBasket} />}
                      hasPendingSuggestion={!activeRow && !firstBasket.active && isSuggestionPending(tipoffSuggestion.state)}
                      suggestionSlot={
                        activeRow || firstBasket.active ? undefined : (
                          <TipoffSuggestionStrip
                            state={tipoffSuggestion.state}
                            onAccept={tipoffSuggestion.accept}
                            onReject={tipoffSuggestion.reject}
                            onCancel={tipoffSuggestion.cancel}
                            onUseBasket={firstBasket.available ? () => firstBasket.open("strip") : undefined}
                          />
                        )
                      }
                      aside={
                        showQuarters ? (
                          <div className="min-h-0 overflow-y-auto pr-1">
                            <QuarterSyncPanel
                              q1Label={basketFirst ? "First basket" : "Tip-off"}
                              q1Time={storedMatch.syncPoint!.syncVideoTime}
                              rows={periodRows}
                              active={adjustingTipoff ? activePeriod : 0}
                              breaksCut={breaksCut}
                              detection={cutDetection}
                              onToggle={(on) => void toggleBreaksCut(on)}
                              onSelect={(p) => openPeriod(p)}
                              onSkip={(p) => {
                                trackEvent("period_sync_skipped", { surface: "game_page", period: p });
                                const after = sync ? nextUnset(p, sync) : null;
                                if (after !== null) openPeriod(after);
                                else closePicker();
                              }}
                            />
                          </div>
                        ) : undefined
                      }
                      onConfirm={async (secs) => {
                        if (activeRow) {
                          const next = await savePeriod(activeRow.period, secs);
                          if (next) {
                            const after = nextUnset(activeRow.period, next);
                            if (after !== null) openPeriod(after, next);
                            else closePicker();
                          }
                          return;
                        }
                        if (firstBasket.active) {
                          // The basket places the tip-off, and a jump into the game before it is where the footage starts.
                          const eventId = firstBasket.basket?.event.eventId;
                          const r = await firstBasket.set(secs);
                          if (!r || eventId == null) return;
                          // The basket is kept beside the tip-off it gives: the page shows and adjusts the basket.
                          const clock = await tipoffClock("Basket");
                          if (!clock) return;
                          const next = withBasket(storedMatch.syncPoint, r.tip, { eventId, videoTime: secs }, clock);
                          if (r.footageStart !== null) next.footageStart = r.footageStart;
                          else delete next.footageStart;
                          if (await saveSync(next)) {
                            toast("Game synced", { description: `On the basket at ${formatMSSd(secs)}. Clips follow the new sync.` });
                            tipoffSuggestion.recordResolved(r.tip);
                            void tipoffSuggestion.saveConfirmed(r.tip);
                            firstBasket.close();
                            setRelinked(null);
                            closePicker();
                          }
                          return;
                        }
                        if (await saveSyncPoint(secs)) {
                          toast("Game synced", { description: `On the tip-off at ${formatMSSd(secs)}. Clips follow the new sync.` });
                          tipoffSuggestion.recordResolved(secs);
                          void tipoffSuggestion.saveConfirmed(secs);
                          setRelinked(null);
                          closePicker();
                        }
                      }}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Synced, picker closed: the quarters only when the video skips the breaks or looks like it does. */}
            {canPick && !showPicker && showQuarters && (
              <div className="mt-3 pl-12">
                <QuarterSyncPanel
                  q1Label={basketFirst ? "First basket" : "Tip-off"}
                  q1Time={storedMatch.syncPoint!.syncVideoTime}
                  rows={periodRows}
                  active={0}
                  breaksCut={breaksCut}
                  detection={cutDetection}
                  onToggle={(on) => void toggleBreaksCut(on)}
                  onSelect={(p) => openPeriod(p)}
                  onSkip={() => {}}
                />
              </div>
            )}

            {/* The video can't be watched here: the times, typed. */}
            {!canPick && typing && (
              <div className="mt-3 pl-12" data-typed-sync>
                <GroupedList>
                  <FormRow label="Video time" htmlFor="sync-point" description="m:ss at tip-off">
                    <Input
                      id="sync-point"
                      placeholder="0:35"
                      aria-invalid={syncInput !== "" && manualSecs === null}
                      className={cn(inlineField, "w-24 text-right nums")}
                      value={syncInput}
                      onChange={(e) => setSyncInput(e.target.value)}
                      onBlur={() => {
                        // Saves whenever the time is valid, including the first time.
                        if (manualSecs !== null && manualSecs !== storedMatch.syncPoint?.syncVideoTime) void saveSyncPoint(manualSecs);
                      }}
                    />
                  </FormRow>
                  {/* A video that skips the breaks: each quarter's own time, typed. */}
                  {tipoffSet &&
                    breaksCut &&
                    periodRows.map((row) => {
                      const key = String(row.period);
                      const typed = periodInputs[key] ?? (row.set && row.videoTime !== null ? formatMMSS(row.videoTime) : "");
                      const secs = parseMMSS(typed);
                      return (
                        <FormRow
                          key={key}
                          label={`${row.name} video time`}
                          htmlFor={`sync-${key}`}
                          description={row.anchor ? `m:ss at ${row.anchor.label}` : undefined}
                        >
                          <Input
                            id={`sync-${key}`}
                            placeholder={row.suggested !== null ? formatSpan(row.suggested) : `Follows ${row.follows === 1 ? "Q1" : `Q${row.follows}`}`}
                            aria-invalid={typed !== "" && secs === null}
                            className={cn(inlineField, "w-24 text-right nums")}
                            value={typed}
                            onChange={(e) => setPeriodInputs((prev) => ({ ...prev, [key]: e.target.value }))}
                            onBlur={() => {
                              if (secs !== null && (!row.set || secs !== row.videoTime)) void savePeriod(row.period, secs);
                            }}
                          />
                        </FormRow>
                      );
                    })}
                </GroupedList>
                {syncInput !== "" && manualSecs === null && (
                  <p className="px-1 pt-2 text-subheadline text-destructive">Use minutes and seconds, like 0:35.</p>
                )}
                {/* The switch for a video that skips the breaks, so typed quarters can be turned on here too. */}
                {tipoffSet && periodRows.length > 0 && (
                  <div className="pt-4">
                    <QuarterSyncPanel
                      q1Label={basketFirst ? "First basket" : "Tip-off"}
                      q1Time={storedMatch.syncPoint!.syncVideoTime}
                      rows={[]}
                      active={0}
                      breaksCut={breaksCut}
                      detection={cutDetection}
                      onToggle={(on) => void toggleBreaksCut(on)}
                      onSelect={() => {}}
                      onSkip={() => {}}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Fixes from the editor's Fix sync: each moves the plays after it, up to the next quarter with its own sync. */}
            {sync?.cuts && sync.cuts.length > 0 && (
              <div className="mt-3 pl-12" data-sync-cuts>
                <GroupedList>
                  {sync.cuts.map((cut) => (
                    <GroupRow
                      key={cut.syncRealWorldTime}
                      label={cutLabel(cut)}
                      description={cutDescription(cut)}
                      trailing={
                        <Button variant="ghost" size="sm" onClick={() => void removeCut(cut.syncRealWorldTime)}>
                          Remove
                        </Button>
                      }
                    />
                  ))}
                </GroupedList>
              </div>
            )}
          </SetupStep>

          <Dialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Remove the quarter syncs?</DialogTitle>
                <DialogDescription>
                  Every quarter follows the tip-off again. Clips from later quarters move back to where
                  a video that holds the whole game would have them. From-this-play-on fixes stay.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setConfirmClearOpen(false)}>
                  Cancel
                </Button>
                <Button variant="destructive" onClick={() => void clearQuarters()}>
                  Remove
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <GameProperties
            title={title}
            onTitleChange={setTitle}
            onTitleCommit={() => title.trim() && title !== storedMatch.title && void saveField({ title })}
            date={date}
            onDate={(iso) => {
              setDate(iso);
              void saveField({ date: iso });
            }}
            home={{
              name: storedMatch.homeTeam.name,
              crest: crests[0],
              color: homeColor,
              onColor: (hex) => {
                setHomeColor(hex);
                void saveField({ homeTeam: { name: storedMatch.homeTeam.name, color: hex } });
              },
            }}
            away={{
              name: storedMatch.awayTeam.name,
              crest: crests[1],
              color: awayColor,
              onColor: (hex) => {
                setAwayColor(hex);
                void saveField({ awayTeam: { name: storedMatch.awayTeam.name, color: hex } });
              },
            }}
          />

          <Rosters
            match={storedMatch}
            crests={crests}
            home={homeRoster}
            away={awayRoster}
            onHomeChange={setHomeRoster}
            onAwayChange={setAwayRoster}
            onHomeCommit={(r) => void saveField({ homeRoster: r })}
            onAwayCommit={(r) => void saveField({ awayRoster: r })}
          />

          <div className="border-t border-separator pt-4 pb-2">
            <DeleteMatchDialog
              matchId={matchId}
              matchTitle={title}
              isDemo={storedMatch.isDemo}
              trigger={
                <button
                  type="button"
                  className="-mx-2 rounded-md px-2 py-1.5 text-sm text-destructive outline-none transition-colors duration-100 hover:bg-destructive/10 active:bg-destructive/15 focus-visible:ring-2 focus-visible:ring-selection"
                >
                  Delete game…
                </button>
              }
              onDeleted={() => navigate("/matches")}
            />
          </div>
        </div>
      </PageContent>
    </Page>
  );
}
