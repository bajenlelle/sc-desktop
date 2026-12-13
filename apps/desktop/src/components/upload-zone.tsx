import { useCallback, useState, useEffect, useMemo, useRef } from "react";
import { trackEvent } from "@/lib/analytics";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronRight, Film, Loader2, TriangleAlert, X } from "lucide-react";
import { feedCheckSummary, type FeedCheck } from "@scoutable/shared/lib/feed-check";
import { GeneratingSession, type SavePhase } from "@/components/generating-session";
import { SyncPointPicker, type SeekRequest } from "@/components/sync-point-picker";
import { followsSummary, QuarterSyncPanel, quarterCopy } from "@/components/quarter-sync";
import { describePeriodSyncs, videoLooksCut } from "@scoutable/shared/lib/period-sync";
import { newestRequest } from "@scoutable/shared/lib/latest";
import { isSuggestionPending, offeredSeconds, TipoffSuggestionStrip } from "@/components/tipoff-suggestion-strip";
import { FirstBasketPanel, FirstBasketSwitch, useFirstBasket } from "@/components/first-basket";
import { firstScoreAfterS } from "@scoutable/shared/lib/sync-anchor";
import { localCuts, scanVideoCuts } from "@/lib/video-cut-scan";
import { keepGameReadings } from "@/lib/library-summary-keep";
import { ImportGuideBubble } from "@/components/import/import-guide";
import { usePublishImportGuide } from "@/lib/import-guide-store";
import { AutoHeight } from "@/components/ui/auto-height";
import { SearchField } from "@/components/ui/search-field";
import { probeVideoDuration } from "@/lib/video-probe";
import { fadeVariants, springs } from "@/lib/motion";
import { useTipoffSuggestion } from "@/lib/use-tipoff-suggestion";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { importGame, findMatchBySourceGame, findImportedSourceGames } from "@/lib/matches-db";
import { importedMatch } from "@scoutable/shared/lib/genius-import";
import { afterSyncChange } from "@/lib/sync-change";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/lib/auth-context";
import type { OrgMembership } from "@/types/org";
import { UpgradeDialog } from "@/components/upgrade-dialog";
import { PurchaseSheet } from "@/components/purchase-sheet";
import { PlayerBadge } from "@/components/import/player-badge";
import { usePlayerAccess } from "@/lib/player-access";
import { activePass, importBadge, parseGameAccess, playerMeterLabel, type GameAccess, type GameBadge } from "@scoutable/shared/lib/player-access";
import { ImportSuccessDialog, type ImportSummary } from "@/components/import-success-dialog";
import { NT_LEAGUE_IDS } from "@scoutable/shared/lib/plan-tier";
import { fetchGameData, getLeagueSchedule, getSeasonStages, NATIONAL_TEAM_LEAGUES } from "@/lib/basketball-api";
import { matchProvider, PROFIXIO_SOURCE_PREFIX, seasonProvider } from "@scoutable/shared/lib/provider";
import { PROFIXIO_IMPORT, useLeagues } from "@/lib/use-leagues";
import { Sentry } from "@/lib/sentry";
import type { ScheduleGame, League, Season, Stage } from "@/lib/basketball-api";
import { LeaguePicker } from "@/components/league-picker";
import { SingleSelectDropdown } from "@/components/ui/multi-select-dropdown";
import type { PeriodSync, SyncPoint, PlayByPlayEvent } from "@/types/match";
import { open } from "@tauri-apps/plugin-dialog";
import { useMyTeam } from "@/lib/my-team";
import { TeamDialog } from "@/components/team-dialog";
import { ImportViewToggle, type ImportView } from "@/components/import/import-view-toggle";
import { ImportedTag, TeamGamesPanel, type PickedFrom } from "@/components/import/team-games-panel";
import type { ImportPick } from "@/components/team/team-games-section";
import { choiceFor, spacesSharingAnswer, teamRoleIn, teamSpaces } from "@scoutable/shared/lib/league-teams";
import { getTeamSources } from "@scoutable/shared/lib/league-teams-db";
import { fromTeamSide, stageForMatchType, teamGames, teamSeasons, type TeamGame, type TeamSeason } from "@scoutable/shared/lib/team-games";
import { sortOrgsClubFirst } from "@scoutable/shared/lib/orgs";
import { formatDate } from "@/lib/format-date";

// The import view a space last chose, on this computer. Only "all" is stored:
// a space with a team opens on its own games unless the user switched away.
const importViewKey = (orgId: string) => `scoutable_import_view:${orgId}`;
function readImportView(orgId: string | null): ImportView | null {
  if (!orgId) return null;
  try {
    return localStorage.getItem(importViewKey(orgId)) === "all" ? "all" : null;
  } catch {
    return null;
  }
}
function writeImportView(orgId: string | null, view: ImportView) {
  if (!orgId) return;
  try {
    if (view === "all") localStorage.setItem(importViewKey(orgId), "all");
    else localStorage.removeItem(importViewKey(orgId));
  } catch {
    // Storage unavailable: the choice just isn't remembered.
  }
}

const VIDEO_EXTS = ["mp4", "mov", "avi", "mkv", "webm", "m4v"];

interface RosterEntry {
  jerseyNumber: string;
  playerName: string;
}

function StepLabel({
  step,
  title,
  subtitle,
  done = false,
}: {
  step: number;
  title: string;
  subtitle?: string;
  /** The step is complete: its number becomes a check. */
  done?: boolean;
}) {
  return (
    <div className="flex items-center gap-2.5 px-1">
      <span className="relative flex size-6 shrink-0 items-center justify-center">
        <AnimatePresence initial={false} mode="popLayout">
          {done ? (
            <motion.span
              key="done"
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={springs.settle}
              className="flex size-6 items-center justify-center rounded-full bg-emerald-500 text-white"
            >
              <Check className="size-3.5" strokeWidth={3} />
            </motion.span>
          ) : (
            <motion.span
              key="todo"
              variants={fadeVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="flex size-6 items-center justify-center rounded-full bg-fill-2 text-xs font-semibold text-muted-foreground nums"
            >
              {step}
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="text-title-3 text-foreground">{title}</span>
        {subtitle && <span className="truncate text-callout text-muted-foreground">{subtitle}</span>}
      </div>
    </div>
  );
}

/** h:mm:ss for a recording's length. */
function formatDuration(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}


function basename(path: string): string {
  return path.replace(/.*[\\/]/, "");
}


function GameRow({
  game,
  selected,
  loading,
  imported = false,
  badge,
  onClick,
}: {
  game: ScheduleGame;
  selected: boolean;
  loading: boolean;
  imported?: boolean;
  /** Player passes: replaces the Imported tag when given. */
  badge?: GameBadge | null;
  onClick: () => void;
}) {
  const date = formatDate(game.rawStartDateTime);

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className={cn(
        "flex w-full items-center gap-3 rounded-md px-3 py-2 text-left outline-none transition-[background-color,transform] duration-100 active:scale-[0.995] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection",
        selected ? "bg-row-selected" : "hover:bg-fill-1 active:bg-fill-2"
      )}
    >
      <div className="min-w-[84px] shrink-0 text-callout text-muted-foreground nums">{date}</div>
      <div className="flex flex-1 items-center gap-2 min-w-0">
        {game.homeTeamInfo.icon && (
          <img src={game.homeTeamInfo.icon} alt="" className="h-5 w-5 shrink-0 object-contain" />
        )}
        <span className="truncate text-sm font-medium text-foreground">
          {game.homeTeamInfo.names.short}
        </span>
        <span className="shrink-0 text-xs font-semibold text-foreground/80 nums">
          {game.homeTeamInfo.score}–{game.awayTeamInfo.score}
        </span>
        <span className="truncate text-sm font-medium text-foreground">
          {game.awayTeamInfo.names.short}
        </span>
        {game.awayTeamInfo.icon && (
          <img src={game.awayTeamInfo.icon} alt="" className="h-5 w-5 shrink-0 object-contain" />
        )}
      </div>
      <div className="shrink-0 text-xs text-muted-foreground hidden sm:block truncate max-w-[100px]">
        {game.venueInfo?.name}
      </div>
      {badge !== undefined ? badge && <PlayerBadge badge={badge} /> : imported && <ImportedTag />}
      {loading && selected ? (
        <Loader2 className="h-4 w-4 animate-spin shrink-0 text-primary" />
      ) : (
        <ChevronRight className="size-4 shrink-0 text-muted-foreground/50" />
      )}
    </button>
  );
}

export function UploadZone({
  ntMemberships = [],
  hasClubAccess = false,
  initialPick = null,
}: {
  ntMemberships?: OrgMembership[];
  hasClubAccess?: boolean;
  /** A team page's Import: open the full list on this game's league, season and stage, and choose the game once its schedule is in. */
  initialPick?: ImportPick | null;
}) {
  const { activeOrgId, activeOrg, activeOrgPlan, myOrgs, profile } = useAuth();
  const { choices, loaded: teamsLoaded } = useMyTeam();
  const { access: playerAccess, playerMode } = usePlayerAccess();

  const hasNtAccess = ntMemberships.length > 0;
  // Club leagues come from the edge function (see use-leagues); national teams
  // stay bundled — no competitionId, no data source decided.
  const clubLeagues = useLeagues({ withProfixio: PROFIXIO_IMPORT });
  // Memoised so the selection effect below fires when the catalogue actually
  // changes, not on every render.
  const leagueList = useMemo(
    () => [
      ...(hasClubAccess ? clubLeagues : []),
      ...(hasNtAccess ? NATIONAL_TEAM_LEAGUES : []),
    ],
    [clubLeagues, hasClubAccess, hasNtAccess],
  );

  // League + season + stage picker state
  const [selectedLeague, setSelectedLeague] = useState<League | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<Season | null>(null);
  const [selectedStage, setSelectedStage] = useState<Stage | null>(null);

  // A Profixio season's stages are its categories, fetched once it is chosen
  // (a Genius season carries its own). Kept per season for the session.
  const [fetchedStages, setFetchedStages] = useState<Record<string, Stage[] | "error">>({});
  const stagesKey = (league: League | null, season: Season | null) => (league && season ? `${league.id}/${season.id}` : "");
  const isProfixio = !!selectedSeason && seasonProvider(selectedSeason) === "profixio";
  /** The stages a season offers: its own, or the categories fetched for it (empty until they are in). */
  const stagesFor = (league: League | null, season: Season | null): Stage[] => {
    if (!season) return [];
    if (seasonProvider(season) !== "profixio") return season.stages;
    const got = fetchedStages[stagesKey(league, season)];
    return Array.isArray(got) ? got : [];
  };
  const seasonStages = stagesFor(selectedLeague, selectedSeason);
  const stagesState = isProfixio ? fetchedStages[stagesKey(selectedLeague, selectedSeason)] : undefined;
  useEffect(() => {
    if (!selectedLeague || !selectedSeason || seasonProvider(selectedSeason) !== "profixio") return;
    const key = stagesKey(selectedLeague, selectedSeason);
    if (fetchedStages[key]) return;
    let cancelled = false;
    getSeasonStages(selectedLeague, selectedSeason)
      .then((stages) => {
        if (!cancelled) setFetchedStages((prev) => ({ ...prev, [key]: stages }));
      })
      .catch((err) => {
        console.error("[categories]", err);
        Sentry.captureException(err);
        if (!cancelled) setFetchedStages((prev) => ({ ...prev, [key]: "error" }));
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLeague, selectedSeason]);
  // Once a Profixio season's categories are in, the first is chosen (or the one already chosen kept).
  useEffect(() => {
    if (!isProfixio) return;
    if (selectedStage && seasonStages.some((s) => s.id === selectedStage.id)) return;
    setSelectedStage(seasonStages[0] ?? null);
  }, [isProfixio, seasonStages]);

  // Select the first league once the list arrives (access props load async),
  // and re-resolve the current selection by id when the served catalogue
  // replaces the bundled one — otherwise selectedSeason keeps pointing at the
  // old object, and at whatever competitionId it carried.
  useEffect(() => {
    if (leagueList.length === 0) return;
    const league =
      (selectedLeague && leagueList.find((l) => l.id === selectedLeague.id)) ?? leagueList[0];
    const season =
      (selectedSeason && league.seasons.find((s) => s.id === selectedSeason.id)) ??
      league.seasons[0];
    const stages = stagesFor(league, season ?? null);
    const stage = (selectedStage && stages.find((s) => s.id === selectedStage.id)) ?? stages[0];
    setSelectedLeague(league);
    setSelectedSeason(season ?? null);
    setSelectedStage(stage ?? null);
  }, [leagueList]);
  // ── Your games: the space's team, its seasons, and its games ──
  const activeChoice = choiceFor(choices, activeOrgId);
  // National-team spaces import from their own leagues; they have no team.
  const team = hasClubAccess ? activeChoice?.team ?? null : null;
  const teamId = team?.id ?? null;
  const [view, setView] = useState<ImportView>("all");
  const viewDecidedFor = useRef<string | null>(null);
  // Decide once per space and team: their own games, unless this space chose
  // "All games" before. Setting a team from the prompt switches to it.
  useEffect(() => {
    if (!teamsLoaded) return;
    const key = `${activeOrgId}:${teamId}`;
    if (viewDecidedFor.current === key) return;
    viewDecidedFor.current = key;
    setView(teamId && !initialPick && readImportView(activeOrgId) !== "all" ? "team" : "all");
  }, [teamsLoaded, activeOrgId, teamId, initialPick]);

  const [teamSeasonList, setTeamSeasonList] = useState<TeamSeason[] | null>(null);
  const [teamSeason, setTeamSeason] = useState<TeamSeason | null>(null);
  useEffect(() => {
    setTeamSeasonList(null);
    if (!teamId || clubLeagues.length === 0) return;
    let cancelled = false;
    getTeamSources(createClient(), teamId)
      .then((sources) => {
        if (cancelled) return;
        const list = teamSeasons(sources, clubLeagues);
        setTeamSeasonList(list);
        const key = (s: TeamSeason) => `${s.league.id}/${s.season.id}`;
        setTeamSeason((prev) => list.find((s) => prev && key(s) === key(prev)) ?? list[0] ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("[import] team seasons", err);
        Sentry.captureException(err);
        setView("all"); // the full picker still works
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, clubLeagues]);

  const [teamSchedule, setTeamSchedule] = useState<ScheduleGame[]>([]);
  const [teamStatus, setTeamStatus] = useState<"loading" | "idle" | "error">("loading");
  useEffect(() => {
    if (view !== "team" || !teamSeason) return;
    let cancelled = false;
    setTeamStatus("loading");
    getLeagueSchedule(teamSeason.league, teamSeason.season, null)
      .then((games) => {
        if (cancelled) return;
        setTeamSchedule(games);
        setTeamStatus("idle");
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("[schedule]", err);
        Sentry.captureException(err);
        setTeamStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [view, teamSeason]);
  const myGames = useMemo(
    () => (teamSeason ? teamGames(teamSchedule, teamSeason.teamIds) : []),
    [teamSchedule, teamSeason],
  );
  // The team's ids across every season, to tell whether any picked game is theirs.
  const allTeamIds = useMemo(
    () => new Set((teamSeasonList ?? []).flatMap((s) => [...s.teamIds])),
    [teamSeasonList],
  );

  // Player passes: the live pass team's ids in the pass's season, so each
  // listed game can say whether the pass covers it (same rule as the import
  // trigger). The pass team can differ from "Your team" after a move.
  const livePass = playerMode && playerAccess ? activePass(playerAccess) : null;
  const [passTeamIds, setPassTeamIds] = useState<{ key: string; ids: Set<string> } | null>(null);
  const passKey = livePass ? `${livePass.teamId}/${livePass.seasonId}` : null;
  useEffect(() => {
    if (!livePass || !passKey) return;
    let cancelled = false;
    getTeamSources(createClient(), livePass.teamId)
      .then((sources) => {
        if (cancelled) return;
        const ids = new Set(sources.filter((s) => s.source === "genius" && s.seasonId === livePass.seasonId).map((s) => s.sourceTeamId));
        setPassTeamIds({ key: passKey, ids });
      })
      .catch((err) => console.error("[import] pass team sources", err));
    return () => {
      cancelled = true;
    };
    // passKey captures the pass's team and season
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passKey]);
  const coveredIds = passKey && passTeamIds?.key === passKey ? passTeamIds.ids : null;
  const badgeFor = (game: ScheduleGame): GameBadge | null =>
    playerMode && playerAccess
      ? importBadge(
          { imported: importedIds.has(game.uuid), covered: !!coveredIds && fromTeamSide(game, coveredIds) !== null },
          playerAccess,
        )
      : null;

  // Purchase sheet (player passes): opened by the precheck or the server's
  // import_limit_reached; a purchase that arrives resumes the import.
  const [purchaseSheetOpen, setPurchaseSheetOpen] = useState(false);
  const [sheetGame, setSheetGame] = useState<GameAccess | null>(null);
  const submitRef = useRef<() => Promise<void>>(async () => {});

  // How the picked game was found, for game_synced.
  const pickedFromRef = useRef<PickedFrom | "all_list">("all_list");
  const [teamPromptOpen, setTeamPromptOpen] = useState(false);

  // The full list opens on the team's league too, until the user picks another.
  const leagueTouched = useRef(false);
  const teamLeagueId = team?.leagueId ?? null;
  useEffect(() => {
    if (!teamLeagueId || leagueTouched.current) return;
    const league = leagueList.find((l) => l.id === teamLeagueId);
    if (!league || league.id === selectedLeague?.id) return;
    setSelectedLeague(league);
    setSelectedSeason(league.seasons[0] ?? null);
    setSelectedStage(league.seasons[0]?.stages[0] ?? null);
  }, [teamLeagueId, leagueList]);

  const [scheduleGames, setScheduleGames] = useState<ScheduleGame[]>([]);
  const [scheduleStatus, setScheduleStatus] = useState<"loading" | "idle" | "error">("loading");
  /** Which league/season/stage `scheduleGames` was read for, so a pick never matches against another stage's games. */
  const [scheduleFor, setScheduleFor] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedGame, setSelectedGame] = useState<ScheduleGame | null>(null);
  const [fetchStatus, setFetchStatus] = useState<"idle" | "loading" | "error">("idle");
  const [fetchError, setFetchError] = useState<string | null>(null);
  // The same fixture already imported into this space — re-importing updates
  // that row in place instead of creating an identically-named duplicate.
  const [existingMatch, setExistingMatch] = useState<{ id: string; title: string; syncPoint?: SyncPoint; videoUrl?: string } | null>(null);

  // Match data state
  const [matchTitle, setMatchTitle] = useState("");
  const [matchDate, setMatchDate] = useState("");
  const [homeTeam, setHomeTeam] = useState("");
  const [awayTeam, setAwayTeam] = useState("");
  const [homeColor, setHomeColor] = useState("");
  const [awayColor, setAwayColor] = useState("");

  const [homeRoster, setHomeRoster] = useState<RosterEntry[]>([
    { jerseyNumber: "", playerName: "" },
  ]);
  const [awayRoster, setAwayRoster] = useState<RosterEntry[]>([
    { jerseyNumber: "", playerName: "" },
  ]);

  const [playByPlayEvents, setPlayByPlayEvents] = useState<PlayByPlayEvent[]>([]);
  const [tipoffRealWorldTime, setTipoffRealWorldTime] = useState<string | null>(null);
  const [periodMarks, setPeriodMarks] = useState<SyncPoint["marks"]>(undefined);
  // The league's check of the picked game's feed (lib/feed-check.ts): said here, kept with the game.
  const [feedCheck, setFeedCheck] = useState<FeedCheck | undefined>(undefined);

  // Video state
  const [videoPath, setVideoPath] = useState<string | null>(null);
  // The picked file's length, for its card ("1:45:10"); null while unknown.
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  useEffect(() => {
    setVideoDuration(null);
    if (!videoPath) return;
    let cancelled = false;
    void probeVideoDuration(videoPath).then((d) => {
      if (!cancelled) setVideoDuration(d);
    });
    return () => {
      cancelled = true;
    };
  }, [videoPath]);
  const [syncSeconds, setSyncSeconds] = useState<number | null>(null);
  // Quarter-by-quarter sync, for a video that skips the breaks between
  // quarters. breaksCutChoice null = follow the detection.
  const [breaksCutChoice, setBreaksCutChoice] = useState<boolean | null>(null);
  const [periodSyncs, setPeriodSyncs] = useState<Record<string, PeriodSync>>({});
  const [activePeriod, setActivePeriod] = useState(1);
  const [quarterSeek, setQuarterSeek] = useState<SeekRequest | null>(null);
  /** The coach has moved between quarters: the picker's seeks are theirs from then on. */
  const navigatedRef = useRef(false);
  const cutReportedRef = useRef(false);
  // A Profixio game syncs on its first basket: its protocol has no tip-off (lib/profixio-import.ts).
  const basketFirst = !!selectedGame?.uuid.startsWith(PROFIXIO_SOURCE_PREFIX);
  // Shared hint lookup, then automatic detection, for the linked recording. Not for a
  // basket-first game: a tip-off found in its video would be paired with its first basket.
  const tipoffSuggestion = useTipoffSuggestion(basketFirst ? null : videoPath, selectedGame?.uuid, {
    surface: "import",
    // A scoreboard graphic with no clock is lined up with the feed's first points.
    firstScoreAfterS: tipoffRealWorldTime ? firstScoreAfterS(playByPlayEvents, tipoffRealWorldTime) : null,
  });
  // Where the game's footage starts in a recording that jumps into it (lib/sync-anchor.ts); found when the first basket is set.
  const [footageStart, setFootageStart] = useState<number | null>(null);
  /** The basket the tip-off was worked out from, when it was set on one; saved with the sync. */
  const [syncBasket, setSyncBasket] = useState<{ eventId: number; videoTime: number } | null>(null);
  const firstBasket = useFirstBasket({
    events: playByPlayEvents,
    tipoffRealWorldTime,
    videoPath,
    surface: "import",
    tipoffEstimate: syncSeconds ?? offeredSeconds(tipoffSuggestion.state),
    seek: useCallback((seconds: number) => setQuarterSeek({ seconds, nonce: Date.now(), play: false }), []),
    basketFirst,
  });
  const [submitStatus, setSubmitStatus] = useState<"idle" | "saving" | "error">("idle");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [importLimitDialogOpen, setImportLimitDialogOpen] = useState(false);
  const [importLimitInfo, setImportLimitInfo] = useState<{ count: number; limit: number } | null>(null);
  // The save, as it really happens: "saving" while saveMatch runs, "done"
  // for a beat once it has, then the confirmation dialog takes over.
  const [savePhase, setSavePhase] = useState<SavePhase | null>(null);
  const saveStartedRef = useRef(0);
  const handoverTimers = useRef<number[]>([]);
  useEffect(() => () => handoverTimers.current.forEach((t) => window.clearTimeout(t)), []);
  const [importedSummary, setImportedSummary] = useState<ImportSummary | null>(null);
  const [successOpen, setSuccessOpen] = useState(false);

  useEffect(() => {
    if (!selectedLeague || !selectedSeason) return;
    if (!selectedStage) {
      // A Profixio season whose categories aren't in yet: no games from the last league meanwhile.
      setScheduleGames([]);
      setScheduleFor(null);
      return;
    }
    // Guarded like the duplicate-detection effect below: without it a fast
    // league switch can land the previous league's schedule.
    let cancelled = false;
    setScheduleStatus("loading");
    setScheduleGames([]);
    const loadedFor = `${selectedLeague.id}/${selectedSeason.id}/${selectedStage.id}`;
    getLeagueSchedule(selectedLeague, selectedSeason, selectedStage)
      .then((games) => {
        if (cancelled) return;
        setScheduleGames(games);
        setScheduleFor(loadedFor);
        setScheduleStatus("idle");
      })
      .catch((err) => {
        if (cancelled) return;
        // The user sees "Failed to load schedule"; without this we'd never
        // know it happened, which is how a whole league sat empty unnoticed.
        console.error("[schedule]", err);
        Sentry.captureException(err);
        setScheduleStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLeague, selectedSeason, selectedStage]);

  // A team page's Import: open the full list on the game's league, season and
  // stage, then choose the game once that schedule is in. Once only: after
  // that the picker is the coach's.
  const pickDone = useRef(false);
  useEffect(() => {
    if (!initialPick || pickDone.current) return;
    const league = leagueList.find((l) => l.id === initialPick.leagueId);
    const season = league?.seasons.find((s) => s.id === initialPick.seasonId);
    if (!league || !season) return;
    leagueTouched.current = true;
    setSelectedLeague(league);
    setSelectedSeason(season);
    setSelectedStage(stageForMatchType(season, initialPick.matchType) ?? season.stages[0] ?? null);
  }, [initialPick, leagueList]);
  useEffect(() => {
    if (!initialPick || pickDone.current || scheduleStatus === "loading") return;
    if (selectedLeague?.id !== initialPick.leagueId || selectedSeason?.id !== initialPick.seasonId || !selectedStage) return;
    // Only the schedule read for this very selection: one loaded before the pick applied is another stage's.
    if (scheduleFor !== `${selectedLeague.id}/${selectedSeason.id}/${selectedStage.id}` && scheduleStatus !== "error") return;
    pickDone.current = true;
    const game = scheduleGames.find((g) => g.uuid === String(initialPick.matchId));
    if (game) void handleSelectGame(game);
    // handleSelectGame reads the selection just set; it isn't a dependency of when to pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPick, scheduleStatus, scheduleGames, scheduleFor, selectedLeague, selectedSeason, selectedStage]);

  // Duplicate detection: same fixture (stable league uuid) in this space.
  useEffect(() => {
    const uuid = selectedGame?.uuid;
    if (!uuid) {
      setExistingMatch(null);
      return;
    }
    let cancelled = false;
    findMatchBySourceGame(uuid, activeOrgId ?? undefined)
      .then((m) => {
        if (!cancelled) setExistingMatch(m ? { id: m.id, title: m.title, syncPoint: m.syncPoint, videoUrl: m.videoUrl } : null);
      })
      .catch(() => {
        if (!cancelled) setExistingMatch(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedGame?.uuid, activeOrgId]);

  // "Imported" tags for whichever list is showing.
  const visibleIdsKey = (view === "team" ? myGames.map((g) => g.game.uuid) : scheduleGames.map((g) => g.uuid)).join(",");
  const [importedIds, setImportedIds] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const ids = visibleIdsKey ? visibleIdsKey.split(",") : [];
    let cancelled = false;
    findImportedSourceGames(ids, activeOrgId ?? undefined).then((set) => {
      if (!cancelled) setImportedIds(set);
    });
    return () => {
      cancelled = true;
    };
  }, [visibleIdsKey, activeOrgId]);

  const filteredGames = scheduleGames.filter((g) => {
    const q = searchQuery.toLowerCase();
    if (!q) return true;
    return (
      g.homeTeamInfo.names.short.toLowerCase().includes(q) ||
      g.homeTeamInfo.names.long.toLowerCase().includes(q) ||
      g.awayTeamInfo.names.short.toLowerCase().includes(q) ||
      g.awayTeamInfo.names.long.toLowerCase().includes(q) ||
      new Date(g.rawStartDateTime).toLocaleDateString("sv-SE").includes(q)
    );
  });

  /** The game list's state: a Profixio season's categories load before its games do. */
  const listStatus: "loading" | "idle" | "error" = isProfixio
    ? stagesState === undefined
      ? "loading"
      : stagesState === "error"
        ? "error"
        : seasonStages.length === 0
          ? "idle"
          : scheduleStatus
    : scheduleStatus;

  function handleLeagueChange(league: League) {
    if (selectedLeague && league.id === selectedLeague.id) return;
    leagueTouched.current = true;
    setSelectedLeague(league);
    setSelectedSeason(league.seasons[0] ?? null);
    setSelectedStage(stagesFor(league, league.seasons[0] ?? null)[0] ?? null);
    setSelectedGame(null);
    setSearchQuery("");
  }

  function handleSeasonChange(seasonId: string | null) {
    const season = selectedLeague?.seasons.find((s) => s.id === seasonId);
    if (!season || season.id === selectedSeason?.id) return;
    leagueTouched.current = true;
    setSelectedSeason(season);
    setSelectedStage(stagesFor(selectedLeague, season)[0] ?? null);
    setSelectedGame(null);
    setSearchQuery("");
  }

  function handleStageChange(stageId: string | null) {
    const stage = seasonStages.find((s) => s.id === stageId);
    if (!stage || stage.id === selectedStage?.id) return;
    leagueTouched.current = true;
    setSelectedStage(stage);
    setSelectedGame(null);
    setSearchQuery("");
  }

  function changeView(next: ImportView) {
    if (next === view) return;
    setView(next);
    writeImportView(activeOrgId, next);
    trackEvent("import_view_changed", { view: next });
  }

  /** A game from "Your games": its league, season and stage come from the game. */
  function handlePickTeamGame(tg: TeamGame, from: PickedFrom) {
    if (!teamSeason?.season.competitionId) return; // Genius seasons only
    const { league, season } = teamSeason;
    setSelectedLeague(league);
    setSelectedSeason(season);
    setSelectedStage(stageForMatchType(season, tg.game.matchType));
    pickedFromRef.current = from;
    void handleSelectGame(tg.game, season);
  }

  function clearSelectedGame() {
    setSelectedGame(null);
    setFetchStatus("idle");
    setFetchError(null);
    setPlayByPlayEvents([]);
    setTipoffRealWorldTime(null);
    setHomeRoster([{ jerseyNumber: "", playerName: "" }]);
    setAwayRoster([{ jerseyNumber: "", playerName: "" }]);
  }

  async function handleSelectGame(game: ScheduleGame, seasonOverride?: Season) {
    const season = seasonOverride ?? selectedSeason;
    if (!season) return;
    if (!seasonOverride) pickedFromRef.current = "all_list";
    setSelectedGame(game);
    setFetchStatus("loading");
    setFetchError(null);
    setPeriodMarks(undefined);
    setFeedCheck(undefined);

    // Seed names and date from schedule data immediately so the match is always
    // populated even if the game-data call fails or the user submits quickly.
    const fallbackHome = game.homeTeamInfo.names.long;
    const fallbackAway = game.awayTeamInfo.names.long;
    setHomeTeam(fallbackHome);
    setAwayTeam(fallbackAway);
    setMatchTitle(`${fallbackHome} vs ${fallbackAway}`);
    const fallbackDate = new Date(game.rawStartDateTime);
    if (!isNaN(fallbackDate.getTime())) {
      setMatchDate(fallbackDate.toISOString().slice(0, 10));
    }

    try {
      const data = await fetchGameData(season, game, seasonOverride ? null : selectedStage);

      const home = data.homeName || fallbackHome;
      const away = data.awayName || fallbackAway;
      setHomeTeam(home);
      setAwayTeam(away);
      setMatchTitle(`${home} vs ${away}`);
      if (data.date) setMatchDate(data.date);

      setHomeRoster(data.homeRoster.length ? data.homeRoster : [{ jerseyNumber: "", playerName: "" }]);
      setAwayRoster(data.awayRoster.length ? data.awayRoster : [{ jerseyNumber: "", playerName: "" }]);

      setPlayByPlayEvents(data.events);
      setTipoffRealWorldTime(data.tipoffRealWorldTime);
      setPeriodMarks(data.periodMarks);
      setFeedCheck(data.feedCheck);
      if (data.feedCheck && !data.feedCheck.ok) {
        trackEvent("import_stats_flagged", { kinds: data.feedCheck.issues.map((i) => i.kind).join(",") });
      }

      // Schedule filtering hides PBP-less games, so this is belt-and-braces —
      // but if it ever happens, say so instead of showing an empty timeline.
      if (data.pbpStatus === "empty") {
        setFetchStatus("error");
        setFetchError("No play-by-play is available for this game, so clips can't be created from it.");
        return;
      }

      setFetchStatus("idle");
    } catch (err) {
      setFetchStatus("error");
      setFetchError(err instanceof Error ? err.message : "Failed to fetch game data.");
      // Team names/date are already set from schedule data above — no further action needed.
    }
  }

  /** The tip-off belongs to the recording: another file, or none, starts without it. */
  function changeVideo(next: string | null) {
    if (next === videoPath) return;
    setVideoPath(next);
    setSyncSeconds(null);
    setSyncBasket(null);
  }

  async function handlePickVideo() {
    const result = await open({
      multiple: false,
      filters: [{ name: "Video", extensions: ["mp4", "mov", "avi", "mkv", "webm", "m4v"] }],
    });
    if (typeof result === "string") {
      changeVideo(result);
    }
  }

  async function handleSubmit() {
    if (!selectedLeague) return;
    const isNtLeague = NT_LEAGUE_IDS.includes(selectedLeague.id);

    // UX precheck only — the real gate is the import trigger's
    // import_limit_reached, handled in the saveMatch catch below. Updates of
    // an existing game never touch the quota (upsert, not insert).
    if (playerMode && activeOrgId && !existingMatch && selectedGame) {
      // Player passes: ask about this game (season pass, free game, bought
      // game); a failed check falls through to the server's gate.
      const { data, error } = await createClient().rpc("check_game_access", {
        p_org_id: activeOrgId,
        p_game_key: selectedGame.uuid,
        p_league_id: selectedLeague.id,
      });
      if (!error && data) {
        const ga = parseGameAccess(data);
        if (!ga.allowed) {
          setSheetGame(ga);
          setPurchaseSheetOpen(true);
          return;
        }
      }
    } else if (!isNtLeague && activeOrgId && !existingMatch) {
      const { data } = await createClient().rpc("get_import_quota", { p_org_id: activeOrgId });
      const quota = data as { limit: number | null; used: number; remaining: number | null } | null;
      if (quota?.limit != null && (quota.remaining ?? 0) <= 0) {
        setImportLimitInfo({ count: quota.used, limit: quota.limit });
        setImportLimitDialogOpen(true);
        return;
      }
    }

    if (!selectedGame) {
      setSubmitError("Select a game first to continue.");
      return;
    }

    setSubmitError(null);
    setSubmitStatus("saving");
    setSavePhase("saving");
    saveStartedRef.current = performance.now();
    setImportedSummary(null);

    // Re-imports keep the existing row id — the save upserts, so the game
    // updates in place and playlist clips (keyed on match_id + event_id)
    // keep working. A fresh id would create an identically-named duplicate.
    const matchId = existingMatch?.id ?? crypto.randomUUID();
    const storedMatch = importedMatch({
      id: matchId,
      // Stable across re-imports of the same fixture — dedupes the quota log.
      sourceGameId: selectedGame?.uuid,
      title: matchTitle || `${homeTeam} vs ${awayTeam}`,
      date: matchDate || new Date().toISOString().slice(0, 10),
      homeTeam: { name: homeTeam, color: homeColor },
      awayTeam: { name: awayTeam, color: awayColor },
      homeRoster,
      awayRoster,
      videoUrl: videoPath,
      events: playByPlayEvents,
      leagueId: selectedLeague.id,
      seasonId: selectedSeason?.id,
      stageId: selectedStage?.id,
      orgId: activeOrgId ?? undefined,
      syncSeconds,
      tipoffRealWorldTime,
      periodMarks,
      breaksCut,
      breaksCutChoice,
      periodSyncs,
      footageStart,
      basket: syncBasket,
      existing: existingMatch,
      statsCheck: feedCheck,
    });
    const syncPoint = storedMatch.syncPoint;

    try {
      const { followSync } = await importGame(storedMatch, existingMatch);
      // A re-import can move the sync: the clips follow in the background.
      if (followSync) void afterSyncChange(storedMatch, existingMatch!.syncPoint);
      trackEvent('game_synced', {
        game_id: matchId,
        // Which fixture: team names and league are public, so they can live in analytics.
        title: storedMatch.title,
        league: selectedLeague.name,
        season: selectedSeason?.label ?? null,
        provider: matchProvider(storedMatch),
        source_game_id: storedMatch.sourceGameId ?? null,
        match_date: storedMatch.date,
        has_video: !!videoPath,
        has_sync_point: !!syncPoint,
        cut_detected: !!cutDetection?.cut,
        cut_mode: breaksCut,
        periods_set: breaksCut ? Object.keys(periodSyncs).length : 0,
        periods_skipped: breaksCut ? periodRows.filter((r) => !r.set).length : 0,
        overrun_s: cutDetection ? Math.round(cutDetection.overrunSeconds) : null,
        has_play_by_play: playByPlayEvents.length > 0,
        event_count: playByPlayEvents.length,
        reimport: !!existingMatch,
        tipoff_suggestion: tipoffSuggestion.source,
        picked_from: pickedFromRef.current,
        team_game: !!selectedGame && fromTeamSide(selectedGame, allTeamIds) !== null,
      })
      // The recording's jumps are looked for in the background; nothing waits on it (lib/video-cut-scan.ts).
      if (videoPath) scanVideoCuts(videoPath);
      // What the Games page shows before the game is opened (lib/library-summary-keep.ts); the jumps once the search is in.
      void keepGameReadings(storedMatch, { durationS: videoDuration, cuts: videoPath ? localCuts(videoPath) : null });
      if (syncPoint) {
        // The confirmed offset becomes this recording's shared hint; never blocks the import.
        tipoffSuggestion.recordResolved(syncPoint.syncVideoTime);
        void tipoffSuggestion.saveConfirmed(syncPoint.syncVideoTime);
      }
    } catch (err) {
      setSubmitStatus("error");
      setSavePhase(null);
      // Server-side quota gate (the precheck can race a concurrent import).
      if (err instanceof Error && err.message.includes("import_limit_reached")) {
        setSubmitError(null);
        if (playerMode && activeOrgId && selectedGame) {
          const { data } = await createClient().rpc("check_game_access", {
            p_org_id: activeOrgId,
            p_game_key: selectedGame.uuid,
            p_league_id: selectedLeague.id,
          });
          setSheetGame(data ? parseGameAccess(data) : null);
          setPurchaseSheetOpen(true);
          return;
        }
        setImportLimitInfo(null);
        setImportLimitDialogOpen(true);
        return;
      }
      trackEvent("game_sync_failed", { error: String(err).slice(0, 200) });
      setSubmitError(err instanceof Error ? err.message : "Failed to save match.");
      return;
    }

    setSubmitStatus("idle");
    setImportedSummary({
      matchId,
      title: storedMatch.title,
      clipCount: playByPlayEvents.length,
      hasVideo: !!videoPath,
      hasSyncPoint: !!syncPoint,
      // A coach who turned the switch off has answered: the video holds the whole game.
      needsQuarters: !!cutDetection?.cut && breaksCutChoice !== false && (!breaksCut || Object.keys(periodSyncs).length === 0),
      isUpdate: !!existingMatch,
    });
    // Long enough to read (a fast save would only flash), then a beat on
    // "Ready" before the confirmation takes the overlay's place.
    const shown = performance.now() - saveStartedRef.current;
    handoverTimers.current.push(
      window.setTimeout(() => {
        setSavePhase("done");
        handoverTimers.current.push(
          window.setTimeout(() => {
            setSavePhase(null);
            setSuccessOpen(true);
          }, 450),
        );
      }, Math.max(0, 600 - shown)),
    );
  }

  // A new video or game starts the quarters over.
  useEffect(() => {
    setFootageStart(null);
    setBreaksCutChoice(null);
    setPeriodSyncs({});
    setActivePeriod(1);
    setQuarterSeek(null);
    navigatedRef.current = false;
    cutReportedRef.current = false;
  }, [videoPath, selectedGame?.uuid]);

  // Re-importing onto the same video: the quarters already set start out set.
  useEffect(() => {
    const prev = existingMatch?.syncPoint;
    if (!prev || !videoPath || existingMatch?.videoUrl !== videoPath) return;
    if (prev.periods) setPeriodSyncs(prev.periods);
    if (prev.breaksCut !== undefined) setBreaksCutChoice(prev.breaksCut);
  }, [existingMatch, videoPath]);

  const draftSync = useMemo<SyncPoint | null>(
    () =>
      syncSeconds !== null && tipoffRealWorldTime
        ? {
            syncVideoTime: syncSeconds,
            syncRealWorldTime: tipoffRealWorldTime,
            ...(periodMarks ? { marks: periodMarks } : {}),
            periods: periodSyncs,
          }
        : null,
    [syncSeconds, tipoffRealWorldTime, periodMarks, periodSyncs],
  );
  const cutDetection = useMemo(
    () => (draftSync ? videoLooksCut({ durationSeconds: videoDuration, events: playByPlayEvents, sync: draftSync }) : null),
    [draftSync, videoDuration, playByPlayEvents],
  );
  const breaksCut = breaksCutChoice ?? cutDetection?.cut ?? false;
  const periodRows = useMemo(
    () => (draftSync ? describePeriodSyncs(draftSync, playByPlayEvents) : []),
    [draftSync, playByPlayEvents],
  );
  const activeRow = breaksCut && activePeriod >= 2 ? (periodRows.find((r) => r.period === activePeriod) ?? null) : null;

  /** Puts the picker on a quarter: at its set time, else a beat before where it should be. */
  function goToPeriod(period: number, sync: SyncPoint | null = draftSync) {
    navigatedRef.current = true;
    setActivePeriod(period);
    if (!sync) return;
    let target: number | null;
    if (period <= 1) {
      target = sync.syncVideoTime;
    } else {
      const row = describePeriodSyncs(sync, playByPlayEvents).find((r) => r.period === period);
      target = row?.set ? row.videoTime : row?.suggested != null ? Math.max(0, row.suggested - 2) : (row?.videoTime ?? null);
    }
    if (target !== null) setQuarterSeek({ seconds: target, nonce: Date.now() });
  }

  function nextUnsetPeriod(after: number, sync: SyncPoint): number | null {
    return describePeriodSyncs(sync, playByPlayEvents).find((r) => r.period > after && !r.set)?.period ?? null;
  }

  /** Q1 set: if the video looks cut, the quarters come next. */
  function confirmQ1(secs: number) {
    setSyncSeconds(secs);
    if (!tipoffRealWorldTime) return;
    const sync: SyncPoint = {
      syncVideoTime: secs,
      syncRealWorldTime: tipoffRealWorldTime,
      ...(periodMarks ? { marks: periodMarks } : {}),
      periods: periodSyncs,
    };
    const detected = videoLooksCut({ durationSeconds: videoDuration, events: playByPlayEvents, sync });
    if (detected.cut && !cutReportedRef.current) {
      cutReportedRef.current = true;
      trackEvent("sync_cut_detected", { surface: "import", overrun_s: Math.round(detected.overrunSeconds) });
    }
    if ((breaksCutChoice ?? detected.cut) && Object.keys(periodSyncs).length === 0) {
      const next = nextUnsetPeriod(1, sync);
      if (next !== null) goToPeriod(next, sync);
    }
  }

  function confirmPeriod(period: number, secs: number) {
    const row = periodRows.find((r) => r.period === period);
    if (!row?.anchor || !draftSync) return;
    const next = {
      ...periodSyncs,
      [String(period)]: {
        syncVideoTime: secs,
        syncRealWorldTime: row.anchor.realWorldTime,
        anchor: { kind: row.anchor.kind, label: row.anchor.label },
      },
    };
    setPeriodSyncs(next);
    trackEvent("period_sync_set", {
      surface: "import",
      period,
      anchor_kind: row.anchor.kind,
      predicted_delta_s: row.suggested !== null ? Math.round((secs - row.suggested) * 10) / 10 : null,
    });
    const sync = { ...draftSync, periods: next };
    const after = nextUnsetPeriod(period, sync);
    if (after !== null) goToPeriod(after, sync);
  }

  function skipPeriod(period: number) {
    trackEvent("period_sync_skipped", { surface: "import", period });
    const after = draftSync ? nextUnsetPeriod(period, draftSync) : null;
    if (after !== null) goToPeriod(after);
    else setActivePeriod(1);
  }

  function toggleBreaksCut(on: boolean) {
    setBreaksCutChoice(on);
    trackEvent("sync_cut_mode_toggled", { surface: "import", on, detected: !!cutDetection?.cut });
    const next = on && draftSync ? nextUnsetPeriod(1, draftSync) : null;
    if (next !== null) goToPeriod(next);
    else setActivePeriod(1);
  }

  /** A wall-clock time as the coach's local hh:mm. */
  const localClock = (iso: string) => {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? null : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  submitRef.current = handleSubmit;

  const tipoffLocalHint = tipoffRealWorldTime
    ? (() => {
        const d = new Date(tipoffRealWorldTime);
        return isNaN(d.getTime())
          ? null
          : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      })()
    : null;

  const isSubmitting = submitStatus === "saving";

  // What the first-import guide reads its step from (lib/import-guide-store.ts).
  usePublishImportGuide(
    {
      ready: !!selectedLeague,
      hasGame: !!selectedGame && playByPlayEvents.length > 0,
      hasVideo: !!videoPath,
      hasTipoff: syncSeconds !== null,
      settingQuarters: !!activeRow && !activeRow.set,
      blocked: teamPromptOpen || importLimitDialogOpen || purchaseSheetOpen || savePhase !== null || successOpen,
      imported: importedSummary !== null,
    },
    {
      teamView: view === "team" && !!team,
      offer: !activeRow && isSuggestionPending(tipoffSuggestion.state),
      isUpdate: !!existingMatch,
    },
  );

  if (!selectedLeague) return null;

  return (
    <>
    {teamPromptOpen && activeOrg && (
      <TeamDialog
        mode="change"
        surface="import"
        org={activeOrg}
        otherSpaces={sortOrgsClubFirst(teamSpaces(myOrgs)).filter((o) => o.orgId !== activeOrg.orgId)}
        defaultChecked={spacesSharingAnswer(teamSpaces(myOrgs), choices, activeOrg.orgId).filter((id) => id !== activeOrg.orgId)}
        initialTeamId={null}
        role={teamRoleIn(activeOrg, profile?.declaredRole)}
        onDone={() => setTeamPromptOpen(false)}
        onDismiss={() => setTeamPromptOpen(false)}
      />
    )}
    <UpgradeDialog
      open={importLimitDialogOpen}
      onClose={() => setImportLimitDialogOpen(false)}
      analyticsFeature="import_limit"
      analyticsSource="import_limit_dialog"
      featureName={activeOrgPlan === "rookie" ? "Monthly import limit reached" : "Free import limit reached"}
      description={activeOrgPlan === "rookie"
        ? `You've used all ${importLimitInfo?.limit ?? 6} Rookie imports for this month — they reset on the 1st. Upgrade to Pro and never count imports again.`
        : `That was the last of your ${importLimitInfo?.limit ?? 3} free games. Keep importing with Pro: every game of any team, plus MP4 export. Cancel anytime.`}
    />
    <PurchaseSheet
      open={purchaseSheetOpen}
      onClose={() => setPurchaseSheetOpen(false)}
      title="Import this game"
      surface="import"
      game={sheetGame}
      gameKey={selectedGame?.uuid ?? null}
      analyticsFeature="import_limit"
      onPurchased={() => void submitRef.current()}
    />
    <div className="mx-auto max-w-2xl space-y-8 pt-2">
      {/* Step 1 — Pick a game */}
      <div className="space-y-3" data-tour="pick">
        <ImportGuideBubble at="pick" />
        <StepLabel step={1} title="Pick a game" done={!!selectedGame && playByPlayEvents.length > 0} />
        <Card className="py-4">
          <CardContent className="px-4">
          <AutoHeight innerClassName="space-y-3">
            {/* What's left in total (free and bought); each game's badge says what importing it uses. */}
            {!selectedGame && playerMode && playerAccess && (
              <p className="text-xs text-muted-foreground nums">{playerMeterLabel(playerAccess)}</p>
            )}
            {!selectedGame && team && (
              <ImportViewToggle team={team} view={view} onChange={changeView} />
            )}
            {!selectedGame && !team && hasClubAccess && teamsLoaded && !activeChoice?.unlistedTeam && activeOrg && (
              <p className="text-xs text-muted-foreground">
                See your team&apos;s games first.{" "}
                <button
                  type="button"
                  className="font-medium text-primary underline-offset-2 hover:underline"
                  onClick={() => setTeamPromptOpen(true)}
                >
                  Set your team
                </button>
              </p>
            )}

            {view === "team" && team && !selectedGame ? (
              <TeamGamesPanel
                team={team}
                seasons={teamSeasonList}
                selected={teamSeason}
                onSeasonChange={setTeamSeason}
                status={teamStatus}
                games={myGames}
                importedIds={importedIds}
                onPick={handlePickTeamGame}
                onShowAll={() => changeView("all")}
                badgeFor={playerMode ? badgeFor : undefined}
              />
            ) : (
            <>
            {/* League · Season · Stage.
                Season and Stage stay hidden while there's only one option —
                no dead controls for single-season leagues. A game picked from
                "Your games" shows on its own: the pickers belong to All games. */}
            {!(view === "team" && team) && (
            <div className="flex flex-wrap items-center gap-2">
              <LeaguePicker
                leagues={leagueList}
                value={selectedLeague}
                onChange={handleLeagueChange}
              />
              {selectedLeague.seasons.length > 1 && (
                <SingleSelectDropdown
                  options={selectedLeague.seasons.map((s) => ({ value: s.id, label: s.label }))}
                  value={selectedSeason?.id ?? null}
                  onChange={handleSeasonChange}
                  placeholder="Season"
                  required
                />
              )}
              {seasonStages.length > 1 && (
                <SingleSelectDropdown
                  options={seasonStages.map((s) => ({ value: s.id, label: s.label }))}
                  value={selectedStage?.id ?? null}
                  onChange={handleStageChange}
                  placeholder={isProfixio ? "Category" : "Stage"}
                  required
                />
              )}
            </div>
            )}

            <AnimatePresence mode="popLayout" initial={false}>
            {selectedGame ? (
              <motion.div
                key="picked"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={springs.standard}
                className="flex items-center justify-between gap-3 rounded-lg bg-primary/8 px-3 py-2.5 ring-1 ring-primary/20"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <motion.span
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ ...springs.settle, delay: 0.05 }}
                    className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
                  >
                    <Check className="size-3" strokeWidth={3} />
                  </motion.span>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {selectedGame.homeTeamInfo.icon && (
                        <img src={selectedGame.homeTeamInfo.icon} alt="" className="size-5 shrink-0 object-contain" />
                      )}
                      <span className="truncate text-sm font-semibold text-foreground">
                        {selectedGame.homeTeamInfo.names.short}
                      </span>
                      <span className="shrink-0 text-xs font-semibold text-foreground/80 nums">
                        {selectedGame.homeTeamInfo.score}–{selectedGame.awayTeamInfo.score}
                      </span>
                      <span className="truncate text-sm font-semibold text-foreground">
                        {selectedGame.awayTeamInfo.names.short}
                      </span>
                      {selectedGame.awayTeamInfo.icon && (
                        <img src={selectedGame.awayTeamInfo.icon} alt="" className="size-5 shrink-0 object-contain" />
                      )}
                    </div>
                    <p className="truncate text-subheadline text-muted-foreground nums">
                      {formatDate(selectedGame.rawStartDateTime)}
                      {selectedGame.venueInfo?.name ? ` · ${selectedGame.venueInfo.name}` : ""}
                    </p>
                    {/* A district protocol is thinner than a national league's: say so before the coach looks for rebounds. */}
                    {selectedGame.uuid.startsWith(PROFIXIO_SOURCE_PREFIX) && (
                      <p data-import="profixio-note" className="text-subheadline text-muted-foreground">
                        This league records baskets, fouls and timeouts only.
                      </p>
                    )}
                  </div>
                </div>
                <Button type="button" variant="ghost" size="sm" className="shrink-0" onClick={clearSelectedGame}>
                  Change
                </Button>
              </motion.div>
            ) : (
              <motion.div
                key="list"
                variants={fadeVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="space-y-3"
              >
                <SearchField
                  placeholder="Search by team or date"
                  aria-label="Search games"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />

                {listStatus === "loading" && (
                  <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" />
                    <span className="text-sm">Loading schedule…</span>
                  </div>
                )}

                {listStatus === "error" && (
                  <p className="py-4 text-center text-sm text-destructive">
                    Failed to load schedule. Check your connection.
                  </p>
                )}

                {listStatus === "idle" && (
                  <div className="-mx-1 max-h-72 overflow-y-auto">
                    {filteredGames.length === 0 ? (
                      // An empty schedule (early in a season, before any game
                      // is COMPLETE) reads differently from a search miss.
                      <p className="py-6 text-center text-sm text-muted-foreground">
                        {scheduleGames.length === 0 && (selectedLeague?.seasons.length ?? 0) > 1
                          ? `No completed games in ${selectedSeason?.label ?? "this season"} yet — switch season above to import earlier games.`
                          : "No games found."}
                      </p>
                    ) : (
                      filteredGames.map((game: ScheduleGame) => (
                        <GameRow
                          key={game.uuid}
                          game={game}
                          selected={false}
                          loading={false}
                          imported={importedIds.has(game.uuid)}
                          badge={playerMode ? badgeFor(game) : undefined}
                          onClick={() => handleSelectGame(game)}
                        />
                      ))
                    )}
                  </div>
                )}
              </motion.div>
            )}
            </AnimatePresence>
            </>
            )}

            {fetchStatus === "error" && fetchError && (
              <p className="text-callout text-destructive">{fetchError}</p>
            )}
            {fetchStatus === "loading" && selectedGame && (
              <p className="flex items-center gap-2 text-callout text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                Fetching the play-by-play…
              </p>
            )}
            {playByPlayEvents.length > 0 && (
              <p className="text-callout text-emerald-700 dark:text-emerald-400">
                {playByPlayEvents.length} plays ready to clip.
              </p>
            )}
            {playByPlayEvents.length > 0 && feedCheck && !feedCheck.ok && (
              <p data-testid="import-stats-warning" className="flex items-start gap-2 text-callout text-amber-600 dark:text-amber-400">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  {feedCheckSummary(feedCheck)} You can import it now and update it from the game when the league fixes it.
                </span>
              </p>
            )}
          </AutoHeight>
          </CardContent>
        </Card>
      </div>

      {/* Step 2 — Video and tip-off */}
      <div className="space-y-3" data-tour="video">
        <ImportGuideBubble at="video" />
        <StepLabel
          step={2}
          title={basketFirst ? "Video and first basket" : "Video and tip-off"}
          subtitle="Plays from your computer"
          done={!!videoPath && syncSeconds !== null}
        />
        <Card className="py-4">
          <CardContent className="px-4">
          <AutoHeight innerClassName="space-y-4">
            {/* Click-to-pick only: OS file drops are disabled app-wide
                (dragDropEnabled: false), so the target is a button, not a
                drop zone. Once picked it becomes the file's card. */}
            <AnimatePresence mode="popLayout" initial={false}>
              {videoPath ? (
                <motion.div
                  key="file"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={springs.standard}
                  className="flex items-center gap-3 rounded-lg bg-fill-1 px-3 py-2.5"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
                    <Film className="size-[18px]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground" title={videoPath}>
                      {basename(videoPath)}
                    </p>
                    <p className="truncate text-subheadline text-muted-foreground nums" title={videoPath}>
                      {videoDuration !== null ? `${formatDuration(videoDuration)} · ` : ""}
                      {videoPath.replace(/[\\/][^\\/]*$/, "")}
                    </p>
                  </div>
                  <Button type="button" variant="ghost" size="sm" onClick={handlePickVideo}>
                    Change…
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove video"
                    title="Remove video"
                    onClick={() => changeVideo(null)}
                  >
                    <X />
                  </Button>
                </motion.div>
              ) : (
                <motion.button
                  key="pick"
                  type="button"
                  data-tour="video-pick"
                  variants={fadeVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  onClick={handlePickVideo}
                  className="flex w-full flex-col items-center justify-center gap-1 rounded-lg bg-fill-1 px-6 py-8 text-center outline-none transition-[background-color,transform] duration-150 hover:bg-fill-2 active:scale-[0.99] active:bg-fill-3 focus-visible:ring-2 focus-visible:ring-selection"
                >
                  <Film className="mb-1 size-7 text-muted-foreground" />
                  <span className="text-headline text-foreground">Choose the game's video…</span>
                  <span className="max-w-md text-callout text-muted-foreground">
                    MP4, MOV, AVI or MKV. It plays from your computer; a few stills from the first minutes go to Scoutable to find the tip-off.
                  </span>
                </motion.button>
              )}
            </AnimatePresence>

            {/* Sync point */}
            {videoPath && (
              <div className="border-t border-separator pt-4">
                {/* One picker for Q1 and, in a video that skips the breaks, each
                    later quarter: the footage stays loaded as the rows switch. */}
                <SyncPointPicker
                  videoPath={videoPath}
                  tipoffHint={tipoffLocalHint ?? undefined}
                  copy={activeRow ? quarterCopy(activeRow) : firstBasket.active ? firstBasket.copy : undefined}
                  note={
                    activeRow?.anchor
                      ? `Look for ${activeRow.anchor.label}${localClock(activeRow.anchor.realWorldTime) ? `, around ${localClock(activeRow.anchor.realWorldTime)} on the wall clock` : ""}.`
                      : undefined
                  }
                  confirmedSeconds={activeRow ? (activeRow.set ? activeRow.videoTime : null) : firstBasket.active ? firstBasket.confirmedFor(syncSeconds) : syncSeconds}
                  momentKey={activeRow?.period ?? (firstBasket.active ? `basket-${firstBasket.index}` : 1)}
                  onConfirm={(secs) => {
                    if (activeRow) return confirmPeriod(activeRow.period, secs);
                    if (!firstBasket.active) {
                      // The tip-off is in the footage: the game's footage starts with the recording.
                      setFootageStart(null);
                      setSyncBasket(null);
                      return confirmQ1(secs);
                    }
                    const eventId = firstBasket.basket?.event.eventId;
                    void firstBasket.set(secs).then((r) => {
                      if (!r) return;
                      confirmQ1(r.tip);
                      setFootageStart(r.footageStart);
                      setSyncBasket(eventId != null ? { eventId, videoTime: secs } : null);
                    });
                  }}
                  // Q1: whichever came last, a quarter step back to the tip-off or the suggestion's "Use".
                  seekRequest={activeRow ? quarterSeek : newestRequest(quarterSeek, tipoffSuggestion.seekRequest)}
                  onUserAction={activeRow ? undefined : tipoffSuggestion.noteUserAction}
                  alternative={activeRow ? undefined : <FirstBasketSwitch fb={firstBasket} />}
                  belowSet={activeRow ? undefined : <FirstBasketPanel fb={firstBasket} />}
                  hasPendingSuggestion={!activeRow && !firstBasket.active && isSuggestionPending(tipoffSuggestion.state)}
                  suggestionSlot={
                    activeRow || firstBasket.active ? undefined : (
                      <>
                        <TipoffSuggestionStrip
                          state={tipoffSuggestion.state}
                          onAccept={tipoffSuggestion.accept}
                          onReject={tipoffSuggestion.reject}
                          onCancel={tipoffSuggestion.cancel}
                          onUseBasket={firstBasket.available ? () => firstBasket.open("strip") : undefined}
                        />
                      </>
                    )
                  }
                />
                {syncSeconds !== null && periodRows.length > 0 && (
                  <div className="mt-4 border-t border-separator pt-4">
                    <QuarterSyncPanel
                      q1Label={basketFirst ? "First basket" : "Tip-off"}
                      q1Time={syncSeconds}
                      rows={periodRows}
                      active={breaksCut ? activePeriod : 1}
                      breaksCut={breaksCut}
                      detection={cutDetection}
                      onToggle={toggleBreaksCut}
                      onSelect={(p) => goToPeriod(p)}
                      onSkip={skipPeriod}
                    />
                  </div>
                )}
              </div>
            )}
          </AutoHeight>
          </CardContent>
        </Card>
      </div>

      {existingMatch && (
        <p className="rounded-lg bg-fill-1 px-4 py-3 text-sm text-foreground">
          Already imported as{" "}
          <span className="font-semibold">{existingMatch.title}</span>. Importing again
          updates that game — events and rosters refresh, and your playlists keep working.
        </p>
      )}

      {/* What the button is waiting for, in one line that changes in place. */}
      <div className="flex items-center gap-4" data-tour="submit">
        <ImportGuideBubble at="submit" />
        <div className="relative min-h-5 min-w-0 flex-1">
          <AnimatePresence mode="popLayout" initial={false}>
            {(() => {
              const status: { key: string; text: string; tone: "muted" | "error" } =
                submitStatus === "error" && submitError
                  ? { key: "error", text: submitError, tone: "error" }
                  : !selectedGame
                    ? { key: "game", text: "Pick a game to continue.", tone: "muted" }
                    : !videoPath
                      ? { key: "video", text: "Choose the game's video to continue.", tone: "muted" }
                      : syncSeconds === null
                        ? { key: "sync", text: basketFirst ? "Set a basket to continue." : "Set the tip-off to continue.", tone: "muted" }
                        : {
                            key: "ready",
                            text: [
                              existingMatch ? "Ready to update." : "Ready to import.",
                              breaksCut ? followsSummary(periodRows) : null,
                            ]
                              .filter(Boolean)
                              .join(" "),
                            tone: "muted",
                          };
              return (
                <motion.p
                  key={status.key}
                  variants={fadeVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  role={status.tone === "error" ? "alert" : "status"}
                  className={cn("text-sm", status.tone === "error" ? "text-destructive" : "text-muted-foreground")}
                >
                  {status.text}
                </motion.p>
              );
            })()}
          </AnimatePresence>
        </div>
        <Button
          size="lg"
          className="shrink-0"
          data-tour="submit-button"
          onClick={handleSubmit}
          disabled={isSubmitting || !selectedGame || !videoPath || syncSeconds === null}
        >
          {submitStatus === "saving" ? (
            <>
              <Loader2 className="animate-spin" />
              {existingMatch ? "Updating…" : "Importing…"}
            </>
          ) : existingMatch ? (
            "Update game"
          ) : (
            "Import game"
          )}
        </Button>
      </div>

      <GeneratingSession
        phase={savePhase}
        eventCount={playByPlayEvents.length}
        isUpdate={!!existingMatch}
      />

      <ImportSuccessDialog open={successOpen} summary={importedSummary} />
    </div>
    </>
  );
}
