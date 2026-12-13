import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, Play, Plus, UserPlus } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useNavigate } from "react-router-dom";
import { saveReportAsPlaylist } from "@/lib/team-report";
import { DeleteReportDialog } from "./delete-report-dialog";
import { toast } from "sonner";
import { ClipBrowserPanel, PLAYS_DRAG_TYPE, SORTED_BY_PLAYER, readPlaysDrag, type ClipBrowserHandle, type ClipBrowserLabelHandlers, type ClipBrowserStart, type ClipBrowserTarget } from "@/components/editor/clip-browser-panel";
import { BrowserColumn } from "@/components/editor/browser-column";
import { reportSections } from "@/lib/playlist-browser-store";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useReportAddClips } from "@/lib/use-report-add-clips";
import { useClipEdit, type ClipItemPatch } from "@/lib/use-clip-edit";
import { ownClipMoment } from "@/lib/custom-clip-rows";
import { clockWords, customClipTitle } from "@scoutable/shared/lib/clip-composer";
import { isCustomClipKey } from "@scoutable/shared/lib/clip-key";
import { customItemWindow, keyPlayOf, personKeyOf, type CustomClip } from "@scoutable/shared/lib/custom-clip";
import { eventColors, eventLabel, formatGameClock, periodLabel, playerName } from "@scoutable/shared/lib/events";
import { ReportClipEditor } from "./report-clip-editor";
import { useAuth } from "@/lib/auth-context";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { AddedClips, DeletedClips } from "@/lib/use-report-workspace";
import { Button } from "@/components/ui/button";
import { Toolbar } from "@/components/shell/toolbar";
import type { BackFallback } from "@/lib/nav-history";
import { ScoutingReportDialog, type ScoutingReportRun } from "@/components/editor/scouting-report-dialog";
import { PlaylistViewSwitch } from "@/components/editor/playlist-view-switch";
import { trackEvent } from "@/lib/analytics";
import { useReportStarter } from "@/lib/use-team-report";
import { useKeyScope, useHotkeys } from "@/lib/key-scope";
import { useReducedMotionSafe } from "@/lib/motion";
import { IS_MACOS } from "@/lib/platform";
import { pool, type GenerateOutcome } from "@/lib/scouting-report";
import type { MyScoutingReport } from "@/lib/scouting-reports-db";
import { isLiveReport, sharedStatusLabel } from "@scoutable/shared/lib/scouting-reports-db";
import { leagueSeasonsOf, loadSeasonPlayer, loadSeasonPlayers, seasonOf, statsKindOf } from "@/lib/stats-card-data";
import { cn } from "@/lib/utils";
import type { HostedSeasonPlayer } from "@scoutable/shared/lib/hosted-stats";
import { pruneSelection } from "@scoutable/shared/lib/list-selection";
import { itemKey } from "@scoutable/shared/lib/playlist-edits";
import { playerRoster, type PlayerChoice } from "@scoutable/shared/lib/player-roster";
import {
  LEFT_OUT,
  TEAM_SECTION,
  addBlock,
  addSections,
  blocksOf,
  moveBlock,
  moveBlockBefore,
  removeBlock,
  setBlockHidden,
  setBlockText,
  setBlockTitle,
  defaultOpponent,
  deriveReportLayout,
  clearPlacement,
  includeClips,
  restoreClipPlaces,
  moveClips,
  placeClips,
  reportAsPlaylistClips,
  moveSection,
  nudgeClips,
  removeSection,
  setIntro,
  setNote,
  setOpponent,
  setSectionNumber,
  setSectionPlayer,
  shirtNumber,
  setStats,
  setTitle,
  isReportItem,
  type DraftSection,
  type Placement,
  type ReportBlockKind,
  type ReportDraft,
  type ReportItem,
} from "@scoutable/shared/lib/report-draft";
import { leaderCompetition, leaderRows } from "@scoutable/shared/lib/report-leaders";
import { reportClipEffects, reportClipSource, reportCustomClipSource, reportFirstFrame, type ReportClipSource } from "@scoutable/shared/lib/report-clip-source";
import { buildScoutingReport, changedSinceSharing, reportOutline } from "@scoutable/shared/lib/scouting-report";
import type { Label } from "@scoutable/shared/types/labels";
import type { League } from "@scoutable/shared/types/league";
import type { OrgPlanTier } from "@scoutable/shared/types/org";
import { isClipItem, isReportClips, type PlayByPlayEvent, type Playlist, type PlaylistCustomItem, type StoredMatch } from "@/types/match";
import { ReportDocument, clipDomSelector, sectionDomId, type SectionStatsContext, type ViewClip, type ViewSection } from "./report-document";
import { ReportOutline, type MoveVia, type OutlineClipInfo, type OutlineSectionInfo } from "./report-outline";
import { ReportPlayerPicker, type PickerConfirm } from "./report-player-picker";
import { ReportPresenter, type PresenterSectionView, type PresenterStart } from "./report-presenter";
import { presenterSections, presenterStart, type PresenterScope } from "@scoutable/shared/lib/report-presenter";
import { usePlayerStats, type StatsPerson } from "./use-player-stats";
import { useTeamPlayers } from "@/lib/use-team-players";
import type { TeamPlayerRow } from "@scoutable/shared/lib/team-players";
import { makeSeasonCard, seasonOfCompetition } from "@scoutable/shared/lib/stats-card-data";
import { usePlayerPhotos } from "./use-player-photos";
import { useReportSeason } from "@/lib/report-season";
import { reportSectionTitle, type ReportSeasonSnapshot } from "@scoutable/shared/lib/scouting-report";
import { useReportDraft } from "./use-report-draft";

export interface ReportViewProps {
  /**
   * Where the toolbar goes: the page's own toolbar row, full width above the
   * playlist browser, the same place as the clips toolbar, so the view switch
   * and the browser stay put when the view changes.
   */
  toolbarSlot: HTMLElement | null;
  /** On the report's own page: where its Back goes when nothing was before it (the toolbar's back button); in the editor, the Clips | Report switch leads instead. */
  back?: BackFallback;
  /** Edit clips: the playlist in the editor. Shown when given (the report's own page). */
  onEditClips?: () => void;
  playlist: Playlist;
  eventByKey: ReadonlyMap<string, PlayByPlayEvent>;
  /**
   * The coach's own clips the playlist holds, by id (docs/custom-clips.md): the report places and
   * shows them beside the plays. A clip not read yet isn't shown.
   */
  customClips: ReadonlyMap<string, CustomClip>;
  matchLookup: ReadonlyMap<string, StoredMatch>;
  leagues: League[];
  isMultiMatch: boolean;
  labels: Label[];
  clipAssignments: ReadonlyMap<string, ReadonlySet<string>>;
  /** The coach's labels per clip, by name, for the published report. */
  labelNamesByClip: ReadonlyMap<string, string[]>;
  /** The playlist's report that is not switched off, if any. */
  myReport: MyScoutingReport | null;
  onRefreshReport: () => void;
  /** Another playlist's report was stopped from the share sheet: the page forgets what it held for it. */
  onOtherReportStopped: (playlistId: string) => void;
  /** The space's plan tier: the share sheet reports it with its events. */
  plan: OrgPlanTier;
  onUpgrade: () => void;
  /** Why sharing is off (a demo game), else null. */
  shareDisabledReason: string | null;
  /** Prepares the clips and previews and publishes (the page owns the pipeline). */
  runReport: (draft: ReportDraft, run: ScoutingReportRun, season: ReportSeasonSnapshot | null) => Promise<GenerateOutcome>;
  onBack: () => void;
  /** Edit clip: back to the playlist with this clip selected. */
  onOpenClip: (key: string) => void;
  /** The playlist's seconds before and after each play, as the Clips view plays them. */
  preRoll: number;
  postRoll: number;
  /** The game's video file when it is on this computer, else null. */
  localVideoPath: (matchId: string) => string | null;
  /** Share again from the Reports page: open the share sheet once the draft is read, then call onAutoShared. */
  autoOpenShare?: boolean;
  onAutoShared?: () => void;
  /**
   * Add clips from the report itself (its own page): the sheet adds through these and the report
   * places what it added. Without them (the playlist editor's view) the report has no Add clips.
   */
  /**
   * Edit clip inside the report (a report that owns its clips): the sheet shows each change at once
   * through this and saves it itself. Without it, Edit clip goes to the playlist editor (onOpenClip).
   */
  patchClip?: (key: string, patch: ClipItemPatch) => void;
  /** Delete report (the toolbar's ⋯, on the report's own page): resolves once it is gone; the page goes on to Reports. */
  onDeleteReport?: () => Promise<void>;
  /**
   * Delete clip, in a report that owns its clips: takes them out of its clips (null when that failed)
   * and puts them back for the Undo. Without it (a report on a playlist the coach keeps) there is none.
   */
  clipDelete?: {
    remove: (keys: readonly string[]) => Promise<DeletedClips | null>;
    restore: (deleted: DeletedClips) => Promise<boolean>;
  };
  /** The title was changed on the page: the report's name everywhere follows (pages/report.tsx). */
  onRenamed?: (name: string) => void;
  /** Open with the Title field focused (a blank report, just made). */
  focusTitle?: boolean;
  addClips?: {
    add: (clips: ReportItem[]) => Promise<AddedClips | null>;
    remove: (keys: readonly string[]) => Promise<boolean>;
    ensureLabels: (matchIds: string[]) => Promise<void>;
    labelHandlers: ClipBrowserLabelHandlers;
  };
}

/** One toast for the report's adds: a new one replaces the last. */
const ADD_TOAST = "report-add-clips";
/** One toast for deleted clips and their Undo. */
const DELETE_TOAST = "report-delete-clips";

const STATS_CONCURRENCY = 3;

/** Playlists whose picker opened by itself this session: once is a welcome, twice is in the way. */
const autoOpened = new Set<string>();
/** The side panel's folded sections per playlist, for the session; the left-out clips start folded. */
const collapsedByPlaylist = new Map<string, ReadonlySet<Placement>>();
const FLASH_MS = 1200;

const NO_TEAM_ROWS: TeamPlayerRow[] = [];

/** The report's name: the coach's title, else the playlist's. */
function effectiveTitleOf(draft: ReportDraft | null, playlistName: string): string {
  return draft?.title ?? playlistName;
}

function toPerson(p: PlayerChoice): StatsPerson {
  return { playerId: p.playerId, name: p.name, number: p.number, teamName: p.teamName, matchId: p.matchId };
}

/**
 * The scouting report next to its playlist: the outline on the left, the
 * document on the right, the player picker and the share sheet over it. The
 * page keeps the playlist, its plays and the publish pipeline; this view
 * keeps the draft (use-report-draft) and the players' numbers
 * (use-player-stats), and never changes the playlist.
 */
export const ReportView = memo(function ReportView(props: ReportViewProps) {
  const { playlist, eventByKey, customClips, matchLookup, leagues, myReport, onBack, onOpenClip, preRoll, postRoll, localVideoPath } = props;
  const items = playlist.items;
  const reducedMotion = useReducedMotionSafe();
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const { draft, isNew, status, apply, applyWithUndo, stepHistory, removeSectionWithUndo, reload } = useReportDraft({ playlistId: playlist.id, items });
  const starter = useReportStarter();

  // The playlist's games and the clips whose game has stats, for the roster and the numbers.
  const clipGames = useMemo(() => {
    const seen = new Set<string>();
    return items.flatMap((i) => {
      // The games of the coach's own clips too: their players can have a section.
      if (!isReportItem(i) || seen.has(i.matchId)) return [];
      const m = matchLookup.get(i.matchId);
      if (!m) return [];
      seen.add(m.id);
      return [m];
    });
  }, [items, matchLookup]);
  const statsClips = useMemo(
    () =>
      items.flatMap((i) => {
        if (!isClipItem(i) || statsKindOf(matchLookup.get(i.matchId)) === null) return [];
        const event = eventByKey.get(itemKey(i));
        return event ? [{ matchId: i.matchId, event }] : [];
      }),
    [items, matchLookup, eventByKey],
  );
  const { boxScores, statsMatchIdOf, readPlayerStats, ensureBoxScores } = usePlayerStats({ statsClips, matchLookup, leagues });

  const taken = useMemo(() => new Set(draft?.sections.map((s) => s.player.id) ?? []), [draft?.sections]);
  const photos = usePlayerPhotos(useMemo(() => [...taken], [taken]));
  // A report started from a team lists that team's season roster too, so a section can be about any of its players.
  const team = draft?.team ?? null;
  const teamCurrent = !!team && leagues.some((l) => l.seasons[0]?.competitionId === team.competitionId);
  const teamPlayers = useTeamPlayers(team?.competitionId ?? null, team?.teamId ?? 0, teamCurrent);
  const teamRoster = team ? teamPlayers.rows : NO_TEAM_ROWS;
  const teamRosterIds = useMemo(() => new Set(teamRoster.map((r) => r.personId)), [teamRoster]);
  const roster = useMemo(
    () => playerRoster({ items, eventByKey, matches: matchLookup, boxScores, taken, seasonRoster: teamRoster, seasonTeamName: team?.name }),
    [items, eventByKey, matchLookup, boxScores, taken, teamRoster, team?.name],
  );
  const rosterById = useMemo(() => new Map(roster.map((p) => [p.playerId, p])), [roster]);

  // The report's shape, the Team section kept so it can be written in and dropped on.
  const layout = useMemo(() => (draft ? deriveReportLayout(draft, items, eventByKey, { keepTeam: true, customClips }) : null), [draft, items, eventByKey, customClips]);
  /**
   * How a coach's own clip reads here: its name, else its key play's kind, else "Clip", as the published page says it (its labels show as
   * chips, as a play's do, never as its title too); and where it starts in the game, read off its plays and the
   * clock's whistles.
   */
  const ownWords = useCallback(
    (item: PlaylistCustomItem, clip: CustomClip) => {
      const m = matchLookup.get(item.matchId);
      const key = keyPlayOf(clip, m?.events);
      // Dated as a play is (and as the published page says it): its key play's clock, else where it ends.
      const at = key
        ? { period: key.period, clock: null as number | null, words: formatGameClock(key.gameClockTime).replace(/^0/, "") }
        : ownClipMoment(m, customItemWindow(item, clip, m?.events ?? [], m?.syncPoint).end);
      const clockText = at && "words" in at ? at.words : at && at.clock !== null ? clockWords(at.clock) : null;
      const parts = at ? [periodLabel(at.period), clockText].filter((p): p is string => !!p) : [];
      return { title: customClipTitle(clip, key ? eventLabel(key) : null), when: parts.join(" · "), clock: parts.join(" ") };
    },
    [matchLookup],
  );
  // The document's sections: the layout joined with the plays and the coach's own clips.
  const sections = useMemo((): ViewSection[] => {
    if (!layout) return [];
    const join = (item: ReportItem): ViewClip => {
      if (item.type === "clip") return { kind: "play", key: itemKey(item), item, event: eventByKey.get(itemKey(item))! };
      const clip = customClips.get(item.clipId)!; // the layout placed it, so it was read
      const { title, when } = ownWords(item, clip);
      return { kind: "custom", key: itemKey(item), item, clip, title, when };
    };
    return layout.sections.map((s) => ({ id: s.id, section: s.section, block: s.block, hidden: s.hidden, clips: s.clips.map(join) }));
  }, [layout, eventByKey, customClips, ownWords]);
  const clipCount = sections.reduce((n, s) => n + s.clips.length, 0);

  // ---------------------------------------------------------------------------
  // The players' numbers
  // ---------------------------------------------------------------------------

  const [statsLoading, setStatsLoading] = useState<ReadonlySet<string>>(() => new Set());
  const [statsFailed, setStatsFailed] = useState<ReadonlySet<string>>(() => new Set());
  const mark = (set: typeof setStatsLoading, id: string, on: boolean) =>
    set((prev) => {
      if (prev.has(id) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  /** Reads a section's player's numbers into it (and the player as the box score names them). */
  const readInto = useCallback(
    async (sectionId: string, person: StatsPerson, preferMatchId?: string, competitionId?: number) => {
      mark(setStatsLoading, sectionId, true);
      mark(setStatsFailed, sectionId, false);
      try {
        let r = await readPlayerStats(person, preferMatchId, competitionId);
        // A player from the team's season roster with no game in the playlist: their season with that team.
        const season = !r.stats && team && competitionId === undefined && !statsMatchIdOf(person, preferMatchId) ? seasonOfCompetition(team.competitionId, leagues) : null;
        if (season) {
          const line = await loadSeasonPlayer(season.competitionId, person.playerId).catch(() => null);
          if (line) r = { player: r.player, stats: makeSeasonCard(season, r.player, line), failed: false };
        }
        apply((d) => {
          const s = d.sections.find((x) => x.id === sectionId);
          // The section changed player while the numbers were read: they aren't its numbers.
          if (!s || s.player.id !== person.playerId) return d;
          // The box score's player, with the number the section has (from the player's newest game): the
          // stats may come from an older game, when they wore another number.
          const player = s.player.number ? { ...r.player, number: s.player.number } : r.player;
          return setStats(setSectionPlayer(d, sectionId, player), sectionId, r.stats);
        });
        mark(setStatsFailed, sectionId, !r.stats && r.failed);
      } catch {
        mark(setStatsFailed, sectionId, true);
      } finally {
        mark(setStatsLoading, sectionId, false);
      }
    },
    [readPlayerStats, apply, team, statsMatchIdOf, leagues],
  );

  const statsContextOf = useCallback(
    (section: DraftSection): SectionStatsContext => {
      const matchId = statsMatchIdOf({ playerId: section.player.id, matchId: rosterById.get(section.player.id)?.matchId });
      const match = matchId ? matchLookup.get(matchId) : undefined;
      const seasons = match ? leagueSeasonsOf(match, leagues) : [];
      return {
        seasons,
        gameSeasonId: match ? (seasonOf(match, leagues)?.competitionId ?? null) : null,
        canRead: seasons.length > 0 || statsKindOf(match) !== null,
      };
    },
    [statsMatchIdOf, rosterById, matchLookup, leagues],
  );

  function retryStats(sectionId: string, competitionId?: number) {
    const section = draft?.sections.find((s) => s.id === sectionId);
    if (!section) return;
    const choice = rosterById.get(section.player.id);
    const person: StatsPerson = { playerId: section.player.id, name: section.player.name, number: section.player.number, teamName: section.player.teamName, matchId: choice?.matchId };
    const matchId = statsMatchIdOf(person);
    void readInto(sectionId, person, matchId, competitionId);
  }

  // ---------------------------------------------------------------------------
  // The picker
  // ---------------------------------------------------------------------------

  const [pickerOpen, setPickerOpen] = useState(false);
  const [seasons, setSeasons] = useState<ReadonlyMap<number, ReadonlyMap<string, HostedSeasonPlayer>>>(() => new Map());
  const [seasonsLoading, setSeasonsLoading] = useState(false);
  const [focusSectionId, setFocusSectionId] = useState<string | null>(null);

  const openPicker = useCallback(() => {
    setPickerOpen(true);
    void ensureBoxScores(clipGames);
    const wanted = [...new Set([...clipGames.flatMap((m) => seasonOf(m, leagues)?.competitionId ?? []), ...(team ? [team.competitionId] : [])])].filter((id) => !seasons.has(id));
    if (wanted.length === 0) return;
    setSeasonsLoading(true);
    void Promise.all(
      wanted.map(async (id) => {
        const players = await loadSeasonPlayers(id).catch(() => null);
        if (players) setSeasons((prev) => new Map(prev).set(id, players));
      }),
    ).finally(() => setSeasonsLoading(false));
  }, [ensureBoxScores, clipGames, leagues, seasons, team]);

  // A playlist whose report doesn't exist yet opens on the picker, once.
  useEffect(() => {
    if (status !== "ready" || !draft || !isNew || draft.sections.length > 0 || autoOpened.has(playlist.id) || props.autoOpenShare) return;
    autoOpened.add(playlist.id);
    openPicker();
  }, [status, draft, isNew, playlist.id, openPicker, props.autoOpenShare]);

  // Once per time the view opens (it is keyed by playlist).
  const openTracked = useRef(false);
  useEffect(() => {
    if (openTracked.current || !draft || status === "loading") return;
    openTracked.current = true;
    trackEvent("scouting_report_opened", { players: draft.sections.length, clips: clipCount, has_draft: !isNew, shared: !!myReport });
  }, [draft, status, clipCount, isNew, myReport]);

  // Players just added: the first one's section scrolls into view with its note ready to type in.
  useEffect(() => {
    if (!focusSectionId) return;
    const id = focusSectionId;
    setFocusSectionId(null);
    requestAnimationFrame(() => {
      const el = document.getElementById(sectionDomId(id));
      el?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      el?.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
    });
  }, [focusSectionId, reducedMotion]);

  const leaderRowsAll = useMemo(
    () =>
      leaderRows(
        roster,
        (p) => leaderCompetition(p, items, matchLookup, leagues) ?? (team && teamRosterIds.has(p.playerId) ? team.competitionId : null),
        seasons,
      ),
    [roster, items, matchLookup, leagues, seasons, team, teamRosterIds],
  );
  const noted = useMemo(() => new Set(draft?.sections.filter((s) => s.note.trim()).map((s) => s.player.id) ?? []), [draft?.sections]);
  const initialTicked = useMemo(() => (taken.size === 0 ? new Set(roster.filter((p) => p.clips > 0).map((p) => p.playerId)) : taken), [taken, roster]);

  function handlePicked(c: PickerConfirm) {
    if (!draft) return;
    const removedIds = c.removed.map((pid) => draft.sections.find((s) => s.player.id === pid)?.id).filter((id): id is string => !!id);
    const players = c.added.map((p) => ({ id: p.playerId, name: p.name, number: p.number, teamId: null, teamName: p.teamName }));
    let newIds: string[] = [];
    const n = (k: number) => (k === 1 ? "1 player" : `${k} players`);
    const label = removedIds.length > 0 && c.added.length > 0 ? "Change players" : removedIds.length > 0 ? `Remove ${n(removedIds.length)}` : `Add ${n(c.added.length)}`;
    apply((d) => {
      let next = d;
      for (const id of removedIds) next = removeSection(next, id);
      const before = next.sections.length;
      next = addSections(next, players);
      newIds = next.sections.slice(before).map((s) => s.id);
      return next;
    }, label);
    if (newIds[0]) setFocusSectionId(newIds[0]);
    trackEvent("scouting_report_players_picked", {
      players: draft.sections.length - removedIds.length + newIds.length,
      added: newIds.length,
      removed: removedIds.length,
      with_clips: c.added.filter((p) => p.clips > 0).length,
      from_leaders: c.fromLeaders,
      sorted_by: c.sortedBy,
    });
    // Their numbers, a few at a time; the season pages are warm from the picker.
    const added = c.added.slice(0, newIds.length);
    void pool(added, STATS_CONCURRENCY, new AbortController().signal, (p) => readInto(newIds[added.indexOf(p)], toPerson(p), p.matchId));
  }

  // ---------------------------------------------------------------------------
  // The outline and the document
  // ---------------------------------------------------------------------------

  const sectionInfo = useMemo(() => {
    const m = new Map<Placement, OutlineSectionInfo>([[TEAM_SECTION, { label: "Team", number: null, statsLoading: false }]]);
    // Each section by its kind (or the coach's name for it); a draft from before sections reads as Their actions.
    if (draft) {
      for (const b of blocksOf(draft)) {
        if (b.kind !== "players") m.set(b.id, { label: reportSectionTitle(b.kind, b.title), number: null, statsLoading: false, block: b });
      }
    }
    for (const s of draft?.sections ?? []) m.set(s.id, { label: s.player.name, number: shirtNumber(s), statsLoading: statsLoading.has(s.id) });
    m.set(LEFT_OUT, { label: "Not in report", number: null, statsLoading: false });
    return m;
  }, [draft, statsLoading]);

  const clipInfo = useMemo(() => {
    const m = new Map<string, OutlineClipInfo>();
    if (!layout) return m;
    const add = (item: ReportItem, playerId: string | null) => {
      const key = itemKey(item);
      const game = matchLookup.get(item.matchId)?.title ?? null;
      const labels = props.labelNamesByClip.get(key) ?? [];
      if (item.type === "custom") {
        const clip = customClips.get(item.clipId);
        if (!clip) return;
        const words = ownWords(item, clip);
        const first = clip.players[0];
        // As a play: the first person in its Who, where the section isn't theirs.
        const actor = first && personKeyOf(first) !== playerId ? first.name.split(/\s+/).at(-1) || null : null;
        // Never coloured as its key play: a renamed clip would wear a kind of play it isn't called.
        m.set(key, { item, title: words.title, clock: words.clock, strip: "bg-fill-3", who: clip.players.map((p) => p.name).join(", ") || null, actor, game, labels });
        return;
      }
      const event = eventByKey.get(key);
      if (!event) return;
      // The section says who it's about; a play by someone else names them.
      const actor = event.player && String(event.player.playerId) !== playerId ? event.player.familyName || null : null;
      const clock = `${periodLabel(event.period)} ${formatGameClock(event.gameClockTime).replace(/^0/, "")}`;
      const who = event.player ? playerName(event) : (event.eventTeam?.teamName ?? null);
      m.set(key, { item, title: eventLabel(event), clock, strip: eventColors(event).strip, who, actor, game, labels });
    };
    for (const s of layout.sections) for (const item of s.clips) add(item, s.section?.player.id ?? null);
    for (const item of layout.leftOut) add(item, null);
    return m;
  }, [layout, eventByKey, customClips, ownWords, matchLookup, props.labelNamesByClip]);

  const [collapsed, setCollapsedState] = useState<ReadonlySet<Placement>>(() => collapsedByPlaylist.get(playlist.id) ?? new Set([LEFT_OUT]));
  const setCollapsed = useCallback(
    (next: ReadonlySet<Placement>) => {
      collapsedByPlaylist.set(playlist.id, next);
      setCollapsedState(next);
    },
    [playlist.id],
  );
  function toggleCollapsed(id: Placement, all: boolean) {
    const fold = !collapsed.has(id);
    if (all) {
      setCollapsed(fold ? new Set([...(layout?.sections.map((s) => s.id) ?? []), LEFT_OUT]) : new Set());
      return;
    }
    const next = new Set(collapsed);
    if (fold) next.add(id);
    else next.delete(id);
    setCollapsed(next);
  }

  // The side panel's selection of clips (⌘-click, ⇧-click); the document rings them too.
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const selectClips = useCallback((next: Set<string>, nextAnchor: string | null) => {
    setSelected(next);
    setAnchor(nextAnchor);
  }, []);
  // Clips that left the panel (a folded section, the playlist) leave the selection.
  useEffect(() => {
    if (!layout) return;
    const shown = [...layout.sections.filter((s) => !collapsed.has(s.id)).flatMap((s) => s.clips), ...(collapsed.has(LEFT_OUT) ? [] : layout.leftOut)].map(itemKey);
    setSelected((prev) => pruneSelection(prev, shown));
  }, [layout, collapsed]);

  /** Where every clip sits now, to name an edit and to tell a reorder from a move. */
  const placeOf = useMemo(() => {
    const m = new Map<string, Placement>();
    for (const s of layout?.sections ?? []) for (const c of s.clips) m.set(itemKey(c), s.id);
    for (const c of layout?.leftOut ?? []) m.set(itemKey(c), LEFT_OUT);
    return m;
  }, [layout]);

  const moveClipsTo = useCallback(
    (keys: string[], to: Placement, before: string | null, via: MoveVia) => {
      if (keys.length === 0) return;
      const from = new Set(keys.map((k) => placeOf.get(k)));
      const noun = keys.length === 1 ? "1 clip" : `${keys.length} clips`;
      const label = to === LEFT_OUT ? `Leave out ${noun}` : from.size === 1 && from.has(LEFT_OUT) ? `Put back ${noun}` : `Move ${noun}`;
      const moved = apply((d) => moveClips(d, deriveReportLayout(d, items, eventByKey, { keepTeam: true, customClips }), keys, to, before), label);
      if (!moved) return;
      // A clip moved into a folded section shows where it went.
      if (via === "keys" && collapsed.has(to)) {
        const next = new Set(collapsed);
        next.delete(to);
        setCollapsed(next);
      }
      trackEvent("scouting_report_clip_moved", {
        to: to === TEAM_SECTION ? "team" : to === LEFT_OUT ? "out" : "player",
        clips: keys.length,
        via,
        reorder: from.size === 1 && from.has(to),
      });
    },
    [apply, items, eventByKey, customClips, placeOf, collapsed, setCollapsed],
  );

  const nudge = useCallback(
    (keys: string[], dir: -1 | 1) => {
      if (!layout) return;
      const target = nudgeClips(layout, keys, dir);
      if (target) moveClipsTo(keys, target.to, target.before, "keys");
    },
    [layout, moveClipsTo],
  );

  const include = useCallback(
    (keys: string[], via: MoveVia) => {
      const noun = keys.length === 1 ? "1 clip" : `${keys.length} clips`;
      if (apply((d) => includeClips(d, keys), `Put back ${noun}`)) trackEvent("scouting_report_clip_moved", { to: "in", clips: keys.length, via, reorder: false });
    },
    [apply],
  );

  // Delete clip: gone from the report's own clips at once, with an Undo that puts them back as they
  // were (trim, note, drawing) and where they were. No ⌘Z: the report's history is its structure only.
  const clipDelete = props.clipDelete;
  const deleteClips = useCallback(
    (keys: string[], via: "tile" | "panel" | "keys") => {
      if (!clipDelete || !draft || keys.length === 0) return;
      const before = draft;
      const one = keys.length === 1;
      void clipDelete.remove(keys).then((deleted) => {
        if (!deleted) {
          toast.error(one ? "Couldn’t delete the clip" : "Couldn’t delete the clips", { id: DELETE_TOAST, description: "Check your connection and try again." });
          return;
        }
        const n = deleted.removed.length;
        trackEvent("scouting_report_clip_deleted", { clips: n, via, undone: false });
        toast(n === 1 ? "Clip deleted" : `${n} clips deleted`, {
          id: DELETE_TOAST,
          action: {
            label: "Undo",
            onClick: () => {
              void clipDelete.restore(deleted).then((ok) => {
                if (!ok) {
                  toast.error(n === 1 ? "Couldn’t bring the clip back" : "Couldn’t bring the clips back", { id: DELETE_TOAST, description: "Check your connection and try again." });
                  return;
                }
                apply((d) => restoreClipPlaces(d, before, keys));
                trackEvent("scouting_report_clip_deleted", { clips: n, via, undone: true });
              });
            },
          },
        });
      });
    },
    [clipDelete, draft, apply],
  );

  const [activeId, setActiveId] = useState<Placement | null>(null);
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const targets = root.querySelectorAll<HTMLElement>("[data-section-id]");
    if (targets.length === 0) return;
    const visible = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.sectionId!;
          if (e.isIntersecting) visible.set(id, e.boundingClientRect.top);
          else visible.delete(id);
        }
        if (visible.size === 0) return;
        setActiveId([...visible.entries()].sort((a, b) => a[1] - b[1])[0][0]);
      },
      { root, rootMargin: "-10% 0px -70% 0px", threshold: 0 },
    );
    targets.forEach((t) => observer.observe(t));
    return () => observer.disconnect();
  }, [sections.length, sections.map((s) => s.id).join("|")]);

  function scrollTo(id: Placement) {
    document.getElementById(sectionDomId(id))?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    setActiveId(id);
  }

  // A clip picked in the side panel: its tile comes into view and lights up for a moment.
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);
  function showClip(key: string) {
    scrollRef.current?.querySelector<HTMLElement>(clipDomSelector(key))?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
    setFlashKey(key);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashKey(null), FLASH_MS);
  }

  // The clip playing in its tile. One at a time: only that tile holds a video.
  // `at` is its section when it started: a clip that leaves the report, or
  // whose section goes, stops. `via` "tile" hands its player the keyboard.
  const [playing, setPlaying] = useState<{ key: string; at: Placement; via: "tile" | "panel" } | null>(null);
  const clipByKey = useMemo(() => new Map(sections.flatMap((s) => s.clips.map((clip) => [clip.key, { clip, at: s.id }] as const))), [sections]);
  // Counts the side panel's clicks on the clip that is already open in its tile.
  const [playRequest, setPlayRequest] = useState(0);
  const livePlaying = playing && clipByKey.get(playing.key)?.at === playing.at ? playing : null;
  useEffect(() => {
    if (playing && !livePlaying) setPlaying(null);
  }, [playing, livePlaying]);

  const sourceOf = useCallback(
    (clip: ViewClip): ReportClipSource => {
      const m = matchLookup.get(clip.item.matchId);
      if (clip.kind === "custom") {
        return reportCustomClipSource({ item: clip.item, clip: clip.clip, events: m?.events ?? [], videoPath: localVideoPath(clip.item.matchId), syncPoint: m?.syncPoint ?? null });
      }
      return reportClipSource({
        item: clip.item,
        event: clip.event,
        videoPath: localVideoPath(clip.item.matchId),
        syncPoint: m?.syncPoint ?? null,
        preRoll,
        postRoll,
      });
    },
    [localVideoPath, matchLookup, preRoll, postRoll],
  );
  // The still each tile shows until it plays: the clip's first frame, from what it would play.
  const frameOf = useCallback((clip: ViewClip) => reportFirstFrame(sourceOf(clip)), [sourceOf]);
  const playingClip = livePlaying ? clipByKey.get(livePlaying.key)?.clip : undefined;
  const playingSource = useMemo(() => (playingClip ? sourceOf(playingClip) : null), [playingClip, sourceOf]);
  // The coach's drawings and slow motion, in the time of what the tile plays.
  const playingEffects = useMemo(
    () => (playingClip && playingSource ? reportClipEffects(playingClip.item, playingSource) : null),
    [playingClip, playingSource],
  );

  /** A click on a tile plays it there; a row in the side panel also brings the tile into view. */
  function playClip(key: string, via: "tile" | "panel") {
    const found = clipByKey.get(key);
    if (!found) return;
    if (via === "panel") showClip(key);
    if (livePlaying?.key === key) {
      // Already open: a row click resumes it if paused and plays it again if it ended (a playing clip carries on).
      if (via === "panel") setPlayRequest((n) => n + 1);
      return;
    }
    setPlaying({ key, at: found.at, via });
    setPanelPause((n) => n + 1);
    trackEvent("scouting_report_clip_played", { via, source: sourceOf(found.clip).kind });
  }

  function removeWithUndo(id: string) {
    const clips = sections.find((s) => s.id === id)?.clips.length ?? 0;
    removeSectionWithUndo(id, clips);
  }

  // ---------------------------------------------------------------------------
  // Add clips (docs/scouting-reports.md, "Adding clips")
  // ---------------------------------------------------------------------------

  // The section the sheet adds to while it is open (SORTED_BY_PLAYER: none, each clip goes to its player); null: closed.
  const [addTo, setAddTo] = useState<string | null>(null);
  const addToRef = useRef(addTo);
  addToRef.current = addTo;
  // Where the plays are shown: docked beside the report on a wide window, else the sheet over it.
  const [addMode, setAddMode] = useState<"panel" | "sheet">("sheet");
  const docked = addTo !== null && addMode === "panel";
  const windowWidth = useWindowWidth();
  // The Sections panel, the report's second sidebar: hidden and resized as the playlist browser is (⌘B, the
  // toolbar's button, its edge), only when the coach says: docking the plays leaves it as it is.
  const sectionsCollapsed = reportSections.useCollapsed();
  reportSections.useRegister();
  const [sectionsWidth, setSectionsWidthState] = useState(() => {
    try {
      const n = Number(localStorage.getItem(SECTIONS_WIDTH_KEY));
      return Number.isFinite(n) && n >= SECTIONS_WIDTH.min && n <= SECTIONS_WIDTH.max ? n : SECTIONS_WIDTH.default;
    } catch {
      return SECTIONS_WIDTH.default;
    }
  });
  const setSectionsWidth = (w: number) => {
    setSectionsWidthState(w);
    try {
      localStorage.setItem(SECTIONS_WIDTH_KEY, String(Math.round(w)));
    } catch {
      /* the width is only a convenience */
    }
  };
  // The panel narrower than the window allows: the sheet takes over, with the same target.
  useEffect(() => {
    if (docked && windowWidth < DOCK_MIN_WIDTH) setAddMode("sheet");
  }, [docked, windowWidth]);
  const browserRef = useRef<ClipBrowserHandle | null>(null);
  // The panel's preview and the report's own player never play at once.
  const [panelPause, setPanelPause] = useState(0);
  const stopReportClip = useCallback(() => setPlaying(null), []);
  const addSource = useReportAddClips(addTo !== null, playlist, draft?.team ?? null);
  const { activeOrgId } = useAuth();
  // What the sheet starts on, fixed when it opens: the opponent's games, or the section's player and their games.
  const [addStart, setAddStart] = useState<ClipBrowserStart | undefined>(undefined);
  // A player's section waits for their games (the sheet shows "Reading your games…"); each such open restarts the plays.
  const [pendingPlayer, setPendingPlayer] = useState<{ key: string; teamName: string } | null>(null);
  const [playerOpens, setPlayerOpens] = useState(0);
  const { playerGames, opponentGames, opponentNames } = addSource;
  // The library has games they played: those, on the player. None: the opponent's games, as from any section.
  const playerStart = useCallback(
    (key: string, ids: string[]): ClipBrowserStart =>
      ids.length > 0 ? { games: ids, teams: [], players: [key], firm: true } : { games: opponentGames, teams: opponentNames, players: [] },
    [opponentGames, opponentNames],
  );
  useEffect(() => {
    if (!pendingPlayer) return;
    const ids = playerGames(pendingPlayer.key, pendingPlayer.teamName);
    if (ids === null) return;
    setAddStart(playerStart(pendingPlayer.key, ids));
    setPendingPlayer(null);
  }, [pendingPlayer, playerGames, playerStart]);
  const sectionName = useCallback(
    (id: string) => {
      if (id === SORTED_BY_PLAYER) return "Sorted by player";
      const info = sectionInfo.get(id);
      if (!info) return "Section";
      return info.number ? `#${info.number} ${info.label}` : info.label;
    },
    [sectionInfo],
  );
  const openAddClips = useCallback(
    (sectionId: string | null) => {
      if (!props.addClips) return;
      const to = sectionId ?? SORTED_BY_PLAYER;
      const player = draft?.sections.find((s) => s.id === to)?.player;
      // The Player filter holds playerKey()s: a league person id, or a Profixio key as it is.
      const playerKey = player ? (player.id.startsWith("px:") ? player.id : `id:${player.id}`) : null;
      if (player && playerKey) {
        const known = playerGames(playerKey, player.teamName);
        if (known) setAddStart(playerStart(playerKey, known));
        setPendingPlayer(known ? null : { key: playerKey, teamName: player.teamName });
        setPlayerOpens((n) => n + 1);
      } else {
        setPendingPlayer(null);
        setAddStart({ games: addSource.opponentGames, teams: addSource.opponentNames, players: [] });
      }
      setPlaying(null);
      // Wide enough: the plays dock beside the report (already docked, only the target follows); else the sheet.
      const docked = addToRef.current !== null && addMode === "panel";
      if (!docked) setAddMode(window.innerWidth >= DOCK_MIN_WIDTH ? "panel" : "sheet");
      setAddTo(to);
      if (!docked) trackEvent("scouting_report_add_clips_opened", { from: sectionId === null ? "toolbar" : to === TEAM_SECTION ? "team" : player ? "player" : "section", docked: window.innerWidth >= DOCK_MIN_WIDTH });
    },
    [props.addClips, draft?.sections, addSource.opponentGames, addSource.opponentNames, addMode, playerGames, playerStart],
  );

  const addOptions = useMemo(
    () => [
      { id: SORTED_BY_PLAYER, label: "Sorted by player" },
      ...(layout?.sections ?? []).filter((s) => s.accepts).map((s) => ({ id: s.id, label: sectionName(s.id), hidden: s.hidden })),
    ],
    [layout, sectionName],
  );
  const addPlacement = useMemo(() => {
    const m = new Map<string, { id: string; label: string }>();
    for (const [key, at] of placeOf) m.set(key, { id: at, label: at === LEFT_OUT ? "Not in report" : sectionName(at) });
    return m;
  }, [placeOf, sectionName]);

  const handleAddClips = useCallback(
    async (clips: ReportItem[], info?: { already: number }) => {
      const add = props.addClips;
      const to = addToRef.current;
      if (!add || to === null) return;
      const outcome = await add.add(clips);
      if (!outcome) {
        toast.error("Couldn’t add the clips", { id: ADD_TOAST, description: "Check your connection and try again." });
        return;
      }
      if (outcome.clips.length === 0) return;
      const keys = outcome.clips.map(itemKey);
      const section = to === SORTED_BY_PLAYER ? null : to;
      apply((d) => placeClips(d, keys, section, outcome.events, outcome.customClips));
      const noun = keys.length === 1 ? "1 clip" : `${keys.length} clips`;
      const already = info?.already ?? 0;
      toast(section ? `${noun} added to ${sectionName(section)}` : `${noun} added`, {
        id: ADD_TOAST,
        // Sonner's own description grey is unreadable on the dark themes.
        description: already > 0 ? <span className="text-muted-foreground">{`${already} ${already === 1 ? "was" : "were"} already there.`}</span> : undefined,
        action: {
          label: "Undo",
          onClick: () => {
            void add.remove(keys).then((ok) => {
              if (!ok) {
                toast.error("Couldn’t take the clips out", { id: ADD_TOAST, description: "Check your connection and try again." });
                return;
              }
              apply((d) => keys.reduce(clearPlacement, d));
            });
          },
        },
      });
      trackEvent("scouting_report_clips_added", { clips: keys.length, to: section === null ? "sorted" : section === TEAM_SECTION ? "team" : draft?.sections.some((s) => s.id === section) ? "player" : "section" });
    },
    [props.addClips, apply, sectionName, draft?.sections],
  );

  const addLookup = useMemo(() => new Map((addSource.games ?? []).map((m) => [m.id, m])), [addSource.games]);

  const addTarget = useMemo((): ClipBrowserTarget | undefined => {
    if (addTo === null) return undefined;
    return {
      name: effectiveTitleOf(draft, playlist.name),
      options: addOptions,
      value: addTo,
      // At once in the ref too: the row menu's Add to section changes the target and adds in one go.
      onChange: (id: string) => {
        addToRef.current = id;
        setAddTo(id);
      },
      placement: addPlacement,
      // The target as it is when the move lands: a drop on a section sets it first.
      onMove: (keys) => moveClipsTo(keys, addToRef.current ?? addTo, null, "add_clips"),
      onRemove: (key) => moveClipsTo([key], LEFT_OUT, null, "add_clips"),
    };
  }, [addTo, draft, playlist.name, addOptions, addPlacement, moveClipsTo]);

  // Plays dragged from the docked panel onto a section of the document land there (and the panel adds there next).
  const accepting = useMemo(() => new Set((layout?.sections ?? []).filter((x) => x.accepts).map((x) => x.id)), [layout]);
  const [dropAt, setDropAt] = useState<{ id: string; top: number; height: number } | null>(null);
  /** The section under a drag, if plays can go there, with its box in the scroll area's coordinates. */
  const sectionUnder = (e: React.DragEvent): { id: string; top: number; height: number } | null => {
    if (!docked || !e.dataTransfer.types.includes(PLAYS_DRAG_TYPE)) return null;
    const el = (e.target as Element | null)?.closest<HTMLElement>("[data-section-id]");
    const scroller = scrollRef.current;
    const id = el?.dataset.sectionId;
    if (!el || !scroller || !id || !accepting.has(id)) return null;
    const box = el.getBoundingClientRect();
    const frame = scroller.getBoundingClientRect();
    return { id, top: box.top - frame.top + scroller.scrollTop - 8, height: box.height + 16 };
  };
  function onPlaysDragOver(e: React.DragEvent) {
    const at = sectionUnder(e);
    if (!at) {
      if (dropAt) setDropAt(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (dropAt?.id !== at.id || dropAt.top !== at.top || dropAt.height !== at.height) setDropAt(at);
  }
  function onPlaysDragLeave(e: React.DragEvent) {
    // Leaving for a child is not leaving.
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    setDropAt(null);
  }
  function onPlaysDrop(e: React.DragEvent) {
    const at = sectionUnder(e);
    setDropAt(null);
    if (!at) return;
    e.preventDefault();
    dropPlays(at.id, readPlaysDrag(e.dataTransfer));
  }
  /** Plays dropped on a section, in the document or the Sections panel: they go there, and the panel adds there from now on. */
  function dropPlays(id: Placement, keys: string[]) {
    if (keys.length === 0 || !accepting.has(id)) return;
    addToRef.current = id;
    setAddTo(id);
    browserRef.current?.addKeys(keys);
  }

  // ---------------------------------------------------------------------------
  // Sharing
  // ---------------------------------------------------------------------------

  const [shareOpen, setShareOpen] = useState(false);
  const liveReport = isLiveReport(myReport) ? myReport : null;
  const effectiveTitle = draft?.title ?? playlist.name;
  const effectiveOpponent = draft ? (draft.opponent ?? defaultOpponent(draft)) : null;
  // How they play and Their games as they are now, for a report started from a team.
  const season = useReportSeason(draft?.team);
  // What the page would say now, to compare with what was shared. Built only while it matters.
  const built = useMemo(() => {
    if (!draft || (!shareOpen && !liveReport)) return null;
    return buildScoutingReport({
      draft,
      playlist: { items },
      eventByKey,
      matchLabel: (id) => matchLookup.get(id)?.title ?? "",
      title: effectiveTitle,
      opponent: effectiveOpponent,
      labelsByKey: props.labelNamesByClip,
      photos,
      season,
      customClips,
      gameFor: (id) => matchLookup.get(id),
    });
  }, [draft, shareOpen, liveReport, items, eventByKey, customClips, matchLookup, effectiveTitle, effectiveOpponent, props.labelNamesByClip, photos, season]);
  // The last one stays for the share sheet's closing animation.
  const lastBuilt = useRef(built);
  if (built) lastBuilt.current = built;
  const shownBuilt = built ?? lastBuilt.current;
  // A rename since sharing counts: the link keeps the title it was shared with until it is updated.
  const stale = !!liveReport && !!built && changedSinceSharing(liveReport, { contentKey: built.contentKey, title: effectiveTitle });
  const summary = useMemo(() => {
    const rows = draft ? reportOutline(draft, items, eventByKey, customClips) : [];
    const players = rows.filter((r) => /^p\d+$/.test(r.id));
    return { players: players.length, clips: rows.reduce((n, r) => n + r.clips, 0), empty: players.filter((r) => !r.note && r.clips === 0).length };
  }, [draft, items, eventByKey, customClips]);

  const { autoOpenShare, onAutoShared, onRefreshReport, shareDisabledReason } = props;
  useEffect(() => {
    if (!autoOpenShare || status !== "ready" || !draft) return;
    onAutoShared?.();
    if (shareDisabledReason) return;
    onRefreshReport();
    setShareOpen(true);
  }, [autoOpenShare, status, draft, onAutoShared, onRefreshReport, shareDisabledReason]);

  const run = useCallback((a: ScoutingReportRun) => (draft ? props.runReport(draft, a, season) : Promise.reject(new Error("No report"))), [draft, props, season]);

  // ---------------------------------------------------------------------------
  // Edit clip (docs/scouting-reports.md, "The report's clips")
  // ---------------------------------------------------------------------------

  // The clip the Edit clip sheet is on; null: closed.
  const [editKey, setEditKey] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const noPatch = useCallback(() => {}, []);
  const clipEdit = useClipEdit(playlist.id, props.patchClip ?? noPatch);
  const openClip = useCallback(
    (key: string) => {
      if (!props.patchClip) return onOpenClip(key);
      // One player at a time: the tile's and the docked plays' preview stop for the sheet's.
      setPlaying(null);
      setPanelPause((n) => n + 1);
      setEditKey(key);
    },
    [props.patchClip, onOpenClip],
  );
  // ‹ and › go through the report's clips as it reads, hidden sections too.
  const readingOrder = useMemo(() => sections.flatMap((s) => s.clips.map((c) => c.key)), [sections]);
  const editIndex = editKey ? readingOrder.indexOf(editKey) : -1;
  const editClip = useMemo(() => (editKey ? items.find((i): i is ReportItem => isReportItem(i) && itemKey(i) === editKey) ?? null : null), [items, editKey]);
  const editOwn = useMemo(() => {
    if (editClip?.type !== "custom") return undefined;
    const clip = customClips.get(editClip.clipId);
    return clip ? { clip, ...ownWords(editClip, clip) } : undefined;
  }, [editClip, customClips, ownWords]);
  // The clip went (an Undo elsewhere, another window): the sheet closes.
  useEffect(() => {
    if (editKey && !editClip) setEditKey(null);
  }, [editKey, editClip]);
  const editAt = editKey ? placeOf.get(editKey) : undefined;

  // ---------------------------------------------------------------------------
  // Presenting (report-presenter.tsx): the clips one after another in full screen
  // ---------------------------------------------------------------------------

  const [presenting, setPresenting] = useState<{ scope: PresenterScope; start: PresenterStart; announce: boolean } | null>(null);
  // What the presentation goes through: the sections with clips (a hidden one only when it was started from),
  // each clip with what it plays, as its tile would.
  const presented = useMemo((): PresenterSectionView[] => {
    if (!presenting) return [];
    return presenterSections(sections, presenting.start.sectionId).map((s) => ({
      id: s.id,
      title: sectionName(s.id),
      entries: s.clips.map((clip) => {
        const source = sourceOf(clip);
        const event = clip.kind === "play" ? clip.event : null;
        return {
          key: clip.key,
          source,
          effects: reportClipEffects(clip.item, source),
          note: clip.item.note?.trim() ?? "",
          title: event ? eventLabel(event) : clip.kind === "custom" ? clip.title : "",
          when: event ? `${periodLabel(event.period)} · ${formatGameClock(event.gameClockTime).replace(/^0/, "")}` : clip.kind === "custom" ? clip.when : "",
          frame: reportFirstFrame(source),
        };
      }),
    }));
  }, [presenting, sections, sectionName, sourceOf]);

  /**
   * Starts the presentation: a section (its ▶, or a playing tile's full screen from that clip and where it stood),
   * or the whole report from its first section. The tile's own player stops: one video at a time.
   */
  const present = useCallback(
    (scope: PresenterScope, sectionId: Placement | null, from?: { key: string; at: number | null }, via: "heading" | "panel" | "tile" | "toolbar" | "menu" = "heading") => {
      const candidates = presenterSections(sections, sectionId);
      const startId = sectionId ?? candidates[0]?.id;
      const order = candidates.map((s) => ({ id: s.id, clips: s.clips.map((c) => ({ key: c.key, playable: sourceOf(c).kind !== "none" })) }));
      const spot = startId ? presenterStart(order, scope, startId, from?.key ?? null) : null;
      if (!startId || !spot) {
        toast("Nothing in this report can play on this computer.", { description: "The games’ videos aren’t here, and the clips haven’t been shared yet." });
        return;
      }
      setPlaying(null);
      setPanelPause((n) => n + 1);
      setPresenting({ scope, start: { sectionId: startId, clipKey: from?.key ?? null, at: from?.at ?? null }, announce: !from });
      trackEvent("scouting_report_presented", { scope, via, sections: scope === "report" ? candidates.length : 1 });
    },
    [sections, sourceOf],
  );

  /** Leaving the presentation: the report shows the tile it ended on, lit for a moment, with the keyboard on it. */
  const endPresenting = useCallback((lastKey: string | null) => {
    setPresenting(null);
    if (!lastKey) return;
    requestAnimationFrame(() => {
      showClip(lastKey);
      scrollRef.current?.querySelector<HTMLElement>(`${clipDomSelector(lastKey)} button[aria-label^="Play "]`)?.focus({ preventScroll: true });
    });
  }, []);

  // View › Enter Full Screen Player (⌘⇧F) on the report's own page (in the editor's Report view it stays the
  // editor's player's): the playing clip's section from that clip, else the whole report. While presenting, the
  // presentation hears it (and leaves).
  const ownPage = !!props.back;
  const presentRef = useRef({ present, livePlaying, clipByKey, presenting });
  presentRef.current = { present, livePlaying, clipByKey, presenting };
  useEffect(() => {
    if (!ownPage) return;
    const onToggle = () => {
      const { present, livePlaying, clipByKey, presenting } = presentRef.current;
      if (presenting) return;
      const at = livePlaying ? clipByKey.get(livePlaying.key)?.at : undefined;
      if (livePlaying && at) present("section", at, { key: livePlaying.key, at: null }, "menu");
      else present("report", null, undefined, "menu");
    };
    window.addEventListener("player-fullscreen-toggle", onToggle);
    return () => window.removeEventListener("player-fullscreen-toggle", onToggle);
  }, [ownPage]);

  // ---------------------------------------------------------------------------
  // Keys
  // ---------------------------------------------------------------------------

  // No container: the toolbar sits outside the view's own box. The scope still yields to open dialogs.
  useKeyScope("report", true);
  useHotkeys("report", (e) => {
    // ⌘Z / ⇧⌘Z for the report's structure; a text field keeps its own (useHotkeys skips fields).
    // ⌘⇧↑ / ⌘⇧↓ move the section shown in the outline (a player within the players, any other among the sections).
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && draft && activeId) {
      e.preventDefault();
      const dir = e.key === "ArrowUp" ? -1 : 1;
      const player = draft.sections.findIndex((x) => x.id === activeId);
      if (player >= 0) apply((d) => moveSection(d, activeId, player + dir), "Move player");
      else moveBlockBy(activeId, dir);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      const done = k === "z" ? stepHistory(e.shiftKey ? "redo" : "undo") : k === "y" && !IS_MACOS && !e.shiftKey ? stepHistory("redo") : false;
      if (done) e.preventDefault();
      return;
    }
    if (e.key === "Escape" && !pickerOpen && !shareOpen && (addTo === null || docked) && editKey === null) {
      e.preventDefault();
      // The playing clip stops first, then the selection goes, then the docked plays, then the view.
      if (livePlaying) setPlaying(null);
      else if (selected.size > 0) selectClips(new Set(), null);
      else if (docked) setAddTo(null);
      else onBack();
    }
  });

  // The document's sections: hide, move, take out and add, each with its Undo.
  const blockName = (id: string) => {
    const b = draft ? blocksOf(draft).find((x) => x.id === id) : undefined;
    if (!b) return "Section";
    return b.kind === "players" ? "Players to stop" : reportSectionTitle(b.kind, b.title);
  };
  const blockHidden = (id: string, hidden: boolean) => {
    const name = blockName(id);
    applyWithUndo((d) => setBlockHidden(d, id, hidden), hidden ? `Hide ${name}` : `Show ${name}`, hidden ? `${name} hidden from players` : `${name} shown to players`);
    trackEvent("scouting_report_section_hidden", { section: blocksOf(draft!).find((b) => b.id === id)?.kind ?? "custom", hidden });
  };
  const moveBlockTo = (id: string, before: string | null) => apply((d) => moveBlockBefore(d, id, before), `Move ${blockName(id)}`);
  /** Rename from the Sections panel: the name is edited where it reads, as the section's heading. */
  const renameBlock = (id: string) => {
    scrollTo(id);
    requestAnimationFrame(() => {
      const field = document.getElementById(`${sectionDomId(id)}-h`);
      if (field instanceof HTMLInputElement) {
        field.focus({ preventScroll: true });
        field.select();
      }
    });
  };
  const moveBlockBy = (id: string, dir: -1 | 1) => {
    if (!draft) return;
    const at = blocksOf(draft).findIndex((b) => b.id === id);
    if (at < 0) return;
    apply((d) => moveBlock(d, id, at + dir), `Move ${blockName(id)}`);
  };
  const removeBlockWithUndo = (id: string) => {
    const name = blockName(id);
    applyWithUndo((d) => removeBlock(d, id), `Remove ${name}`, `${name} removed`);
  };
  const addBlockOf = (kind: ReportBlockKind) => {
    let added: string | null = null;
    apply((d) => {
      const next = addBlock(d, kind);
      added = next === d ? null : (blocksOf(next).at(-1)?.id ?? null);
      return next;
    }, "Add section");
    trackEvent("scouting_report_section_added", { section: kind });
    if (added) setTimeout(() => scrollTo(added!), 0);
  };

  // Delete report: asked first, as it can't be undone (DeleteReportDialog).
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const confirmDelete = () => {
    if (!props.onDeleteReport || deleting) return;
    setDeleting(true);
    props.onDeleteReport()
      .catch(() => toast.error("Couldn’t delete the report. Try again."))
      .finally(() => {
        setDeleting(false);
        setDeleteOpen(false);
      });
  };
  const ownClips = isReportClips(playlist);

  // Save as playlist: a playlist the coach sees, with a copy of what the report shows, in its order.
  const navigate = useNavigate();
  const savingAsPlaylist = useRef(false);
  const saveAsPlaylist = () => {
    if (!draft || savingAsPlaylist.current) return;
    const clips = reportAsPlaylistClips(draft, items, eventByKey, customClips);
    if (clips.length === 0) {
      toast("This report has no clips to save yet");
      return;
    }
    savingAsPlaylist.current = true;
    saveReportAsPlaylist(effectiveTitleOf(draft, playlist.name), clips, { orgId: playlist.orgId ?? activeOrgId ?? null })
      .then((id) =>
        toast(`Saved as a playlist with ${clips.length === 1 ? "1 clip" : `${clips.length} clips`}`, {
          action: { label: "Open", onClick: () => navigate("/playlists", { state: { restore: { playlistId: id } } }) },
        }),
      )
      .catch(() => toast.error("Couldn’t save the playlist. Check your connection and try again."))
      .finally(() => {
        savingAsPlaylist.current = false;
      });
  };

  const saveCaption =
    status === "saving" ? "Saving…" : status === "error" ? "Not saved" : status === "ready" && !isNew ? "Saved" : null;
  const shareLabel = liveReport ? (stale ? "Changed since sharing" : "Shared") : "Share";

  const toolbar = (
    <Toolbar
      variant="static"
      back={props.back}
      leading={
        props.back ? undefined : <PlaylistViewSwitch value="report" onChange={(v) => v === "clips" && onBack()} sharedStatus={liveReport ? sharedStatusLabel(liveReport) : null} />
      }
      title={playlist.name}
      subtitle="Scouting report"
      actions={
        <>
          {saveCaption && <span className={cn("text-caption text-muted-foreground", status === "error" && "text-destructive")}>{saveCaption}</span>}
          {/* A report made on a playlist the coach keeps: that playlist, in the editor. A report's own clips are edited here. */}
          {props.onEditClips && !ownClips && (
            <Button variant="ghost" size="sm" onClick={props.onEditClips}>
              Edit clips
            </Button>
          )}
          {props.addClips && (
            <Button
              variant="outline"
              size="sm"
              // Docked, the button shows and hides the plays beside the report, as an inspector's does.
              aria-pressed={docked}
              className={cn(docked && "bg-fill-2")}
              onClick={() => (docked ? setAddTo(null) : openAddClips(null))}
              disabled={!draft}
            >
              <Plus />
              Add clips
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={openPicker} disabled={!draft}>
            <UserPlus />
            Add players
          </Button>
          <Button variant="outline" size="sm" onClick={() => present("report", null, undefined, "toolbar")} disabled={!draft || clipCount === 0}>
            <Play className="fill-current" />
            Play report
          </Button>
          <Button
            size="sm"
            onClick={() => {
              // Read the report again so the sheet's open count is fresh each time it opens.
              props.onRefreshReport();
              setShareOpen(true);
            }}
            disabled={!draft || !!props.shareDisabledReason}
            title={props.shareDisabledReason ?? undefined}
          >
            {liveReport && <span aria-hidden className={cn("size-1.5 rounded-full", stale ? "bg-warning" : "bg-success")} />}
            {shareLabel}
          </Button>
          {props.onDeleteReport && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="More">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onSelect={() => void starter.duplicate(playlist.id, "report")} disabled={!draft || starter.busy}>
                  Duplicate report
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={saveAsPlaylist} disabled={!draft}>
                  Save as playlist
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteOpen(true)}>
                  Delete report…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      }
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {props.toolbarSlot ? createPortal(toolbar, props.toolbarSlot) : props.back ? toolbar : null}
      {presenting && presented.length > 0 && (
        <ReportPresenter sections={presented} scope={presenting.scope} start={presenting.start} announceStart={presenting.announce} onClose={endPresenting} />
      )}
      <div className="flex min-h-0 flex-1">
          <BrowserColumn
            collapsed={sectionsCollapsed}
            width={sectionsWidth}
            limits={SECTIONS_WIDTH}
            name="sections"
            showLabel="Show sections"
            onWidthChange={setSectionsWidth}
            onCollapse={() => reportSections.setCollapsed(true)}
            onExpand={(w) => {
              setSectionsWidth(w);
              reportSections.setCollapsed(false);
            }}
          >
            {layout && draft ? (
          <ReportOutline
            layout={layout}
            sectionInfo={sectionInfo}
            clipInfo={clipInfo}
            collapsed={collapsed}
            onToggleCollapsed={toggleCollapsed}
            activeId={activeId}
            selected={selected}
            anchor={anchor}
            onSelectionChange={selectClips}
            reducedMotion={reducedMotion}
            onShowSection={scrollTo}
            onShowClip={showClip}
            onPlayClip={(key) => playClip(key, "panel")}
            onMoveSection={(id, to) => apply((d) => moveSection(d, id, to), "Move player")}
            onRemoveSection={removeWithUndo}
            onMoveClips={moveClipsTo}
            onNudgeClips={nudge}
            onIncludeClips={include}
            onOpenClip={openClip}
            onDeleteClips={clipDelete ? (keys, via) => deleteClips(keys, via === "keys" ? "keys" : "panel") : undefined}
            onAddPlayers={openPicker}
            onBlockHidden={blockHidden}
            onMoveBlock={moveBlockBy}
            onMoveBlockTo={moveBlockTo}
            onRemoveBlock={removeBlockWithUndo}
            draft={draft}
            onAddBlock={addBlockOf}
            onAddClips={props.addClips ? openAddClips : undefined}
            addingTo={docked && addTo !== SORTED_BY_PLAYER ? addTo : null}
            onDropPlays={docked ? dropPlays : undefined}
            onRename={renameBlock}
            onPresent={(id) => present("section", id, undefined, "panel")}
          />
            ) : null}
          </BrowserColumn>
        <ResizablePanelGroup direction="horizontal" autoSaveId="report-plays" className="min-w-0 flex-1">
        <ResizablePanel id="report" minSize="40">
        <div
          ref={scrollRef}
          data-report-scroll
          className="relative h-full min-w-0 overflow-y-auto overscroll-y-contain"
          onDragOver={onPlaysDragOver}
          onDragLeave={onPlaysDragLeave}
          onDrop={onPlaysDrop}
        >
          {/* Where dragged plays would land: the section under the pointer, outlined. */}
          {dropAt && <div aria-hidden className="pointer-events-none absolute inset-x-4 z-10 rounded-window ring-2 ring-selection" style={{ top: dropAt.top, height: dropAt.height }} />}
          {draft ? (
            <>
              <ReportDocument
                draft={draft}
                sections={sections}
                playlistName={playlist.name}
                defaultOpponent={defaultOpponent(draft)}
                isMultiMatch={props.isMultiMatch}
                matchLookup={matchLookup}
                labels={props.labels}
                clipAssignments={props.clipAssignments}
                games={clipGames}
                leagues={leagues}
                statsLoading={statsLoading}
                statsFailed={statsFailed}
                statsContextOf={statsContextOf}
                photos={photos}
                onTitle={(t) => {
                  if ((draft.title ?? "") === t.trim()) return;
                  apply((d) => setTitle(d, t));
                  props.onRenamed?.(t);
                }}
                focusTitle={props.focusTitle}
                onOpponent={(o) => apply((d) => setOpponent(d, o))}
                onIntro={(i) => apply((d) => setIntro(d, i))}
                onNote={(id, n) => apply((d) => setNote(d, id, n))}
                onNumber={(id, n) => {
                  // Words, like a note: the field's Esc puts it back, and the report's ⌘Z is for its structure.
                  if (apply((d) => setSectionNumber(d, id, n))) trackEvent("scouting_report_number_changed", { cleared: n.trim() === "" });
                }}
                onStats={(id, s) => apply((d) => setStats(d, id, s))}
                onRetryStats={retryStats}
                leftOutCount={layout?.leftOut.length ?? 0}
                selected={selected}
                flashKey={flashKey}
                playingKey={livePlaying?.key ?? null}
                playingSource={playingSource}
                playingEffects={playingEffects}
                frameOf={frameOf}
                focusPlayer={livePlaying?.via === "tile"}
                playRequest={playRequest}
                onPlayClip={(key) => playClip(key, "tile")}
                onStopClip={() => setPlaying(null)}
                onPresent={(id, from) => present("section", id, from, from ? "tile" : "heading")}
                onMoveClips={(keys, to) => moveClipsTo(keys, to, null, "menu")}
                onOpenClip={openClip}
                onDeleteClips={clipDelete ? (keys) => deleteClips(keys, "tile") : undefined}
                onRemoveSection={removeWithUndo}
                season={season}
                hasTeam={!!draft.team}
                onBlockText={(id, t) => apply((d) => setBlockText(d, id, t))}
                onBlockTitle={(id, t) => apply((d) => setBlockTitle(d, id, t))}
                onBlockHidden={blockHidden}
                onMoveBlock={moveBlockBy}
                onRemoveBlock={removeBlockWithUndo}
                onAddBlock={addBlockOf}
                onAddClips={props.addClips ? openAddClips : undefined}
              />
            </>
          ) : status === "error" ? (
            <div className="flex flex-col items-start gap-3 px-8 py-10">
              <p className="text-body text-foreground">Couldn’t open the report. Check the connection and try again.</p>
              <Button variant="outline" size="sm" onClick={reload}>
                Try again
              </Button>
            </div>
          ) : (
            <p className="px-8 py-10 text-callout text-muted-foreground">Opening the report…</p>
          )}
        </div>
        </ResizablePanel>
        {docked && props.addClips && (
          <>
            <ResizableHandle />
            <ResizablePanel id="plays" defaultSize="38" minSize="320px" maxSize="55">
              <div role="complementary" aria-label="Plays" className="h-full bg-background">
                {addSource.games && !pendingPlayer ? (
                  <ClipBrowserPanel
                    key={playerOpens}
                    layout="panel"
                    handleRef={browserRef}
                    onClose={() => setAddTo(null)}
                    onPlay={stopReportClip}
                    pauseSignal={panelPause}
                    matches={addSource.games}
                    matchLookup={addLookup}
                    playlist={playlist}
                    onAddClips={(clips, info) => handleAddClips(clips, info)}
                    customClips
                    playlistSource
                    activeOrgId={activeOrgId}
                    labels={props.labels}
                    labelAssignments={props.clipAssignments as Map<string, Set<string>>}
                    labelHandlers={props.addClips.labelHandlers}
                    onNeedLabels={props.addClips.ensureLabels}
                    videoStatusByMatch={addSource.videoStatus}
                    target={addTarget}
                    start={addStart}
                  />
                ) : (
                  <AddClipsLoading docked failed={addSource.failed} onClose={() => setAddTo(null)} />
                )}
              </div>
            </ResizablePanel>
          </>
        )}
        </ResizablePanelGroup>
      </div>

      {props.addClips && (
        <Sheet open={addTo !== null && addMode === "sheet"} onOpenChange={(open) => !open && setAddTo(null)}>
          {/* As in the editor: only a press on the dim scrim closes it, never an Undo on a toast. */}
          <SheetContent
            onInteractOutside={(e) => {
              const t = e.detail.originalEvent.target;
              if (!(t instanceof Element && t.closest('[data-slot="sheet-overlay"]'))) e.preventDefault();
            }}
          >
            {addSource.games && !pendingPlayer ? (
              <ClipBrowserPanel
                key={playerOpens}
                matches={addSource.games}
                matchLookup={addLookup}
                playlist={playlist}
                onAddClips={(clips, info) => handleAddClips(clips, info)}
                customClips
                playlistSource
                activeOrgId={activeOrgId}
                labels={props.labels}
                labelAssignments={props.clipAssignments as Map<string, Set<string>>}
                labelHandlers={props.addClips.labelHandlers}
                onNeedLabels={props.addClips.ensureLabels}
                videoStatusByMatch={addSource.videoStatus}
                target={addTarget}
                start={addStart}
              />
            ) : (
              <AddClipsLoading failed={addSource.failed} onClose={() => setAddTo(null)} />
            )}
          </SheetContent>
        </Sheet>
      )}

      {props.patchClip && props.addClips && (
        <Sheet open={editKey !== null} onOpenChange={(open) => !open && setEditKey(null)}>
          <SheetContent
            className="max-w-[960px]"
            // Draw and Trim take Esc first, as in the editor.
            onEscapeKeyDown={(e) => editBusy && e.preventDefault()}
            onInteractOutside={(e) => {
              const t = e.detail.originalEvent.target;
              if (editBusy || !(t instanceof Element && t.closest('[data-slot="sheet-overlay"]'))) e.preventDefault();
            }}
          >
            {editClip && (
              <ReportClipEditor
                playlistId={playlist.id}
                clip={editClip}
                event={eventByKey.get(itemKey(editClip))}
                own={editOwn}
                match={matchLookup.get(editClip.matchId)}
                leagues={leagues}
                videoPath={localVideoPath(editClip.matchId)}
                sectionLabel={editAt === undefined ? null : editAt === LEFT_OUT ? "Not in report" : sectionName(editAt)}
                position={editIndex >= 0 ? { index: editIndex, total: readingOrder.length } : null}
                onPrev={editIndex > 0 ? () => setEditKey(readingOrder[editIndex - 1]) : null}
                onNext={editIndex >= 0 && editIndex < readingOrder.length - 1 ? () => setEditKey(readingOrder[editIndex + 1]) : null}
                preRoll={preRoll}
                postRoll={postRoll}
                labels={props.labels}
                assigned={props.clipAssignments.get(itemKey(editClip)) ?? NO_LABELS}
                labelHandlers={props.addClips.labelHandlers}
                edit={clipEdit}
                onDone={() => setEditKey(null)}
                onBusyChange={setEditBusy}
              />
            )}
          </SheetContent>
        </Sheet>
      )}

      <DeleteReportDialog
        target={deleteOpen ? { title: effectiveTitleOf(draft, playlist.name), playlistName: playlist.name, ownClips, status: liveReport ? "live" : "draft" } : null}
        deleting={deleting}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={confirmDelete}
      />

      <ReportPlayerPicker open={pickerOpen} onOpenChange={setPickerOpen} rows={leaderRowsAll} inReport={taken} noted={noted} initialTicked={initialTicked} loading={seasonsLoading} onConfirm={handlePicked} />

      {draft && shownBuilt && (
        <ScoutingReportDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          summary={summary}
          contentKey={shownBuilt.contentKey}
          title={effectiveTitle}
          existing={myReport}
          onExistingChange={props.onRefreshReport}
          onOtherReportStopped={props.onOtherReportStopped}
          playlistId={playlist.id}
          plan={props.plan}
          onUpgrade={props.onUpgrade}
          run={run}
        />
      )}
    </div>
  );
});

const NO_LABELS: ReadonlySet<string> = new Set();

/** From this window width the plays dock beside the report; narrower, they open as a sheet over it. */
const DOCK_MIN_WIDTH = 1100;

/** The window's width, as it changes. */
const SECTIONS_WIDTH = { default: 288, min: 220, max: 440 } as const;
const SECTIONS_WIDTH_KEY = "scoutable_report_sections_width";

function useWindowWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setWidth(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return width;
}

/** The Add clips sheet before the library is in, or when it couldn't be read. */
function AddClipsLoading({ failed, onClose, docked = false }: { failed: boolean; onClose: () => void; docked?: boolean }) {
  const message = failed ? "Couldn’t read your games." : "Reading your games…";
  return (
    <div className="flex h-full flex-col">
      {docked ? (
        <div className="px-4 pt-3 pb-3">
          <h2 className="text-headline text-foreground">Plays</h2>
          <p className="text-callout text-muted-foreground">{message}</p>
        </div>
      ) : (
        <div className="px-5 pt-4 pb-3">
          <SheetTitle>Add clips</SheetTitle>
          <SheetDescription>{message}</SheetDescription>
        </div>
      )}
      {failed && (
        <div className="px-5">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </div>
  );
}
