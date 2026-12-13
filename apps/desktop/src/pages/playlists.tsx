import { PlaysCountLine } from "@/components/plays/plays-count-line";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAuth } from "@/lib/auth-context";
import { trackEvent } from "@/lib/analytics";
import { announcePlaylistsChanged } from "@/lib/playlist-events";
import { afterSyncChange, CLIPS_PATCHED_EVENT, isSyncRefreshRunning, type ClipPatch } from "@/lib/sync-change";
import { describeShift, SyncFixPanel } from "@/components/editor/sync-fix-sheet";
import { joinNames, quartersMoved, type SyncFixScope } from "@scoutable/shared/lib/sync-reach";
import { sameSyncPoint, videoLooksCut } from "@scoutable/shared/lib/period-sync";
import { Sentry } from "@/lib/sentry";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Share2,
  Users,
  Info,
  ListFilter,
  ListPlus,
  ListVideo,
  MoreHorizontal,
  Plus,
  PenLine,
  Scissors,
  Snail,
  Tag,
  VideoOff,
  X,
  Pencil,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { VideoPlaceholder } from "@/components/video-placeholder";
import { togglePlayerMuted } from "@/lib/player-sound";
import { CardImage } from "@/components/editor/card-image";
import { ClipCaption } from "@/components/player/clip-caption";
import { DrawingLayer } from "@/components/player/drawing-layer";
import { DrawOverlay } from "@/components/editor/draw-overlay";
import { DrawBar } from "@/components/editor/draw-bar";
import { SlowBar } from "@/components/editor/slow-bar";
import { useDrawSession } from "@/components/editor/use-draw-session";
import { useClipEffects, type EffectDrawing } from "@/lib/use-clip-effects";
import { drawingStep, HOLD_DEFAULT, withDrawing, type ClipDrawing } from "@scoutable/shared/lib/clip-drawing";
import {
  SLOW_MAX_LENGTH,
  clampSlowLength,
  slowAtPlayhead,
  slowRoom as slowRoomIn,
  slowStartingAt,
  type SlowRate,
  type SlowSection,
  type SlowSpan,
} from "@scoutable/shared/lib/clip-timeline";
import { ClipNoteField } from "@/components/editor/clip-note-field";
import { StatsCardInspector } from "@/components/editor/stats-card-inspector";
import type { ScoutingReportRun } from "@/components/editor/scouting-report-dialog";
import { ReportView } from "@/components/report/report-view";
import { generateScoutingReport, type GenerateOutcome } from "@/lib/scouting-report";
import type { ReportSeasonSnapshot } from "@scoutable/shared/lib/scouting-report";
import { reportPath, type ReportPageState } from "@/pages/report";
import { getReportDraft } from "@/lib/report-drafts-db";
import { createReportFromPlaylist } from "@/lib/team-report";
import { getMyScoutingReport, type MyScoutingReport } from "@/lib/scouting-reports-db";
import { isLiveReport, sharedStatusLabel } from "@scoutable/shared/lib/scouting-reports-db";
import { defaultOpponent, type ReportDraft } from "@scoutable/shared/lib/report-draft";
import { reportGameVideo } from "@scoutable/shared/lib/report-clip-source";
import { addClipsGames } from "@scoutable/shared/lib/archived-games";
import { dropFuture, emptyHistory, itemsDiff, materialize, pasteIndexAfter, pasteItems, recordEdit, restoreItems, takeRedo, takeUndo, type History, type ItemsEdit } from "@scoutable/shared/lib/playlist-history";
import { customClipKey, parseClipKey } from "@scoutable/shared/lib/clip-key";
import { buildGameTimeline } from "@scoutable/shared/lib/game-timeline";
import { placeTimeouts, placeWhistles, possessionAround } from "@scoutable/shared/lib/possession";
import { findItem, isItemOf, refKey, type ClipRef } from "@scoutable/shared/lib/clip-ref";
import { customClipPeopleWords, customItemOffsets, customItemWindow, keyPlayOf, type CustomClip } from "@scoutable/shared/lib/custom-clip";
import { clockWords, customClipTitle, gameClockAt, lengthWords, type ClockPlay, type ClockWhistle } from "@scoutable/shared/lib/clip-composer";
import { customClipMatches } from "@scoutable/shared/lib/game-list";
import { listCustomClipsByIds } from "@/lib/custom-clips-db";
import { customClipsEnabled } from "@/lib/release-flags";
import { updateCustomItem, updateItem } from "@/lib/playlists-db";
import { failedSidebarStep, nextHistoryStep, recordSidebarEdit, takeSidebarStep, type SidebarEdit } from "@scoutable/shared/lib/sidebar-history";
import { cardInsertKey, groupItems, insertBefore, newTextCard, ungroupItems, type CardPlace } from "@scoutable/shared/lib/playlist-edits";
import { IS_MACOS } from "@/lib/platform";
import { fallbackText, pickDefaultPlayer, type StatsCardPlayer, type StatsCardSpec } from "@scoutable/shared/lib/stats-card";
import { leagueSeasonsOf, loadGameStats, loadSeasonPlayer, makeGameCard, makeSeasonCard, seasonOf, statsKindOf, type GameStats } from "@/lib/stats-card-data";
import { useLeagues } from "@/lib/use-leagues";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { listMatchesLight, listMatchesByIds, listEventsForMatchesChecked, listFolders, createFolder, updateFolder, deleteFolder, updateSyncPoint, updateVideoUrl } from "@/lib/matches-db";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { probeMatches, probeVideoDuration, type VideoFileStatus } from "@/lib/video-probe";
import { usePlayerFullscreen } from "@/lib/use-player-fullscreen";
import { cn } from "@/lib/utils";
import { listPlaylists, createPlaylist, updatePlaylist, deletePlaylist, addClips, appendClips, writePlaylistItems, changeClipLength, type ClipLengthResult, updateClip, clearShippedClip, updateTextCard, setPlaylistRecipients } from "@/lib/playlists-db";
import { newRecipients, playlistIsShared } from "@scoutable/shared/lib/playlist-sharing";
import { groupShipFailures, mergeShipResults, type ClipShipResult } from "@scoutable/shared/lib/ship-result";
import { listLabels, createLabel as apiCreateLabel, updateLabel as apiUpdateLabel, deleteLabel as apiDeleteLabel, seedDefaultLabels, listAssignmentsForMatches, listCustomClipAssignments, setCustomClipAssignments, setClipAssignments as apiSetClipAssignments, bulkAssign as apiBulkAssign, setLabelHotkey as apiSetLabelHotkey } from "@/lib/labels-db";
import { LABEL_KEY_TOAST, labelKeyMessage, toastNoLabelOnKey } from "@/lib/label-keys";
import { rememberLabelUsed } from "@/lib/recent-labels";
import { LabelChip } from "@/components/labels/LabelChip";
import { LabelPickerPopover, type LabelTriState } from "@/components/labels/LabelPickerPopover";
import type { Label, LabelColor, ClipKey } from "@scoutable/shared/types/labels";
import { eventColors, eventLabel, formatGameClock, parseGameClock, periodLabel, playerName } from "@scoutable/shared/lib/events";
import { clipBounds, computeVideoTime } from "@scoutable/shared/lib/clip-timing";
import type { CropKeyframe } from "@scoutable/shared/lib/crop-path";
import { FramingBar, VerticalCropButton } from "@/components/framing/framing-bar";
import { FramingOverlay } from "@/components/framing/framing-overlay";
import { useFramingEditor, type FramingClock } from "@/components/framing/use-framing-editor";
import { ExportFormatDialog, type ExportAction } from "@/components/export-format-dialog";
import {
  moveBlock,
  snapGapToGroupBoundary,
  computeGroupRuns,
  normalizeGroups,
  type GroupRunInfo,
} from "@scoutable/shared/lib/clip-groups";
import {
  childFoldersByParent,
  flattenFolderTree,
  collectSubtreeIds,
  wouldCreateCycle,
  buildDescendantMap,
  wouldCreateCycleWith,
  subtreeStats,
  ancestorIds,
} from "@scoutable/shared/lib/folder-tree";
import {
  collectClipMatchIds,
  mergeEventsIntoMatches,
  missingClipMatchIds,
  playlistPlaysState,
  playlistsWithPlaysRead,
  settlePlaysRead,
  type PlaysState,
} from "@scoutable/shared/lib/playlist-matches";
import { getOrgContext, getOrgContextForOrg, getOrgMembers, getTeamMemberIds } from "@/lib/profile-db";
import { UpgradeDialog } from "@/components/upgrade-dialog";
import { openUpgradeFlow } from "@/lib/billing";
import { setBrowserCollapsed, useBrowserCollapsed, useRegisterBrowser } from "@/lib/playlist-browser-store";
import { PurchaseSheet } from "@/components/purchase-sheet";
import { usePlayerAccess } from "@/lib/player-access";
import { canExport } from "@scoutable/shared/lib/player-access";
import { SendToPhoneDialog } from "@/components/send-to-phone-dialog";
import { usePlaylistFilters, EMPTY_QUEUE_FILTERS, queueFiltersActive, type QueueFilters } from "@/components/playlist-filter-bar";
import { usePlayMoments } from "@/components/plays/use-play-moments";
import { matchesPlay } from "@scoutable/shared/lib/play-filters";
import { playersByTeam } from "@scoutable/shared/lib/clip-filters";
import { applyPresetFilters as applyPreset, presetLabelsGone as presetLabelsMissing, type FilterPreset as SavedFilters } from "@scoutable/shared/lib/filter-presets";
import { useFilterPresets } from "@/lib/use-filter-presets";
import { FilterPresetsMenu } from "@/components/filter-presets-menu";
import type { OrgTeam, UserProfile } from "@/types/org";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { isLocalPath, resolveVideoSrc, streamFileSrc } from "@/lib/stream";
import { isCloudVideo } from "@scoutable/shared/lib/cloud-games";
import { exportPlaylist, notifyExportSuccess, type ExportSegment } from "@/lib/export";
import { isExportCancelled, type ExportProgress } from "@scoutable/shared/lib/export-progress";
import { ProgressBar } from "@/components/ui/progress-bar";
import { getExportWatermarkDisabled, getSyncTipSeen, setCollectTarget, setHasExported, setSyncTipSeen } from "@/lib/prefs";
import { setShowClipInGameEnabled } from "@/components/menu-handler";
import { playlistGames } from "@scoutable/shared/lib/playlist-games";
import { clipAndShip } from "@/lib/clip-and-ship";
import { buildShipSegments, DEFAULT_POST_ROLL, DEFAULT_PRE_ROLL, demoShipBlockReason, shipPlaylistClips } from "@/lib/ship-clips";
import { onUploaded, shipScheduler } from "@/lib/background-ship";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import type { Playlist, PlaylistFolder, PlaylistItem, PlaylistClipItem, PlaylistCustomItem, PlaylistTextCard, PlayByPlayEvent, StoredMatch, SyncPoint } from "@/types/match";
import { isClipItem, isReportClips, isVideoItem } from "@/types/match";
import { projectFromPlaylist, type PlaylistGame } from "@scoutable/shared/lib/highlight-from-playlist";
import { createHighlightProject } from "@/lib/highlight-projects-db";
import { HIGHLIGHTS_PAGE } from "@/lib/release-flags";
import { toast } from "sonner";
import { readRecentOpens, recentOpensScope, rememberOpened } from "@/lib/recent-opens";
import { lastOpenedPlaylist } from "@scoutable/shared/lib/recent-opens";
import { usePageTitle } from "@/lib/nav-history";
import { GameLink } from "@/components/entity-link";
import { useRecalled, useRememberPage } from "@/lib/page-memory";
import { Page } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { EditorToolbar } from "@/components/editor/editor-toolbar";
import { PlayerStage } from "@/components/editor/player-stage";
import { usePersistentVideo } from "@/components/editor/use-persistent-video";
import { ClipRow, TextCardRow } from "@/components/editor/clip-rows";
import { ClipTrimmer, type TrimWindow } from "@/components/editor/clip-trimmer";
import { offsetsForTrim, shiftedClipOffsets } from "@scoutable/shared/lib/trim-math";
import { Kbd } from "@/components/ui/kbd";
import { useHotkeys, useKeyScope } from "@/lib/key-scope";
import { NUDGE_FAR_SECONDS, NUDGE_SECONDS, nextShuttleRate, resolvePlayerKey } from "@scoutable/shared/lib/player-keys";
import { labelForKey, labelKeySlot, withLabelKey } from "@scoutable/shared/lib/label-keys";
import { clamp } from "@scoutable/shared/lib/motion-math";
import { dragBlockKeys, isSameOrder, itemsIndexForGap } from "@scoutable/shared/lib/list-reorder";
import {
  clickSelection,
  extendSelection,
  focusAfterRemoval,
  moveFocus,
  pruneSelection,
  type FocusMove,
} from "@scoutable/shared/lib/list-selection";
import { Callout } from "@/components/ui/group";
import { EmptyState } from "@/components/empty-state";
import { SearchField } from "@/components/ui/search-field";
import { ShareRecipients } from "@/components/playlist/share-recipients";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { AddToPopover } from "@/components/editor/add-to-popover";
import { BROWSER_WIDTH, BrowserColumn } from "@/components/editor/browser-column";
import { ClipBrowserPanel } from "@/components/editor/clip-browser-panel";
import { PILL_LABEL, PillButton, SelectionBar } from "@/components/editor/selection-bar";
import { useListDrag, type DragTarget } from "@/components/editor/use-list-drag";
import { AutoHeight } from "@/components/ui/auto-height";
import { AnimatePresence, motion } from "framer-motion";
import { fadeVariants, springs, useReducedMotionSafe } from "@/lib/motion";
import { gamesToReconcile } from "@scoutable/shared/lib/sync-follow";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ClockSort = "none" | "asc" | "desc";
/** A play's clip in the queue. */
type PlayQueueItem = { event: PlayByPlayEvent; matchId: string };
/**
 * A coach's own clip in the queue (docs/custom-clips.md): its row, the clip,
 * and `event`, the play it follows (its anchor), when that play is known: what
 * a clock sort and a quarter filter go by. It plays its own window, never a
 * play's.
 */
type CustomQueueItem = { custom: PlaylistCustomItem; clip: CustomClip; matchId: string; anchor: PlayByPlayEvent | null };
type QueueItem = PlayQueueItem | CustomQueueItem;
type PlaybackItem = QueueItem | PlaylistTextCard;

function isTextCard(i: PlaybackItem): i is PlaylistTextCard {
  return (i as PlaylistTextCard).type === 'text';
}

function isCustomQueue(i: PlaybackItem): i is CustomQueueItem {
  return "custom" in i;
}

/** The queue item's footage: a play's clip or a custom clip. */
function refOfQueue(i: QueueItem): ClipRef {
  return isCustomQueue(i) ? { kind: "custom", matchId: i.matchId, clipId: i.clip.id } : { kind: "play", matchId: i.matchId, eventId: i.event.eventId };
}

/** The play a queue item goes by when sorted by the clock or filtered by quarter: its own, or a custom clip's anchor. */
function eventOfQueue(i: QueueItem): PlayByPlayEvent | null {
  return isCustomQueue(i) ? i.anchor : i.event;
}

function itemKey(i: PlaybackItem): string {
  if (isTextCard(i)) return `text:${i.id}`;
  if (isCustomQueue(i)) return customClipKey(i.matchId, i.clip.id);
  return `${i.matchId}:${i.event.eventId}`;
}

/** items-space twin of itemKey (display-space). */
function playlistItemKey(i: PlaylistItem): string {
  if (isClipItem(i)) return `${i.matchId}:${i.eventId}`;
  if (i.type === "custom") return customClipKey(i.matchId, i.clipId);
  return `text:${i.id}`;
}

/** A row's DOM id, for the grid's aria-activedescendant. */
function rowDomId(key: string): string {
  return `clip-row-${key.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

/** The row element for a key, inside the given list only. */
function findRow(container: HTMLElement | null, key: string): HTMLElement | null {
  return container?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`) ?? null;
}

/** `set` with `add` put in and `drop` taken out; the same set when that changes nothing, so the update doesn't render. */
function withIds(set: ReadonlySet<string>, add: readonly string[], drop: readonly string[] = []): ReadonlySet<string> {
  if (add.every((id) => set.has(id)) && drop.every((id) => !set.has(id))) return set;
  const next = new Set(set);
  for (const id of drop) next.delete(id);
  for (const id of add) next.add(id);
  return next;
}

/** What Share and uploads say when a playlist's plays couldn't be read: nothing went without them. */
const PLAYS_FAILED_TOAST = "Couldn't load this playlist's clips. Try again.";

/**
 * A new playlist keeps its `temp-` id until the save of its name returns, and
 * the database rejects that id: until then nothing may open, fill or target it.
 */
/** One toast for changes to the rows and their undo: a new one replaces the last. */
const EDIT_TOAST = "playlist-edit";
/** One toast per Fix sync: the next fix, or its Undo, replaces it. */
const SYNC_FIX_TOAST = "sync-fix";
/** The modifier the edit shortcuts use, as the toasts name it. */
const MOD = IS_MACOS ? "⌘" : "Ctrl+";
/**
 * What ⌘C or ⌘X took, for ⌘V in this playlist or another. The app's own
 * clipboard: rows can't travel through the system's, which gets them as text.
 */
let rowClipboard: PlaylistItem[] = [];

function isUnsavedId(id: string): boolean {
  return id.startsWith("temp-");
}

/**
 * onCloseAutoFocus for the sidebar menus whose items open a name field
 * (Rename, New Playlist, New Folder…). The field mounts (and autofocuses) while
 * the menu is still open, and the closing menu leaves focus off the field (on
 * its trigger, or the page). When a field is open, focus it instead: its onFocus
 * selects the name. A menu whose item opened no field keeps Radix's default.
 */
function focusSidebarField(e: Event) {
  const field = document.querySelector<HTMLInputElement>("input[data-sidebar-field]");
  if (!field) return;
  e.preventDefault();
  field.focus();
}

/** The filter bar and the "Filtered" strip under the toolbar: a few points of travel, then still. */
const revealVariants = {
  hidden: { opacity: 0, y: -6 },
  visible: { opacity: 1, y: 0, transition: springs.standard },
  exit: { opacity: 0, y: -6, transition: springs.exit },
};

// ---------------------------------------------------------------------------
// The playlist browser column remembers its width and whether it is shown.
// ---------------------------------------------------------------------------

const BROWSER_WIDTH_KEY = "scoutable_playlist_browser_width";

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------


// Playlists where the stats suggestion was dismissed: a per-viewer convenience.
const STATS_HINT_KEY = "scoutable_stats_card_hint_dismissed";

function readStatsHintDismissed(): ReadonlySet<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(STATS_HINT_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function writeStatsHintDismissed(ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(STATS_HINT_KEY, JSON.stringify([...ids].slice(-200)));
  } catch {
    // Storage unavailable: the suggestion just comes back next time.
  }
}

export function PlaylistsPage() {
  const { user, activeOrgId, activeOrgPlan, activeOrgRole, activeOrgIsPersonal, myOrgs, setActiveOrg, profile, profileLoading, expectPlanChange } = useAuth();
  // Export opens for paid plans, and for a Free space once anything is bought
  // (a single game; a Pro subscription only while it lasts).
  const { access: playerAccess, playerMode } = usePlayerAccess();
  const exportAllowed = canExport(activeOrgPlan, playerAccess);
  const navigate = useNavigate();
  const location = useLocation();
  // The playlist this page was left on, when it is shown again from the history (lib/page-memory.ts).
  const kept = useRecalled<{ playlistId: string | null }>("editor-playlist");
  const canAccess = activeOrgIsPersonal || activeOrgRole === "coach" || activeOrgRole === "admin";

  useEffect(() => {
    if (profileLoading) return;
    if (activeOrgId && !canAccess) navigate("/my-playlists", { replace: true });
  }, [activeOrgId, canAccess, profileLoading, navigate]);

  const [matches, setMatches] = useState<StoredMatch[]>([]);
  // Games in another space that this space's playlists have clips on: a
  // personal playlist whose game moved to a club, or a club playlist with a
  // clip on the personal sample game. For resolving clips only; the clip
  // browser keeps listing this space's games (`matches`).
  const [outsideMatches, setOutsideMatches] = useState<StoredMatch[]>([]);
  const outsideMatchesRef = useRef(outsideMatches);
  useEffect(() => { outsideMatchesRef.current = outsideMatches; }, [outsideMatches]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);
  // Which matches already have their play-by-play in `matches`. The mount load
  // covers only the games playlists reference; the rest are asked for on
  // demand via ensureEventsFor (the clip browser reads its own, and asks here
  // for the games of the clips it adds).
  // The ref is for synchronous reads; the two sets render what it knows: a
  // game is read only when its read succeeded (a game the coach may not see
  // counts as read, with no plays), and failed while its last read failed.
  // All three are written together, and start over with the space.
  const loadedEventMatchIdsRef = useRef<Set<string>>(new Set());
  const [playsRead, setPlaysRead] = useState<ReadonlySet<string>>(new Set());
  const [playsFailed, setPlaysFailed] = useState<ReadonlySet<string>>(new Set());
  const eventFetchInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  // Which space's reads are current: a read from before a space switch lands
  // without touching the new space's state.
  const eventsGenRef = useRef(0);
  // The same bookkeeping for the games whose labels are loaded (ensureLabelsFor).
  const loadedLabelMatchIdsRef = useRef<Set<string>>(new Set());
  const labelFetchInFlightRef = useRef<Set<string>>(new Set());
  // `playlistId:clipKey` pairs with an addClips call in flight — the drop
  // handlers' membership checks read state that lags the network call.
  const clipAddInFlightRef = useRef<Set<string>>(new Set());
  const [selected, setSelected] = useState<Playlist | null>(null);
  // Kept as an object: left on the list (no playlist) is kept too, and is not "nothing kept".
  const leftOn = useMemo(() => ({ playlistId: selected?.id ?? null }), [selected?.id]);
  useRememberPage("editor-playlist", leftOn);
  // The name the next page's back button gives this page: the playlist open in it.
  usePageTitle(selected?.name ?? "Playlists");
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  /** The clip playing (or last played): a play's or a coach's own (docs/custom-clips.md); null between clips and on a text card. */
  const [activeRef, setActiveRef] = useState<ClipRef | null>(null);
  const activeEventId = activeRef?.kind === "play" ? activeRef.eventId : null;
  const [isPlaying, setIsPlaying] = useState(false);
  const [preRoll, setPreRoll] = useState(DEFAULT_PRE_ROLL);
  const [postRoll, setPostRoll] = useState(DEFAULT_POST_ROLL);
  const [folders, setFolders] = useState<PlaylistFolder[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => {
    const saved = sessionStorage.getItem("expandedFolders");
    return saved ? new Set(JSON.parse(saved)) : new Set();
  });
  const [uncategorizedExpanded, setUncategorizedExpanded] = useState(() => {
    const saved = sessionStorage.getItem("uncategorizedExpanded");
    return saved !== null ? saved === "true" : true;
  });
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState("");
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [pendingNewFolderId, setPendingNewFolderId] = useState<string | null>(null);
  const [pendingNewPlaylistId, setPendingNewPlaylistId] = useState<string | null>(null);
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null);
  const [editPlaylistName, setEditPlaylistName] = useState("");
  // Where the rename was initiated. The selected playlist renders in BOTH the
  // sidebar and the header; keying the inline input on the id alone mounted
  // two autoFocus inputs at once, and whichever lost the focus race fired
  // onBlur → handleRenamePlaylist → close, cancelling the rename instantly.
  const [editingVia, setEditingVia] = useState<"sidebar" | "header">("sidebar");
  // Playlist pending delete confirmation — deletion is irreversible and
  // unshares the playlist, so it never runs on a bare icon click.
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null);
  const [deletingPlaylist, setDeletingPlaylist] = useState(false);
  const [openMenuPlaylistId, setOpenMenuPlaylistId] = useState<string | null>(null);
  const [openMenuFolderId, setOpenMenuFolderId] = useState<string | null>(null);
  /** Non-empty folder pending subtree-delete confirmation. */
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<PlaylistFolder | null>(null);
  // dataTransfer payloads are unreadable during dragover, so live cycle checks
  // while hovering need the dragged folder id in a ref.
  const draggedFolderIdRef = useRef<string | null>(null);
  const [clockSort, setClockSort] = useState<ClockSort>("none");
  const [search, setSearch] = useState("");
  const [upgradeDialogOpen, setUpgradeDialogOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  // Surfaced as a toast: an error is feedback, not a permanent line of
  // chrome under the toolbar.
  useEffect(() => {
    if (exportError) toast.error(exportError);
  }, [exportError]);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const [isShipping, setIsShipping] = useState(false);
  const [shipProgress, setShipProgress] = useState<{ done: number; total: number } | null>(null);
  const [userTeams, setUserTeams] = useState<OrgTeam[]>([]);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [pendingShareTeamIds, setPendingShareTeamIds] = useState<Set<string>>(new Set());
  const [pendingShareUserIds, setPendingShareUserIds] = useState<Set<string>>(new Set());
  // Ship-before-notify: the dialog walks pick → uploading → (resolve on
  // failures). Share rows are only written AFTER clips upload, so recipients
  // are never notified about clips they can't watch.
  type SharePhase =
    | { kind: "pick" }
    | { kind: "uploading" }
    | {
        kind: "resolve";
        result: ClipShipResult;
        total: number;
        teamIds: string[];
        userIds: string[];
        failedSegments: ExportSegment[];
      };
  const [sharePhase, setSharePhase] = useState<SharePhase>({ kind: "pick" });
  const shareAbortRef = useRef<AbortController | null>(null);
  const [shareableMembers, setShareableMembers] = useState<UserProfile[]>([]);
  const [sharedSectionExpanded, setSharedSectionExpanded] = useState(true);
  // Clip browser panel
  const [showClipBrowser, setShowClipBrowser] = useState(false);
  /** The clip whose game is being re-synced from the editor ("Fix sync…"). */
  const [syncFix, setSyncFix] = useState<{
    matchId: string;
    eventId: number;
    /** A choice made for the coach, with its reason, when the sheet opens on evidence (the banner). */
    preset?: { scope: SyncFixScope; reason: string };
  } | null>(null);
  /** Each linked recording's length, by path: shows when clips land past a video's end. */
  const [videoDurations, setVideoDurations] = useState<Record<string, number>>({});
  /** Games whose "skips the breaks" hint the coach dismissed (kept per game). */
  const [hintDismissed, setHintDismissed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("sync-hint-dismissed") ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const hintShownRef = useRef<Set<string>>(new Set());
  /** The one-time "Play a clip to check the timing" tip; seen per user on this device. */
  const [syncTipSeen, setSyncTipSeenState] = useState(() => getSyncTipSeen(user?.id));
  useEffect(() => {
    setSyncTipSeenState(getSyncTipSeen(user?.id));
  }, [user?.id]);
  const syncTipShownRef = useRef(false);
  // Getting Started checklist arrival: which button to pulse until clicked
  // or a few seconds pass.
  const [onboardingHighlight, setOnboardingHighlight] = useState<"add-clips" | "export" | "share" | null>(null);
  const highlightTimerRef = useRef<number | undefined>(undefined);
  /** Pulses the Getting Started step's button for a few seconds (the `highlight` a step navigates with). */
  function applyHighlight(kind: "add-clips" | "export" | "share") {
    window.clearTimeout(highlightTimerRef.current);
    setOnboardingHighlight(kind);
    highlightTimerRef.current = window.setTimeout(() => setOnboardingHighlight(null), 6000);
  }
  /** The game a "Build a playlist" came from: the next Add clips starts on it, once. */
  const [addClipsFrom, setAddClipsFrom] = useState<string | null>(null);
  const [sendToPhoneOpen, setSendToPhoneOpen] = useState(false);
  const [sendToPhoneSegments, setSendToPhoneSegments] = useState<ExportSegment[]>([]);
  const [sendToPhoneVertical, setSendToPhoneVertical] = useState(false);
  // Which export action is waiting on a format pick (null = dialog closed).
  const [exportFormatAction, setExportFormatAction] = useState<ExportAction | null>(null);
  // What the last format pick asked for — shapes the upgrade dialog's copy
  // and its upgrade_gate_hit analytics when the free-plan gate trips.
  const [upsellContext, setUpsellContext] = useState<{ action: ExportAction; format: "16:9" | "9:16" } | null>(null);
  // A purchase from the export gate carries on with what was asked for, once
  // the fresh player access has re-rendered the gate open.
  const [resumeExport, setResumeExport] = useState<{ action: ExportAction; format: "16:9" | "9:16" } | null>(null);
  useEffect(() => {
    if (!resumeExport || !exportAllowed) return;
    const { action, format } = resumeExport;
    setResumeExport(null);
    const vertical = format === "9:16";
    if (action === "save") void handleExport(vertical);
    else if (action === "video") void handleMakeVideo(format);
    else handleSendToPhone(vertical);
    // handleExport/handleSendToPhone read the current render's state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeExport, exportAllowed]);
  // Vertical-crop editor: overlay visible + "export view" dim toggle.
  const [cropMode, setCropMode] = useState(false);
  const cropModeRef = useRef(cropMode);
  cropModeRef.current = cropMode;
  const [cropDimmed, setCropDimmed] = useState(false);
  // Trim: the playing clip's ends on handles over the player (ClipTrimmer).
  // Nothing plays or advances on its own meanwhile (trimActiveRef).
  const [trim, setTrim] = useState<{
    key: string;
    ref: ClipRef;
    /** The play's second; null for a coach's own clip (no play to keep inside it). */
    eventTime: number | null;
    start: number;
    end: number;
    /** The stretch of play around the play, for "Whole possession" (possession.ts); null for a coach's own clip. */
    possession: { start: number; end: number } | null;
  } | null>(null);
  const trimActiveRef = useRef(false);
  trimActiveRef.current = trim !== null;
  /** A row's "Trim clip…" on a clip that isn't playing: trim once it is. */
  const pendingTrimKeyRef = useRef<string | null>(null);
  // Fullscreen player (native window fullscreen + fixed stage layer).
  const playerFs = usePlayerFullscreen();
  const playerFsRef = useRef(playerFs);
  playerFsRef.current = playerFs;
  // Full screen needs footage to show: with no video on the stage it only
  // ever exits (F, ⌘⇧F and the menu used to blank the window).
  const hasStageRef = useRef(false);
  hasStageRef.current = !!localVideoUrl;
  const toggleFullscreen = useCallback(() => {
    if (!playerFsRef.current.active && !hasStageRef.current) return;
    playerFsRef.current.toggle();
  }, []);
  // View → Fullscreen Player (⌘⇧F) — same CustomEvent bridge as ⌘B. While
  // Add clips is open its own player takes it (clip-browser-panel.tsx).
  const showClipBrowserRef = useRef(false);
  showClipBrowserRef.current = showClipBrowser;
  useEffect(() => {
    const handler = () => {
      // The report's presentation (Report view) takes it to leave, as Esc.
      if (showClipBrowserRef.current || document.querySelector("[data-report-presenter]")) return;
      toggleFullscreen();
    };
    window.addEventListener("player-fullscreen-toggle", handler);
    return () => window.removeEventListener("player-fullscreen-toggle", handler);
  }, [toggleFullscreen]);
  // Playlist IDs whose clips need shipping as soon as state settles: arriving
  // from the dashboard's "Upload missing clips", or after adding clips to an
  // already-shared playlist (which previously left them stranded un-shipped).
  // Carries IDs (not a boolean) so ships target the right playlists even if
  // the coach switches focus before they run; a Set because drag-drop can arm
  // several targets in quick succession — the watcher drains them one by one.
  const pendingShipRef = useRef<Set<string>>(new Set());
  // Ref writes don't re-render — bump this to wake the pending-ship watcher.
  const [shipNonce, setShipNonce] = useState(0);
  const hl = (key: "add-clips" | "export" | "share") =>
    onboardingHighlight === key
      ? " ring-2 ring-primary ring-offset-2 ring-offset-background animate-pulse"
      : "";

  // Labels — per (user, org) vocabulary + per-clip assignments
  const [labels, setLabels] = useState<Label[]>([]);
  // Map keyed `${matchId}:${eventId}` -> Set of labelIds on that clip, for
  // every game loaded so far (ensureLabelsFor). The editor and the clip
  // browser both read it, so a label set in either shows in both.
  const [clipAssignments, setClipAssignments] = useState<Map<string, Set<string>>>(new Map());
  // In-playlist filter lens (transient — reset on playlist switch).
  const [queueFilters, setQueueFilters] = useState<QueueFilters>({ ...EMPTY_QUEUE_FILTERS });
  // The Filter popover inside the bar, and its search (⌘F opens both).
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const filterSearchRef = useRef<HTMLInputElement | null>(null);

  // Clip drag: what the pointer engine (use-list-drag.ts) is hovering. The
  // list gap only shows for an empty list (rows open the gap themselves);
  // playlist and folder hovers drive the highlight and spring-loading.
  const [clipDropGap, setClipDropGap] = useState<number | null>(null);
  const [clipDragOverPlaylistId, setClipDragOverPlaylistId] = useState<string | null>(null);
  const [clipExpandFolderId, setClipExpandFolderId] = useState<string | null>(null);
  const [clipOpenPlaylistId, setClipOpenPlaylistId] = useState<string | null>(null);
  const clipDragFolderExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clipDragPlaylistOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playlistScrollRef = useRef<HTMLDivElement | null>(null);
  const sidebarScrollRef = useRef<HTMLDivElement | null>(null);
  // Refs mirroring state, read from the engine's callbacks between renders.
  const clipDragOverPlaylistIdRef = useRef<string | null>(null);
  const clipDragOverFolderIdRef = useRef<string | null>(null);
  const playlistsRef = useRef<Playlist[]>([]);
  const foldersRef = useRef<PlaylistFolder[]>([]);
  const expandedFoldersRef = useRef(expandedFolders);
  useEffect(() => { expandedFoldersRef.current = expandedFolders; }, [expandedFolders]);
  const uncategorizedExpandedRef = useRef(uncategorizedExpanded);
  useEffect(() => { uncategorizedExpandedRef.current = uncategorizedExpanded; }, [uncategorizedExpanded]);
  // The playlist browser column: its width and whether it is shown are the
  // coach's choices and survive restarts.
  const browserCollapsed = useBrowserCollapsed();
  useRegisterBrowser();
  const [browserWidth, setBrowserWidth] = useState(() => {
    const n = Number(localStorage.getItem(BROWSER_WIDTH_KEY));
    return Number.isFinite(n) && n >= BROWSER_WIDTH.min && n <= BROWSER_WIDTH.max ? n : BROWSER_WIDTH.default;
  });
  useEffect(() => { localStorage.setItem(BROWSER_WIDTH_KEY, String(browserWidth)); }, [browserWidth]);

  // Text card playback
  const [activeTextCard, setActiveTextCard] = useState<PlaylistTextCard | null>(null);
  const textCardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A card on the stage can be held: its timer keeps the time it has left.
  const [cardPaused, setCardPaused] = useState(false);
  const cardRemainingRef = useRef(0);
  const cardStartedAtRef = useRef(0);
  // A card just added, to show held on the stage once the list has it.
  const [pendingShowCardId, setPendingShowCardId] = useState<string | null>(null);
  const leagues = useLeagues();
  const activeTextCardRef = useRef<PlaylistTextCard | null>(null);
  useEffect(() => { activeTextCardRef.current = activeTextCard; }, [activeTextCard]);

  const [newlyInsertedCardId, setNewlyInsertedCardId] = useState<string | null>(null);

  // The scouting report: whether the playlist's report view is open in place of
  // the editor, the clip to reveal when coming back from it, and the playlist's live report.
  // The playlist whose report is open; another playlist selected means the editor again, in the same render.
  const [reportFor, setReportFor] = useState<string | null>(null);
  /** The playlist the Reports page opened in its Report view, until it is selected. */
  const pendingReportRef = useRef<string | null>(null);
  /** The playlist whose share sheet opens with its Report view (Share again on the Reports page). */
  const [shareOnOpen, setShareOnOpen] = useState<string | null>(null);
  const reportView = !!selected && reportFor === selected.id;
  const pendingRevealKeyRef = useRef<string | null>(null);
  // ⌘Z / ⇧⌘Z per playlist for this session (lib/playlist-history.ts), and each
  // playlist's writes in order, so an undo never overtakes the edit it undoes.
  const historyRef = useRef(new Map<string, History>());
  const writeChainRef = useRef(new Map<string, Promise<boolean>>());
  // The sidebar's renames and moves (lib/sidebar-history.ts), and the one counter
  // that orders them against the rows' edits for ⌘Z.
  const sidebarHistoryRef = useRef(emptyHistory<SidebarEdit>());
  const editSeqRef = useRef(0);
  // The space the sidebar history belongs to, read by a rename that resolves after a switch.
  const activeOrgIdRef = useRef(activeOrgId);
  // Another space has other playlists and folders.
  useEffect(() => { activeOrgIdRef.current = activeOrgId; sidebarHistoryRef.current = emptyHistory(); }, [activeOrgId]);
  // The toolbar row the report view fills, so its toolbar sits where the clips toolbar does.
  const [reportToolbarSlot, setReportToolbarSlot] = useState<HTMLDivElement | null>(null);
  const [myReport, setMyReport] = useState<MyScoutingReport | null>(null);
  // Go Pro from the report's share limit goes straight to the plans.
  const goProForReports = useCallback(async () => {
    trackEvent("upgrade_gate_hit", { feature: "scouting_report_limit" });
    trackEvent("upgrade_clicked", { source: "scouting_report_limit" });
    const err = await openUpgradeFlow(user?.email);
    if (err) {
      toast.error(err);
      return;
    }
    expectPlanChange();
  }, [user?.email, expectPlanChange]);

  // Item selection (clips and text cards)
  const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(new Set()); // "matchId:eventId" or "text:uuid"
  // Keyboard focus in the clip list, a macOS table's: the row the arrows
  // move from, kept apart from the selection. It follows whatever starts
  // playing. The anchor is where a Shift range grows from.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [anchorKey, setAnchorKey] = useState<string | null>(null);
  // The focus ring shows while the list is driven from the keyboard and
  // goes at the next pointer press, the way :focus-visible does.
  const [keyboardNav, setKeyboardNav] = useState(false);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);

  // One <video> for the editor's life: layouts and fullscreen move it,
  // never recreate it (see use-persistent-video.ts).
  const persistentVideo = usePersistentVideo();
  const videoRef = useRef<HTMLVideoElement | null>(persistentVideo);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  // Add Clips is a modal task with its own preview: the editor's footage
  // holds still behind the sheet (the queue stays, Space resumes it).
  useEffect(() => {
    if (showClipBrowser) videoRef.current?.pause();
  }, [showClipBrowser]);
  const queueRef = useRef<PlaybackItem[]>([]);
  const queueIdxRef = useRef<number>(0);
  const [clipNote, setClipNote] = useState("");
  const [theaterMode, setTheaterMode] = useState(
    () => sessionStorage.getItem("playlists-theater-mode") === "true"
  );
  useEffect(() => {
    sessionStorage.setItem("playlists-theater-mode", String(theaterMode));
  }, [theaterMode]);

  const clipNoteSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** What was typed but not saved yet, with the clip it was typed on: a save never lands on whichever clip is active when the timer fires. */
  const pendingNoteRef = useRef<{ playlistId: string; ref: ClipRef; note: string } | null>(null);
  const noteFieldRef = useRef<HTMLTextAreaElement>(null);
  /** While the coach writes, a clip that ends waits instead of handing the field to the next one. */
  const noteFocusRef = useRef(false);
  /** The note as it was when the field was focused: one analytics event per visit, not per save. */
  const noteAtFocusRef = useRef("");
  /** The drawing being made (draw mode), the clip it is on, and its pending save. */
  const draw = useDrawSession();
  const drawModeRef = useRef(false);
  drawModeRef.current = !!draw.session;
  const drawTargetRef = useRef<{ playlistId: string; ref: ClipRef } | null>(null);
  /** The clip's drawings when the session began: one analytics event per visit, not per save. */
  const drawingsAtStartRef = useRef<ClipDrawing[] | undefined>(undefined);
  const pendingDrawingsRef = useRef<{ playlistId: string; ref: ClipRef; drawings: ClipDrawing[] } | null>(null);
  const drawingsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishDrawRef = useRef<(opts?: { remove?: boolean }) => void>(() => {});
  /** The slow-motion section whose bar is open, the clip it is on, and its pending save. */
  const [slowEdit, setSlowEdit] = useState<{ clipKey: string; id: string } | null>(null);
  const slowEditRef = useRef(false);
  slowEditRef.current = !!slowEdit;
  const slowTargetRef = useRef<{ playlistId: string; ref: ClipRef } | null>(null);
  /** The clip's sections when the bar opened: one analytics event per visit, not per save. */
  const slowAtOpenRef = useRef<SlowSection[] | undefined>(undefined);
  const pendingSlowRef = useRef<{ playlistId: string; ref: ClipRef; slowMotion: SlowSection[] } | null>(null);
  const slowSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeSlowRef = useRef<() => void>(() => {});
  const clipEndRef = useRef<number | undefined>(undefined);
  const pendingSeekRef = useRef<{ seekTo: number; clipEnd: number } | null>(null);
  const preRollRef = useRef(preRoll);
  const postRollRef = useRef(postRoll);
  const activeMatchIdRef = useRef<string | null>(null);
  const selectedRef = useRef(selected);

  useEffect(() => { preRollRef.current = preRoll; }, [preRoll]);
  useEffect(() => { postRollRef.current = postRoll; }, [postRoll]);
  useEffect(() => { activeMatchIdRef.current = activeMatchId; }, [activeMatchId]);
  useEffect(() => { selectedRef.current = selected; }, [selected]);

  // A sync change re-cut shared clips or moved pans in the background
  // (lib/sync-change.ts): keep this copy of those playlists in step.
  useEffect(() => {
    const onPatched = (e: Event) => {
      const { patches } = (e as CustomEvent<{ patches: ClipPatch[] }>).detail;
      const patch = (pl: Playlist): Playlist => {
        // A play's row by its play, a coach's own clip's by its clip (docs/custom-clips.md).
        const keyOf = (x: ClipPatch) => (x.clipId ? customClipKey(x.matchId, x.clipId) : `${x.matchId}:${x.eventId}`);
        const mine = new Map(patches.filter((x) => x.playlistId === pl.id).map((x) => [keyOf(x), x]));
        if (mine.size === 0) return pl;
        return {
          ...pl,
          items: pl.items.map((item) => {
            const x = isVideoItem(item) ? mine.get(playlistItemKey(item)) : undefined;
            if (!x || !isVideoItem(item)) return item;
            return { ...item, ...(x.r2Url !== undefined ? { r2Url: x.r2Url ?? undefined } : {}), ...(x.cropKeyframes ? { cropKeyframes: x.cropKeyframes } : {}) };
          }),
        };
      };
      if (selectedRef.current) selectedRef.current = patch(selectedRef.current);
      setSelected((prev) => (prev ? patch(prev) : prev));
      setPlaylists((prev) => prev.map(patch));
    };
    window.addEventListener(CLIPS_PATCHED_EVENT, onPatched);
    return () => window.removeEventListener(CLIPS_PATCHED_EVENT, onPatched);
  }, []);
  useEffect(() => { playlistsRef.current = playlists; }, [playlists]);
  useEffect(() => { foldersRef.current = folders; }, [folders]);
  useEffect(() => { sessionStorage.setItem("expandedFolders", JSON.stringify([...expandedFolders])); }, [expandedFolders]);
  useEffect(() => { sessionStorage.setItem("uncategorizedExpanded", String(uncategorizedExpanded)); }, [uncategorizedExpanded]);

  /**
   * The playing row by its list key (`matchId:eventId`, or `text:id` for a
   * text card). Event ids repeat across games, so a multi-game playlist must
   * never match the playing row by event id alone.
   */
  const activeKey = activeTextCard ? `text:${activeTextCard.id}` : activeRef ? refKey(activeRef) : null;

  // Sync note textarea when active clip changes; what was typed on the last clip (and drawn on it) is saved first.
  useEffect(() => {
    finishDrawRef.current();
    closeSlowRef.current();
    flushClipNote();
    if (activeRef === null || !selected) { setClipNote(""); return; }
    setClipNote(findItem(selected.items, activeRef)?.note ?? "");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, selected?.id]);

  // Load playlists + matches on mount; restore selection if returning from match detail
  useEffect(() => {
    const state = location.state as {
      restore?: { playlistId: string };
      createNew?: boolean;
      /** Set by the Getting Started checklist — pulse the step's button. */
      highlight?: "add-clips" | "export" | "share";
      /** Set by the coach dashboard — upload this playlist's missing clips. */
      reship?: boolean;
      /** Set by the Reports page and the search — open the restored playlist in its Report view (`share`: with the share sheet open); "clips" (the search) is the editor. */
      view?: "report" | "clips";
      share?: boolean;
      /** Set by a game page's "Build a playlist": the next Add clips starts on this game. */
      addClipsFrom?: string;
      /** Set by the report page's Edit clip: this clip is the selected row. */
      reveal?: string;
    } | null;
    const restore = state?.restore;
    if (restore && state?.view === "report") {
      // The report has its own page now (pages/report.tsx): a link from before it goes there.
      navigate(reportPath(restore.playlistId), { replace: true, state: { share: !!state.share } satisfies ReportPageState });
      return;
    }
    if (state?.reveal) pendingRevealKeyRef.current = state.reveal;
    const createNew = state?.createNew;
    // One-shot flags: clear them from the history entry once read, or a
    // remount of this page would restore/reship/create all over again.
    if (state) {
      navigate(location.pathname, { replace: true, state: null });
    }
    if (state?.reship && restore) pendingShipRef.current.add(restore.playlistId);
    if (state?.addClipsFrom) setAddClipsFrom(state.addClipsFrom);
    if (state?.highlight) applyHighlight(state.highlight);
    // Switching org must close the open playlist COMPLETELY. The stale
    // `selected` object belongs to the previous org: its clips can't resolve
    // against the new org's matches (they render as vanished), yet the header
    // and Add Clips still target it — so an add silently writes clips into
    // the OLD org's playlist. Same reasoning for an in-progress sidebar
    // rename: committing it after the switch would create the playlist in
    // the NEW org. (The `restore` branch below re-selects within this run,
    // so navigation-driven selection still works.)
    setSelected(null);
    setSelectedClipIds(new Set());
    setShowClipBrowser(false);
    setPendingNewPlaylistId(null);
    setEditingPlaylistId(null);
    setEditPlaylistName("");
    // Labels belong to the space too: the per-game cache starts over.
    setClipAssignments(new Map());
    loadedLabelMatchIdsRef.current = new Set();
    labelFetchInFlightRef.current = new Set();
    // So does what is known of the games' plays. A load this run outlives (a
    // space switch, a dev double mount) changes nothing once it lands.
    let stale = false;
    eventsGenRef.current += 1;
    loadedEventMatchIdsRef.current = new Set();
    eventFetchInFlightRef.current = new Map();
    setPlaysRead(new Set());
    setPlaysFailed(new Set());
    // Org context (teams, the members to share with) is for Share only: it
    // must not hold back the list, so it reads on its own.
    (activeOrgId ? getOrgContextForOrg(activeOrgId, { myOrgs }) : getOrgContext())
      .catch(() => null)
      .then((orgCtx) => {
        if (stale || !orgCtx) return;
        setUserTeams(orgCtx.myTeams);
        // Load members of coach's teams for individual sharing (includes secondary org members)
        const myTeamIds = orgCtx.myTeams.map((t) => t.id);
        if (myTeamIds.length === 0) return;
        const secondaryOrgIds = orgCtx.myOrgs.filter((o) => o.orgId !== orgCtx.org?.id).map((o) => o.orgId);
        Promise.all([
          getTeamMemberIds(myTeamIds),
          ...secondaryOrgIds.map((id) => getOrgMembers(id)),
        ]).then(([memberIds, ...secondaryMemberArrays]) => {
          if (stale) return;
          const memberIdSet = new Set(memberIds);
          const currentUid = orgCtx.profile.id;
          const allMembers = new Map<string, (typeof orgCtx.orgMembers)[0]>(
            [...orgCtx.orgMembers, ...secondaryMemberArrays.flat()].map((m) => [m.id, m])
          );
          setShareableMembers(
            [...allMembers.values()].filter((m) => memberIdSet.has(m.id) && m.id !== currentUid)
          );
        }).catch(() => {});
      });
    // The list first: playlists, the games' rows (no plays), folders and the
    // restored playlist land in one update and end `loading`. The plays come
    // after, through ensureEventsFor: the restored playlist's games first,
    // then every other game a playlist here holds clips from. Until a
    // playlist's games are read, its editor shows loading rows, and Share and
    // uploads wait for them (ensureEventsFor in handleShip and the share path).
    // Matches take the same includeUnscoped treatment as playlists/folders:
    // a legacy unscoped playlist otherwise references matches this page
    // can't see, so its clips silently vanish from every list.
    Promise.all([listPlaylists(activeOrgId ?? undefined, { includeUnscoped: activeOrgIsPersonal }), listMatchesLight(activeOrgId ?? undefined, { ownOnly: true, includeUnscoped: activeOrgIsPersonal }), listFolders(activeOrgId ?? undefined, { includeUnscoped: activeOrgIsPersonal })])
      .then(async ([loadedPlaylists, matchShells, loadedFolders]) => {
        // The rows of games in another space that clips here are on: small,
        // and read before publishing so ensureEventsFor finds every row. A
        // failed read leaves them to ensureEventsFor, which reads them again.
        const outsideIds = missingClipMatchIds(loadedPlaylists, new Set(matchShells.map((m) => m.id)));
        const outsideShells = outsideIds.length > 0 ? await listMatchesByIds(outsideIds).catch((): StoredMatch[] => []) : [];
        if (stale) return;

        setPlaylists(loadedPlaylists);
        setMatches(matchShells);
        setOutsideMatches(outsideShells);
        // ensureEventsFor below tells rows it has from rows it must read by
        // this lookup; the render that brings the shells comes after it.
        matchLookupRef.current = new Map([...matchShells, ...outsideShells].map((m) => [m.id, m]));
        const sorted = [...loadedFolders].sort((a, b) => a.sortOrder - b.sortOrder);
        setFolders(sorted);
        let restored: Playlist | null = null;
        // Nothing asked for: the playlist opened last in this space, in its editor (a report opened
        // last opens its playlist). One deleted since, or not in this space, opens nothing. An ask
        // that came while this load was on its way (⌘N, the search; done once it lands) wins too.
        const asked = createNew || lateCreateRef.current || lateRestoreRef.current !== null;
        // Back to this page: the playlist it was left on, or none if it was left on the list (lib/page-memory.ts).
        const restoreId =
          restore?.playlistId ??
          (asked
            ? null
            : kept
              ? kept.playlistId
              : lastOpenedPlaylist(
                  readRecentOpens(recentOpensScope(user?.id, activeOrgId)),
                  new Set(loadedPlaylists.map((p) => p.id)),
                ));
        if (restoreId) {
          const pl = loadedPlaylists.find((p) => p.id === restoreId);
          if (pl && isReportClips(pl)) {
            // A report's own clips are edited in the report, never here: asked for, it opens; remembered, nothing does.
            pendingReportRef.current = null;
            setShareOnOpen(null);
            if (restore?.playlistId === pl.id) navigate(reportPath(pl.id), { replace: true });
          } else if (pl) {
            restored = pl;
            setSelected(pl);
            if (pl.folderId) {
              setExpandedFolders((prev) => new Set([...prev, pl.folderId!]));
            } else {
              setUncategorizedExpanded(true);
            }
          } else {
            pendingReportRef.current = null;
            setShareOnOpen(null);
          }
        } else if (createNew) {
          // The browser holds the name field: show it even if the coach hid it (as handleNewPlaylist does).
          setBrowserCollapsed(false);
          const tempId = `temp-${Date.now()}`;
          const tempPlaylist: Playlist = { id: tempId, name: "New Playlist", items: [], folderId: undefined };
          setPendingNewPlaylistId(tempId);
          setPlaylists((prev) => [tempPlaylist, ...prev]);
          setUncategorizedExpanded(true);
          setEditingVia("sidebar");
          setEditingPlaylistId(tempId);
          setEditPlaylistName("New Playlist");
        }
        setLoading(false);

        // Plays only for games a playlist references, never every game
        // here (the clip browser reads the plays of the games it shows).
        // collectClipMatchIds, not collectReferencedMatchIds: the editor must
        // resolve UNSHIPPED clips too, or their rows vanish (see displayItems).
        // A failed game is asked again when a playlist with clips on it opens
        // (or by its Try again); until then that playlist says so.
        const first = restored ? collectClipMatchIds([restored]) : [];
        const firstIds = new Set(first);
        const rest = collectClipMatchIds(loadedPlaylists).filter((id) => !firstIds.has(id));
        void (first.length > 0 ? ensureEventsFor(first) : Promise.resolve([])).then(() => {
          if (!stale && rest.length > 0) void ensureEventsFor(rest);
        });
      })
      .catch(() => {})
      .finally(() => { if (!stale) setLoading(false); });
    return () => {
      stale = true;
      window.clearTimeout(highlightTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrgId]);

  // Demo seeding can land after this page mounts (auth-context fires
  // demo-seeded when the sample-game copy completes), and imports elsewhere
  // dispatch matches-changed — refresh the match list so the clip browser's
  // empty state self-corrects. Matches only: rerunning the full load effect
  // would clobber the open playlist's selection/editing state. Fresh row
  // fields win (a relink's videoUrl or a re-set syncPoint must propagate —
  // keeping old objects verbatim silently discarded those updates); only the
  // merged play-by-play survives from the old object, since shells arrive
  // with events: [] and ensureEventsFor skips already-loaded ids.
  useEffect(() => {
    const refreshMatches = () => {
      listMatchesLight(activeOrgId ?? undefined, { ownOnly: true, includeUnscoped: activeOrgIsPersonal })
        .then((shells) => {
          setMatches((prev) => {
            // listMatchesLight returns [] on a FAILED query too (it reports,
            // but can't throw). Blanking `matches` here empties eventByKey and
            // silently drops every clip card from the open playlist — a
            // relink (which fires matches-changed) must never do that. Keep
            // the previous rows; the only way to lose a match mid-session
            // would be a delete from another device, which self-corrects on
            // the next successful refresh or remount.
            if (shells.length === 0 && prev.length > 0) return prev;
            const prevById = new Map(prev.map((m) => [m.id, m]));
            return shells.map((s) => {
              const known = prevById.get(s.id);
              return known ? { ...s, events: known.events } : s;
            });
          });
        })
        .catch(() => {});
      // A relink of a game in another space fires matches-changed too.
      const outside = outsideMatchesRef.current;
      if (outside.length > 0) {
        listMatchesByIds(outside.map((m) => m.id)).then((rows) => {
          if (rows.length === 0) return;
          // Merged into `prev`, not replaced by the answer: the answer is for
          // the ids asked a moment ago, while ensureEventsFor may have added a
          // row since (its game then counts as read) and a row the answer
          // leaves out is still a game here. Dropping either hides that
          // game's clips, and a reorder or Group would delete them.
          setOutsideMatches((prev) => {
            const byId = new Map(rows.map((r) => [r.id, r]));
            return prev.map((m) => {
              const r = byId.get(m.id);
              return r ? { ...r, events: m.events } : m;
            });
          });
        });
      }
    };
    window.addEventListener("demo-seeded", refreshMatches);
    window.addEventListener("matches-changed", refreshMatches);
    return () => {
      window.removeEventListener("demo-seeded", refreshMatches);
      window.removeEventListener("matches-changed", refreshMatches);
    };
  }, [activeOrgId, activeOrgIsPersonal]);

  /**
   * Fetch play-by-play for matches that don't have it yet and merge it in.
   *
   * The mount load covers only games a playlist references, so a clip added
   * from the clip browser has its game asked for here before it is saved.
   * Already-loaded ids are skipped, making repeat asks free; an id already
   * being fetched is waited for, so the promise resolves only once every
   * asked game's plays are in `matches` and `outsideMatches` (handleAddClips
   * treats it so), or their read failed. Existing events are
   * preserved — only the newly fetched matches change. A failed game stays
   * unread and is fetched again the next time it is asked for; while it is
   * fetched it is no longer failed, so its playlist shows loading rows.
   * A game this page has no row for (in another space: a clip pasted from
   * there) has its row read too, into `outsideMatches`; it counts as read
   * only once that row is in. A success that leaves an upload held for its
   * plays (handleShip) with every game read lets that upload go on.
   *
   * Resolves with the asked games whose plays could not be read; empty when
   * all are in memory. Never rejects. The lookups the share and upload paths
   * read after awaiting this (`matchLookupRef`, `eventByKeyRef`) take the
   * plays at once, before the render that brings them.
   */
  const ensureEventsFor = useCallback(async (matchIds: string[]): Promise<string[]> => {
    const gen = eventsGenRef.current;
    const inFlight = eventFetchInFlightRef.current;
    const asked = [...new Set(matchIds)].filter(Boolean);
    const notLoaded = asked.filter((id) => !loadedEventMatchIdsRef.current.has(id));
    const waits = notLoaded.flatMap((id) => inFlight.get(id) ?? []);
    const wanted = notLoaded.filter((id) => !inFlight.has(id));
    if (wanted.length > 0) {
      setPlaysFailed((prev) => withIds(prev, [], wanted));
      // Started a tick later, so the ids are in the map before any outcome
      // (even a synchronous throw) takes them out again; a failure leaves the
      // map, so the next ask fetches the game afresh.
      const fetching = Promise.resolve()
        .then(() => listEventsForMatchesChecked(wanted))
        .then(async ({ byMatch, failed }) => {
          if (eventsGenRef.current !== gen) return;
          const rowless = Object.keys(byMatch).filter((id) => !matchLookupRef.current.has(id));
          const fetchedRows = rowless.length > 0 ? await listMatchesByIds(rowless).catch((): StoredMatch[] => []) : [];
          if (eventsGenRef.current !== gen) return;
          const rows = new Set([...matchLookupRef.current.keys(), ...fetchedRows.map((m) => m.id)]);
          const settled = settlePlaysRead(wanted, { byMatch, failed }, rows);
          const { read } = settled;
          for (const id of read) loadedEventMatchIdsRef.current.add(id);
          const merge = (prev: StoredMatch[]) => {
            if (!prev.some((m) => byMatch[m.id])) return prev;
            return prev.map((m) => (byMatch[m.id] ? { ...m, events: byMatch[m.id] } : m));
          };
          const added = mergeEventsIntoMatches(fetchedRows, byMatch);
          setMatches(merge);
          setOutsideMatches((prev) => {
            const merged = merge(prev);
            const fresh = added.filter((m) => !merged.some((o) => o.id === m.id));
            return fresh.length > 0 ? [...merged, ...fresh] : merged;
          });
          setPlaysRead((prev) => withIds(prev, read));
          setPlaysFailed((prev) => withIds(prev, settled.failed, read));
          const lookup = new Map(matchLookupRef.current);
          for (const m of added) if (!lookup.has(m.id)) lookup.set(m.id, m);
          const events = new Map(eventByKeyRef.current);
          for (const [id, evs] of Object.entries(byMatch)) {
            const m = lookup.get(id);
            if (!m) continue;
            lookup.set(id, { ...m, events: evs });
            for (const e of evs) events.set(`${id}:${e.eventId}`, e);
          }
          matchLookupRef.current = lookup;
          eventByKeyRef.current = events;
          // An upload held because these plays were missing goes on now: a
          // real trigger (a failure never bumps the nonce, so this can't loop).
          const held = shipHeldRef.current;
          if (read.length > 0 && held.size > 0) {
            const ready = playlistsWithPlaysRead(held.keys(), [selectedRef.current, ...playlistsRef.current], loadedEventMatchIdsRef.current);
            if (ready.length > 0) {
              for (const id of ready) held.delete(id);
              setShipNonce((n) => n + 1);
            }
          }
        })
        .catch((e) => {
          console.error("ensureEventsFor:", e);
          if (eventsGenRef.current === gen) setPlaysFailed((prev) => withIds(prev, wanted));
        })
        .finally(() => {
          for (const id of wanted) inFlight.delete(id);
        });
      for (const id of wanted) inFlight.set(id, fetching);
      waits.push(fetching);
    }
    await Promise.all(waits);
    return asked.filter((id) => !loadedEventMatchIdsRef.current.has(id));
  }, []);

  /**
   * Fetch the user's labels on every clip of these games and merge them in,
   * the way ensureEventsFor does for play-by-play: loaded and in-flight games
   * are skipped, other games' entries stay. The editor asks for the open
   * playlist's games, the clip browser for the game it shows. Merged, not
   * replaced, so a label toggled while its game's rows are still on the way
   * isn't lost.
   */
  const ensureLabelsFor = useCallback(async (matchIds: string[]) => {
    if (!activeOrgId) return;
    const wanted = matchIds.filter(
      (id) => id && !loadedLabelMatchIdsRef.current.has(id) && !labelFetchInFlightRef.current.has(id),
    );
    if (wanted.length === 0) return;
    for (const id of wanted) labelFetchInFlightRef.current.add(id);
    try {
      const [rows, customRows] = await Promise.all([listAssignmentsForMatches(activeOrgId, wanted), listCustomClipAssignments(activeOrgId, wanted)]);
      for (const id of wanted) loadedLabelMatchIdsRef.current.add(id);
      // No labels on these games: nothing changes, and nothing behind the clip browser renders again.
      if (rows.length === 0 && customRows.length === 0) return;
      setClipAssignments((prev) => {
        const next = new Map(prev);
        const put = (key: string, labelId: string) => {
          const set = new Set(next.get(key) ?? []);
          set.add(labelId);
          next.set(key, set);
        };
        for (const r of rows) put(`${r.matchId}:${r.eventId}`, r.labelId);
        // A coach's own clips, under their own keys (docs/custom-clips.md).
        for (const r of customRows) put(customClipKey(r.matchId, r.clipId), r.labelId);
        return next;
      });
    } catch (e) {
      console.error("ensureLabelsFor:", e);
    } finally {
      for (const id of wanted) labelFetchInFlightRef.current.delete(id);
    }
  }, [activeOrgId]);

  // Load label vocabulary for the active org. Re-runs when org switches.
  useEffect(() => {
    if (!activeOrgId) { setLabels([]); return; }
    listLabels(activeOrgId)
      .then((rows) => setLabels(rows))
      .catch((e) => console.error("listLabels:", e));
  }, [activeOrgId]);

  // A filter is a momentary lens — switching playlists clears it.
  useEffect(() => {
    setQueueFilters({ ...EMPTY_QUEUE_FILTERS });
    setFilterPopoverOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // The clips whose labels we need, plus a stable string identity for that
  // set. Every mutation (note keystroke, roll nudge, reorder) replaces the
  // whole `selected` object, so keying the effect below on `selected` re-ran
  // two label fetches — each fanning out one query per distinct match — on
  // every debounced note save. The clip SET is what the fetch depends on.
  const selectedClipKeys = useMemo<ClipKey[]>(
    () =>
      selected
        ? selected.items.filter(isClipItem).map((c) => ({ matchId: c.matchId, eventId: c.eventId }))
        : [],
    [selected],
  );
  const selectedClipKeysKey = useMemo(
    () => selectedClipKeys.map((c) => `${c.matchId}:${c.eventId}`).join(","),
    [selectedClipKeys],
  );

  // Self-heal the open queue: displayItems silently drops any clip whose
  // event isn't loaded, so a playlist referencing matches the mount fetch
  // missed (it failed, or the playlist arrived after mount) rendered its
  // clips invisible until the clip browser happened to fetch that game.
  // ensureEventsFor skips loaded/in-flight ids, so this is free when healthy.
  // The clips' labels come from the same kind of per-game cache.
  useEffect(() => {
    const games = [...new Set(selectedClipKeys.map((c) => c.matchId))];
    const missing = games.filter((id) => !loadedEventMatchIdsRef.current.has(id));
    if (missing.length > 0) void ensureEventsFor(missing);
    void ensureLabelsFor(games);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectedClipKeys is fully represented by selectedClipKeysKey
  }, [selectedClipKeysKey, ensureEventsFor, ensureLabelsFor]);

  // The coach's own clips the open playlist holds (docs/custom-clips.md), read by id as it opens: what each row is
  // (its range, name, people) lives in custom_clips, not in the row. A clip read once stays for the session; one
  // that can't be read (deleted, not shared) is counted as read, and its row isn't shown.
  const [customClipById, setCustomClipById] = useState<ReadonlyMap<string, CustomClip>>(() => new Map());
  const [customRead, setCustomRead] = useState<ReadonlySet<string>>(() => new Set());
  const customAskedRef = useRef(new Set<string>());
  const selectedCustomIds = useMemo(
    () => (selected ? selected.items.flatMap((i) => (i.type === "custom" ? [i.clipId] : [])) : []),
    [selected],
  );
  const selectedCustomIdsKey = selectedCustomIds.join(",");
  useEffect(() => {
    const wanted = selectedCustomIds.filter((id) => !customAskedRef.current.has(id));
    if (wanted.length === 0) return;
    for (const id of wanted) customAskedRef.current.add(id);
    void listCustomClipsByIds(wanted).then((clips) => {
      setCustomClipById((prev) => {
        const next = new Map(prev);
        for (const c of clips) next.set(c.id, c);
        return next;
      });
      setCustomRead((prev) => new Set([...prev, ...wanted]));
    });
    // A clip's game: its plays (what the clip follows on a resync) and its labels, as for a play's.
    const games = [...new Set(selected?.items.flatMap((i) => (i.type === "custom" ? [i.matchId] : [])) ?? [])];
    const missing = games.filter((id) => !loadedEventMatchIdsRef.current.has(id));
    if (missing.length > 0) void ensureEventsFor(missing);
    void ensureLabelsFor(games);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectedCustomIds is fully represented by its key
  }, [selectedCustomIdsKey]);

  /**
   * Clip lookup by `matchId:eventId`.
   *
   * The queue row renderers used to run
   * `selected.items.filter(isClipItem).find(...)` per row — a fresh
   * intermediate array plus a linear scan for every rendered row, so a
   * 150-clip playlist did 150 allocations and ~22,500 comparisons per render,
   * in each of the two view modes.
   */
  const clipByKey = useMemo(() => {
    const map = new Map<string, PlaylistClipItem>();
    if (selected) {
      for (const item of selected.items) {
        if (isClipItem(item)) map.set(`${item.matchId}:${item.eventId}`, item);
      }
    }
    return map;
  }, [selected]);

  // -------------------------------------------------------------------------
  // Label handlers — vocabulary mgmt + per-clip and bulk assignment
  // -------------------------------------------------------------------------
  // The latest labels and assignments, for the handlers below to read when they run: a handler that
  // lists them in its deps gets a new identity on every label toggle, and with it a new
  // labelHandlers object for the Add clips sheet.
  const clipAssignmentsRef = useRef(clipAssignments);
  clipAssignmentsRef.current = clipAssignments;
  const labelsRef = useRef(labels);
  labelsRef.current = labels;

  const setClipAssignmentLocal = useCallback(
    (matchId: string, eventId: number, mutator: (s: Set<string>) => Set<string>) => {
      const key = `${matchId}:${eventId}`;
      setClipAssignments((prev) => {
        const next = new Map(prev);
        const current = next.get(key) ?? new Set<string>();
        next.set(key, mutator(new Set(current)));
        return next;
      });
    },
    [],
  );

  const handleToggleClipLabel = useCallback(
    async (matchId: string, eventId: number, labelId: string, state: LabelTriState) => {
      if (!activeOrgId) return;
      // 'all' -> remove, 'some'/'none' -> add (Trello union semantics)
      const nextAssigned = state === "all" ? false : true;
      // Optimistic update
      setClipAssignmentLocal(matchId, eventId, (s) => {
        if (nextAssigned) s.add(labelId); else s.delete(labelId);
        return s;
      });
      try {
        const existing = clipAssignmentsRef.current.get(`${matchId}:${eventId}`) ?? new Set<string>();
        const wanted = new Set(existing);
        if (nextAssigned) wanted.add(labelId); else wanted.delete(labelId);
        await apiSetClipAssignments(activeOrgId, matchId, eventId, Array.from(wanted));
        if (nextAssigned) trackEvent("label_applied", { bulk: false });
      } catch (e) {
        console.error("toggle clip label:", e);
        toast.error("Failed to update label");
      }
    },
    [activeOrgId, setClipAssignmentLocal],
  );

  /** One label on or off a coach's own clip (docs/custom-clips.md), as handleToggleClipLabel for a play. */
  const handleToggleCustomLabel = useCallback(
    async (matchId: string, clipId: string, labelId: string, state: LabelTriState) => {
      if (!activeOrgId) return;
      const on = state !== "all";
      const key = customClipKey(matchId, clipId);
      const before = new Set(clipAssignmentsRef.current.get(key) ?? []);
      const wanted = new Set(before);
      if (on) wanted.add(labelId);
      else wanted.delete(labelId);
      setClipAssignments((prev) => new Map(prev).set(key, wanted));
      try {
        await setCustomClipAssignments(activeOrgId, matchId, clipId, [...wanted]);
        if (on) trackEvent("label_applied", { bulk: false, custom: true });
      } catch (e) {
        console.error("toggle custom clip label:", e);
        setClipAssignments((prev) => new Map(prev).set(key, before));
        toast.error("Failed to update label");
      }
    },
    [activeOrgId],
  );

  const handleCreateLabel = useCallback(
    async (name: string, color: LabelColor): Promise<Label> => {
      if (!activeOrgId) throw new Error("No active org");
      const created = await apiCreateLabel(activeOrgId, name, color);
      trackEvent("label_created", { seeded: false });
      setLabels((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      return created;
    },
    [activeOrgId],
  );

  const handleRenameLabel = useCallback(async (id: string, name: string) => {
    await apiUpdateLabel(id, { name });
    setLabels((prev) => prev.map((l) => (l.id === id ? { ...l, name } : l))
      .sort((a, b) => a.name.localeCompare(b.name)));
  }, []);

  const handleRecolorLabel = useCallback(async (id: string, color: LabelColor) => {
    await apiUpdateLabel(id, { color });
    setLabels((prev) => prev.map((l) => (l.id === id ? { ...l, color } : l)));
  }, []);

  // A label's key (packages/shared/lib/label-keys.ts). The label that had the key loses it, here
  // as in the database (set_label_hotkey).
  const handleSetLabelKey = useCallback(
    async (id: string, slot: number | null) => {
      const before = new Map(labelsRef.current.map((l) => [l.id, l.hotkey]));
      setLabels((prev) => withLabelKey(prev, id, slot).labels);
      try {
        await apiSetLabelHotkey(id, slot);
      } catch (e) {
        console.error("set label key:", e);
        setLabels((prev) => prev.map((l) => (before.has(l.id) ? { ...l, hotkey: before.get(l.id) ?? null } : l)));
        toast.error("Couldn't set the key", { description: "Check the connection and try again." });
      }
    },
    [],
  );

  const handleDeleteLabel = useCallback(async (id: string) => {
    await apiDeleteLabel(id);
    setLabels((prev) => prev.filter((l) => l.id !== id));
    // Strip it from every clip's assignment set so chips disappear instantly.
    setClipAssignments((prev) => {
      const next = new Map<string, Set<string>>();
      for (const [k, set] of prev.entries()) {
        if (set.has(id)) {
          const newSet = new Set(set);
          newSet.delete(id);
          next.set(k, newSet);
        } else {
          next.set(k, set);
        }
      }
      return next;
    });
  }, []);

  const handleSeedDefaultLabels = useCallback(async () => {
    if (!activeOrgId) return;
    await seedDefaultLabels(activeOrgId);
    trackEvent("label_created", { seeded: true });
    const rows = await listLabels(activeOrgId);
    setLabels(rows);
  }, [activeOrgId]);

  // Derived: clip keys (only clips, not text cards) currently multi-selected.
  const selectedClipKeyPairs = useMemo<ClipKey[]>(() => {
    const out: ClipKey[] = [];
    for (const key of selectedClipIds) {
      if (key.startsWith("text:")) continue;
      const [matchId, eventIdStr] = key.split(":");
      const eventId = Number(eventIdStr);
      if (matchId && Number.isFinite(eventId)) out.push({ matchId, eventId });
    }
    return out;
  }, [selectedClipIds]);

  // Tri-state per label for the currently selected clips.
  const { bulkAssignedAll, bulkAssignedSome } = useMemo(() => {
    const all = new Set<string>();
    const some = new Set<string>();
    if (selectedClipKeyPairs.length === 0) return { bulkAssignedAll: all, bulkAssignedSome: some };
    const counts = new Map<string, number>();
    for (const { matchId, eventId } of selectedClipKeyPairs) {
      const s = clipAssignments.get(`${matchId}:${eventId}`);
      if (!s) continue;
      for (const id of s) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const total = selectedClipKeyPairs.length;
    for (const [id, n] of counts.entries()) {
      if (n === total) all.add(id);
      else if (n > 0) some.add(id);
    }
    return { bulkAssignedAll: all, bulkAssignedSome: some };
  }, [selectedClipKeyPairs, clipAssignments]);

  /** One label on or off many clips at once: the selection bar's and the clip browser's bulk picker. */
  const applyBulkLabel = useCallback(
    async (clips: ClipKey[], labelId: string, state: LabelTriState) => {
      if (!activeOrgId || clips.length === 0) return;
      const mode: "add" | "remove" = state === "all" ? "remove" : "add";
      // Optimistic UI
      setClipAssignments((prev) => {
        const next = new Map(prev);
        for (const { matchId, eventId } of clips) {
          const key = `${matchId}:${eventId}`;
          const set = new Set(next.get(key) ?? []);
          if (mode === "add") set.add(labelId); else set.delete(labelId);
          next.set(key, set);
        }
        return next;
      });
      try {
        await apiBulkAssign(activeOrgId, clips, labelId, mode);
        if (mode === "add") trackEvent("label_applied", { bulk: true });
      } catch (e) {
        console.error("bulk toggle label:", e);
        toast.error("Failed to apply label");
      }
    },
    [activeOrgId],
  );

  const handleBulkToggleLabel = useCallback(
    (labelId: string, state: LabelTriState) => applyBulkLabel(selectedClipKeyPairs, labelId, state),
    [applyBulkLabel, selectedClipKeyPairs],
  );

  // What the Add clips sheet is handed for its labels: one object while none of these change.
  const clipBrowserLabelHandlers = useMemo(
    () => ({
      onToggleClip: handleToggleClipLabel,
      onToggleCustom: handleToggleCustomLabel,
      onBulkToggle: applyBulkLabel,
      onCreate: handleCreateLabel,
      onRename: handleRenameLabel,
      onRecolor: handleRecolorLabel,
      onDelete: handleDeleteLabel,
      onSetKey: handleSetLabelKey,
      onSeedDefaults: handleSeedDefaultLabels,
    }),
    [
      handleToggleClipLabel,
      handleToggleCustomLabel,
      applyBulkLabel,
      handleCreateLabel,
      handleRenameLabel,
      handleRecolorLabel,
      handleDeleteLabel,
      handleSetLabelKey,
      handleSeedDefaultLabels,
    ],
  );


  // Every game a clip here can be on: this space's plus the outside ones.
  const clipMatches = useMemo(
    () => (outsideMatches.length > 0 ? [...matches, ...outsideMatches] : matches),
    [matches, outsideMatches],
  );

  // Build match lookup for cross-match event resolution
  const matchLookup = useMemo(
    () => new Map(clipMatches.map((m) => [m.id, m])),
    [clipMatches]
  );
  const matchLookupRef = useRef(matchLookup);
  useEffect(() => { matchLookupRef.current = matchLookup; }, [matchLookup]);

  // The games the open playlist holds clips from, as a stable string: every
  // clip add replaces `selected`, the set of games rarely changes.
  const playlistGameIdsKey = useMemo(
    () => (selected ? [...new Set(selected.items.filter(isClipItem).map((c) => c.matchId))].sort().join(",") : ""),
    [selected],
  );
  // Add clips leaves archived games out, except the one a "Build a playlist"
  // came from and the open playlist's own (addClipsGames has the rule).
  const addClipsMatches = useMemo(
    (): StoredMatch[] =>
      addClipsGames(matches, addClipsFrom, new Set(playlistGameIdsKey ? playlistGameIdsKey.split(",") : [])),
    [matches, addClipsFrom, playlistGameIdsKey],
  );

  /**
   * Event lookup by `matchId:eventId`, built once per matches change.
   *
   * Resolving a clip through `match.events.find(...)` scanned a full
   * play-by-play array (~500 events per game) for every clip, so a 150-clip
   * playlist cost ~75,000 comparisons on each recompute of the queue.
   */
  const eventByKey = useMemo(() => {
    const map = new Map<string, PlayByPlayEvent>();
    for (const m of clipMatches) {
      for (const e of m.events) map.set(`${m.id}:${e.eventId}`, e);
    }
    return map;
  }, [clipMatches]);
  // For the share and upload paths, which build after awaiting
  // ensureEventsFor (it puts fresh plays in here at once).
  const eventByKeyRef = useRef(eventByKey);
  useEffect(() => { eventByKeyRef.current = eventByKey; }, [eventByKey]);

  // Shared clips cut with an older sync than their game's (a re-cut cut short
  // by quitting, a sync changed on another computer or by the cloud games'
  // shared sync) are put right when their playlist opens: re-cut here, or
  // hidden when the video isn't on this computer. A coach's own clips too
  // (their file's window against today's). Once per game per session; only
  // the owner can rewrite clips.
  const reconciledRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!selected || !user || selected.createdBy !== user.id) return;
    const games = gamesToReconcile(selected.items, (c) =>
      !reconciledRef.current.has(c.matchId) &&
      !!matchLookup.get(c.matchId)?.syncPoint &&
      (c.type === "custom" || eventByKey.has(`${c.matchId}:${c.eventId}`)),
    );
    for (const id of games) {
      reconciledRef.current.add(id);
      // A change made this session is being followed already.
      if (!isSyncRefreshRunning(id)) void afterSyncChange(matchLookup.get(id)!, undefined);
    }
  }, [selected, user, matchLookup, eventByKey]);

  // Each linked recording's length, for the "skips the breaks" hint and Fix sync.
  useEffect(() => {
    if (!selected) return;
    const paths = new Set<string>();
    for (const c of selected.items.filter(isClipItem)) {
      const url = matchLookup.get(c.matchId)?.videoUrl;
      if (url && isLocalPath(url) && !(url in videoDurations)) paths.add(url);
    }
    let cancelled = false;
    for (const path of paths) {
      void probeVideoDuration(path).then((d) => {
        if (!cancelled && d) setVideoDurations((prev) => ({ ...prev, [path]: d }));
      });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, matchLookup]);

  /**
   * A game in this playlist whose clips land past the end of its video, or
   * whose play-by-play runs past it with no quarter syncs: the video
   * probably skips the breaks between quarters. One hint at a time.
   */
  const looksCutByMatch = useMemo(() => {
    const out = new Map<string, boolean>();
    for (const m of matches) {
      if (!m.syncPoint || !m.videoUrl || m.syncPoint.periods || m.events.length === 0) continue;
      const duration = videoDurations[m.videoUrl];
      if (!duration) continue;
      out.set(m.id, videoLooksCut({ durationSeconds: duration, events: m.events, sync: m.syncPoint }).cut);
    }
    return out;
  }, [matches, videoDurations]);

  const syncHint = useMemo(() => {
    if (!selected) return null;
    const pair = { pre: preRoll, post: postRoll };
    const clipsByMatch = new Map<string, PlaylistClipItem[]>();
    for (const c of selected.items.filter(isClipItem)) clipsByMatch.set(c.matchId, [...(clipsByMatch.get(c.matchId) ?? []), c]);
    for (const [matchId, clips] of clipsByMatch) {
      const m = matchLookup.get(matchId);
      if (!m?.syncPoint || !m.videoUrl || m.isDemo || hintDismissed.has(matchId) || m.syncPoint.breaksCut === false) continue;
      const duration = videoDurations[m.videoUrl];
      if (!duration) continue;
      let pastEnd = 0;
      // The clip Fix sync opens on from the banner: the first past the end,
      // else the first from Q2 on (the quarters that drift). A Q1 clip can't
      // show cut breaks, so a playlist with only Q1 clips gets no such door.
      let firstPastEnd: QueueItem | null = null;
      let firstLater: QueueItem | null = null;
      for (const c of clips) {
        const event = eventByKey.get(`${matchId}:${c.eventId}`);
        const t = event ? computeVideoTime(event, m.syncPoint) : null;
        if (!event) continue;
        const item = { event, matchId };
        if (event.period >= 2) firstLater ??= item;
        if (t !== null && clipBounds(t, pair.pre, pair.post, c.preRollOffset, c.postRollOffset).start >= duration - 0.25) {
          pastEnd++;
          firstPastEnd ??= item;
        }
      }
      const looksCut = looksCutByMatch.get(matchId) ?? false;
      if (pastEnd > 0 || looksCut) {
        return {
          matchId,
          title: m.title,
          pastEnd,
          reason: pastEnd > 0 ? "past_end" : "looks_cut",
          firstClip: firstPastEnd ?? firstLater,
        };
      }
    }
    return null;
  }, [selected, matchLookup, eventByKey, videoDurations, hintDismissed, preRoll, postRoll, looksCutByMatch]);
  useEffect(() => {
    if (!syncHint || hintShownRef.current.has(syncHint.matchId)) return;
    hintShownRef.current.add(syncHint.matchId);
    trackEvent("sync_hint_shown", { reason: syncHint.reason, clips: syncHint.pastEnd });
  }, [syncHint]);

  // Determine the primary match for a playlist (first clip item's match)
  function primaryMatchId(pl: Playlist): string | null {
    return pl.items.find(isClipItem)?.matchId ?? null;
  }

  // Initialize activeMatchId when the selected playlist changes; also stop playback
  useEffect(() => {
    handleStop();
    setShowClipBrowser(false);
    const mId = selected ? primaryMatchId(selected) : null;
    setActiveMatchId(mId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // Swap video source whenever activeMatchId changes
  useEffect(() => {
    if (!activeMatchId) { setLocalVideoUrl(null); return; }
    const m = matchLookupRef.current.get(activeMatchId);
    if (!m?.videoUrl) { setLocalVideoUrl(null); return; }
    const url = m.videoUrl;
    if (!isCloudVideo(url)) {
      setLocalVideoUrl(isLocalPath(url) ? streamFileSrc(url) : url);
      return;
    }
    // A cloud game plays from a signed URL: nothing shows until it is signed.
    setLocalVideoUrl(null);
    let live = true;
    resolveVideoSrc(url).then(
      (src) => live && setLocalVideoUrl(src),
      (e) => console.warn("[cloud-video]", e),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMatchId]);

  // Apply any pending cross-match seek once the new video is ready
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !localVideoUrl || !pendingSeekRef.current) return;
    function handleCanPlay() {
      if (!pendingSeekRef.current) return;
      const { seekTo, clipEnd } = pendingSeekRef.current;
      pendingSeekRef.current = null;
      seekAndPlay(video!, seekTo, clipEnd);
    }
    video.addEventListener("canplay", handleCanPlay, { once: true });
    return () => video.removeEventListener("canplay", handleCanPlay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localVideoUrl]);

  // Folder tree: parent id (null = root) -> sorted child folders
  const childFolders = useMemo(() => childFoldersByParent(folders), [folders]);

  // Both feed the "Move to folder" submenus, which every playlist row and
  // every folder row builds. JSX children are constructed eagerly — Radix
  // declines to MOUNT a closed menu, but the array and each item's `disabled`
  // prop are already computed — so calling flattenFolderTree/wouldCreateCycle
  // inline cost O(F) and O(F²) per row on every render, menus closed or not.
  // Hoisted here they are computed once per folder change.
  const flatFolders = useMemo(() => flattenFolderTree(folders), [folders]);
  const folderDescendants = useMemo(() => buildDescendantMap(folders), [folders]);

  // folderId -> lowercased "own name + all ancestor names", so searching a
  // parent folder's name surfaces playlists in its subfolders too.
  const folderSearchText = useMemo(() => {
    const map = new Map<string, string>();
    const byId = new Map(folders.map((f) => [f.id, f]));
    for (const f of folders) {
      const names = [f.name, ...ancestorIds(folders, f.id).map((id) => byId.get(id)?.name ?? "")];
      map.set(f.id, names.join(" ").toLowerCase());
    }
    return map;
  }, [folders]);

  // The playlists the coach sees: a report's own clips (kind "report") are in the list read, so the
  // editor can open them from their report, but are listed with Reports, never here.
  const listedPlaylists = useMemo(() => playlists.filter((p) => !isReportClips(p)), [playlists]);

  // Filter playlists by search (playlist name or any ancestor folder name)
  const filteredPlaylists = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return listedPlaylists;
    return listedPlaylists.filter((pl) => {
      if (pl.name.toLowerCase().includes(q)) return true;
      if (pl.folderId && folderSearchText.get(pl.folderId)?.includes(q)) return true;
      return false;
    });
  }, [listedPlaylists, search, folderSearchText]);

  // While searching, render only folders that contain a match (or an ancestor
  // of one) — empty branches disappear instead of cluttering the results.
  const visibleFolderIdsWhileSearching = useMemo(() => {
    if (!search.trim()) return null;
    const visible = new Set<string>();
    for (const pl of filteredPlaylists) {
      if (!pl.folderId) continue;
      visible.add(pl.folderId);
      for (const id of ancestorIds(folders, pl.folderId)) visible.add(id);
    }
    return visible;
  }, [search, filteredPlaylists, folders]);

  // Group filtered playlists by folderId
  const byFolder = useMemo(() => {
    const map = new Map<string | null, Playlist[]>();
    for (const pl of filteredPlaylists) {
      const key = pl.folderId ?? null;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(pl);
    }
    return map;
  }, [filteredPlaylists]);

  // Reset clock sort when the selected playlist changes
  useEffect(() => { setClockSort("none"); }, [selected?.id]);

  // Clear clip selection and focus when active playlist changes
  useEffect(() => {
    setSelectedClipIds(new Set());
    setFocusKey(null);
    setAnchorKey(null);
    setKeyboardNav(false);
  }, [selected?.id]);

  const isMultiMatch = useMemo(
    () => new Set(selected?.items.filter(isClipItem).map((c) => c.matchId)).size > 1,
    [selected]
  );

  const hasTextCards = useMemo(
    () => selected?.items.some((i) => i.type === 'text') ?? false,
    [selected]
  );

  const hasGroups = useMemo(
    () => selected?.items.some((i) => !!i.groupId) ?? false,
    [selected]
  );

  /** itemKey -> groupId, from the source-of-truth items array. */
  const itemGroupIds = useMemo(() => {
    const m = new Map<string, string>();
    for (const it of selected?.items ?? []) {
      if (it.groupId) m.set(playlistItemKey(it), it.groupId);
    }
    return m;
  }, [selected]);

  // Clock sort would tear group runs apart, just like it would scatter text cards.
  const clockSortLocked = hasTextCards || hasGroups;

  // Whether the open playlist's games' plays are all in memory. Until they
  // are, its list shows nothing (loading rows, or a Try again): a clip whose
  // play is missing would be hidden, and what is built from the rows on
  // screen (a move, Group) would save the playlist without it.
  const openPlays: PlaysState = useMemo(() => {
    const plays = playlistPlaysState(selected?.items ?? null, playsRead, playsFailed);
    // A coach's own clips wait for their read as the plays do: a row shown later would move the ones after it.
    if (plays === "ready" && selectedCustomIds.some((id) => !customRead.has(id))) return "loading";
    return plays;
  }, [selected, playsRead, playsFailed, selectedCustomIds, customRead]);

  // displayItems: ordered mix of QueueItems and PlaylistTextCards
  const displayItems = useMemo((): PlaybackItem[] => {
    if (!selected || openPlays !== "ready") return [];
    const items: PlaybackItem[] = [];
    for (const item of selected.items) {
      if (isClipItem(item)) {
        const event = eventByKey.get(`${item.matchId}:${item.eventId}`);
        if (event) items.push({ event, matchId: item.matchId });
      } else if (item.type === "text") {
        items.push(item);
      } else if (item.type === "custom") {
        // A clip that can't be read (deleted meanwhile) isn't shown; mapDisplayToItems keeps its row where it is.
        const clip = customClipById.get(item.clipId);
        if (clip) {
          const anchor = clip.anchorEventId !== null ? (eventByKey.get(`${item.matchId}:${clip.anchorEventId}`) ?? null) : null;
          items.push({ custom: item, clip, matchId: item.matchId, anchor });
        }
      }
    }
    return items;
  }, [selected, eventByKey, openPlays, customClipById]);

  // sortedEvents: displayItems optionally sorted by clock (only when no text cards or groups)
  const sortedEvents = useMemo((): PlaybackItem[] => {
    if (clockSortLocked || clockSort === "none") return displayItems;
    return [...displayItems].sort((a, b) => {
      if (isTextCard(a) || isTextCard(b)) return 0;
      const aEv = eventOfQueue(a);
      const bEv = eventOfQueue(b);
      if (!aEv || !bEv) return 0;
      if (aEv.period !== bEv.period)
        return clockSort === "asc" ? aEv.period - bEv.period : bEv.period - aEv.period;
      const aT = parseGameClock(formatGameClock(aEv.gameClockTime));
      const bT = parseGameClock(formatGameClock(bEv.gameClockTime));
      return clockSort === "asc" ? bT - aT : aT - bT;
    });
  }, [displayItems, clockSort, clockSortLocked]);

  /** itemKey -> run info over the reorder-space list, for group visuals. */
  const groupRuns = useMemo(
    (): Map<string, GroupRunInfo> => computeGroupRuns(sortedEvents, itemKey, itemGroupIds),
    [sortedEvents, itemGroupIds],
  );

  // -------------------------------------------------------------------------
  // In-playlist filtering (Johannes #4/#12): analysis lens over the queue.
  // Text cards drop while filtering; a clip must match every active
  // dimension (AND across dimensions, OR within one).
  // -------------------------------------------------------------------------
  const filtersActive = queueFiltersActive(queueFilters);

  // The playlist's games, each with every play it has: a moment (a run, Clutch) is read off the whole game.
  const queueMomentGames = useMemo(() => {
    const ids = new Set<string>();
    for (const item of sortedEvents) if (!isTextCard(item)) ids.add((item as QueueItem).matchId);
    return [...ids].map((id) => {
      const m = matchLookup.get(id);
      return { gameId: id, events: m?.events ?? [], gameMarks: m?.gameMarks ?? null };
    });
  }, [sortedEvents, matchLookup]);
  const queueMoments = usePlayMoments(queueMomentGames);

  const filteredEvents = useMemo((): PlaybackItem[] => {
    if (!filtersActive) return sortedEvents;
    return sortedEvents.filter((item) => {
      if (isTextCard(item)) return false;
      const qi = item as QueueItem;
      if (queueFilters.matchIds.size > 0 && !queueFilters.matchIds.has(qi.matchId)) return false;
      if (isCustomQueue(qi)) return customClipMatches(queueFilters, qi.clip, clipAssignments.get(itemKey(qi)), qi.anchor?.period ?? null);
      const ev = qi.event;
      return matchesPlay(queueFilters, ev, clipAssignments.get(`${qi.matchId}:${ev.eventId}`), queueMoments.momentsOf(qi.matchId, ev.eventId));
    });
  }, [sortedEvents, filtersActive, queueFilters, clipAssignments, queueMoments]);

  /** What the queue, playback, selection and export actually operate on. */
  const queueItems = filtersActive ? filteredEvents : sortedEvents;
  /** The rows on screen, in order: what focus moves over and ranges span. */
  const visibleKeys = useMemo(() => queueItems.map(itemKey), [queueItems]);
  const playableItems = queueItems;
  const playableKeys = visibleKeys;

  // Rows that leave the screen (a filter hid them, or they were removed)
  // leave the selection too, so a bulk remove never takes rows nobody can
  // see; focus and anchor let go of them the same way.
  useEffect(() => {
    setSelectedClipIds((prev) => pruneSelection(prev, visibleKeys) as Set<string>);
    const shown = new Set(visibleKeys);
    setFocusKey((key) => (key !== null && !shown.has(key) ? null : key));
    setAnchorKey((key) => (key !== null && !shown.has(key) ? null : key));
  }, [visibleKeys]);

  // Only offer filter options the open playlist actually contains.
  const queueFilterOptions = useMemo(() => {
    const events: PlayByPlayEvent[] = [];
    const periods = new Set<number>();
    const gameIds = new Set<string>();
    for (const item of sortedEvents) {
      if (isTextCard(item)) continue;
      const qi = item as QueueItem;
      gameIds.add(qi.matchId);
      if (isCustomQueue(qi)) {
        if (qi.anchor?.period) periods.add(qi.anchor.period);
        continue;
      }
      events.push(qi.event);
      if (qi.event.period) periods.add(qi.event.period);
    }
    return {
      players: playersByTeam(events),
      periods: [...periods].sort((a, b) => a - b),
      games: [...gameIds].map((id) => ({ id, title: matchLookup.get(id)?.title ?? "Game" })),
    };
  }, [sortedEvents, matchLookup]);

  // Presets, as in the game view, Teams' Plays and Add clips (one set per space).
  const queuePresets = useFilterPresets(activeOrgId, "playlist");
  const applyQueuePreset = (p: SavedFilters) => {
    const labelIds = labels.map((l) => l.id);
    setQueueFilters((f) => applyPreset(f, p.filters, labelIds));
    queuePresets.applied(p);
    if (presetLabelsMissing(p.filters, labelIds)) toast("This preset's labels no longer exist, so they weren't applied");
  };
  // The toolbar's Filter opens the Filter menu in place; what is on shows over the list as tokens.
  const queueFilterUi = usePlaylistFilters({
    filters: queueFilters,
    onChange: (next) => {
      if (!filtersActive && queueFiltersActive(next)) trackEvent("playlist_filtered");
      setQueueFilters(next);
    },
    games: queueFilterOptions.games,
    players: queueFilterOptions.players,
    labels,
    periods: queueFilterOptions.periods,
    moments: queueMoments,
    open: filterPopoverOpen,
    onOpenChange: setFilterPopoverOpen,
    searchRef: filterSearchRef,
    presets: activeOrgId ? (
      <FilterPresetsMenu
        presets={queuePresets.presets}
        current={queueFilters}
        onApply={applyQueuePreset}
        onSave={(name) => queuePresets.save(name, queueFilters)}
        onRename={queuePresets.rename}
        onDelete={queuePresets.remove}
      />
    ) : undefined,
  });

  // ---------------------------------------------------------------------------
  // Playback
  // ---------------------------------------------------------------------------

  const handleStop = useCallback(() => {
    finishDrawRef.current();
    closeSlowRef.current();
    if (trimActiveRef.current) {
      trimActiveRef.current = false;
      setTrim(null);
    }
    queueRef.current = [];
    queueIdxRef.current = 0;
    setIsPlaying(false);
    setActiveRef(null);
    setActiveTextCard(null);
    setCardPaused(false);
    clipEndRef.current = undefined;
    pendingSeekRef.current = null;
    if (textCardTimerRef.current) {
      clearTimeout(textCardTimerRef.current);
      textCardTimerRef.current = null;
    }
    videoRef.current?.pause();
  }, []);

  /** Reset: the playing clip back to the playlist's clip length, applied while it plays. */
  function adjustActiveClip(preDelta: number, postDelta: number) {
    if (!selected || !activeClipKey) return;
    const existingClip = findItem(selected.items, activeClipKey);
    const hundredths = (n: number) => Math.round(n * 100) / 100;
    // A play's clip can't start after its play or end before it; a custom clip keeps a second of its own.
    const custom = activeClipKey.kind === "custom" ? customClipById.get(activeClipKey.clipId) : undefined;
    const half = custom ? (custom.end - custom.start - 1) / 2 : 0;
    const newPre = Math.max(custom ? -half : -preRoll, hundredths((existingClip?.preRollOffset ?? 0) + preDelta));
    const newPost = Math.max(custom ? -half : -postRoll, hundredths((existingClip?.postRollOffset ?? 0) + postDelta));
    void commitClipOffsets(activeClipKey, newPre, newPost);
    const curQueueItem = queueRef.current[queueIdxRef.current];
    if (!curQueueItem || isTextCard(curQueueItem)) return;
    if (preDelta !== 0) {
      // A new start is worth seeing from the top.
      seekToItem(curQueueItem as QueueItem, newPre, newPost);
      return;
    }
    // Only the end moved: shorten or extend the running clip in place. A
    // restart here would make trimming the tail a stop-start exercise.
    const w = itemWindow(curQueueItem as QueueItem, newPre, newPost);
    if (w && clipEndRef.current !== undefined) clipEndRef.current = w.end;
  }

  /**
   * The one way a clip's own length changes (Reset, a trim, an only-this-clip Fix sync):
   * applied at once, saved, and put back with a toast if the save fails; true once the
   * offsets are saved (the shared upload may still be catching up).
   * An upload recipients already have was cut at the old length, so it is
   * cleared and, in a shared playlist, made again with the new cut.
   */
  async function commitClipOffsets(ref: ClipRef, pre: number, post: number): Promise<boolean> {
    const before = selectedRef.current;
    if (!before) return false;
    if (ref.kind === "custom") return commitCustomOffsets(ref, pre, post);
    const { matchId, eventId } = ref;
    const clip = before.items.filter(isClipItem).find((c) => c.matchId === matchId && c.eventId === eventId);
    if (!clip) return false;
    const shippedUrl = clip.r2Url;
    const isThisClip = (c: PlaylistItem): c is PlaylistClipItem =>
      isClipItem(c) && c.matchId === matchId && c.eventId === eventId;
    const apply = (edit: (c: PlaylistClipItem) => PlaylistClipItem) => {
      const patch = (pl: Playlist): Playlist => ({ ...pl, items: pl.items.map((c) => (isThisClip(c) ? edit(c) : c)) });
      setSelected((prev) => (prev && prev.id === before.id ? patch(prev) : prev));
      if (selectedRef.current?.id === before.id) selectedRef.current = patch(selectedRef.current);
      setPlaylists((prev) => prev.map((p) => (p.id === before.id ? patch(p) : p)));
    };
    apply((c) => ({ ...c, preRollOffset: pre, postRollOffset: post, r2Url: undefined }));
    let result: ClipLengthResult;
    try {
      result = await changeClipLength(before.id, clip, pre, post);
    } catch (err) {
      // Put back only what this change set: a later one may have landed since.
      apply((c) =>
        (c.preRollOffset ?? 0) === pre && (c.postRollOffset ?? 0) === post
          ? { ...c, preRollOffset: clip.preRollOffset, postRollOffset: clip.postRollOffset, r2Url: shippedUrl }
          : c,
      );
      Sentry.captureException(err);
      toast.error("Couldn't save the clip's length");
      return false;
    }
    const reship = () => queuePendingShip({ ...before, items: before.items.map((c) => (isThisClip(c) ? { ...c, r2Url: undefined } : c)) });
    if (result.shippedCut !== "kept") {
      // The old cut is retired, or nothing was uploaded (an upload still
      // running is sorted out by the ship: see applyR2Urls).
      reship();
      return true;
    }
    const keptUpload = (err: unknown) => {
      apply((c) => (c.r2Url === undefined ? { ...c, r2Url: shippedUrl } : c));
      Sentry.captureException(err);
      toast.error("Recipients still see the old cut", {
        description: "The new length is saved, but the shared clip couldn't be replaced.",
        action: {
          label: "Try again",
          onClick: () => {
            apply((c) => ({ ...c, r2Url: undefined }));
            void clearShippedClip(before.id, matchId, eventId, shippedUrl).then(reship, keptUpload);
          },
        },
      });
    };
    keptUpload(result.error);
    return true;
  }

  /**
   * A custom clip's row trimmed (Reset, a trim): its offsets, applied at once and saved; its shared file, cut at
   * the old length, is let go and, in a shared playlist, made again (docs/custom-clips.md).
   */
  async function commitCustomOffsets(ref: Extract<ClipRef, { kind: "custom" }>, pre: number, post: number): Promise<boolean> {
    const before = selectedRef.current;
    if (!before) return false;
    const row = findItem(before.items, ref);
    if (!row || row.type !== "custom") return false;
    const apply = (edit: (c: PlaylistCustomItem) => PlaylistCustomItem) => {
      const patch = (pl: Playlist): Playlist => ({ ...pl, items: pl.items.map((c) => (isItemOf(c, ref) && c.type === "custom" ? edit(c) : c)) });
      setSelected((prev) => (prev && prev.id === before.id ? patch(prev) : prev));
      if (selectedRef.current?.id === before.id) selectedRef.current = patch(selectedRef.current);
      setPlaylists((prev) => prev.map((p) => (p.id === before.id ? patch(p) : p)));
    };
    apply((c) => ({ ...c, preRollOffset: pre, postRollOffset: post, r2Url: undefined }));
    try {
      await updateCustomItem(before.id, ref.clipId, { preRollOffset: pre, postRollOffset: post, r2Url: null });
    } catch (err) {
      apply((c) =>
        (c.preRollOffset ?? 0) === pre && (c.postRollOffset ?? 0) === post ? { ...c, preRollOffset: row.preRollOffset, postRollOffset: row.postRollOffset, r2Url: row.r2Url } : c,
      );
      Sentry.captureException(err);
      toast.error("Couldn't save the clip's length");
      return false;
    }
    queuePendingShip({ ...before, items: before.items.map((c) => (isItemOf(c, ref) ? { ...c, r2Url: undefined } : c)) });
    return true;
  }

  /** Saves a note on the clip it was typed on, and shows every copy of that playlist the new text. */
  function saveClipNote(target: { playlistId: string; ref: ClipRef; note: string }) {
    const { playlistId, ref } = target;
    const note = target.note.trim();
    const patch = (pl: Playlist): Playlist =>
      pl.id !== playlistId ? pl : { ...pl, items: pl.items.map((c) => (isItemOf(c, ref) ? { ...c, note: note || undefined } : c)) };
    const holder = playlistsRef.current.find((p) => p.id === playlistId) ?? selectedRef.current;
    const before = (holder ? findItem(holder.items, ref)?.note : undefined) ?? "";
    if (selectedRef.current) selectedRef.current = patch(selectedRef.current);
    setSelected((prev) => (prev ? patch(prev) : prev));
    setPlaylists((prev) => prev.map(patch));
    if (note === before) return;
    updateItem(playlistId, ref, { note: note || null }).catch((e) => {
      Sentry.captureException(e);
      toast.error("Couldn't save the note");
    });
  }

  /** Saves what was typed, now: on blur, when the active clip changes, and when the timer fires. */
  function flushClipNote() {
    if (clipNoteSaveTimerRef.current) {
      clearTimeout(clipNoteSaveTimerRef.current);
      clipNoteSaveTimerRef.current = null;
    }
    const pending = pendingNoteRef.current;
    pendingNoteRef.current = null;
    if (pending) saveClipNote(pending);
  }

  function handleNoteChange(value: string) {
    setClipNote(value);
    if (!selected || activeRef === null) return;
    pendingNoteRef.current = { playlistId: selected.id, ref: activeRef, note: value };
    if (clipNoteSaveTimerRef.current) clearTimeout(clipNoteSaveTimerRef.current);
    clipNoteSaveTimerRef.current = setTimeout(flushClipNote, 600);
  }

  function handleNoteFocus() {
    noteFocusRef.current = true;
    noteAtFocusRef.current = clipNote.trim();
  }

  function handleNoteBlur() {
    noteFocusRef.current = false;
    flushClipNote();
    const note = clipNote.trim();
    if (note !== noteAtFocusRef.current) {
      trackEvent("clip_note_set", { length: note.length, lines: note ? note.split("\n").length : 0, cleared: note === "" });
    }
  }

  // Leaving the page mid-type must not lose the note.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => flushClipNote(), []);
  // …nor a drawing or a slow-motion change.
  useEffect(() => () => finishDrawRef.current(), []);
  useEffect(() => () => closeSlowRef.current(), []);

  const activeClipOffsets = useMemo(() => {
    const clip = activeRef && selected ? findItem(selected.items, activeRef) : undefined;
    return { pre: clip?.preRollOffset ?? 0, post: clip?.postRollOffset ?? 0 };
  }, [activeRef, selected]);

  // The currently-playing/active clip's identity (a play's or a coach's own), or null. Used by the
  // active-clip label strip rendered above the note textarea.
  const activeClipKey: ClipRef | null = selected ? activeRef : null;

  // The active clip's crop pan (vertical export) + its bounds in source-video
  // seconds — the keyframe strip and seek clamping need the window.
  const activeClipCrop = useMemo(() => {
    const empty = {
      keyframes: undefined as CropKeyframe[] | undefined,
      drawings: undefined as ClipDrawing[] | undefined,
      slowMotion: undefined as SlowSection[] | undefined,
      start: null as number | null,
      end: null as number | null,
    };
    if (!activeClipKey || !selected) return empty;
    const clip = findItem(selected.items, activeClipKey);
    const m = matchLookup.get(activeClipKey.matchId);
    let start: number | null = null;
    let end: number | null = null;
    if (activeClipKey.kind === "custom") {
      const own = customClipById.get(activeClipKey.clipId);
      if (own && clip?.type === "custom") ({ start, end } = customItemWindow(clip, own, m?.events ?? [], m?.syncPoint));
      return { keyframes: clip?.cropKeyframes, drawings: clip?.drawings, slowMotion: clip?.slowMotion, start, end };
    }
    const event = eventByKey.get(`${activeClipKey.matchId}:${activeClipKey.eventId}`);
    if (m?.syncPoint && event) {
      const t = computeVideoTime(event, m.syncPoint);
      if (t !== null) {
        const b = clipBounds(t, preRoll, postRoll, clip?.preRollOffset, clip?.postRollOffset);
        start = b.start;
        end = b.end;
      }
    }
    return { keyframes: clip?.cropKeyframes, drawings: clip?.drawings, slowMotion: clip?.slowMotion, start, end };
  }, [activeClipKey, selected, matchLookup, eventByKey, preRoll, postRoll, customClipById]);

  /** Persist the active clip's crop pan — same optimistic shape as adjustActiveClip. */
  function setActiveClipCropKeyframes(kfs: CropKeyframe[] | null) {
    if (!selected || !activeClipKey) return;
    const newItems = selected.items.map((c) => (isItemOf(c, activeClipKey) ? { ...c, cropKeyframes: kfs ?? undefined } : c));
    const updatedPlaylist = { ...selected, items: newItems };
    setSelected(updatedPlaylist);
    selectedRef.current = updatedPlaylist;
    setPlaylists((prev) => prev.map((p) => (p.id === selected.id ? updatedPlaylist : p)));
    updateItem(selected.id, activeClipKey, { cropKeyframes: kfs }).catch(() => {});
  }

  // The play a drawing's names come from: the clip's own, or the one a coach's own clip follows.
  const drawEventId = activeClipKey?.kind === "play" ? activeClipKey.eventId : activeClipKey ? (customClipById.get(activeClipKey.clipId)?.anchorEventId ?? null) : null;

  // The active clip's drawings as the editor plays them: frozen on their frames, in the source video's time.
  const effectDrawings = useMemo<EffectDrawing[]>(() => {
    const { start, end, drawings } = activeClipCrop;
    if (start === null || end === null || !drawings) return [];
    return drawings
      .filter((d) => d.t > start + 0.1 && d.t < end - 0.1)
      .map((d) => ({ id: d.id, at: d.t, hold: d.hold, shapes: d.shapes, ...(d.stepped ? { stepped: true as const } : {}) }));
  }, [activeClipCrop]);
  const effectSlows = useMemo<SlowSpan[]>(
    () => (activeClipCrop.slowMotion ?? []).map((s) => ({ at: s.t, length: s.length, rate: s.rate })),
    [activeClipCrop],
  );
  const clipEffects = useClipEffects(
    persistentVideo,
    { drawings: effectDrawings, slows: effectSlows },
    playbackSpeed,
    // Off while framing: the window is set on the clip's own time, and recording sets its own speed.
    !!activeClipKey && !draw.session && !activeTextCard && !trim && !cropMode,
  );

  function clipDrawingsOf(target: { playlistId: string; ref: ClipRef }): ClipDrawing[] | undefined {
    const pl = playlistsRef.current.find((p) => p.id === target.playlistId) ?? selectedRef.current;
    return pl ? findItem(pl.items, target.ref)?.drawings : undefined;
  }

  /** Saves a clip's drawings and shows every copy of that playlist the change. */
  function saveClipDrawings(target: { playlistId: string; ref: ClipRef; drawings: ClipDrawing[] }) {
    const { playlistId, ref, drawings } = target;
    const patch = (pl: Playlist): Playlist =>
      pl.id !== playlistId ? pl : { ...pl, items: pl.items.map((c) => (isItemOf(c, ref) ? { ...c, drawings: drawings.length ? drawings : undefined } : c)) };
    if (selectedRef.current) selectedRef.current = patch(selectedRef.current);
    setSelected((prev) => (prev ? patch(prev) : prev));
    setPlaylists((prev) => prev.map(patch));
    updateItem(playlistId, ref, { drawings }).catch((e) => {
      Sentry.captureException(e);
      toast.error("Couldn't save the drawing");
    });
  }

  function flushClipDrawings() {
    if (drawingsSaveTimerRef.current) {
      clearTimeout(drawingsSaveTimerRef.current);
      drawingsSaveTimerRef.current = null;
    }
    const pending = pendingDrawingsRef.current;
    pendingDrawingsRef.current = null;
    if (pending) saveClipDrawings(pending);
  }

  // Every change while drawing is saved shortly after, so closing the editor mid-drawing loses nothing.
  useEffect(() => {
    const target = drawTargetRef.current;
    const d = draw.session?.drawing;
    if (!target || !d) return;
    const current = clipDrawingsOf(target);
    const next = withDrawing(current, d);
    if (JSON.stringify(current ?? []) === JSON.stringify(next)) return;
    pendingDrawingsRef.current = { ...target, drawings: next };
    if (drawingsSaveTimerRef.current) clearTimeout(drawingsSaveTimerRef.current);
    drawingsSaveTimerRef.current = setTimeout(flushClipDrawings, 600);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draw.session?.drawing]);

  /** Draw mode on the playhead's frame, or on a drawing (its marker, or the one the playhead stands on). */
  function enterDraw(existing?: ClipDrawing) {
    const video = videoRef.current;
    const { start, end } = activeClipCrop;
    if (!video || !selected || !activeClipKey || activeTextCard || start === null || end === null) return;
    finishDraw();
    closeSlow();
    setCropMode(false);
    if (trimActiveRef.current) abandonTrim();
    clipEffects.cancel();
    video.pause();
    const target = existing ?? activeClipCrop.drawings?.find((d) => Math.abs(d.t - video.currentTime) <= 0.05);
    const t = target?.t ?? Math.round(clamp(video.currentTime, start + 0.1, end - 0.1) * 1000) / 1000;
    if (Math.abs(video.currentTime - t) > 0.001) video.currentTime = t;
    drawTargetRef.current = { playlistId: selected.id, ref: activeClipKey };
    drawingsAtStartRef.current = activeClipCrop.drawings;
    draw.start(
      refKey(activeClipKey),
      target ?? { id: crypto.randomUUID(), t, hold: HOLD_DEFAULT, shapes: [] },
    );
  }

  /** Leaves draw mode and saves the drawing (dropped when it has no shapes, or when removed). */
  function finishDraw(opts: { remove?: boolean } = {}) {
    const ended = draw.end();
    const target = drawTargetRef.current;
    drawTargetRef.current = null;
    if (!ended || !target) return;
    const d = opts.remove ? { ...ended, shapes: [] } : ended;
    const current = clipDrawingsOf(target);
    const next = withDrawing(current, d);
    if (drawingsSaveTimerRef.current) {
      clearTimeout(drawingsSaveTimerRef.current);
      drawingsSaveTimerRef.current = null;
    }
    pendingDrawingsRef.current = null;
    if (JSON.stringify(current ?? []) !== JSON.stringify(next)) saveClipDrawings({ ...target, drawings: next });
    if (JSON.stringify(drawingsAtStartRef.current ?? []) !== JSON.stringify(next)) {
      trackEvent("clip_drawing_set", {
        shapes: d.shapes.length,
        spotlights: d.shapes.filter((s) => s.kind === "spotlight").length,
        arrows: d.shapes.filter((s) => s.kind === "arrow").length,
        zones: d.shapes.filter((s) => s.kind === "zone").length,
        walls: d.shapes.filter((s) => s.kind === "wall").length,
        visions: d.shapes.filter((s) => s.kind === "vision").length,
        texts: d.shapes.filter((s) => s.kind === "text" && s.number === undefined).length,
        names: d.shapes.filter((s) => s.kind === "text" && s.number !== undefined).length,
        hold_seconds: d.hold,
        stepped: !!d.stepped,
        drawings_on_clip: next.length,
        removed: d.shapes.length === 0,
      });
    }
  }
  finishDrawRef.current = finishDraw;

  /** The active clip's slow-motion sections, saved shortly after (a stepper is clicked in bursts). */
  function setActiveClipSlowMotion(next: SlowSection[]) {
    const target = slowTargetRef.current;
    if (!target) return;
    const sorted = [...next].sort((a, b) => a.t - b.t);
    const patch = (pl: Playlist): Playlist =>
      pl.id !== target.playlistId
        ? pl
        : {
            ...pl,
            items: pl.items.map((c) => (isItemOf(c, target.ref) ? { ...c, slowMotion: sorted.length ? sorted : undefined } : c)),
          };
    if (selectedRef.current) selectedRef.current = patch(selectedRef.current);
    setSelected((prev) => (prev ? patch(prev) : prev));
    setPlaylists((prev) => prev.map(patch));
    pendingSlowRef.current = { ...target, slowMotion: sorted };
    if (slowSaveTimerRef.current) clearTimeout(slowSaveTimerRef.current);
    slowSaveTimerRef.current = setTimeout(flushClipSlowMotion, 600);
  }

  function flushClipSlowMotion() {
    if (slowSaveTimerRef.current) {
      clearTimeout(slowSaveTimerRef.current);
      slowSaveTimerRef.current = null;
    }
    const p = pendingSlowRef.current;
    pendingSlowRef.current = null;
    if (!p) return;
    updateItem(p.playlistId, p.ref, { slowMotion: p.slowMotion }).catch((e) => {
      Sentry.captureException(e);
      toast.error("Couldn't save the slow motion");
    });
  }

  function clipSlowMotionOf(target: { playlistId: string; ref: ClipRef }): SlowSection[] | undefined {
    const pl = playlistsRef.current.find((p) => p.id === target.playlistId) ?? selectedRef.current;
    return pl ? findItem(pl.items, target.ref)?.slowMotion : undefined;
  }

  /** Opens a section's bar. */
  function selectSlow(section: SlowSection) {
    if (!selected || !activeClipKey) return;
    closeSlow();
    slowTargetRef.current = { playlistId: selected.id, ref: activeClipKey };
    slowAtOpenRef.current = activeClipCrop.slowMotion;
    setSlowEdit({ clipKey: refKey(activeClipKey), id: section.id });
  }

  /** Closes the bar: saves now, and counts the visit if anything changed. */
  function closeSlow() {
    const target = slowTargetRef.current;
    const open = slowEdit;
    flushClipSlowMotion();
    setSlowEdit(null);
    slowTargetRef.current = null;
    if (!target || !open) return;
    const now = clipSlowMotionOf(target) ?? [];
    if (JSON.stringify(slowAtOpenRef.current ?? []) === JSON.stringify(now)) return;
    const section = now.find((s) => s.id === open.id);
    trackEvent("clip_slow_motion_set", {
      rate: section?.rate ?? null,
      length_seconds: section?.length ?? 0,
      sections_on_clip: now.length,
      removed: !section,
    });
  }
  closeSlowRef.current = closeSlow;

  /** "Slow motion": opens the section under the playhead (or just after it), or makes one from here. */
  function openSlowMotion() {
    const video = videoRef.current;
    const { start, end } = activeClipCrop;
    if (!video || !selected || !activeClipKey || activeTextCard || start === null || end === null) return;
    finishDraw();
    setCropMode(false);
    if (trimActiveRef.current) abandonTrim();
    const sections = activeClipCrop.slowMotion ?? [];
    const at = slowAtPlayhead(sections, video.currentTime, start, end, () => crypto.randomUUID());
    if (!at) return;
    if (at.seekTo !== null) video.currentTime = at.seekTo;
    selectSlow(at.open);
    if (!at.created) return;
    slowTargetRef.current = { playlistId: selected.id, ref: activeClipKey };
    setActiveClipSlowMotion([...sections, at.open]);
  }

  const slowSection = slowEdit ? (activeClipCrop.slowMotion?.find((s) => s.id === slowEdit.id) ?? null) : null;
  /** How long a section may be from its start: to the clip's end, or the next section. */
  function slowRoom(s: SlowSection): { min: number; max: number } {
    return slowRoomIn(activeClipCrop.slowMotion ?? [], s, activeClipCrop.start ?? 0, activeClipCrop.end ?? Infinity);
  }
  function updateSlow(id: string, patch: Partial<SlowSection>) {
    setActiveClipSlowMotion((activeClipCrop.slowMotion ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  const handleCropSeekRef = useRef<(t: number) => void>(() => {});
  handleCropSeekRef.current = handleCropSeek;
  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;

  function handleCropSeek(t: number) {
    const video = videoRef.current;
    if (!video) return;
    clipEffects.cancel();
    const { start, end } = activeClipCrop;
    // Stay inside the clip window — a hair short of the end so the
    // timeupdate auto-advance doesn't immediately fire.
    video.currentTime =
      start !== null && end !== null
        ? Math.min(Math.max(t, start), Math.max(start, end - 0.05))
        : t;
  }

  // The framing editor for vertical exports (components/framing): the playlist's own video, kept inside the clip.
  const framingOpen = cropMode && !!activeClipKey && !activeTextCard && !draw.session && activeClipCrop.start !== null && activeClipCrop.end !== null;
  const framingClock = useMemo<FramingClock>(
    () => ({
      video: () => videoRef.current,
      time: () => videoRef.current?.currentTime ?? 0,
      seek: (t) => handleCropSeekRef.current(t),
      play: () => void videoRef.current?.play().catch(() => {}),
      pause: () => videoRef.current?.pause(),
      playing: () => !!videoRef.current && !videoRef.current.paused,
      setRate: (r) => {
        if (videoRef.current) videoRef.current.playbackRate = r === 1 ? playbackSpeedRef.current : r;
      },
    }),
    [],
  );
  const framing = useFramingEditor({
    keyframes: activeClipCrop.keyframes,
    clip: { start: activeClipCrop.start ?? 0, end: activeClipCrop.end ?? 0 },
    clock: framingClock,
    onChange: (kfs) => setActiveClipCropKeyframes(kfs),
    onExit: () => setCropMode(false),
    active: framingOpen,
  });

  function getClipOffsets(ref: ClipRef) {
    const clip = selectedRef.current ? findItem(selectedRef.current.items, ref) : undefined;
    return { pre: clip?.preRollOffset ?? 0, post: clip?.postRollOffset ?? 0 };
  }

  /**
   * The stretch of video a queue item plays, from the clip's latest
   * offsets. clipBounds is also what exports and shipped clips are cut
   * with, so what plays is what goes out.
   */
  function itemWindow(item: QueueItem, preOverride?: number, postOverride?: number): { start: number; end: number } | null {
    const game = matchLookupRef.current.get(item.matchId);
    const sp = game?.syncPoint;
    if (isCustomQueue(item)) {
      // A coach's own clip plays its own range, moved with its anchor play, with the row's trim; no sync needed.
      const { pre, post } = getClipOffsets(refOfQueue(item));
      return customItemWindow({ preRollOffset: preOverride ?? pre, postRollOffset: postOverride ?? post }, item.clip, game?.events ?? [], sp);
    }
    if (!sp) return null;
    const videoTime = computeVideoTime(item.event, sp);
    if (videoTime === null) return null;
    const { pre, post } = getClipOffsets(refOfQueue(item));
    return clipBounds(videoTime, preRollRef.current, postRollRef.current, preOverride ?? pre, postOverride ?? post);
  }

  /**
   * Seeks to a clip's start and plays it; at `end` the timeupdate handler
   * moves the queue on. While trimming nothing plays and nothing advances:
   * the seek only brings the clip into view.
   */
  function seekAndPlay(video: HTMLVideoElement, start: number, end: number) {
    clipEndRef.current = undefined;
    video.pause();
    function onSeeked() {
      // A seeked from an earlier, later jump: wait for this one.
      if (video.currentTime > start + 2) {
        video.addEventListener("seeked", onSeeked, { once: true });
        return;
      }
      if (trimActiveRef.current) return;
      clipEndRef.current = end;
      video.play().catch(() => {});
    }
    video.addEventListener("seeked", onSeeked, { once: true });
    video.currentTime = start;
  }

  const seekToItem = useCallback((
    item: QueueItem,
    preOverride?: number,
    postOverride?: number,
  ) => {
    const video = videoRef.current;
    const w = itemWindow(item, preOverride, postOverride);
    if (!video || !w) return;
    seekAndPlay(video, w.start, w.end);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const isQueueActive = activeRef !== null || activeTextCard !== null;

  const handleReplay = useCallback(() => {
    const item = queueRef.current[queueIdxRef.current];
    if (item && !isTextCard(item)) seekToItem(item as QueueItem);
  }, [seekToItem]);

  // Shared logic: advance to the next item in the queue after a text card ends.
  // Must be a stable ref to avoid stale closures in setTimeout callbacks.
  function advanceFromTextCard() {
    if (textCardTimerRef.current) {
      clearTimeout(textCardTimerRef.current);
      textCardTimerRef.current = null;
    }
    setActiveTextCard(null);
    setCardPaused(false);
    activeTextCardRef.current = null;
    const nextIdx = queueIdxRef.current + 1;
    const queue = queueRef.current;
    if (nextIdx < queue.length) {
      queueIdxRef.current = nextIdx;
      const nextItem = queue[nextIdx];
      if (isTextCard(nextItem)) {
        startTextCardRef.current(nextItem as PlaylistTextCard);
      } else {
        const clipItem = nextItem as QueueItem;
        setActiveRef(refOfQueue(clipItem));
        const w = itemWindow(clipItem);
        if (w) {
          if (clipItem.matchId !== activeMatchIdRef.current) {
            pendingSeekRef.current = { seekTo: w.start, clipEnd: w.end };
            setActiveMatchId(clipItem.matchId);
          } else if (videoRef.current) {
            seekAndPlay(videoRef.current, w.start, w.end);
          }
        }
      }
    } else {
      setIsPlaying(false);
      queueRef.current = [];
    }
  }
  const advanceFromTextCardRef = useRef(advanceFromTextCard);
  advanceFromTextCardRef.current = advanceFromTextCard;

  /** Shows a card on the stage; `hold` keeps it there until Play. */
  function startTextCard(card: PlaylistTextCard, hold = false) {
    setActiveRef(null);
    setActiveTextCard(card);
    activeTextCardRef.current = card;
    videoRef.current?.pause();
    if (textCardTimerRef.current) clearTimeout(textCardTimerRef.current);
    textCardTimerRef.current = null;
    cardRemainingRef.current = card.durationSeconds * 1000;
    setCardPaused(hold);
    if (!hold) runCardTimer();
  }
  const startTextCardRef = useRef(startTextCard);
  startTextCardRef.current = startTextCard;

  function runCardTimer() {
    cardStartedAtRef.current = performance.now();
    textCardTimerRef.current = setTimeout(() => {
      textCardTimerRef.current = null;
      advanceFromTextCardRef.current();
    }, cardRemainingRef.current);
  }

  /** Holds the card on screen (editing it, or Space); the rest of its time waits. */
  function pauseCard() {
    if (!activeTextCardRef.current || !textCardTimerRef.current) return;
    clearTimeout(textCardTimerRef.current);
    textCardTimerRef.current = null;
    cardRemainingRef.current = Math.max(0, cardRemainingRef.current - (performance.now() - cardStartedAtRef.current));
    setCardPaused(true);
  }

  function resumeCard() {
    if (!activeTextCardRef.current || textCardTimerRef.current) return;
    setCardPaused(false);
    setIsPlaying(true);
    runCardTimer();
  }

  const toggleCard = () => (textCardTimerRef.current ? pauseCard() : resumeCard());
  const toggleCardRef = useRef(toggleCard);
  toggleCardRef.current = toggleCard;

  // Auto-advance via timeupdate — re-binds when video source changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    function handleTimeUpdate() {
      const end = clipEndRef.current;
      if (end === undefined || !video || trimActiveRef.current) return;
      if (video.currentTime < end) return;
      // Guard: if we're >60s past clipEnd the video is at a stale position (seek in progress)
      if (video.currentTime > end + 60) return;
      // The coach is writing this clip's note, drawing on it, slowing it or framing it: wait here; play goes on to the next clip.
      if (noteFocusRef.current || drawModeRef.current || slowEditRef.current || cropModeRef.current) {
        video.pause();
        return;
      }

      clipEndRef.current = undefined;
      video.pause();
      const nextIdx = queueIdxRef.current + 1;
      const queue = queueRef.current;

      if (nextIdx < queue.length) {
        queueIdxRef.current = nextIdx;
        const nextItem = queue[nextIdx];
        if (isTextCard(nextItem)) {
          video.pause();
          startTextCardRef.current(nextItem as PlaylistTextCard);
        } else {
          const clipItem = nextItem as QueueItem;
          setActiveRef(refOfQueue(clipItem));
          const w = itemWindow(clipItem);
          if (w) {
            if (clipItem.matchId !== activeMatchIdRef.current) {
              pendingSeekRef.current = { seekTo: w.start, clipEnd: w.end };
              setActiveMatchId(clipItem.matchId);
            } else {
              seekAndPlay(video, w.start, w.end);
            }
          }
        }
      } else {
        video.pause();
        setIsPlaying(false);
        setActiveRef(null);
        queueRef.current = [];
      }
    }

    video.addEventListener("timeupdate", handleTimeUpdate);
    return () => video.removeEventListener("timeupdate", handleTimeUpdate);
  }, [localVideoUrl]);

  function startQueue(queue: PlaybackItem[], holdFirstCard = false) {
    if (queue.length === 0) return;
    abandonTrim();
    const firstItem = queue[0];
    queueRef.current = queue;
    queueIdxRef.current = 0;
    setIsPlaying(true);
    if (isTextCard(firstItem)) {
      startTextCardRef.current(firstItem as PlaylistTextCard, holdFirstCard);
      return;
    }
    const clipItem = firstItem as QueueItem;
    const sp = matchLookupRef.current.get(clipItem.matchId)?.syncPoint;
    // A play needs the sync to be found in the video; a coach's own clip is in the video's own seconds.
    if (!sp && !isCustomQueue(clipItem)) return;
    // Clear any active text card overlay and its timer
    if (textCardTimerRef.current) {
      clearTimeout(textCardTimerRef.current);
      textCardTimerRef.current = null;
    }
    setActiveTextCard(null);
    setCardPaused(false);
    activeTextCardRef.current = null;
    setActiveRef(refOfQueue(clipItem));
    if (clipItem.matchId !== activeMatchIdRef.current) {
      const w = itemWindow(clipItem);
      if (w) pendingSeekRef.current = { seekTo: w.start, clipEnd: w.end };
      setActiveMatchId(clipItem.matchId);
    } else {
      seekToItem(clipItem);
    }
  }

  function handleRowClick(item: PlaybackItem) {
    const idx = queueItems.findIndex((i) => itemKey(i) === itemKey(item));
    const queue = idx >= 0 ? queueItems.slice(idx) : [item];
    // A card shows held, so it can be read and edited; Play carries on from it.
    startQueue(queue, isTextCard(item));
  }

  const _sortedEventsRef = useRef(playableItems);
  _sortedEventsRef.current = playableItems;
  const _activeKeyRef = useRef(activeKey);
  _activeKeyRef.current = activeKey;
  const _handleRowClickRef = useRef(handleRowClick);
  _handleRowClickRef.current = handleRowClick;
  const _handleReplayRef = useRef(handleReplay);
  _handleReplayRef.current = handleReplay;

  /**
   * Plays a clip from its new window after a sync fix (or its undo), so the
   * coach sees the result at once: in place when it is the active clip, else
   * as a row click, which makes it the active clip.
   */
  function replayFixedClip(item: QueueItem) {
    if (_activeKeyRef.current === itemKey(item)) seekToItem(item);
    else handleRowClick(item);
  }

  const listPosition = useMemo(
    () => (activeKey === null ? -1 : playableKeys.indexOf(activeKey)),
    [activeKey, playableKeys],
  );
  const canPrev = listPosition > 0;
  const canNext = listPosition >= 0 && listPosition < playableItems.length - 1;

  const handlePrev = useCallback(() => {
    const items = _sortedEventsRef.current;
    const cur = items.findIndex((i) => itemKey(i) === _activeKeyRef.current);
    if (cur <= 0) return;
    _handleRowClickRef.current(items[cur - 1]);
  }, []);

  const handleNext = useCallback(() => {
    const items = _sortedEventsRef.current;
    const cur = items.findIndex((i) => itemKey(i) === _activeKeyRef.current);
    if (cur === -1 || cur >= items.length - 1) return;
    _handleRowClickRef.current(items[cur + 1]);
  }, []);

  // Whatever starts playing (a click, the arrows, the queue moving on)
  // becomes the row the keys work from.
  useEffect(() => {
    if (activeKey === null) return;
    setFocusKey(activeKey);
    setAnchorKey(activeKey);
  }, [activeKey]);

  // Keep the focused row in view. Looked up inside the list only: the Add
  // Clips sheet renders rows for the same clips.
  useEffect(() => {
    if (focusKey === null) return;
    findRow(gridRef.current, focusKey)?.scrollIntoView({ block: "nearest" });
  }, [focusKey]);

  // The ring goes at the next pointer press anywhere.
  useEffect(() => {
    if (!keyboardNav) return;
    const off = () => setKeyboardNav(false);
    window.addEventListener("pointerdown", off, true);
    return () => window.removeEventListener("pointerdown", off, true);
  }, [keyboardNav]);

  // How the latest input came: a press moves focus to the grid by script,
  // and WebKit can call that :focus-visible, so the grid asks this instead.
  const lastInputRef = useRef<"pointer" | "keyboard">("pointer");
  useEffect(() => {
    const onPointer = () => { lastInputRef.current = "pointer"; };
    const onKey = () => { lastInputRef.current = "keyboard"; };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  /** Moves focus with the arrows (and plays there, as a plain arrow always has). */
  function moveListFocus(move: FocusMove) {
    const to = moveFocus(visibleKeys, focusKey ?? activeKey, move);
    if (to === null) return;
    setKeyboardNav(true);
    setFocusKey(to);
    setAnchorKey(to);
    if (to === activeKey) return;
    const item = queueItems.find((i) => itemKey(i) === to);
    if (item) handleRowClick(item);
  }

  /** Shift+arrows: the range from the anchor follows focus, nothing plays. */
  function extendListFocus(move: FocusMove) {
    const from = focusKey ?? activeKey;
    const to = moveFocus(visibleKeys, from, move);
    if (to === null) return;
    const shown = (key: string | null): key is string => key !== null && visibleKeys.includes(key);
    const anchor = shown(anchorKey) ? anchorKey : shown(from) ? from : to;
    setSelectedClipIds((prev) =>
      extendSelection({ order: visibleKeys, selected: prev, anchor, previousFocus: shown(from) ? from : null, focus: to }),
    );
    setKeyboardNav(true);
    setAnchorKey(anchor);
    setFocusKey(to);
  }

  /**
   * A click on a row: plain plays it (and lets go of the selection when the row
   * isn't in it), ⌘ toggles it, Shift selects the range from the anchor.
   */
  function handleRowPress(item: PlaybackItem, e: React.MouseEvent) {
    const key = itemKey(item);
    const shift = e.shiftKey;
    const toggle = e.metaKey || e.ctrlKey;
    gridRef.current?.focus({ preventScroll: true });
    applyClickSelection(key, shift, toggle);
    if (!shift && !toggle) handleRowClick(item);
  }

  /** The row's checkbox: a toggle, or with Shift the range from the anchor. */
  function handleRowCheckbox(key: string, e: React.MouseEvent) {
    e.stopPropagation();
    applyClickSelection(key, e.shiftKey, !e.shiftKey);
  }

  function applyClickSelection(key: string, shift: boolean, toggle: boolean) {
    const next = clickSelection({
      order: visibleKeys,
      selected: selectedClipIds,
      anchor: anchorKey,
      focus: focusKey,
      key,
      shift,
      toggle,
    });
    // A plain click inside the selection keeps it: same rows, no re-render of every row.
    const same = next.selected.size === selectedClipIds.size && [...next.selected].every((k) => selectedClipIds.has(k));
    if (!same) setSelectedClipIds(next.selected);
    setAnchorKey(next.anchor);
    setFocusKey(next.focus);
  }

  /** Delete with nothing selected: the focused row goes, with Undo. */
  function removeFocusedRow() {
    if (!selected || focusKey === null) return;
    const item = selected.items.find((i) => playlistItemKey(i) === focusKey);
    if (!item) return;
    const after = focusAfterRemoval(visibleKeys, new Set([focusKey]), focusKey);
    setFocusKey(after);
    setAnchorKey(after);
    if (isVideoItem(item)) handleRemoveSingleClip(item);
    else handleRemoveSingleTextCard(item);
  }

  /**
   * Shift+F10 (or the menu key): the focused row's context menu, opened the
   * way a right-click opens it, at the row's leading edge.
   */
  function openFocusedRowMenu() {
    if (focusKey === null) return;
    const row = findRow(gridRef.current, focusKey);
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    const r = row.getBoundingClientRect();
    row.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: r.left + 40,
        clientY: r.top + r.height / 2,
      }),
    );
  }

  /** T, the Trim button, or a row's "Trim clip…": the playing clip's ends on handles. */
  function startTrim() {
    if (trimActiveRef.current || !selected || !activeClipKey || activeTextCard || playerFs.active || cropMode) return;
    let eventTime: number | null = null;
    let possession: { start: number; end: number } | null = null;
    let start: number;
    let end: number;
    if (activeClipKey.kind === "custom") {
      // A coach's own clip: its row's window, no play inside it to keep.
      if (activeClipCrop.start === null || activeClipCrop.end === null) return;
      start = activeClipCrop.start;
      end = activeClipCrop.end;
    } else {
      const { matchId, eventId } = activeClipKey;
      const sync = matchLookup.get(matchId)?.syncPoint;
      const event = eventByKey.get(`${matchId}:${eventId}`);
      eventTime = sync && event ? computeVideoTime(event, sync) : null;
      if (eventTime === null) return;
      const clip = clipByKey.get(`${matchId}:${eventId}`);
      ({ start, end } = clipBounds(eventTime, preRoll, postRoll, clip?.preRollOffset, clip?.postRollOffset));
      possession = wholePossessionOf(matchId, eventId);
    }
    // Set now, not at the next render: a seek landing meanwhile must not play.
    trimActiveRef.current = true;
    clipEndRef.current = undefined;
    videoRef.current?.pause();
    setTrim({ key: refKey(activeClipKey), ref: activeClipKey, eventTime, start, end, possession });
  }

  /**
   * The stretch of play around a play, as the game view's Clip proposes it (possession.ts): from where play last
   * started to the whistle. Null when the game can't say (no sync, a feed that can't split possessions).
   */
  function wholePossessionOf(matchId: string, eventId: number): { start: number; end: number } | null {
    const m = matchLookup.get(matchId);
    if (!m?.syncPoint) return null;
    const timeline = buildGameTimeline({ matchId, events: m.events ?? [], sync: m.syncPoint, marks: m.gameMarks ?? null, durationSeconds: null, preRoll });
    const play = timeline.plays.find((p) => p.event.eventId === eventId);
    if (!play) return null;
    const tl = { ...timeline, timeouts: placeTimeouts(m.gameMarks?.timeouts, timeline.timeOf), whistles: placeWhistles(m.gameMarks?.whistles, timeline.timeOf) };
    const w = possessionAround(tl, { play });
    return w.kind === "possession" ? { start: w.start, end: w.end } : null;
  }

  /** Something else took over (another clip, Stop, full screen): trim mode just closes. */
  function abandonTrim() {
    if (!trimActiveRef.current) return;
    trimActiveRef.current = false;
    setTrim(null);
  }

  /**
   * Done (with the new ends) or Cancel (null). Either way the clip stays,
   * paused at its start: Space plays the result and the queue carries on
   * after it.
   */
  function endTrim(result: TrimWindow | null) {
    const tr = trim;
    if (!tr) return;
    trimActiveRef.current = false;
    setTrim(null);
    let window = { start: tr.start, end: tr.end };
    const inChanged = !!result && Math.abs(result.start - tr.start) >= 0.05;
    const outChanged = !!result && Math.abs(result.end - tr.end) >= 0.05;
    if (result && (inChanged || outChanged)) {
      const own = tr.ref.kind === "custom" ? customClipById.get(tr.ref.clipId) : undefined;
      if (tr.ref.kind === "custom" || tr.eventTime === null) {
        // A coach's own clip: offsets from its own ends (customItemOffsets), the window as trimmed.
        const m = matchLookup.get(tr.ref.matchId);
        if (!own) return;
        const offsets = customItemOffsets(own, result, m?.events ?? [], m?.syncPoint);
        void commitClipOffsets(tr.ref, offsets.preRollOffset, offsets.postRollOffset);
        window = { start: result.start, end: result.end };
      } else {
        const offsets = offsetsForTrim({ eventTime: tr.eventTime, start: result.start, end: result.end, preRoll, postRoll });
        void commitClipOffsets(tr.ref, offsets.preRollOffset, offsets.postRollOffset);
        window = clipBounds(tr.eventTime, preRoll, postRoll, offsets.preRollOffset, offsets.postRollOffset);
      }
      trackEvent("clip_trimmed", {
        playlist_id: selected?.id,
        in_changed: inChanged,
        out_changed: outChanged,
        length_seconds: Math.round((window.end - window.start) * 10) / 10,
      });
    }
    const video = videoRef.current;
    if (video && activeKey === tr.key) {
      video.pause();
      video.currentTime = window.start;
      clipEndRef.current = window.end;
    }
  }

  /** "Fix sync…": find where the play really happens and move the game's sync to it. */
  function openSyncFix(
    item: QueueItem,
    entry: "clip_menu" | "this_clip" | "banner",
    preset?: { scope: SyncFixScope; reason: string },
  ) {
    videoRef.current?.pause();
    trackEvent("sync_fix_opened", { entry });
    markSyncTipSeen("fix_sync");
    // A coach's own clip follows its anchor play: there is nothing of its own to find.
    if (isCustomQueue(item)) return;
    setSyncFix({ matchId: item.matchId, eventId: item.event.eventId, preset });
  }

  /**
   * A game's new sync, everywhere the editor reads it, at once: the next
   * replay must not wait for the state to render (itemWindow reads the ref),
   * and a game from another space shows here too, so its copy must follow,
   * or a second fix starts from the old sync. The `matches-changed` reload
   * then confirms it from the database.
   */
  function applySyncLocally(matchId: string, sync: SyncPoint) {
    const withSync = (m: StoredMatch) => (m.id === matchId ? { ...m, syncPoint: sync } : m);
    setMatches((prev) => prev.map(withSync));
    setOutsideMatches((prev) => prev.map(withSync));
    const current = matchLookupRef.current.get(matchId);
    if (current) matchLookupRef.current = new Map(matchLookupRef.current).set(matchId, { ...current, syncPoint: sync });
  }

  /** The latest Fix sync per game: its toast's Undo works only while nothing newer has happened. */
  const lastSyncFixRef = useRef(new Map<string, object>());
  // A toast's Undo must not outlive this page: its closure would act on a
  // playlist that is no longer open.
  useEffect(
    () => () => {
      toast.dismiss(SYNC_FIX_TOAST);
    },
    [],
  );

  async function applySyncFix(scope: SyncFixScope, next: SyncPoint | null, delta: number) {
    const fix = syncFix;
    const match = fix ? matchLookup.get(fix.matchId) : undefined;
    const event = fix ? eventByKey.get(`${fix.matchId}:${fix.eventId}`) : undefined;
    if (!fix || !match || !event) return;
    const item: QueueItem = { event, matchId: fix.matchId };
    // The toast's Undo works while this is still the game's latest saved fix.
    // sonner removes a toast after its action unless the click is prevented,
    // and keeps the action on a toast updated by id unless it is cleared.
    const token = {};
    const isLatest = () => lastSyncFixRef.current.get(fix.matchId) === token;
    const changedSince = (what: string) =>
      toast(`The ${what} changed since, so nothing was undone`, { id: SYNC_FIX_TOAST, action: undefined });

    if (scope === "clip" || !next) {
      const fixRef: ClipRef = { kind: "play", matchId: fix.matchId, eventId: fix.eventId };
      const was = getClipOffsets(fixRef);
      const fixed = shiftedClipOffsets(was, delta);
      if (!(await commitClipOffsets(fixRef, fixed.pre, fixed.post))) return;
      lastSyncFixRef.current.set(fix.matchId, token);
      toast.success(`This clip moved ${describeShift(delta)}`, {
        id: SYNC_FIX_TOAST,
        action: {
          label: "Undo",
          onClick: (e) => {
            e.preventDefault();
            const now = getClipOffsets(fixRef);
            if (!isLatest() || now.pre !== fixed.pre || now.post !== fixed.post) return changedSince("clip");
            lastSyncFixRef.current.delete(fix.matchId);
            void commitClipOffsets(fixRef, was.pre, was.post).then((undone) => {
              if (!undone) return;
              toast.success("This clip moved back", { id: SYNC_FIX_TOAST, action: undefined });
              trackEvent("sync_fix_undone", { scope });
              replayFixedClip(item);
            });
          },
        },
      });
    } else {
      const before = match.syncPoint;
      try {
        await updateSyncPoint(match.id, next);
      } catch (e) {
        Sentry.captureException(e);
        toast.error("Couldn't save the sync", { description: e instanceof Error ? e.message : String(e) });
        return;
      }
      lastSyncFixRef.current.set(fix.matchId, token);
      applySyncLocally(match.id, next);
      const moved = scope === "quarter" && before ? quartersMoved(before, match.events, event.period) : null;
      const what = moved ? joinNames(moved) : scope === "play" ? "This play and later ones" : "The whole game";
      toast.success(`${what} moved ${describeShift(delta)}`, {
        id: SYNC_FIX_TOAST,
        action: {
          label: "Undo",
          onClick: (e) => {
            e.preventDefault();
            const current = matchLookupRef.current.get(match.id);
            if (!before || !current || !isLatest() || !sameSyncPoint(current.syncPoint, next)) return changedSince("sync");
            lastSyncFixRef.current.delete(match.id);
            void (async () => {
              try {
                await updateSyncPoint(match.id, before);
              } catch (e) {
                Sentry.captureException(e);
                toast.error("Couldn't put the sync back", {
                  id: SYNC_FIX_TOAST,
                  action: undefined,
                  description: e instanceof Error ? e.message : String(e),
                });
                return;
              }
              applySyncLocally(match.id, before);
              toast.success(`${what} moved back`, { id: SYNC_FIX_TOAST, action: undefined });
              // Shared clips cut for the fix are cut back; a re-cut still running toward it is abandoned.
              void afterSyncChange({ ...current, syncPoint: before }, next);
              trackEvent("sync_fix_undone", { scope });
              replayFixedClip(item);
            })();
          },
        },
      });
      void afterSyncChange({ ...match, syncPoint: next }, before);
    }
    trackEvent("sync_fix_applied", { scope, period: event.period, delta_s: Math.round(delta * 10) / 10 });
    setSyncFix(null);
    replayFixedClip(item);
  }

  function dismissSyncHint(matchId: string, reason: string) {
    trackEvent("sync_hint_dismissed", { reason });
    setHintDismissed((prev) => {
      const next = new Set(prev).add(matchId);
      try {
        localStorage.setItem("sync-hint-dismissed", JSON.stringify([...next]));
      } catch {
        /* the hint just comes back next time */
      }
      return next;
    });
  }

  /** A row's "Trim clip…": that clip plays (paused) and opens for trimming. */
  function trimRow(item: QueueItem) {
    const key = itemKey(item);
    if (key === activeKey) {
      startTrim();
      return;
    }
    pendingTrimKeyRef.current = key;
    handleRowClick(item);
  }

  useEffect(() => {
    if (pendingTrimKeyRef.current === null) return;
    if (pendingTrimKeyRef.current === activeKey) {
      pendingTrimKeyRef.current = null;
      startTrim();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  // Trim belongs to one clip in the window: another clip, full screen or
  // the crop editor closes it.
  useEffect(() => {
    if (trim && (activeKey !== trim.key || playerFs.active || cropMode)) abandonTrim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, playerFs.active, cropMode]);
  // Draw mode's bar and the slow-motion bar live under the player, which full
  // screen and the report view hide (and the report view's way back puts the
  // editor's keys above draw mode's).
  useEffect(() => {
    if (!playerFs.active && !reportView) return;
    if (drawModeRef.current) finishDrawRef.current();
    if (slowEditRef.current) closeSlowRef.current();
  }, [playerFs.active, reportView]);

  /**
   * A label's own key (⌥1–⌥9): the label goes on the selected clips, else on the clip on screen,
   * or comes off when all of them have it, as a click on it in the picker would do.
   */
  const labelByKey = (slot: number) => {
    if (!activeOrgId) return;
    const label = labelForKey(labels, slot);
    if (!label) {
      toastNoLabelOnKey(slot);
      return;
    }
    // A coach's own clip on screen, nothing selected: its own write (a selection takes the plays in it).
    if (selectedClipKeyPairs.length === 0 && activeClipKey?.kind === "custom") {
      const key = refKey(activeClipKey);
      const on = !(clipAssignments.get(key)?.has(label.id) ?? false);
      const set = (put: boolean) => handleToggleCustomLabel(activeClipKey.matchId, activeClipKey.clipId, label.id, put ? "none" : "all");
      void set(on);
      if (on) rememberLabelUsed(label.id);
      toast(labelKeyMessage(label.name, on, 1), { id: LABEL_KEY_TOAST, action: { label: "Undo", onClick: () => void set(!on) } });
      return;
    }
    const has = (c: ClipKey) => clipAssignments.get(`${c.matchId}:${c.eventId}`)?.has(label.id) ?? false;
    const playOnScreen: ClipKey | null = activeClipKey?.kind === "play" ? { matchId: activeClipKey.matchId, eventId: activeClipKey.eventId } : null;
    const clips = selectedClipKeyPairs.length > 0 ? selectedClipKeyPairs : playOnScreen ? [playOnScreen] : [];
    if (clips.length === 0) return;
    const on = !clips.every(has);
    // The clips this press changes: what Undo puts back.
    const changed = on ? clips.filter((c) => !has(c)) : clips;
    const write = (to: ClipKey[], state: LabelTriState) =>
      to.length === 1 ? handleToggleClipLabel(to[0].matchId, to[0].eventId, label.id, state) : applyBulkLabel(to, label.id, state);
    void write(clips, on ? "none" : "all");
    if (on) {
      rememberLabelUsed(label.id);
      trackEvent("label_picked", { by: "hotkey", position: slot, recent: false, searched: false, created: false });
    }
    toast(labelKeyMessage(label.name, on, changed.length), {
      id: LABEL_KEY_TOAST,
      action: { label: "Undo", onClick: () => void write(changed, on ? "all" : "none") },
    });
  };

  // One key owner for the page (src/lib/key-scope.ts); the Add Clips sheet
  // registers its own scope on top while it is open. The handler closes
  // over the latest render, so no refs are needed for state.
  useKeyScope("editor", !reportView);
  useHotkeys("editor", (e) => {
    // ⌘F: the filters, with their search, as in every list of plays.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyF") {
      e.preventDefault();
      setFilterPopoverOpen(true);
      window.setTimeout(() => filterSearchRef.current?.focus(), 80);
      return;
    }
    const labelKey = labelKeySlot(e);
    if (labelKey !== null) {
      e.preventDefault();
      // A held key would put the label on and take it off again.
      if (!e.repeat) labelByKey(labelKey);
      return;
    }
    // Edit shortcuts for the rows. A text field keeps its own (useHotkeys skips fields), and so
    // does text selected on the page for ⌘C.
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      const textSelected = !!window.getSelection()?.toString();
      const done =
        k === "z" ? stepHistory(e.shiftKey ? "redo" : "undo")
        : k === "y" && !IS_MACOS && !e.shiftKey ? stepHistory("redo")
        : (k === "c" || k === "x") && !e.shiftKey && !textSelected ? copyRows(k === "x")
        : k === "v" && !e.shiftKey ? pasteRows()
        : false;
      if (done) {
        e.preventDefault();
        return;
      }
    }
    // ⌘. is the Mac's "stop what's running": here, a Save to computer render.
    if ((e.metaKey || e.ctrlKey) && e.key === "." && isExporting) {
      e.preventDefault();
      stopExport();
      return;
    }
    const action = resolvePlayerKey(e);
    if (!action) return;
    const video = videoRef.current;
    const nudge = (delta: number) => {
      if (!video || activeClipCrop.start === null || activeClipCrop.end === null) return;
      clipEffects.cancel();
      video.currentTime = clamp(
        video.currentTime + delta,
        activeClipCrop.start,
        Math.max(activeClipCrop.start, activeClipCrop.end - 0.05),
      );
    };
    switch (action) {
      case "note":
        e.preventDefault();
        noteFieldRef.current?.focus();
        return;
      case "draw":
        e.preventDefault();
        if (activeClipKey && !activeTextCard && !trimActiveRef.current) enterDraw();
        return;
      case "fullscreen":
        e.preventDefault();
        toggleFullscreen();
        return;
      case "escape":
        // Dialogs own their Escape. A bare fullscreen layer exits here
        // (macOS may have already dropped native fullscreen itself — this
        // closes the CSS layer; the hook's poll reconciles the window);
        // otherwise Escape lets go of the selection.
        if (document.querySelector('[role="dialog"]')) return;
        if (slowEditRef.current) {
          e.preventDefault();
          closeSlowRef.current();
          return;
        }
        if (playerFsRef.current.active) {
          e.preventDefault();
          void playerFsRef.current.exit();
          return;
        }
        // The vertical crop is a mode of the stage: Esc puts the normal stage back, and only that.
        if (cropMode) {
          e.preventDefault();
          setCropMode(false);
          return;
        }
        if (selectedClipIds.size > 0) {
          e.preventDefault();
          setSelectedClipIds(new Set());
        }
        return;
      case "replay":
        e.preventDefault();
        _handleReplayRef.current();
        return;
      case "trim":
        if (!activeClipKey) return;
        e.preventDefault();
        startTrim();
        return;
      case "toggle-mute":
        e.preventDefault();
        togglePlayerMuted({ announce: true });
        return;
      case "toggle-play": {
        e.preventDefault();
        if (activeTextCardRef.current) {
          toggleCardRef.current();
          return;
        }
        if (!video) return;
        if (activeRef === null && activeTextCard === null && video.paused) {
          if (queueItems.length > 0) startQueue(queueItems);
          return;
        }
        // A held frame reads as playing: Space ends the hold where it stands.
        if (clipEffects.holding) {
          clipEffects.cancel();
          return;
        }
        if (video.paused) video.play().catch(() => {});
        else video.pause();
        return;
      }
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
      case "shuttle-pause":
        e.preventDefault();
        clipEffects.cancel();
        video?.pause();
        return;
      case "shuttle-forward": {
        e.preventDefault();
        if (!video) return;
        setPlaybackSpeed(nextShuttleRate(playbackSpeed));
        if (video.paused) video.play().catch(() => {});
        return;
      }
      case "shuttle-back":
        // WebKit has no reverse playback; stepping back is the honest version.
        e.preventDefault();
        nudge(-5);
        return;
      case "remove":
        if (selectedClipIds.size > 0) {
          e.preventDefault();
          void handleRemoveSelected();
          return;
        }
        // Only a row the ring is showing on: a stray Delete never takes a
        // clip nobody saw was focused.
        if (!keyboardNav || focusKey === null) return;
        e.preventDefault();
        removeFocusedRow();
        return;
      case "select-all":
        if (queueItems.length === 0) return;
        e.preventDefault();
        setSelectedClipIds(new Set(visibleKeys));
        return;
      case "next":
      case "prev":
      case "first":
      case "last":
        if (visibleKeys.length === 0) return;
        e.preventDefault();
        moveListFocus(action === "next" ? 1 : action === "prev" ? -1 : action);
        return;
      case "extend-next":
      case "extend-prev":
      case "extend-first":
      case "extend-last":
        if (visibleKeys.length === 0) return;
        e.preventDefault();
        extendListFocus(
          action === "extend-next" ? 1 : action === "extend-prev" ? -1 : action === "extend-first" ? "first" : "last",
        );
        return;
      case "play-focused":
      case "row-menu": {
        // Return and the menu key belong to whatever has focus, a toolbar
        // button say; the list answers only when it has focus itself (or
        // nothing does).
        const fromList = e.target === document.body || e.target === gridRef.current;
        if (!fromList || focusKey === null) return;
        e.preventDefault();
        if (action === "row-menu") {
          openFocusedRowMenu();
          return;
        }
        const item = queueItems.find((i) => itemKey(i) === focusKey);
        if (item) handleRowClick(item);
        return;
      }
    }
  });

  useEffect(() => {
    if (!newlyInsertedCardId) return;
    findRow(gridRef.current, `text:${newlyInsertedCardId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    setNewlyInsertedCardId(null);
  }, [newlyInsertedCardId, sortedEvents]);

  // Back from the report with "Edit clip": that clip is the focused, selected row.
  useEffect(() => {
    const key = pendingRevealKeyRef.current;
    if (reportView || !key) return;
    pendingRevealKeyRef.current = null;
    if (!visibleKeys.includes(key)) return;
    setFocusKey(key);
    setAnchorKey(key);
    setSelectedClipIds(new Set([key]));
    setKeyboardNav(true);
    requestAnimationFrame(() => findRow(gridRef.current, key)?.scrollIntoView({ block: "center" }));
  }, [reportView, visibleKeys]);

  /** Map display items back to PlaylistItems, preserving all original fields (incl. groupId). */
  function mapDisplayToItems(newDisplayItems: PlaybackItem[]): PlaylistItem[] {
    if (!selected) return [];
    const clipMap = new Map(
      selected.items.filter(isClipItem).map((c) => [`${c.matchId}:${c.eventId}`, c])
    );
    const textCardMap = new Map(
      selected.items.filter((i): i is PlaylistTextCard => i.type === "text").map((c) => [c.id, c])
    );
    const customMap = new Map(selected.items.flatMap((i) => (i.type === "custom" ? [[i.clipId, i] as const] : [])));
    const shown = newDisplayItems.map((item): PlaylistItem => {
      if (isTextCard(item)) return textCardMap.get((item as PlaylistTextCard).id) ?? item as PlaylistTextCard;
      const qi = item as QueueItem;
      if (isCustomQueue(qi)) return customMap.get(qi.clip.id) ?? qi.custom;
      return clipMap.get(`${qi.matchId}:${qi.event.eventId}`) ?? { type: 'clip' as const, matchId: qi.matchId, eventId: qi.event.eventId };
    });
    // Rows the list doesn't show (a play that can't be found, a custom clip) stay where they were: an edit of the
    // rows on screen never deletes one (writePlaylistItems deletes what is missing from the new list).
    const shownKeys = new Set(shown.map(playlistItemKey));
    const hidden = selected.items.filter((i) => !shownKeys.has(playlistItemKey(i)));
    return hidden.length > 0 ? restoreItems(shown, hidden, selected.items) : shown;
  }

  /** A new order or new groups (a move, Group, Ungroup): shown at once, saved in order, undoable. */
  async function applyItemsUpdate(newItems: PlaylistItem[], label = "Move") {
    if (!selected) return;
    await commitItemsEdit(selected, newItems, label);
  }

  async function handleReorder(newDisplayItems: PlaybackItem[]) {
    if (!selected) return;
    await applyItemsUpdate(mapDisplayToItems(newDisplayItems));
  }

  // ---------------------------------------------------------------------------
  // Clip groups (Johannes #7): lock items together so they reorder as a unit
  // ---------------------------------------------------------------------------

  async function handleGroupSelected() {
    if (!selected || filtersActive || openPlays !== "ready") return;
    // Over the rows as shown: grouping materializes the visible order, same as a manual drag would.
    const newGroupId = crypto.randomUUID();
    const newItems = groupItems(mapDisplayToItems(sortedEvents), selectedClipIds, newGroupId);
    if (!newItems) return;
    setClockSort("none");
    setSelectedClipIds(new Set());
    trackEvent("clips_grouped", { playlist_id: selected.id, clip_count: newItems.filter((it) => it.groupId === newGroupId).length });
    await applyItemsUpdate(newItems, "Group");
  }

  async function handleUngroup(groupId: string) {
    if (!selected || filtersActive) return;
    const clipCount = selected.items.filter((it) => it.groupId === groupId).length;
    await applyItemsUpdate(ungroupItems(selected.items, groupId), "Ungroup");
    trackEvent("clips_ungrouped", { clip_count: clipCount });
  }

  // ---------------------------------------------------------------------------
  // Clip drag: pointer-driven, 1:1 (src/components/editor/use-list-drag.ts).
  // The engine owns the lifted card and the row shifts; the page owns what a
  // drop means and the browser column's spring-loading.
  // ---------------------------------------------------------------------------

  const reducedMotion = useReducedMotionSafe();

  /** Reset every piece of hover and spring-load state once a drag is over. */
  function endClipDragBookkeeping() {
    if (clipDragFolderExpandTimerRef.current) {
      clearTimeout(clipDragFolderExpandTimerRef.current);
      clipDragFolderExpandTimerRef.current = null;
    }
    if (clipDragPlaylistOpenTimerRef.current) {
      clearTimeout(clipDragPlaylistOpenTimerRef.current);
      clipDragPlaylistOpenTimerRef.current = null;
    }
    clipDragOverPlaylistIdRef.current = null;
    clipDragOverFolderIdRef.current = null;
    setClipDropGap(null);
    setClipDragOverPlaylistId(null);
    setClipExpandFolderId(null);
    setClipOpenPlaylistId(null);
  }

  function handleDragTarget(target: DragTarget) {
    setClipDropGap(target.kind === "list" ? target.gap : null);

    // Hovering a playlist highlights it and, after a beat, opens it so the
    // clip can be placed inside (the drag carries on as a foreign drop).
    const playlistId = target.kind === "playlist" ? target.id : null;
    if (playlistId !== clipDragOverPlaylistIdRef.current) {
      clipDragOverPlaylistIdRef.current = playlistId;
      if (clipDragPlaylistOpenTimerRef.current) {
        clearTimeout(clipDragPlaylistOpenTimerRef.current);
        clipDragPlaylistOpenTimerRef.current = null;
      }
      setClipOpenPlaylistId(null);
      setClipDragOverPlaylistId(playlistId);
      if (playlistId && selectedRef.current?.id !== playlistId) {
        const pl = playlistsRef.current.find((p) => p.id === playlistId);
        if (pl) {
          setClipOpenPlaylistId(playlistId);
          clipDragPlaylistOpenTimerRef.current = setTimeout(() => {
            clipDragPlaylistOpenTimerRef.current = null;
            setClipOpenPlaylistId(null);
            selectPlaylist(pl);
          }, 600);
        }
      }
    }

    // Hovering a collapsed folder (or the Uncategorized section) opens it.
    const folderId = target.kind === "folder" ? target.id : null;
    if (folderId !== clipDragOverFolderIdRef.current) {
      clipDragOverFolderIdRef.current = folderId;
      if (clipDragFolderExpandTimerRef.current) {
        clearTimeout(clipDragFolderExpandTimerRef.current);
        clipDragFolderExpandTimerRef.current = null;
      }
      setClipExpandFolderId(null);
      const collapsed =
        folderId === "uncategorized"
          ? !uncategorizedExpandedRef.current
          : folderId !== null && !expandedFoldersRef.current.has(folderId);
      if (folderId && collapsed) {
        setClipExpandFolderId(folderId);
        clipDragFolderExpandTimerRef.current = setTimeout(() => {
          clipDragFolderExpandTimerRef.current = null;
          setClipExpandFolderId(null);
          if (folderId === "uncategorized") setUncategorizedExpanded(true);
          else setExpandedFolders((prev) => new Set([...prev, folderId]));
        }, 600);
      }
    }
  }

  /** A block dropped back into its own list: persist the order on screen. */
  function commitReorder(gap: number, blockKeys: readonly string[]) {
    if (!selected || openPlays !== "ready") return;
    const keySet = new Set(blockKeys);
    const blockIndices: number[] = [];
    sortedEvents.forEach((it, i) => {
      if (keySet.has(itemKey(it))) blockIndices.push(i);
    });
    if (blockIndices.length === 0) return;
    const next = moveBlock(sortedEvents, blockIndices, gap);
    if (isSameOrder(next, sortedEvents, itemKey)) return;
    // A manual move materialises whatever order was on screen.
    setClockSort("none");
    void handleReorder(next);
  }

  /**
   * A clip carried in from another playlist (the drag spring-loaded into
   * this one). Foreign clips never enter a group implicitly: they land at
   * the nearest group boundary. The optimistic row is pulled back if the
   * add fails.
   */
  function commitForeignDrop(key: string, rawGap: number) {
    if (!selected) return;
    if (key.startsWith("text:")) return; // text cards don't migrate
    const insertIndex = snapGapToGroupBoundary(rawGap, sortedEvents, itemKey, itemGroupIds, new Set());
    const colonIdx = key.indexOf(":");
    const matchId = key.slice(0, colonIdx);
    const eventId = Number(key.slice(colonIdx + 1));
    const isSame = (c: PlaylistClipItem) => c.matchId === matchId && c.eventId === eventId;
    if (selected.items.filter(isClipItem).some(isSame)) return;
    const itemsInsertIndex = itemsIndexForGap(
      insertIndex,
      sortedEvents.map(itemKey),
      selected.items.map(playlistItemKey),
    );
    const newClip: PlaylistClipItem = { type: "clip", matchId, eventId };
    const newItems = [...selected.items];
    newItems.splice(itemsInsertIndex, 0, newClip);
    const target = selected;
    trackEvent("clip_added_to_playlist", { playlist_id: target.id, match_id: matchId });
    // Shipping is armed once the row exists, so updateClipR2Url has something to patch.
    void commitItemsEdit(target, newItems, "Add clip").then((ok) => {
      if (ok) {
        queuePendingShip(target);
        announcePlaylistsChanged();
      }
    });
  }

  const listDrag = useListDrag({
    listRef: playlistScrollRef,
    sidebarRef: sidebarScrollRef,
    reducedMotion,
    canStart: () => {
      // Reordering a filtered (partial) list is ambiguous — locked until cleared.
      if (filtersActive) {
        toast("Clear the filters to reorder");
        return false;
      }
      return true;
    },
    blockFor: (anchorKey) => dragBlockKeys(anchorKey, selectedClipIds, sortedEvents.map(itemKey), itemGroupIds),
    snapGap: (gap, blockKeys) => snapGapToGroupBoundary(gap, sortedEvents, itemKey, itemGroupIds, new Set(blockKeys)),
    onTarget: handleDragTarget,
    onDrop: ({ gap, blockKeys, anchorKey, foreign }) => {
      if (foreign) commitForeignDrop(anchorKey, gap);
      else commitReorder(gap, blockKeys);
    },
    onDropOnPlaylist: (playlistId, anchorKey) => void handleClipDropOnPlaylist(playlistId, anchorKey),
    onEnd: endClipDragBookkeeping,
    focusRef: gridRef,
  });

  // The list under a drag changed (spring-loaded into another playlist):
  // the engine re-measures and carries the clip across as a foreign drop.
  useEffect(() => {
    listDrag.invalidate();
  }, [selected?.id, listDrag]);

  async function handleClipDropOnPlaylist(targetPlaylistId: string, clipKey: string) {
    // Text cards can't be dropped onto other playlists
    if (clipKey.startsWith("text:")) return;
    const colonIdx = clipKey.indexOf(":");
    const matchId = clipKey.slice(0, colonIdx);
    const eventId = Number(clipKey.slice(colonIdx + 1));
    const target = playlists.find((p) => p.id === targetPlaylistId);
    if (!target) { endClipDragBookkeeping(); return; }
    if (target.items.filter(isClipItem).some((c) => c.matchId === matchId && c.eventId === eventId)) {
      endClipDragBookkeeping();
      return;
    }
    const found = selected?.items.filter(isClipItem).find((c) => c.matchId === matchId && c.eventId === eventId);
    // Copies never carry group membership into the target playlist.
    const { groupId: _g, ...cleanClip } = found ?? { type: 'clip' as const, matchId, eventId };
    const sourceClip = cleanClip as PlaylistClipItem;
    // The membership check above reads state that only updates once the await
    // below resolves, so two quick drops of the same clip both pass it.
    const inFlightKey = `${targetPlaylistId}:${clipKey}`;
    if (clipAddInFlightRef.current.has(inFlightKey)) { endClipDragBookkeeping(); return; }
    clipAddInFlightRef.current.add(inFlightKey);
    // Synchronously end the drag bookkeeping before the await — guarantees the
    // RAF/window listener can't keep firing while we await the network call,
    // even if dragend never reaches the (possibly unmounted) source row.
    endClipDragBookkeeping();
    try {
      await addClips(targetPlaylistId, [sourceClip], target.items.length);
    } catch (err) {
      console.error("[playlists] Failed to add dropped clip to playlist:", err);
      Sentry.captureException(err);
      toast.error("Couldn't add the clip");
      return;
    } finally {
      clipAddInFlightRef.current.delete(inFlightKey);
    }
    trackEvent('clip_added_to_playlist', { playlist_id: targetPlaylistId, match_id: matchId })
    announcePlaylistsChanged();
    // Derived from prev, not a pre-await snapshot: a concurrent add to the same
    // playlist would otherwise be dropped from optimistic state.
    const appendClip = (items: PlaylistItem[]): PlaylistItem[] =>
      items.filter(isClipItem).some((c) => c.matchId === matchId && c.eventId === eventId)
        ? items
        : [...items, sourceClip];
    setPlaylists((prev) => prev.map((p) => p.id === targetPlaylistId ? { ...p, items: appendClip(p.items) } : p));
    if (selected?.id === targetPlaylistId) setSelected((prev) => prev ? { ...prev, items: appendClip(prev.items) } : prev);
    // A clip dragged into an already-shared playlist must ship like any other add.
    queuePendingShip(target);
  }

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------

  /** Segments for export / send-to-phone — honors the current selection. */
  function buildExportSegments(): ExportSegment[] {
    const itemsToExport = selectedClipIds.size > 0
      ? queueItems.filter(item => selectedClipIds.has(itemKey(item)))
      : queueItems;

    return itemsToExport
      .map((item): ExportSegment | null => {
        if (isTextCard(item)) {
          const card = item as PlaylistTextCard;
          return { kind: 'text', text: card.text, durationSeconds: card.durationSeconds, ...(card.card ? { card: card.card } : {}) };
        }
        const qi = item as QueueItem;
        const m = matchLookup.get(qi.matchId);
        if (isCustomQueue(qi)) {
          // A coach's own clip: its own stretch of the video (no sync needed), cut as a play's clip is.
          if (!m?.videoUrl) return null;
          const row = selected ? findItem(selected.items, refOfQueue(qi)) : undefined;
          const own = row?.type === "custom" ? row : qi.custom;
          const w = customItemWindow(own, qi.clip, m.events ?? [], m.syncPoint);
          return {
            kind: 'range',
            videoPath: m.videoUrl,
            matchId: qi.matchId,
            start: w.start,
            end: w.end,
            playlist: own.note?.trim() ? { note: own.note.trim() } : {},
            ...(own.cropKeyframes ? { cropKeyframes: own.cropKeyframes } : {}),
            ...(own.drawings?.length ? { drawings: own.drawings } : {}),
            ...(own.slowMotion?.length ? { slowMotion: own.slowMotion } : {}),
          };
        }
        if (!m?.videoUrl || !m.syncPoint) return null;
        const clip = selected?.items.filter(isClipItem).find(
          (c) => c.matchId === qi.matchId && c.eventId === qi.event.eventId
        );
        const seg: ExportSegment = {
          kind: 'clip',
          videoPath: m.videoUrl,
          matchId: qi.matchId,
          event: qi.event,
          syncPoint: m.syncPoint,
        };
        if (clip?.preRollOffset !== undefined) (seg as Extract<ExportSegment, { kind: 'clip' }>).preRollOffset = clip.preRollOffset;
        if (clip?.postRollOffset !== undefined) (seg as Extract<ExportSegment, { kind: 'clip' }>).postRollOffset = clip.postRollOffset;
        if (clip?.cropKeyframes) (seg as Extract<ExportSegment, { kind: 'clip' }>).cropKeyframes = clip.cropKeyframes;
        if (clip?.note?.trim()) (seg as Extract<ExportSegment, { kind: 'clip' }>).note = clip.note.trim();
        if (clip?.drawings?.length) (seg as Extract<ExportSegment, { kind: 'clip' }>).drawings = clip.drawings;
        if (clip?.slowMotion?.length) (seg as Extract<ExportSegment, { kind: 'clip' }>).slowMotion = clip.slowMotion;
        return seg;
      })
      .filter((x): x is ExportSegment => x !== null);
  }

  function handleSendToPhone(vertical = false) {
    if (!exportAllowed) {
      setUpgradeDialogOpen(true);
      return;
    }
    setSendToPhoneVertical(vertical);
    setSendToPhoneSegments(buildExportSegments());
    setSendToPhoneOpen(true);
  }

  /**
   * Both export verbs go through the format step — free plan included: the
   * picker shows what exporting offers (incl. vertical), and the upsell
   * fires AFTER the format pick, when intent is fully expressed. The gates
   * inside handleExport/handleSendToPhone are what stop the free path.
   */
  function openExportPicker(action: ExportAction) {
    setExportFormatAction(action);
  }

  function handleFormatPicked(format: "16:9" | "9:16") {
    const action = exportFormatAction;
    setExportFormatAction(null);
    if (!action) return;
    // Remember what was asked for so the upgrade dialog (if the plan gate
    // trips) names the action and tracks the wanted format.
    setUpsellContext({ action, format });
    const vertical = format === "9:16";
    if (action === "save") void handleExport(vertical);
    else if (action === "video") void handleMakeVideo(format);
    else handleSendToPhone(vertical);
  }

  /**
   * Make a video…: the clips (the selection, else all) copied into a new highlight video, opened in its editor's
   * Review. The playlist isn't changed. Locked as the export is: it is this playlist's export, made in the editor.
   */
  const makingVideo = useRef(false);
  async function handleMakeVideo(format: "16:9" | "9:16") {
    if (!exportAllowed) {
      setUpgradeDialogOpen(true);
      return;
    }
    const pl = selectedRef.current;
    if (!pl || makingVideo.current) return;
    const queue = selectedClipIds.size > 0 ? queueItems.filter((item) => selectedClipIds.has(itemKey(item))) : queueItems;
    const clipOf = new Map(pl.items.filter(isClipItem).map((c) => [`${c.matchId}:${c.eventId}`, c]));
    const items: PlaylistItem[] = queue.map((item): PlaylistItem => {
      if (isTextCard(item)) return item as PlaylistTextCard;
      const qi = item as QueueItem;
      // A coach's own clip plays its own window (customItemWindow) in the highlight, with its id on the clip.
      if (isCustomQueue(qi)) return qi.custom;
      return clipOf.get(`${qi.matchId}:${qi.event.eventId}`) ?? { type: "clip", matchId: qi.matchId, eventId: qi.event.eventId };
    });
    const games = new Map<string, PlaylistGame>();
    const customClips = new Map<string, CustomClip>();
    for (const item of queue) {
      if (isTextCard(item)) continue;
      const qi = item as QueueItem;
      const m = matchLookup.get(qi.matchId);
      if (!m) continue;
      const g = games.get(m.id) ?? { id: m.id, sourceGameId: m.sourceGameId, homeTeam: m.homeTeam, awayTeam: m.awayTeam, date: m.date, syncPoint: m.syncPoint, isDemo: m.isDemo, events: [] as PlayByPlayEvent[] };
      const events = g.events as PlayByPlayEvent[];
      // A custom clip's play is the one it follows: where it is now places the clip as the playlist plays it.
      const event = isCustomQueue(qi) ? qi.anchor : qi.event;
      if (event && !events.some((e) => e.eventId === event.eventId)) events.push(event);
      if (isCustomQueue(qi)) customClips.set(qi.clip.id, qi.clip);
      games.set(m.id, g);
    }
    const made = projectFromPlaylist({ items, games, customClips, preRoll, postRoll, format, origin: { id: pl.id, name: pl.name }, newId: () => crypto.randomUUID() });
    if (made.copied.clips === 0) {
      toast.error("None of these clips can be placed in their game's video", { description: "Check that the games are synced." });
      return;
    }
    makingVideo.current = true;
    try {
      const row = await createHighlightProject({ orgId: pl.orgId ?? activeOrgId!, title: pl.name, content: made.doc });
      trackEvent("highlight_made_from_playlist", { clips: made.copied.clips, cards: made.copied.cards, format, selection: selectedClipIds.size > 0, ...made.left });
      handleStop();
      videoRef.current?.pause();
      if (playerFs.active) void playerFs.exit();
      navigate(`/highlights/${row.id}`, { state: { view: "review" } });
      const out = [
        made.left.statsCards && (made.left.statsCards === 1 ? "1 stats card" : `${made.left.statsCards} stats cards`),
        made.left.sample && (made.left.sample === 1 ? "1 clip from the sample game" : `${made.left.sample} clips from the sample game`),
        made.left.unplaced && (made.left.unplaced === 1 ? "1 clip not placed in its video" : `${made.left.unplaced} clips not placed in their video`),
        made.left.overLimit && `${made.left.overLimit} past the video's 200 items`,
      ].filter(Boolean);
      if (out.length) toast(`Left out ${out.join(", ")}`);
    } catch (e) {
      console.error("[highlight] couldn't make the video:", e);
      toast.error("Couldn’t make the video. Check your connection and try again.");
    } finally {
      makingVideo.current = false;
    }
  }

  // Pan coverage for the format dialog — same set buildExportSegments uses.
  const exportPanCounts = useMemo(() => {
    const itemsToExport = selectedClipIds.size > 0
      ? queueItems.filter((item) => selectedClipIds.has(itemKey(item)))
      : queueItems;
    const clips = itemsToExport.filter((i): i is QueueItem => !isTextCard(i));
    const panned = clips.filter((qi) => ((selected ? findItem(selected.items, refOfQueue(qi)) : undefined)?.cropKeyframes?.length ?? 0) > 0).length;
    return { panned, total: clips.length };
  }, [selectedClipIds, queueItems, selected]);

  async function handleExport(vertical = false) {
    if (!exportAllowed) {
      setUpgradeDialogOpen(true);
      return;
    }
    setExportError(null);
    setExportProgress(null);
    const abort = new AbortController();
    exportAbortRef.current = abort;
    let segmentCount = 0;
    try {
      const segments = buildExportSegments();
      segmentCount = segments.filter(s => s.kind === 'clip').length;
      // Watermark policy: rookie exports always carry it (public tapes are
      // the growth loop); pro/franchise may disable it in Settings.
      const canDisableWatermark = activeOrgPlan === 'pro' || activeOrgPlan === 'franchise';
      const watermark = !(canDisableWatermark && getExportWatermarkDisabled());
      const exportedPath = await exportPlaylist(segments, preRoll, postRoll, selected!.name, watermark, vertical, {
        onProgress: setExportProgress,
        signal: abort.signal,
        // "Exporting…" only once the save panel has a path: not while it is open.
        onPathChosen: () => setIsExporting(true),
      });
      if (exportedPath) {
        notifyExportSuccess(exportedPath);
        trackEvent('video_exported', { playlist_id: selected!.id, clip_count: segmentCount, status: 'success', selection_only: selectedClipIds.size > 0, stats_cards: segments.filter((seg) => seg.kind === 'text' && seg.card).length, ...(vertical ? { aspect: '9:16' } : {}) });
        // Completes the Getting Started "export a playlist" step (local-only
        // is fine — the checklist is a first-session aid, not a record).
        setHasExported(user?.id);
        window.dispatchEvent(new CustomEvent("playlist-exported"));
      }
    } catch (e) {
      if (isExportCancelled(e)) {
        toast("Export stopped");
        trackEvent('video_exported', { playlist_id: selected!.id, clip_count: segmentCount, status: 'cancelled' });
      } else {
        setExportError(e instanceof Error ? e.message : String(e));
        trackEvent('video_exported', { playlist_id: selected!.id, clip_count: segmentCount, status: 'error', error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
      }
    } finally {
      if (exportAbortRef.current === abort) exportAbortRef.current = null;
      setIsExporting(false);
      setExportProgress(null);
    }
  }

  /** Stops a Save to computer render where it is (toolbar ⓧ, or ⌘.). */
  function stopExport() {
    exportAbortRef.current?.abort();
  }

  // ---------------------------------------------------------------------------
  // Clip & Ship
  // ---------------------------------------------------------------------------

  /** Arm a deferred ship for a shared playlist; the watcher effect picks it up. */
  function queuePendingShip(pl: Playlist) {
    if (!playlistIsShared(pl)) return;
    pendingShipRef.current.add(pl.id);
    setShipNonce((n) => n + 1); // ref writes don't re-render — wake the watcher
  }

  /**
   * Patch freshly-uploaded r2Urls into local playlist state so the coach
   * dashboard's counts stay honest and re-runs skip finished clips — even
   * when the run was aborted or the coach cancels the share afterwards.
   */
  function applyR2Urls(uploaded: ClipShipResult["uploaded"], plId: string) {
    if (uploaded.length === 0) return;
    // A clip trimmed while it uploaded: that upload is the old cut. It is
    // not kept (cleared only while it is still the stored URL, so a newer
    // upload is never wiped), and the playlist ships again with the new one.
    const current = selectedRef.current?.id === plId ? selectedRef.current : playlistsRef.current.find((p) => p.id === plId);
    const refOfUpload = (u: ClipShipResult["uploaded"][number]): ClipRef | null =>
      u.clipId ? { kind: "custom", matchId: u.matchId, clipId: u.clipId } : u.eventId !== undefined ? { kind: "play", matchId: u.matchId, eventId: u.eventId } : null;
    const isStale = (u: ClipShipResult["uploaded"][number]) => {
      const ref = refOfUpload(u);
      if (!current || !ref || u.preRollOffset === undefined || u.postRollOffset === undefined) return false;
      const item = findItem(current.items, ref);
      return !!item && ((item.preRollOffset ?? 0) !== u.preRollOffset || (item.postRollOffset ?? 0) !== u.postRollOffset);
    };
    const stale = uploaded.filter(isStale);
    if (stale.length > 0 && current) {
      void Promise.all(
        stale.map((u) => {
          const ref = refOfUpload(u)!;
          return ref.kind === "play" ? clearShippedClip(plId, ref.matchId, ref.eventId, u.r2Url) : updateCustomItem(plId, ref.clipId, { r2Url: null });
        }),
      )
        .then(() => queuePendingShip(current))
        .catch((err) => Sentry.captureException(err));
      uploaded = uploaded.filter((u) => !stale.includes(u));
      if (uploaded.length === 0) return;
    }
    const byKey = new Map(uploaded.flatMap((u) => {
      const ref = refOfUpload(u);
      return ref ? [[refKey(ref), u.r2Url] as const] : [];
    }));
    const patch = (pl: Playlist): Playlist => ({
      ...pl,
      items: pl.items.map((item) => {
        const url = isVideoItem(item) ? byKey.get(playlistItemKey(item)) : undefined;
        return url !== undefined && isVideoItem(item) ? { ...item, r2Url: url } : item;
      }),
    });
    setSelected((prev) => (prev && prev.id === plId ? patch(prev) : prev));
    setPlaylists((prev) => prev.map((p) => (p.id === plId ? patch(p) : p)));
  }

  /** Write the share rows (this is what triggers recipient notifications). */
  async function commitShare(teamIds: string[], userIds: string[], newlyAddedTeams: string[], newlyAddedUsers: string[]) {
    if (!selected) return;
    await setPlaylistRecipients(selected.id, teamIds, userIds);
    setPlaylists((prev) => prev.map((p) =>
      p.id === selected.id ? { ...p, teamIds, teamId: teamIds[0], userIds } : p
    ));
    setSelected((prev) => (prev ? { ...prev, teamIds, teamId: teamIds[0], userIds } : prev));
    if (newlyAddedTeams.length + newlyAddedUsers.length > 0) {
      trackEvent("playlist_shared", { team_count: newlyAddedTeams.length, user_count: newlyAddedUsers.length });
      announcePlaylistsChanged();
    }
  }

  function shareRecipientNames(newlyAddedTeams: string[], newlyAddedUsers: string[]): string {
    const teamNames = newlyAddedTeams.map((id) => userTeams.find((t) => t.id === id)?.name ?? "team");
    const userNames = newlyAddedUsers.map((id) => shareableMembers.find((m) => m.id === id)?.fullName ?? "member");
    return [...teamNames, ...userNames].join(", ");
  }

  // Ship BEFORE share: recipients are notified by the share-row insert, so
  // the rows are only written once their clips are actually watchable.
  // Failures pause in the dialog with explicit choices; Cancel/abort writes
  // nothing and sends nothing.
  async function handleShare(teamIds: string[], userIds: string[]) {
    if (!selected) return;
    const { teams: newlyAddedTeams, users: newlyAddedUsers } = newRecipients(selected, teamIds, userIds);

    // Removal-only (or no-op) changes need no uploads — commit and close.
    if (newlyAddedTeams.length + newlyAddedUsers.length === 0) {
      setShareDialogOpen(false);
      try {
        await commitShare(teamIds, userIds, [], []);
      } catch (e) {
        toast.error("Couldn't update sharing", { description: e instanceof Error ? e.message : String(e) });
      }
      return;
    }

    const demoBlock = demoShipBlockReason(selected, matchLookup);
    if (demoBlock) {
      setShareDialogOpen(false);
      setSharePhase({ kind: "pick" });
      toast.error("Couldn't share playlist", { description: demoBlock });
      return;
    }

    setSharePhase({ kind: "uploading" });
    setIsShipping(true);
    setShipProgress(null);
    const controller = new AbortController();
    shareAbortRef.current = controller;
    // Every clip's play first: a clip without one would be left out silently.
    const unread = await ensureEventsFor(collectClipMatchIds([selected]));
    if (unread.length > 0) {
      setIsShipping(false);
      shareAbortRef.current = null;
      setSharePhase({ kind: "pick" });
      if (!controller.signal.aborted) toast.error(PLAYS_FAILED_TOAST);
      return;
    }
    const segments = buildShipSegments(selected, matchLookupRef.current, eventByKeyRef.current, customClipById);
    let result: ClipShipResult;
    try {
      result = await clipAndShip(selected, segments, preRoll, postRoll, {
        onProgress: (done, total) => setShipProgress({ done, total }),
        signal: controller.signal,
      });
    } catch (e) {
      // Preflight throw (non-local video) — nothing was uploaded or shared.
      toast.error("Couldn't upload clips", { description: e instanceof Error ? e.message : String(e) });
      setSharePhase({ kind: "pick" });
      return;
    } finally {
      setIsShipping(false);
      setShipProgress(null);
      shareAbortRef.current = null;
    }

    applyR2Urls(result.uploaded, selected.id);

    if (result.aborted) {
      setSharePhase({ kind: "pick" });
      return;
    }

    if (result.failures.length > 0) {
      trackEvent("playlist_ship_failed", {
        playlist_id: selected.id,
        failed: result.failures.length,
        total: segments.length,
      });
      const failedKeys = new Set(result.failures.map((f) => `${f.matchId}:${f.eventId}`));
      setSharePhase({
        kind: "resolve",
        result,
        total: segments.length,
        teamIds,
        userIds,
        failedSegments: segments.filter(
          (s) => s.kind === "clip" && failedKeys.has(`${s.matchId}:${s.event.eventId}`)
        ),
        });
      return;
    }

    try {
      await commitShare(teamIds, userIds, newlyAddedTeams, newlyAddedUsers);
    } catch (e) {
      toast.error("Couldn't share playlist", { description: e instanceof Error ? e.message : String(e) });
      setSharePhase({ kind: "pick" });
      return;
    }
    setShareDialogOpen(false);
    setSharePhase({ kind: "pick" });
    const clipCount = result.shipped + result.skipped;
    toast.success("Clips shared", {
      description: `${clipCount} clip${clipCount === 1 ? "" : "s"} shared with ${shareRecipientNames(newlyAddedTeams, newlyAddedUsers)}.`,
    });
    trackEvent("playlist_shipped", { playlist_id: selected.id, clip_count: clipCount });
  }

  /** "Try again" in the resolve step: re-ship only the failed clips. */
  async function handleShareRetry(phase: Extract<SharePhase, { kind: "resolve" }>) {
    if (!selected) return;
    setSharePhase({ kind: "uploading" });
    setIsShipping(true);
    setShipProgress(null);
    const controller = new AbortController();
    shareAbortRef.current = controller;
    const unread = await ensureEventsFor(collectClipMatchIds([selected]));
    if (unread.length > 0) {
      setIsShipping(false);
      shareAbortRef.current = null;
      setSharePhase(phase);
      if (!controller.signal.aborted) toast.error(PLAYS_FAILED_TOAST);
      return;
    }
    let retry: ClipShipResult;
    try {
      retry = await clipAndShip(selected, phase.failedSegments, preRoll, postRoll, {
        onProgress: (done, total) => setShipProgress({ done, total }),
        signal: controller.signal,
      });
    } catch (e) {
      toast.error("Couldn't upload clips", { description: e instanceof Error ? e.message : String(e) });
      setSharePhase(phase);
      return;
    } finally {
      setIsShipping(false);
      setShipProgress(null);
      shareAbortRef.current = null;
    }

    applyR2Urls(retry.uploaded, selected.id);
    const merged = mergeShipResults(phase.result, retry);

    if (retry.aborted || merged.failures.length > 0) {
      const failedKeys = new Set(merged.failures.map((f) => `${f.matchId}:${f.eventId}`));
      setSharePhase({
        ...phase,
        result: merged,
        failedSegments: phase.failedSegments.filter(
          (s) => s.kind === "clip" && failedKeys.has(`${s.matchId}:${s.event.eventId}`)
        ),
      });
      return;
    }
    // Everything shipped on retry — proceed exactly like the happy path.
    await finishResolvedShare(phase.teamIds, phase.userIds, merged, phase.total);
  }

  /** Commit + close from the resolve step ("Share without them" or clean retry). */
  async function finishResolvedShare(teamIds: string[], userIds: string[], result: ClipShipResult, total: number) {
    if (!selected) return;
    const { teams: newlyAddedTeams, users: newlyAddedUsers } = newRecipients(selected, teamIds, userIds);
    try {
      await commitShare(teamIds, userIds, newlyAddedTeams, newlyAddedUsers);
    } catch (e) {
      toast.error("Couldn't share playlist", { description: e instanceof Error ? e.message : String(e) });
      return;
    }
    setShareDialogOpen(false);
    setSharePhase({ kind: "pick" });
    const uploadedCount = result.shipped + result.skipped;
    if (result.failures.length === 0) {
      toast.success("Clips shared", {
        description: `${uploadedCount} clip${uploadedCount === 1 ? "" : "s"} shared with ${shareRecipientNames(newlyAddedTeams, newlyAddedUsers)}.`,
      });
    } else {
      toast.success("Playlist shared", {
        description: `${uploadedCount} of ${total} clips uploaded — recipients can watch them now.`,
      });
    }
    trackEvent("playlist_shipped", { playlist_id: selected.id, clip_count: uploadedCount });
  }

  // Deferred/reship path (dashboard "Upload missing clips", clips added to an
  // already-shared playlist). Headless — progress lives in the toolbar
  // indicator; failures toast with counts and SharedByMe owns the recovery
  // affordance. After any successful upload, pending silent shares (created
  // before the playlist had clips) finally notify their recipients.
  async function handleShip(target: Playlist, nonce: number) {
    const demoBlock = demoShipBlockReason(target, matchLookup);
    if (demoBlock) {
      toast.error("Couldn't upload clips", { description: demoBlock });
      return;
    }
    setIsShipping(true);
    setShipProgress(null);
    try {
      // Every clip's play first (the playlist need not be open): a clip
      // without one would be left out silently. Failed, it stays queued and
      // waits for the next real trigger (shipHeldRef).
      const unread = await ensureEventsFor(collectClipMatchIds([target]));
      if (unread.length > 0) {
        pendingShipRef.current.add(target.id);
        shipHeldRef.current.set(target.id, nonce);
        toast.error(PLAYS_FAILED_TOAST);
        return;
      }
      await shipPlaylistClips(target, {
        matchLookup: matchLookupRef.current,
        eventByKey: eventByKeyRef.current,
        preRoll,
        postRoll,
        onProgress: (done, total) => setShipProgress({ done, total }),
        onUploaded: applyR2Urls,
      });
    } finally {
      setIsShipping(false);
      setShipProgress(null);
    }
  }

  // handleShare is defined above (replaces handleShareToTeam / handleShareWithTeams)

  // Runs a pending ship once the recorded playlist and matches are actually
  // in state — both the dashboard arrival and the post-add hook set the ref
  // before the data they need has settled, so calling handleShip directly
  // would ship a stale item list. Ships the RECORDED playlist (looked up
  // fresh from state), not whatever is selected — the coach may have
  // switched focus by the time this fires. clipAndShip is idempotent: only
  // missing clips upload.
  //
  // A ship whose plays couldn't be read stays queued, held at the nonce it
  // ran at: this effect's own re-runs (isShipping flipping back, the plays
  // arriving or failing) leave it be, and the next queuePendingShip (a new
  // nonce), a plays read in ensureEventsFor that succeeds and completes the
  // held playlist (it bumps the nonce too) or a remount (a fresh ref) tries
  // it again. One toast per try.
  const handleShipRef = useRef(handleShip);
  handleShipRef.current = handleShip;
  const shipHeldRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (pendingShipRef.current.size === 0 || loading || isShipping) return;
    if (matches.length === 0) return;
    // Drain one pending ship; isShipping flipping back to false re-runs this
    // effect, so multiple pending playlists ship sequentially.
    const targetId = [...pendingShipRef.current].find(
      (id) =>
        shipHeldRef.current.get(id) !== shipNonce &&
        // The game view is sending this playlist now: wait for it (its files arrive through onUploaded).
        !waitForGameView(id) &&
        (selected?.id === id || playlists.some((p) => p.id === id))
    );
    if (!targetId) return;
    const target = selected?.id === targetId ? selected : playlists.find((p) => p.id === targetId)!;
    pendingShipRef.current.delete(targetId);
    shipHeldRef.current.delete(targetId);
    void handleShipRef.current(target, shipNonce);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shipNonce, selected, playlists, matches, loading, isShipping]);

  // The game view's sends: a playlist waiting on one is tried again once it ends, and the files it put up
  // land in this copy, so this page never cuts them a second time.
  const waitingOnGameView = useRef(new Set<string>());
  function waitForGameView(id: string): boolean {
    if (!shipScheduler.busy(id)) return false;
    waitingOnGameView.current.add(id);
    return true;
  }
  useEffect(
    () =>
      shipScheduler.subscribe(() => {
        // Only a send this page waited on that has ended wakes the watcher: a progress tick is no new trigger.
        const ended = [...waitingOnGameView.current].filter((id) => !shipScheduler.busy(id));
        if (ended.length === 0) return;
        for (const id of ended) waitingOnGameView.current.delete(id);
        setShipNonce((n) => n + 1);
      }),
    [],
  );
  const applyR2UrlsRef = useRef(applyR2Urls);
  applyR2UrlsRef.current = applyR2Urls;
  useEffect(() => onUploaded((plId, uploaded) => applyR2UrlsRef.current(uploaded, plId)), []);

  // ---------------------------------------------------------------------------
  // Sidebar helpers
  // ---------------------------------------------------------------------------

  function toggleFolder(id: string) {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectPlaylist(pl: Playlist) {
    if (selected?.id === pl.id) return;
    // The save of a new playlist opens it once it has a real id (a slow save
    // left one open and filled under its temp id, SCOUTABLE-DESKTOP-M).
    if (isUnsavedId(pl.id)) return;
    setSelected(pl);
    setShowClipBrowser(false);
  }

  // ---------------------------------------------------------------------------
  // Folder operations
  // ---------------------------------------------------------------------------

  function handleNewFolder(parentId?: string) {
    const tempId = `temp-${Date.now()}`;
    setPendingNewFolderId(tempId);
    setFolders((prev) => [...prev, { id: tempId, name: "New Folder", sortOrder: 0, parentId }]);
    setExpandedFolders((prev) => {
      const s = new Set([...prev, tempId]);
      if (parentId) s.add(parentId); // temp row must be visible inside its parent
      return s;
    });
    setEditingFolderId(tempId);
    setEditFolderName("New Folder");
  }

  async function handleRenameFolder(id: string) {
    const name = editFolderName.trim();

    if (id === pendingNewFolderId) {
      setPendingNewFolderId(null);
      setEditingFolderId(null);
      if (!name) {
        setFolders((prev) => prev.filter((f) => f.id !== id));
        setExpandedFolders((prev) => { const s = new Set(prev); s.delete(id); return s; });
        return;
      }
      const parentId = folders.find((f) => f.id === id)?.parentId;
      try {
        const folder = await createFolder(name, parentId, activeOrgId ?? undefined);
        trackEvent("folder_created", { nested: parentId != null });
        setFolders((prev) => prev.map((f) => f.id === id ? folder : f));
        setExpandedFolders((prev) => { const s = new Set(prev); s.delete(id); s.add(folder.id); return s; });
      } catch (err) {
        setFolders((prev) => prev.filter((f) => f.id !== id));
        setExpandedFolders((prev) => { const s = new Set(prev); s.delete(id); return s; });
        console.error("Failed to create folder:", err);
        toast.error("Couldn't create the folder", { description: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    // The field closes and the new name shows at once; a failed write puts the old one back.
    setEditingFolderId(null);
    const old = folders.find((f) => f.id === id)?.name;
    if (old === undefined || !name || name === old) return;
    setFolders((prev) => prev.map((f) => f.id === id ? { ...f, name } : f));
    const space = activeOrgId;
    try {
      await updateFolder(id, { name });
      // A switch to another space while saving: that space's history doesn't hold this rename.
      if (activeOrgIdRef.current !== space) return;
      const edit = recordSidebar({ label: "Rename folder", target: "folder", id, field: "name", before: old, after: name });
      toast("Folder renamed", { id: EDIT_TOAST, duration: 4000, action: { label: "Undo", onClick: () => undoSidebarIfLatest(edit) } });
    } catch (err) {
      console.error("Failed to rename folder:", err);
      setFolders((prev) => prev.map((f) => f.id === id && f.name === name ? { ...f, name: old } : f));
      toast.error("Couldn't rename the folder", { description: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Opens the confirm dialog for non-empty folders; empty ones delete straight away. */
  function requestDeleteFolder(folder: PlaylistFolder) {
    const stats = subtreeStats(folders, playlists, folder.id);
    if (stats.folderCount === 0 && stats.playlistCount === 0) {
      void handleDeleteFolder(folder.id);
    } else {
      setDeleteFolderTarget(folder);
    }
  }

  async function handleDeleteFolder(folderId: string) {
    // Subtree delete: DB CASCADE removes descendant folders, and
    // playlists.folder_id ON DELETE SET NULL moves every contained playlist to
    // Uncategorized. Mirror all of it optimistically.
    const ids = collectSubtreeIds(folders, folderId);
    setPlaylists((prev) => prev.map((p) =>
      p.folderId && ids.has(p.folderId) ? { ...p, folderId: undefined } : p
    ));
    setSelected((prev) =>
      prev && prev.folderId && ids.has(prev.folderId) ? { ...prev, folderId: undefined } : prev
    );
    setFolders((prev) => prev.filter((f) => !ids.has(f.id)));
    setExpandedFolders((prev) => {
      const s = new Set(prev);
      ids.forEach((id) => s.delete(id));
      return s;
    });
    try {
      await deleteFolder(folderId);
    } catch (err) {
      console.error("Failed to delete folder:", err);
      toast.error("Couldn't delete the folder — reloading");
      const [freshFolders, freshPlaylists] = await Promise.all([
        listFolders(activeOrgId ?? undefined, { includeUnscoped: activeOrgIsPersonal }),
        listPlaylists(activeOrgId ?? undefined, { includeUnscoped: activeOrgIsPersonal }),
      ]);
      setFolders(freshFolders);
      setPlaylists(freshPlaylists);
    }
  }

  function handleDragStart(playlistId: string, e: React.DragEvent) {
    e.dataTransfer.setData("text/playlist-id", playlistId);
  }

  function handleFolderDragStart(folderId: string, e: React.DragEvent) {
    e.dataTransfer.setData("text/folder-id", folderId);
    draggedFolderIdRef.current = folderId;
  }

  async function movePlaylistToFolder(playlistId: string, folderId: string | null) {
    const before = playlistsRef.current.find((p) => p.id === playlistId)?.folderId ?? null;
    try {
      await updatePlaylist(playlistId, { folderId });
    } catch (err) {
      console.error("[playlists] Failed to move playlist:", err);
      toast.error("Couldn't move the playlist");
      return;
    }
    setPlaylists((prev) => prev.map((p) =>
      p.id === playlistId ? { ...p, folderId: folderId ?? undefined } : p
    ));
    if (selected?.id === playlistId) {
      setSelected((prev) => prev ? { ...prev, folderId: folderId ?? undefined } : prev);
    }
    if (before !== folderId) {
      recordSidebar({ label: "Move playlist", target: "playlist", id: playlistId, field: "parent", before, after: folderId });
    }
  }

  async function moveFolderToParent(folderId: string, newParentId: string | null) {
    const current = folders.find((f) => f.id === folderId);
    if (!current || (current.parentId ?? null) === newParentId) return;
    if (wouldCreateCycle(folders, folderId, newParentId)) {
      toast.error("Can't move a folder into itself");
      return;
    }
    setFolders((prev) => prev.map((f) =>
      f.id === folderId ? { ...f, parentId: newParentId ?? undefined } : f
    ));
    try {
      await updateFolder(folderId, { parentId: newParentId });
      recordSidebar({ label: "Move folder", target: "folder", id: folderId, field: "parent", before: current.parentId ?? null, after: newParentId });
    } catch (err) {
      console.error("Failed to move folder:", err);
      toast.error("Couldn't move the folder — reloading");
      setFolders(await listFolders(activeOrgId ?? undefined, { includeUnscoped: activeOrgIsPersonal }));
    }
  }

  async function handleDrop(targetFolderId: string | null, e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setDragOverFolder(null);
    const folderId = e.dataTransfer.getData("text/folder-id");
    if (folderId) {
      await moveFolderToParent(folderId, targetFolderId);
      return;
    }
    const playlistId = e.dataTransfer.getData("text/playlist-id");
    if (!playlistId) return;
    await movePlaylistToFolder(playlistId, targetFolderId);
  }

  // ---------------------------------------------------------------------------
  // Playlist rename / delete
  // ---------------------------------------------------------------------------

  async function handleRenamePlaylist(playlistId: string) {
    const name = editPlaylistName.trim();
    setEditingPlaylistId(null);

    if (playlistId === pendingNewPlaylistId) {
      setPendingNewPlaylistId(null);
      if (!name) {
        setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
        return;
      }
      const folderId = playlists.find((p) => p.id === playlistId)?.folderId;
      try {
        const created = await createPlaylist(name, folderId, activeOrgId ?? undefined);
        trackEvent('playlist_created', { playlist_id: created.id, in_folder: !!folderId })
        announcePlaylistsChanged();
        setPlaylists((prev) => prev.map((p) => (p.id === playlistId ? created : p)));
        selectPlaylist(created);
      } catch (err) {
        console.error("[playlists] Failed to create playlist:", err);
        setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
      }
      return;
    }

    // Normal rename path: the new name shows at once; a failed write puts the old one back.
    const old = playlists.find((p) => p.id === playlistId)?.name;
    if (old === undefined || !name || name === old) return;
    setPlaylists((prev) => prev.map((p) => p.id === playlistId ? { ...p, name } : p));
    setSelected((prev) => prev?.id === playlistId ? { ...prev, name } : prev);
    const space = activeOrgId;
    try {
      await updatePlaylist(playlistId, { name });
      // A switch to another space while saving: that space's history doesn't hold this rename.
      if (activeOrgIdRef.current !== space) return;
      const edit = recordSidebar({ label: "Rename playlist", target: "playlist", id: playlistId, field: "name", before: old, after: name });
      toast("Playlist renamed", { id: EDIT_TOAST, duration: 4000, action: { label: "Undo", onClick: () => undoSidebarIfLatest(edit) } });
    } catch (err) {
      console.error("[playlists] Failed to rename playlist:", err);
      setPlaylists((prev) => prev.map((p) => p.id === playlistId && p.name === name ? { ...p, name: old } : p));
      setSelected((prev) => prev?.id === playlistId && prev.name === name ? { ...prev, name: old } : prev);
      toast.error("Couldn't rename the playlist", { description: err instanceof Error ? err.message : String(err) });
    }
  }

  async function confirmDeletePlaylist() {
    const target = deleteTarget;
    if (!target) return;
    setDeletingPlaylist(true);
    try {
      await deletePlaylist(target.id);
      setPlaylists((prev) => prev.filter((p) => p.id !== target.id));
      if (selected?.id === target.id) setSelected(null);
    } finally {
      setDeletingPlaylist(false);
      setDeleteTarget(null);
    }
  }

  // ---------------------------------------------------------------------------
  // New Playlist inline creation
  // ---------------------------------------------------------------------------

  /**
   * undefined → inherit the selected playlist's folder (header button
   * behavior); a folder id → create inside it (context menu); null → root.
   */
  function handleNewPlaylist(folderIdOverride?: string | null) {
    setBrowserCollapsed(false);
    const tempId = `temp-${Date.now()}`;
    const folderId = folderIdOverride === undefined ? selected?.folderId : folderIdOverride ?? undefined;
    const tempPlaylist: Playlist = { id: tempId, name: "New Playlist", items: [], folderId };
    setPendingNewPlaylistId(tempId);
    setPlaylists((prev) => [tempPlaylist, ...prev]);
    if (folderId) {
      setExpandedFolders((prev) => new Set([...prev, folderId]));
    } else {
      setUncategorizedExpanded(true);
    }
    setEditingVia("sidebar");
    setEditingPlaylistId(tempId);
    setEditPlaylistName("New Playlist");
  }

  // ---------------------------------------------------------------------------
  // Sidebar tree rendering. Plain functions, NOT nested components — a nested
  // component would remount (and lose focus in) the inline rename <input> on
  // every keystroke.
  // ---------------------------------------------------------------------------

  /** One step of indent per folder depth. */
  const FOLDER_INDENT = 14;
  /** A folder row's chevron (size-3.5 = 14 px) plus its gap-1 (4 px): where every row's icon starts. */
  const ICON_INSET = 18;

  function renderSectionHeader({
    id,
    label,
    count,
    expanded,
    onToggle,
    dragOver,
    springLoading,
  }: {
    id: string;
    label: string;
    count: number;
    expanded: boolean;
    onToggle: () => void;
    dragOver?: boolean;
    springLoading?: boolean;
  }): React.ReactNode {
    return (
      <div
        data-folder-id={id === "uncategorized" ? "uncategorized" : undefined}
        className={cn(
          "mx-2 mt-2 flex h-6 cursor-default select-none items-center gap-1 rounded-md px-1.5 text-subheadline font-semibold text-muted-foreground transition-colors duration-100 hover:text-foreground",
          dragOver && "bg-primary/10 ring-1 ring-inset ring-selection",
          springLoading && "text-primary",
        )}
        onClick={onToggle}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="nums">{count}</span>
        <ChevronRight className={cn("size-3 shrink-0 transition-transform duration-150 ease-spring", expanded && "rotate-90")} />
      </div>
    );
  }

  function renderPlaylistRow(pl: Playlist, depth: number): React.ReactNode {
    const isActive = selected?.id === pl.id;
    const isEditingThis = editingPlaylistId === pl.id;
    const isDropTarget = clipDragOverPlaylistId === pl.id;
    const menuOpen = openMenuPlaylistId === pl.id;
    // Named, but its save hasn't returned: the row waits, out of reach of
    // clicks, menus and drops, which would all target its temp id.
    const isSaving = isUnsavedId(pl.id) && !isEditingThis;
    return (
      <ContextMenu key={pl.id}>
        <ContextMenuTrigger asChild>
          <div
            data-playlist-id={isUnsavedId(pl.id) ? undefined : pl.id}
            draggable={!isEditingThis}
            onDragStart={(e) => handleDragStart(pl.id, e)}
            onDragEnd={() => setDragOverFolder(null)}
            style={{ paddingLeft: 8 + depth * FOLDER_INDENT }}
            className={cn(
              "group mx-2 flex h-7 cursor-default select-none items-center gap-1 rounded-md pr-1.5 outline-none transition-[background-color,box-shadow] duration-100",
              // Opaque: the folder's guide line runs behind the rows (see the guide below).
              isActive ? "bg-row-selected-solid text-foreground" : "text-foreground hover:bg-fill-1 active:bg-fill-2",
              isDropTarget && "bg-selection/20 ring-2 ring-inset ring-selection",
              clipOpenPlaylistId === pl.id && "animate-pulse",
              isSaving && "pointer-events-none opacity-60",
            )}
            onClick={() => !isEditingThis && selectPlaylist(pl)}
          >
            {folders.length > 0 && <span aria-hidden className="size-3.5 shrink-0" />}
            <ListVideo className="size-4 shrink-0 text-primary" />
            {isEditingThis && editingVia === "sidebar" ? (
              <input
                autoFocus
                data-sidebar-field
                onFocus={(e) => e.currentTarget.select()}
                className="h-5 min-w-0 flex-1 rounded-sm bg-card px-1 text-sm text-foreground ring-2 ring-selection outline-none"
                value={editPlaylistName}
                onChange={(e) => setEditPlaylistName(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onBlur={() => handleRenamePlaylist(pl.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    if (pl.id === pendingNewPlaylistId) {
                      setPendingNewPlaylistId(null);
                      setPlaylists((prev) => prev.filter((p) => p.id !== pl.id));
                    }
                    setEditingPlaylistId(null);
                  }
                }}
              />
            ) : (
              <>
                <span
                  className="min-w-0 flex-1 truncate text-sm"
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (isUnsavedId(pl.id)) return;
                    setEditingVia("sidebar");
                    setEditingPlaylistId(pl.id);
                    setEditPlaylistName(pl.name);
                  }}
                >
                  {pl.name}
                </span>
                {(pl.teamIds?.length ?? 0) > 0 && (
                  <Users className={cn("size-3 shrink-0", "text-muted-foreground")} />
                )}
              </>
            )}
            <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
              <span
                className={cn(
                  "text-xs nums",
                  "text-muted-foreground",
                  menuOpen ? "hidden" : "group-hover:hidden",
                )}
              >
                {pl.items.length}
              </span>
              <DropdownMenu
                open={menuOpen}
                onOpenChange={(open) => setOpenMenuPlaylistId(open ? pl.id : null)}
              >
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Playlist actions"
                    className={cn(
                      "size-5 items-center justify-center rounded-sm outline-none transition-colors duration-100",
                      isActive ? "text-muted-foreground hover:bg-fill-3 hover:text-foreground" : "text-muted-foreground hover:bg-fill-2 hover:text-foreground",
                      menuOpen ? "flex" : "hidden group-hover:flex",
                    )}
                  >
                    <MoreHorizontal className="size-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onCloseAutoFocus={focusSidebarField}>
                  {/* Keep in lockstep with the row's ContextMenuContent below. */}
                  <>
                    <DropdownMenuItem onSelect={() => { setEditingVia("sidebar"); setEditingPlaylistId(pl.id); setEditPlaylistName(pl.name); }}>
                      Rename
                    </DropdownMenuItem>
                    {(folders.length > 0 || pl.folderId) && (
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>Move to folder</DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
                          <DropdownMenuItem
                            disabled={!pl.folderId}
                            onSelect={() => movePlaylistToFolder(pl.id, null)}
                          >
                            Uncategorized
                          </DropdownMenuItem>
                          {folders.length > 0 && <DropdownMenuSeparator />}
                          {flatFolders.map(({ folder, depth: folderDepth }) => (
                            <DropdownMenuItem
                              key={folder.id}
                              disabled={pl.folderId === folder.id}
                              style={{ paddingLeft: 8 + folderDepth * 12 }}
                              onSelect={() => {
                                void movePlaylistToFolder(pl.id, folder.id);
                                setExpandedFolders((prev) => new Set([...prev, folder.id]));
                              }}
                            >
                              {folder.name}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => setDeleteTarget(pl)}
                    >
                      Delete
                    </DropdownMenuItem>
                    {userTeams.length > 0 && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => {
                          selectPlaylist(pl);
                          setPendingShareTeamIds(new Set(pl.teamIds ?? []));
                          setShareDialogOpen(true);
                        }}>Share…</DropdownMenuItem>
                      </>
                    )}
                  </>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={focusSidebarField}>
          <ContextMenuItem onSelect={() => { setEditingVia("sidebar"); setEditingPlaylistId(pl.id); setEditPlaylistName(pl.name); }}>
            Rename
          </ContextMenuItem>
          {(folders.length > 0 || pl.folderId) && (
            <ContextMenuSub>
              <ContextMenuSubTrigger>Move to folder</ContextMenuSubTrigger>
              <ContextMenuSubContent className="max-h-72 overflow-y-auto">
                <ContextMenuItem
                  disabled={!pl.folderId}
                  onSelect={() => movePlaylistToFolder(pl.id, null)}
                >
                  Uncategorized
                </ContextMenuItem>
                {folders.length > 0 && <ContextMenuSeparator />}
                {flatFolders.map(({ folder, depth: folderDepth }) => (
                  <ContextMenuItem
                    key={folder.id}
                    disabled={pl.folderId === folder.id}
                    style={{ paddingLeft: 8 + folderDepth * 12 }}
                    onSelect={() => {
                      void movePlaylistToFolder(pl.id, folder.id);
                      setExpandedFolders((prev) => new Set([...prev, folder.id]));
                    }}
                  >
                    {folder.name}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => setDeleteTarget(pl)}
          >
            Delete
          </ContextMenuItem>
          {userTeams.length > 0 && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => {
                selectPlaylist(pl);
                setPendingShareTeamIds(new Set(pl.teamIds ?? []));
                setShareDialogOpen(true);
              }}>Share…</ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
    );
  }

  function renderFolderNode(folder: PlaylistFolder, depth: number): React.ReactNode {
    const items = byFolder.get(folder.id) ?? [];
    const subfolders = childFolders.get(folder.id) ?? [];
    if (visibleFolderIdsWhileSearching && !visibleFolderIdsWhileSearching.has(folder.id)) return null;
    const isExpanded = search.trim() ? true : expandedFolders.has(folder.id);
    const isEditing = editingFolderId === folder.id;
    const isDragOver = dragOverFolder === folder.id;
    const springLoading = clipExpandFolderId === folder.id;
    const menuOpen = openMenuFolderId === folder.id;
    return (
      <div
        key={folder.id}
        // Folder and playlist moves stay on the browser's native drag; clip
        // drags are the pointer engine's and never reach these handlers.
        onDragEnter={(e) => {
          e.preventDefault();
          // Nested wrappers: only the innermost folder may claim the drag.
          e.stopPropagation();
          if (
            e.dataTransfer.types.includes("text/folder-id") &&
            draggedFolderIdRef.current &&
            wouldCreateCycleWith(folderDescendants, draggedFolderIdRef.current, folder.id)
          ) return;
          setDragOverFolder(folder.id);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (
            e.dataTransfer.types.includes("text/folder-id") &&
            draggedFolderIdRef.current &&
            wouldCreateCycleWith(folderDescendants, draggedFolderIdRef.current, folder.id)
          ) {
            // Dropping a folder into itself/its own subtree: refuse visibly.
            e.dataTransfer.dropEffect = "none";
            setDragOverFolder(null);
            return;
          }
          e.dataTransfer.dropEffect = "move";
          setDragOverFolder(folder.id);
          // Spring-load collapsed folders for playlist and folder drags too.
          if (!isExpanded && clipDragFolderExpandTimerRef.current === null) {
            setClipExpandFolderId(folder.id);
            clipDragFolderExpandTimerRef.current = setTimeout(() => {
              clipDragFolderExpandTimerRef.current = null;
              setClipExpandFolderId(null);
              setExpandedFolders((prev) => new Set([...prev, folder.id]));
            }, 600);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDragOverFolder(null);
            if (clipDragFolderExpandTimerRef.current) {
              clearTimeout(clipDragFolderExpandTimerRef.current);
              clipDragFolderExpandTimerRef.current = null;
              setClipExpandFolderId(null);
            }
          }
        }}
        onDrop={(e) => handleDrop(folder.id, e)}
      >
        {/* Folder header */}
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              data-folder-id={folder.id}
              draggable={!isEditing}
              onDragStart={(e) => {
                // Don't also start an ancestor folder's drag.
                e.stopPropagation();
                handleFolderDragStart(folder.id, e);
              }}
              onDragEnd={() => {
                draggedFolderIdRef.current = null;
                setDragOverFolder(null);
              }}
              style={{ paddingLeft: 8 + depth * FOLDER_INDENT }}
              className={cn(
                "group mx-2 flex h-7 cursor-default select-none items-center gap-1 rounded-md pr-1.5 text-foreground outline-none transition-[background-color,box-shadow] duration-100",
                !isDragOver && "hover:bg-fill-1 active:bg-fill-2",
                isDragOver && "bg-primary/10 ring-2 ring-inset ring-selection",
                springLoading && "bg-primary/10",
              )}
              onClick={() => !isEditing && toggleFolder(folder.id)}
            >
              <ChevronRight
                className={cn(
                  "size-3.5 shrink-0 transition-transform duration-150 ease-spring",
                  isExpanded && "rotate-90",
                  springLoading ? "text-primary" : "text-muted-foreground",
                )}
              />
              {isExpanded ? (
                <FolderOpen className="size-4 shrink-0 text-primary" />
              ) : (
                <Folder className="size-4 shrink-0 text-primary" />
              )}
              {isEditing ? (
                <input
                  autoFocus
                  data-sidebar-field
                  onFocus={(e) => e.currentTarget.select()}
                  className="h-5 min-w-0 flex-1 rounded-sm bg-card px-1 text-sm text-foreground ring-2 ring-selection outline-none"
                  value={editFolderName}
                  onChange={(e) => setEditFolderName(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={() => handleRenameFolder(folder.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      if (folder.id === pendingNewFolderId) {
                        setPendingNewFolderId(null);
                        setFolders((prev) => prev.filter((f) => f.id !== folder.id));
                        setExpandedFolders((prev) => { const s = new Set(prev); s.delete(folder.id); return s; });
                      }
                      setEditingFolderId(null);
                    }
                  }}
                />
              ) : (
                <span
                  className="min-w-0 flex-1 truncate text-sm font-medium"
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingFolderId(folder.id);
                    setEditFolderName(folder.name);
                  }}
                >
                  {folder.name}
                </span>
              )}
              {!isEditing ? (
                <div className="flex shrink-0 items-center" onClick={(e) => e.stopPropagation()}>
                  <span className={cn("text-xs nums text-muted-foreground", menuOpen ? "hidden" : "group-hover:hidden")}>
                    {items.length}
                  </span>
                  <DropdownMenu
                    open={menuOpen}
                    onOpenChange={(open) => setOpenMenuFolderId(open ? folder.id : null)}
                  >
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label="Folder actions"
                        className={cn(
                          "size-5 items-center justify-center rounded-sm text-muted-foreground outline-none transition-colors duration-100 hover:bg-fill-2 hover:text-foreground",
                          menuOpen ? "flex" : "hidden group-hover:flex",
                        )}
                      >
                        <MoreHorizontal className="size-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" onCloseAutoFocus={focusSidebarField}>
                      {/* Keep in lockstep with the folder header's ContextMenuContent below. */}
                      <DropdownMenuItem onSelect={() => handleNewPlaylist(folder.id)}>
                        New Playlist
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => handleNewFolder(folder.id)}>
                        New Subfolder
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
                          <DropdownMenuItem
                            disabled={!folder.parentId}
                            onSelect={() => void moveFolderToParent(folder.id, null)}
                          >
                            Top level
                          </DropdownMenuItem>
                          {folders.length > 1 && <DropdownMenuSeparator />}
                          {flatFolders.map(({ folder: target, depth: targetDepth }) => (
                            <DropdownMenuItem
                              key={target.id}
                              disabled={
                                wouldCreateCycleWith(folderDescendants, folder.id, target.id) ||
                                (folder.parentId ?? null) === target.id
                              }
                              style={{ paddingLeft: 8 + targetDepth * 12 }}
                              onSelect={() => {
                                void moveFolderToParent(folder.id, target.id);
                                setExpandedFolders((prev) => new Set([...prev, target.id]));
                              }}
                            >
                              {target.name}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                      <DropdownMenuItem onSelect={() => { setEditingFolderId(folder.id); setEditFolderName(folder.name); }}>
                        Rename
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() => requestDeleteFolder(folder)}
                      >
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ) : (
                <span className="shrink-0 text-xs nums text-muted-foreground">{items.length}</span>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent onCloseAutoFocus={focusSidebarField}>
            <ContextMenuItem onSelect={() => handleNewPlaylist(folder.id)}>
              New Playlist
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => handleNewFolder(folder.id)}>
              New Subfolder
            </ContextMenuItem>
            <ContextMenuSeparator />
            {/* Menu path back to root (and anywhere else) — drag needs a drop
                target, which a full sidebar doesn't always offer. */}
            <ContextMenuSub>
              <ContextMenuSubTrigger>Move to</ContextMenuSubTrigger>
              <ContextMenuSubContent className="max-h-72 overflow-y-auto">
                <ContextMenuItem
                  disabled={!folder.parentId}
                  onSelect={() => void moveFolderToParent(folder.id, null)}
                >
                  Top level
                </ContextMenuItem>
                {folders.length > 1 && <ContextMenuSeparator />}
                {flatFolders.map(({ folder: target, depth: targetDepth }) => (
                  <ContextMenuItem
                    key={target.id}
                    disabled={
                      wouldCreateCycleWith(folderDescendants, folder.id, target.id) ||
                      (folder.parentId ?? null) === target.id
                    }
                    style={{ paddingLeft: 8 + targetDepth * 12 }}
                    onSelect={() => {
                      void moveFolderToParent(folder.id, target.id);
                      setExpandedFolders((prev) => new Set([...prev, target.id]));
                    }}
                  >
                    {target.name}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuItem onSelect={() => { setEditingFolderId(folder.id); setEditFolderName(folder.name); }}>
              Rename
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              className="text-destructive focus:text-destructive"
              onSelect={() => requestDeleteFolder(folder)}
            >
              Delete
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>

        {/* Subfolders, then this folder's playlists */}
        {isExpanded && (
          <div className="relative isolate">
            {/* Guide line: 1 px under the parent's chevron centre = the row's mx-2 (8) + its padding (8 + depth * FOLDER_INDENT) + half the 14 px chevron (7), i.e. x = 23 + 14 * depth. isolate + -z-10 keep it behind the rows' backgrounds (a selected row would otherwise be cut by it). */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 -z-10 w-px bg-separator"
              style={{ left: 8 + 8 + depth * FOLDER_INDENT + 7 }}
            />
            {subfolders.map((sub) => renderFolderNode(sub, depth + 1))}
            {items.length === 0 && subfolders.length === 0 ? (
              <p
                style={{ paddingLeft: 8 + (depth + 1) * FOLDER_INDENT + ICON_INSET }}
                className="mx-2 flex h-7 items-center text-subheadline text-muted-foreground/70"
              >
                Empty — drag a playlist here
              </p>
            ) : (
              items.map((pl) => renderPlaylistRow(pl, depth + 1))
            )}
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Add clips from clip browser
  // ---------------------------------------------------------------------------

  async function handleAddClips(newClips: (PlaylistClipItem | PlaylistCustomItem)[]) {
    if (!selected || isUnsavedId(selected.id) || newClips.length === 0) return;
    const forId = selected.id;
    // The sheet reads its games' plays itself; the editor shows a clip once its play is here too (a
    // cache hit: the sheet has just read them). Without them nothing is saved.
    const unread = await ensureEventsFor([...new Set(newClips.map((c) => c.matchId))]);
    if (unread.length > 0) {
      toast.error("Couldn't add the clips. Try again.");
      return;
    }
    // Another playlist was opened meanwhile: the clips were for this one.
    const pl = selectedRef.current;
    if (!pl || pl.id !== forId || isUnsavedId(pl.id)) return;
    const noun = newClips.length === 1 ? "1 clip" : `${newClips.length} clips`;
    // The Add clips sheet stays open, where ⌘Z isn't the playlist's: the toast carries the Undo.
    const ok = await commitItemsEdit(pl, [...pl.items, ...newClips], newClips.length === 1 ? "Add clip" : `Add ${newClips.length} clips`, `${noun} added`);
    // A failed add is taken back and says so (over the clip browser, which stays open for the next round).
    if (!ok) return;
    newClips.forEach((clip) => {
      trackEvent('clip_added_to_playlist', { playlist_id: pl.id, match_id: clip.matchId })
    })
    if (newClips.length > 0) announcePlaylistsChanged();
    // Clips added to an already-shared playlist must ship immediately —
    // recipients can't see unshipped clips at all, and nothing else would
    // ever upload them (sharing only ships toward NEW recipients). Armed
    // after the rows exist so updateClipR2Url has something to patch.
    queuePendingShip(pl);
  }

  // The sheet is handed this one function, which calls the latest handleAddClips: that reads the
  // `selected` of the latest render when it runs, as it did when the sheet was drawn with every render.
  const handleAddClipsRef = useRef(handleAddClips);
  handleAddClipsRef.current = handleAddClips;
  const onAddClips = useCallback((clips: (PlaylistClipItem | PlaylistCustomItem)[]) => handleAddClipsRef.current(clips), []);

  // ---------------------------------------------------------------------------
  // Clip selection helpers
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Changes to the rows: one path, ⌘Z / ⇧⌘Z, and ⌘X / ⌘C / ⌘V
  // ---------------------------------------------------------------------------

  /**
   * Brings the server from `from` to `to` (rows deleted, rows put back with
   * their settings and hosted files, then the order and groups), after the
   * playlist's earlier writes. A failure takes the change back on screen when
   * nothing changed since, and forgets the playlist's history: it no longer
   * matches what is saved.
   */
  function writeItems(playlistId: string, from: PlaylistItem[], to: PlaylistItem[]): Promise<boolean> {
    const prev = writeChainRef.current.get(playlistId) ?? Promise.resolve(true);
    const run = prev.then(async () => {
      try {
        await writePlaylistItems(playlistId, from, to);
        return true;
      } catch (err) {
        console.error("[playlists] Failed to save a change to the list:", err);
        Sentry.captureException(err);
        historyRef.current.delete(playlistId);
        const now = selectedRef.current;
        if (now?.id === playlistId && now.items === to) {
          const restored = { ...now, items: from };
          selectedRef.current = restored;
          setSelected(restored);
        }
        setPlaylists((ps) => ps.map((p) => (p.id === playlistId && p.items === to ? { ...p, items: from } : p)));
        toast.error("Couldn’t save that change, so it was taken back. Check the connection and try again.", { id: EDIT_TOAST, action: undefined });
        return false;
      }
    });
    writeChainRef.current.set(playlistId, run);
    return run;
  }

  /**
   * One change to the open playlist's rows (remove, move, group, add, paste,
   * cut): shown at once, recorded for ⌘Z, saved after the playlist's earlier
   * writes. `notice` is a toast with Undo. Resolves false when the save failed
   * (the change was taken back).
   */
  function commitItemsEdit(pl: Playlist, after: PlaylistItem[], label: string, notice?: string): Promise<boolean> {
    const before = pl.items;
    const updated = { ...pl, items: after };
    selectedRef.current = updated;
    setSelected(updated);
    setPlaylists((prev) => prev.map((p) => (p.id === pl.id ? updated : p)));
    if (isUnsavedId(pl.id)) return Promise.resolve(true);
    const edit: ItemsEdit = { label, before, after, seq: ++editSeqRef.current };
    historyRef.current.set(pl.id, recordEdit(historyRef.current.get(pl.id) ?? emptyHistory(), edit));
    sidebarHistoryRef.current = dropFuture(sidebarHistoryRef.current);
    if (notice) toast(notice, { id: EDIT_TOAST, action: { label: "Undo", onClick: () => undoIfLatest(pl.id, edit) } });
    return writeItems(pl.id, before, after);
  }

  /** The row toast's Undo: the same as ⌘Z on the rows, while the edit it names is still the last one. */
  function undoIfLatest(playlistId: string, edit: ItemsEdit) {
    const past = historyRef.current.get(playlistId)?.past ?? [];
    if (selectedRef.current?.id === playlistId && past[past.length - 1] === edit) stepRows("undo");
  }

  /**
   * ⌘Z / ⇧⌘Z: the most recent edit across the open playlist's rows and the
   * sidebar's renames and moves (lib/sidebar-history.ts). False when there is
   * nothing to step to.
   */
  function stepHistory(direction: "undo" | "redo"): boolean {
    const pl = selectedRef.current;
    const rows = pl && !isUnsavedId(pl.id) ? historyRef.current.get(pl.id) ?? emptyHistory() : emptyHistory();
    const next = nextHistoryStep(direction, rows, sidebarHistoryRef.current);
    if (next === "rows") return stepRows(direction);
    if (next === "sidebar") return stepSidebar(direction);
    return false;
  }

  /** A sidebar edit, stamped and recorded; the rows' redo is forgotten, as after any new edit. */
  function recordSidebar(edit: Omit<SidebarEdit, "seq">): SidebarEdit {
    const stamped: SidebarEdit = { ...edit, seq: ++editSeqRef.current };
    sidebarHistoryRef.current = recordSidebarEdit(sidebarHistoryRef.current, stamped);
    for (const [id, history] of historyRef.current) historyRef.current.set(id, dropFuture(history));
    return stamped;
  }

  /** What a sidebar edit changed, as it is now: undefined when the playlist or folder is gone. Reads the refs, so an older render's toast sees the latest. */
  function sidebarValue(edit: SidebarEdit): string | null | undefined {
    if (edit.target === "playlist") {
      const p = playlistsRef.current.find((x) => x.id === edit.id);
      if (!p) return undefined;
      return edit.field === "name" ? p.name : p.folderId ?? null;
    }
    const f = foldersRef.current.find((x) => x.id === edit.id);
    if (!f) return undefined;
    return edit.field === "name" ? f.name : f.parentId ?? null;
  }

  /** The rename toast's Undo: the same as ⌘Z on the sidebar, while the edit it names is still the last one. */
  function undoSidebarIfLatest(edit: SidebarEdit) {
    const past = sidebarHistoryRef.current.past;
    if (past[past.length - 1] === edit) stepSidebar("undo");
  }

  /**
   * ⌘Z / ⇧⌘Z on the sidebar: a name or a place goes back (or forward), unless
   * the playlist or folder was renamed, moved or deleted since, the folder it
   * would go into was deleted, or a folder would land inside itself; then
   * nothing changes, the toast says so, and the edit is forgotten. A failed
   * save keeps the edit where it was, so the next ⌘Z tries it again.
   */
  function stepSidebar(direction: "undo" | "redo"): boolean {
    const prior = sidebarHistoryRef.current;
    const step = takeSidebarStep(
      prior,
      direction,
      sidebarValue,
      (folderId) => foldersRef.current.some((f) => f.id === folderId),
      (folderId, parentId) => wouldCreateCycle(foldersRef.current, folderId, parentId),
    );
    if (!step) return false;
    const { edit } = step;
    sidebarHistoryRef.current = step.history;
    if ("blocked" in step) {
      const verb = direction === "undo" ? "undone" : "redone";
      const message =
        step.blocked === "gone" ? `The ${edit.target} was deleted, so nothing was ${verb}`
        : step.blocked === "place_gone" ? `The folder it was in was deleted, so nothing was ${verb}`
        : step.blocked === "cycle" ? `That would put the folder inside itself, so nothing was ${verb}`
        : edit.field === "name" ? `The name changed since, so nothing was ${verb}`
        : `The ${edit.target} moved since, so nothing was ${verb}`;
      toast(message, { id: EDIT_TOAST, action: undefined });
      return true;
    }
    void writeSidebarValue(edit, step.to).then((ok) => {
      if (!ok) sidebarHistoryRef.current = failedSidebarStep(sidebarHistoryRef.current, prior, step);
    });
    toast(`${direction === "undo" ? "Undo" : "Redo"}: ${edit.label}`, { id: EDIT_TOAST, duration: 2000, action: undefined });
    return true;
  }

  /** Shows a sidebar edit's value at once and saves it; a failed save takes it back. */
  async function writeSidebarValue(edit: SidebarEdit, value: string | null): Promise<boolean> {
    const from = sidebarValue(edit);
    const { id, field } = edit;
    // Puts `to` on the target; with `onlyIf`, only while it still holds that value.
    const put = (to: string | null, onlyIf?: string | null) => {
      if (edit.target === "playlist") {
        const patch = (p: Playlist): Playlist => {
          if (p.id !== id) return p;
          if (onlyIf !== undefined && (field === "name" ? p.name : p.folderId ?? null) !== onlyIf) return p;
          return field === "name" ? { ...p, name: to ?? p.name } : { ...p, folderId: to ?? undefined };
        };
        setPlaylists((prev) => prev.map(patch));
        setSelected((prev) => (prev ? patch(prev) : prev));
      } else {
        setFolders((prev) => prev.map((f) => {
          if (f.id !== id) return f;
          if (onlyIf !== undefined && (field === "name" ? f.name : f.parentId ?? null) !== onlyIf) return f;
          return field === "name" ? { ...f, name: to ?? f.name } : { ...f, parentId: to ?? undefined };
        }));
      }
    };
    put(value);
    // A move back into a collapsed folder opens it, so the row is seen landing.
    if (field === "parent" && value !== null) {
      setExpandedFolders((prev) => (prev.has(value) ? prev : new Set([...prev, value])));
    }
    try {
      if (edit.target === "playlist") {
        await updatePlaylist(id, field === "name" ? { name: value ?? undefined } : { folderId: value });
      } else {
        await updateFolder(id, field === "name" ? { name: value ?? undefined } : { parentId: value });
      }
      return true;
    } catch (err) {
      console.error("[playlists] Failed to save a sidebar change:", err);
      if (from !== undefined) put(from, value);
      toast.error("Couldn’t save that change, so it was taken back. Check the connection and try again.", { id: EDIT_TOAST, action: undefined });
      return false;
    }
  }

  /**
   * The open playlist's rows go back to (or forward to) an edit's snapshot,
   * each row as it is now (a later note stays). What comes back is selected,
   * as in Finder. False when there is nothing to step to.
   */
  function stepRows(direction: "undo" | "redo"): boolean {
    const pl = selectedRef.current;
    if (!pl || isUnsavedId(pl.id)) return false;
    const step = (direction === "undo" ? takeUndo : takeRedo)(historyRef.current.get(pl.id) ?? emptyHistory());
    if (!step) return false;
    historyRef.current.set(pl.id, step.history);
    const from = pl.items;
    const to = materialize(direction === "undo" ? step.edit.before : step.edit.after, from);
    const updated = { ...pl, items: to };
    selectedRef.current = updated;
    setSelected(updated);
    setPlaylists((prev) => prev.map((p) => (p.id === pl.id ? updated : p)));
    const had = new Set(from.map(playlistItemKey));
    const back = to.map(playlistItemKey).filter((k) => !had.has(k));
    if (back.length > 0) {
      setSelectedClipIds(new Set(back));
      setFocusKey(back[0]);
      setAnchorKey(back[0]);
    }
    toast(`${direction === "undo" ? "Undo" : "Redo"}: ${step.edit.label}`, { id: EDIT_TOAST, duration: 2000, action: undefined });
    void writeItems(pl.id, from, to).then((ok) => {
      if (ok && itemsDiff(from, to).addedClips.length > 0) queuePendingShip(updated);
    });
    return true;
  }

  function handleRemoveSelected() {
    if (!selected || selectedClipIds.size === 0) return;
    const newItems = normalizeGroups(selected.items.filter((c) => !selectedClipIds.has(playlistItemKey(c))));
    const count = selected.items.length - newItems.length;
    const after = focusAfterRemoval(visibleKeys, selectedClipIds, focusKey);
    setFocusKey(after);
    setAnchorKey(after);
    setSelectedClipIds(new Set());
    const noun = `${count} item${count !== 1 ? "s" : ""}`;
    void commitItemsEdit(selected, newItems, `Remove ${noun}`, `${noun} removed`);
  }

  function handleRemoveSingleClip(item: PlaylistClipItem | PlaylistCustomItem) {
    if (!selected) return;
    void commitItemsEdit(selected, normalizeGroups(selected.items.filter((i) => i !== item)), "Remove clip", "Clip removed");
  }

  function handleRemoveSingleTextCard(card: PlaylistTextCard) {
    if (!selected) return;
    void commitItemsEdit(selected, normalizeGroups(selected.items.filter((i) => i !== card)), "Remove text card", "Text card removed");
  }

  /** What players will see for the playlist's own clips without a name: their key play's kind, else "Clip". */
  const unnamedOwnClips = useMemo(() => {
    if (!selected) return [];
    return selected.items.flatMap((item) => {
      if (item.type !== "custom") return [];
      const clip = customClipById.get(item.clipId);
      if (!clip || clip.name?.trim()) return [];
      const key = keyPlayOf(clip, matchLookup.get(item.matchId)?.events);
      return [customClipTitle(clip, key ? eventLabel(key) : null)];
    });
  }, [selected, customClipById, matchLookup]);

  /** A row as text for the system clipboard: "Q2 04:31 · 3PT Made · Alva Berg", or a card's text. */
  function rowText(item: PlaylistItem): string {
    if (item.type === "custom") {
      const clip = customClipById.get(item.clipId);
      if (!clip) return "";
      const key = keyPlayOf(clip, matchLookup.get(item.matchId)?.events);
      return customClipTitle(clip, key ? eventLabel(key) : null);
    }
    if (!isClipItem(item)) return item.text;
    const e = eventByKey.get(`${item.matchId}:${item.eventId}`);
    return e ? [`${periodLabel(e.period)} ${formatGameClock(e.gameClockTime)}`, eventLabel(e), playerName(e)].filter(Boolean).join(" · ") : "";
  }

  /** ⌘C / ⌘X: the selected rows, else the focused one. False when there is nothing to take. */
  function copyRows(cut: boolean): boolean {
    const pl = selectedRef.current;
    if (!pl) return false;
    const keys = selectedClipIds.size > 0 ? selectedClipIds : focusKey !== null ? new Set([focusKey]) : null;
    const rows = keys ? pl.items.filter((i) => keys.has(playlistItemKey(i))) : [];
    if (rows.length === 0) return false;
    rowClipboard = rows;
    void navigator.clipboard?.writeText(rows.map(rowText).filter(Boolean).join("\n")).catch(() => {});
    const noun = `${rows.length} item${rows.length !== 1 ? "s" : ""}`;
    if (!cut) {
      toast(`${noun} copied. Paste with ${MOD}V here or in another playlist.`, { id: EDIT_TOAST, duration: 2500, action: undefined });
      return true;
    }
    const taken = new Set(rows.map(playlistItemKey));
    const next = focusAfterRemoval(visibleKeys, taken, focusKey);
    setFocusKey(next);
    setAnchorKey(next);
    setSelectedClipIds(new Set());
    void commitItemsEdit(pl, normalizeGroups(pl.items.filter((i) => !taken.has(playlistItemKey(i)))), `Cut ${noun}`, `${noun} cut. Paste with ${MOD}V.`);
    return true;
  }

  /** ⌘V: what ⌘C or ⌘X took, after the focused row (past its group), else at the end; then selected. */
  function pasteRows(): boolean {
    const pl = selectedRef.current;
    if (!pl || rowClipboard.length === 0) return false;
    const { items, pasted } = pasteItems(pl.items, rowClipboard, pasteIndexAfter(pl.items, focusKey));
    if (pasted.length === 0) {
      toast("Those clips are already in this playlist", { id: EDIT_TOAST, action: undefined });
      return true;
    }
    const keys = pasted.map(playlistItemKey);
    setSelectedClipIds(new Set(keys));
    setFocusKey(keys[0]);
    setAnchorKey(keys[0]);
    const noun = `${pasted.length} item${pasted.length !== 1 ? "s" : ""}`;
    pasted.filter(isClipItem).forEach((c) => trackEvent("clip_added_to_playlist", { playlist_id: pl.id, match_id: c.matchId }));
    void commitItemsEdit(pl, items, `Paste ${noun}`, `${noun} pasted`).then((ok) => {
      if (ok && pasted.some(isClipItem)) {
        queuePendingShip({ ...pl, items });
        announcePlaylistsChanged();
      }
    });
    return true;
  }

  async function handleAddSelectedToPlaylist(target: Playlist) {
    if (!selected) return;
    const picked: (PlaylistClipItem | PlaylistCustomItem)[] = sortedEvents
      .filter((item): item is QueueItem => !isTextCard(item) && selectedClipIds.has(itemKey(item)))
      .map((item) =>
        isCustomQueue(item)
          ? (findItem(selected.items, refOfQueue(item)) as PlaylistCustomItem | undefined) ?? item.custom
          : clipByKey.get(`${item.matchId}:${item.event.eventId}`) ?? { type: 'clip' as const, matchId: item.matchId, eventId: item.event.eventId });
    // Clips the target already holds are skipped, and copies never carry group membership into it.
    const toAdd = await appendClips(target, picked);
    toAdd.forEach((clip) => {
      trackEvent('clip_added_to_playlist', { playlist_id: target.id, match_id: clip.matchId })
    })
    if (toAdd.length > 0) announcePlaylistsChanged();
    // Append onto whatever the row holds now rather than a pre-await snapshot,
    // and skip clips a concurrent add already landed — mirrors the insert's
    // own on-conflict-do-nothing so optimistic state can't drift from the DB.
    setPlaylists((prev) => prev.map((p) => {
      if (p.id !== target.id) return p;
      const present = new Set(p.items.filter(isVideoItem).map(playlistItemKey));
      const fresh = toAdd.filter((c) => !present.has(playlistItemKey(c)));
      return fresh.length > 0 ? { ...p, items: [...p.items, ...fresh] } : p;
    }));
    // Clips added into an already-shared playlist must ship like any other
    // add — the sibling add paths all do this and this one was missed, so
    // recipients got rows with no uploaded media.
    queuePendingShip(target);
    setSelectedClipIds(new Set());
  }

  /** Create-and-add from the AddToDropdown: the new playlist lands in the same
   * folder as the playlist being copied from (matches the sidebar + button
   * convention of inheriting selected?.folderId). Errors surface in the
   * dropdown's own catch so it can stay open for a retry. */
  async function handleCreatePlaylistAndAdd(name: string) {
    const created = await createPlaylist(name, selected?.folderId, activeOrgId ?? undefined);
    trackEvent('playlist_created', { playlist_id: created.id, in_folder: !!selected?.folderId })
    announcePlaylistsChanged();
    // Prepend before adding: both updates are functional, so the add handler's
    // map below sees the new playlist and its items update isn't lost.
    setPlaylists((prev) => [created, ...prev]);
    await handleAddSelectedToPlaylist(created);
    toast.success(`Created "${name}" and added the clips`);
  }

  // ---------------------------------------------------------------------------
  // Text card operations
  // ---------------------------------------------------------------------------

  /** Clips whose game has stats, in playlist order. */
  // A coach's own clip in its row: the game clock it starts at (read off its game's plays and the clock's whistles, as
  // the game view reads it), what it is called, its length.
  const clockPlaysByGame = useMemo(() => {
    const cache = new Map<string, { plays: ClockPlay[]; whistles: ClockWhistle[] }>();
    return (matchId: string): { plays: ClockPlay[]; whistles: ClockWhistle[] } => {
      const hit = cache.get(matchId);
      if (hit) return hit;
      const m = matchLookup.get(matchId);
      let out: { plays: ClockPlay[]; whistles: ClockWhistle[] } = { plays: [], whistles: [] };
      if (m?.syncPoint) {
        const timeline = buildGameTimeline({ matchId, events: m.events ?? [], sync: m.syncPoint, marks: m.gameMarks ?? null, durationSeconds: null, preRoll: 0 });
        out = { plays: timeline.plays, whistles: placeWhistles(m.gameMarks?.whistles, timeline.timeOf) };
      }
      cache.set(matchId, out);
      return out;
    };
  }, [matchLookup]);
  const ownClipWords = (qi: CustomQueueItem) => {
    const m = matchLookup.get(qi.matchId);
    const row = selected ? findItem(selected.items, refOfQueue(qi)) : undefined;
    const w = customItemWindow(row?.type === "custom" ? row : qi.custom, qi.clip, m?.events ?? [], m?.syncPoint);
    const game = clockPlaysByGame(qi.matchId);
    const names = [...(clipAssignments.get(itemKey(qi)) ?? [])].flatMap((id) => labels.find((l) => l.id === id)?.name ?? []).sort();
    const anchorPeriod = qi.clip.anchorEventId !== null ? m?.events?.find((e) => e.eventId === qi.clip.anchorEventId)?.period : undefined;
    const key = keyPlayOf(qi.clip, m?.events);
    // Dated as a play is: its key play's clock, else the clock where it ends.
    const at = key ? null : gameClockAt(w.end, game.plays, game.whistles);
    return {
      // As the other lists say it: the quarter alone (its anchor play's) where the game's clock can't be read there.
      clock: key
        ? `${periodLabel(key.period)} ${formatGameClock(key.gameClockTime)}`
        : at
          ? `${periodLabel(at.period)}${at.clock !== null ? ` ${clockWords(at.clock).padStart(5, "0")}` : ""}`
          : anchorPeriod
            ? periodLabel(anchorPeriod)
            : "",
      title: customClipTitle(qi.clip, key ? eventLabel(key) : null, names),
      titleIsLabels: !qi.clip.name?.trim() && names.length > 0,
      length: lengthWords(w.end - w.start),
      people: customClipPeopleWords(qi.clip.players),
      keyPlay: key,
    };
  };

  const statsClips = useMemo(
    // A play's clips only: a stats card is about a player in a play (a coach's own clip names nobody for sure).
    () => sortedEvents.filter((i): i is PlayQueueItem => !isTextCard(i) && !isCustomQueue(i) && statsKindOf(matchLookup.get(i.matchId)) !== null),
    [sortedEvents, matchLookup],
  );
  // The one-time suggestion for a player in their own space: "Show your stats in the video". A coach
  // isn't in the video, so it's never offered to one (the rule getting-started.tsx uses for a player).
  const isPlayer = activeOrgIsPersonal && profile?.declaredRole === "player";
  const [statsHintDismissed, setStatsHintDismissed] = useState<ReadonlySet<string>>(() => readStatsHintDismissed());
  const statsHint = useMemo(() => {
    if (!isPlayer || !selected || filtersActive || statsHintDismissed.has(selected.id)) return null;
    if (selected.items.some((i) => !isClipItem(i) && (i as PlaylistTextCard).card)) return null;
    const top = pickDefaultPlayer(statsClips.map((c) => c.event));
    if (!top || top.clips < 3) return null;
    return { severalGames: new Set(statsClips.map((c) => c.matchId)).size > 1 };
  }, [isPlayer, selected, filtersActive, statsHintDismissed, statsClips]);
  // The suggestion is only the question: the numbers are read when "Add stats card" is clicked, not when the playlist opens.

  function dismissStatsHint() {
    if (!selected) return;
    const next = new Set(statsHintDismissed).add(selected.id);
    setStatsHintDismissed(next);
    writeStatsHintDismissed(next);
    trackEvent("stats_card_suggestion_dismissed");
  }

  /** Their games, once each, in playlist order. */
  const statsGames = useMemo(() => {
    const seen = new Set<string>();
    return statsClips.flatMap((c) => {
      const m = matchLookup.get(c.matchId);
      if (!m || seen.has(m.id)) return [];
      seen.add(m.id);
      return [m];
    });
  }, [statsClips, matchLookup]);
  const statsCardDisabledReason = filtersActive
    ? "Clear filters to edit the playlist"
    : statsClips.length === 0
      ? "Needs clips from a game with league play-by-play"
      : null;

  /**
   * A new stats card's defaults: from a row, that clip's player and game;
   * otherwise the player with the most clips, in their most-clipped game.
   * One game shows its stat line; several games show the season averages.
   */
  async function defaultStatsCard(anchor?: PlayQueueItem): Promise<StatsCardSpec | null> {
    const anchorOk = anchor && anchor.event.player && statsKindOf(matchLookup.get(anchor.matchId));
    const playing = statsClips.find((c) => c.matchId === activeMatchId && c.event.eventId === activeEventId);
    const personId = anchorOk
      ? String(anchor.event.player!.playerId)
      : pickDefaultPlayer(statsClips.map((c) => c.event), { activePlayerId: playing?.event.player?.playerId != null ? String(playing.event.player.playerId) : null })?.playerId;
    if (!personId) return null;
    const theirs = statsClips.filter((c) => String(c.event.player?.playerId) === personId);
    const counts = new Map<string, number>();
    for (const c of theirs) counts.set(c.matchId, (counts.get(c.matchId) ?? 0) + 1);
    const matchId = anchorOk ? anchor.matchId : [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    const match = matchId ? matchLookup.get(matchId) : undefined;
    if (!match) return null;
    const stats = await loadGameStats(match, leagues);
    const option = stats?.players.find((p) => p.player.id === personId);
    if (!stats || !option) return null;
    const season = seasonOf(match, leagues);
    const severalGames = new Set(statsClips.map((c) => c.matchId)).size > 1;
    if (!anchorOk && severalGames && season) {
      const seasonPlayer = await loadSeasonPlayer(season.competitionId, personId).catch(() => null);
      if (seasonPlayer) return makeSeasonCard(season, option.player, seasonPlayer);
    }
    return makeGameCard(match, stats, option, season?.competitionId ?? null);
  }

  async function handleInsertCard(kind: "text" | "stats", place: CardPlace, entry: "menu" | "row" | "suggestion", anchor?: QueueItem) {
    // Inserting against a filtered (partial) list computes the wrong position.
    if (filtersActive || !selected) return;
    const playlistId = selected.id;
    const targetKey = cardInsertKey(mapDisplayToItems(sortedEvents), place, focusKey ?? activeKey);

    let spec: StatsCardSpec | null = null;
    if (kind === "stats") {
      const reading = toast.loading("Reading the official stats…");
      try {
        spec = await defaultStatsCard(anchor && !isCustomQueue(anchor) ? anchor : undefined);
      } finally {
        toast.dismiss(reading);
      }
      if (!spec) {
        toast.error("No stats for this player in this game");
        return;
      }
    }
    const before = selectedRef.current;
    if (!before || before.id !== playlistId) return;

    const newCard = newTextCard(crypto.randomUUID(), spec);
    const newItems = insertBefore(before.items, newCard, targetKey);
    setNewlyInsertedCardId(newCard.id);
    setFocusKey(`text:${newCard.id}`);
    setPendingShowCardId(newCard.id);
    if (!(await commitItemsEdit(before, newItems, spec ? "Add stats card" : "Add text card"))) return;
    if (spec) {
      trackEvent("stats_card_inserted", { entry, scope: spec.scope, source: spec.source, columns: spec.columns.length });
    } else {
      trackEvent("text_card_inserted", { entry });
    }
  }

  // Show a card just added, held on the stage, once the list has it.
  useEffect(() => {
    if (!pendingShowCardId) return;
    const item = queueItems.find((i) => isTextCard(i) && (i as PlaylistTextCard).id === pendingShowCardId);
    if (!item) return;
    setPendingShowCardId(null);
    handleRowClick(item);
  }, [pendingShowCardId, queueItems]); // eslint-disable-line react-hooks/exhaustive-deps

  function handleTextCardTextChange(id: string, text: string) {
    if (!selected) return;
    const newItems = selected.items.map((c) =>
      !isClipItem(c) && (c as PlaylistTextCard).id === id ? { ...c, text } : c
    );
    const updated = { ...selected, items: newItems };
    setSelected(updated);
    setPlaylists((prev) => prev.map((p) => p.id === selected.id ? updated : p));
  }

  function handleTextCardTextSave(id: string, text: string) {
    if (!selected) return;
    updateTextCard(selected.id, id, { text }).catch(() => {});
  }

  function handleTextCardDurationChange(id: string, durationSeconds: number) {
    if (!selected) return;
    const newItems = selected.items.map((c) =>
      !isClipItem(c) && (c as PlaylistTextCard).id === id ? { ...c, durationSeconds } : c
    );
    const updated = { ...selected, items: newItems };
    setSelected(updated);
    setPlaylists((prev) => prev.map((p) => p.id === selected.id ? updated : p));
    updateTextCard(selected.id, id, { durationSeconds }).catch(() => {});
  }

  // Stats card edits show at once and save after a pause in the typing. The note is
  // stored trimmed (its line breaks kept) while the editor keeps what was typed, so a
  // Return at the end opens a line to type on without being stored.
  const statsSaveTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  function handleStatsCardChange(id: string, spec: StatsCardSpec) {
    const pl = selectedRef.current;
    if (!pl) return;
    const text = fallbackText(spec);
    const newItems = pl.items.map((c) =>
      !isClipItem(c) && (c as PlaylistTextCard).id === id ? { ...c, card: spec, text } : c
    );
    const updated = { ...pl, items: newItems };
    selectedRef.current = updated;
    setSelected(updated);
    setPlaylists((prev) => prev.map((p) => p.id === pl.id ? updated : p));
    const timers = statsSaveTimersRef.current;
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      const card: StatsCardSpec = { ...spec, note: spec.note?.trim() || null };
      updateTextCard(pl.id, id, { card, text }).catch(() => toast.error("Couldn't save the stats card. Try again."));
    }, 400));
  }


  // ---------------------------------------------------------------------------
  // The scouting report: its view, the playlist's live report, and what generating does
  // ---------------------------------------------------------------------------

  // What the search offers as opened last (lib/recent-opens.ts): the playlist shown, or its report.
  // Before the effect below, which uses up `pendingReportRef`: a report on its way is noted as the
  // report once it shows, not as its playlist first.
  const recentScope = recentOpensScope(user?.id, activeOrgId);
  useEffect(() => {
    const id = selected?.id;
    if (!id || isUnsavedId(id) || pendingReportRef.current === id) return;
    rememberOpened(recentScope, reportFor === id ? "report" : "playlist", id);
  }, [selected?.id, reportFor, recentScope]);

  // A different playlist: the report view was the last one's (coming back opens the editor),
  // unless the Reports page asked for this playlist's report.
  useEffect(() => {
    const id = selected?.id ?? null;
    if (id && pendingReportRef.current === id) {
      pendingReportRef.current = null;
      setReportFor(id);
    } else {
      setReportFor(null);
      // Nothing selected yet (the page is still loading): a Share again on its way stays.
      if (id) setShareOnOpen(null);
    }
  }, [selected?.id]);
  const clearShareOnOpen = useCallback(() => setShareOnOpen(null), []);

  // Whether the open playlist has a report of its own (a report made on it before reports owned their
  // clips): its Report opens that one. Without one, New report makes a report from a copy of its clips.
  // Unknown (not read yet, or the read failed) opens it as before.
  const [hasReport, setHasReport] = useState<{ id: string; has: boolean } | null>(null);
  useEffect(() => {
    const id = selected?.id;
    if (!id || isUnsavedId(id) || (selected && isReportClips(selected))) return;
    let cancelled = false;
    getReportDraft(id)
      .then((d) => !cancelled && setHasReport({ id, has: !!d }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);
  // What the last read said, for openReport (set at render).
  const hasReportRef = useRef(hasReport);
  hasReportRef.current = hasReport;
  const makingReport = useRef(false);

  /** Opens the playlist's report on its own page; nothing keeps playing behind it, and Back comes back to this playlist. */
  function openReport() {
    const pl = selectedRef.current;
    if (!pl) return;
    handleStop();
    videoRef.current?.pause();
    if (playerFs.active) void playerFs.exit();
    if (makingReport.current) return;
    const known = hasReportRef.current;
    if (known?.id === pl.id && known.has) {
      navigate(reportPath(pl.id));
      return;
    }
    // Not known to have one (or not known yet): asked now, not from what this page read. A report made on
    // this playlist before reports owned their clips opens; without one, a report from a copy of its clips.
    // Never the playlist opened as a report: its first edit would make a report on the coach's playlist.
    makingReport.current = true;
    Promise.all([getReportDraft(pl.id), getMyScoutingReport(pl.id)])
      .then(async ([draft, shared]) => {
        if (draft || shared) {
          setHasReport({ id: pl.id, has: true });
          navigate(reportPath(pl.id));
          return;
        }
        navigate(reportPath(await createReportFromPlaylist(pl, { orgId: pl.orgId ?? activeOrgId ?? null })));
      })
      .catch((e) => {
        console.error("[report] couldn't make the report:", e);
        toast.error("Couldn’t create the report. Check your connection and try again.");
      })
      .finally(() => {
        makingReport.current = false;
      });
  }

  // A playlist, or its report, asked for while this page is already shown (the search, ⌘K, a Getting
  // Started step), or a new playlist (⌘N). The load effect reads `restore` and `createNew` only as the
  // page is built, and a navigation to the page one is on builds nothing, so a later arrival is opened
  // here, the way a click in the list (or New Playlist) opens it.
  async function openAsked(ask: { playlistId: string; report: boolean }) {
    let pl = playlists.find((p) => p.id === ask.playlistId);
    let allFolders = folders;
    if (!pl) {
      // Newer than this page's list (made from a game since it was read): read the list once more, and
      // take in only what this page lacks. Its own copies may hold changes still being written, and a
      // read that fails comes back empty: neither may replace what is listed.
      const [freshFolders, freshPlaylists] = await Promise.all([
        listFolders(activeOrgId ?? undefined, { includeUnscoped: activeOrgIsPersonal }),
        listPlaylists(activeOrgId ?? undefined, { includeUnscoped: activeOrgIsPersonal }),
      ]);
      const found = freshPlaylists.find((p) => p.id === ask.playlistId);
      if (!found) {
        // A read that brought playlists shows it is gone; an empty one may be a read that failed.
        toast.error(freshPlaylists.length > 0 ? "That playlist is no longer in this space" : "Couldn’t open that playlist");
        return;
      }
      pl = found;
      const lacking = (have: PlaylistFolder[]) => freshFolders.filter((f) => !have.some((o) => o.id === f.id));
      allFolders = [...folders, ...lacking(folders)];
      setFolders((prev) => [...prev, ...lacking(prev)]);
      setPlaylists((prev) => (prev.some((p) => p.id === found.id) ? prev : [found, ...prev]));
    }
    // A report's own clips are edited in the report (docs/scouting-reports.md, "The report's clips").
    if (isReportClips(pl)) {
      navigate(reportPath(pl.id));
      return;
    }
    const folderId = pl.folderId;
    if (folderId) setExpandedFolders((prev) => new Set([...prev, folderId, ...ancestorIds(allFolders, folderId)]));
    else setUncategorizedExpanded(true);
    if (selectedRef.current?.id === pl.id) {
      // Already the one open: only the view changes.
      if (ask.report) openReport();
      else setReportFor(null);
      return;
    }
    if (ask.report) pendingReportRef.current = pl.id;
    selectPlaylist(pl);
  }
  type LateAsk = { playlistId: string; report: boolean; highlight?: "add-clips" | "export" | "share" };
  const lateRestoreRef = useRef<LateAsk | null>(null);
  const lateCreateRef = useRef(false);
  const lateKeyRef = useRef(location.key);
  async function openLateAsk({ highlight, ...ask }: LateAsk) {
    await openAsked(ask);
    if (highlight) applyHighlight(highlight);
  }
  useEffect(() => {
    if (location.key === lateKeyRef.current) return;
    lateKeyRef.current = location.key;
    const state = location.state as {
      restore?: { playlistId: string };
      view?: "report" | "clips";
      createNew?: boolean;
      highlight?: "add-clips" | "export" | "share";
      reveal?: string;
    } | null;
    if (!state?.restore && !state?.createNew) return;
    // Read once, like the load effect's flags.
    navigate(location.pathname, { replace: true, state: null });
    // The first load is still on its way: done when it lands, below.
    if (state.createNew) {
      if (loading) lateCreateRef.current = true;
      else handleNewPlaylist();
      return;
    }
    if (!state.restore) return;
    if (state.view === "report") {
      navigate(reportPath(state.restore.playlistId), { replace: true });
      return;
    }
    if (state.reveal) pendingRevealKeyRef.current = state.reveal;
    const ask: LateAsk = { playlistId: state.restore.playlistId, report: false, highlight: state.highlight };
    if (loading) lateRestoreRef.current = ask;
    else void openLateAsk(ask);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
  useEffect(() => {
    if (loading) return;
    if (lateCreateRef.current) {
      lateCreateRef.current = false;
      handleNewPlaylist();
    }
    const ask = lateRestoreRef.current;
    if (!ask) return;
    lateRestoreRef.current = null;
    void openLateAsk(ask);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  /** The coach's labels per clip, by name, for the report. */
  const labelNamesByClip = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const [key, ids] of clipAssignments) {
      const names = labels.filter((l) => ids.has(l.id)).map((l) => l.name);
      if (names.length > 0) out.set(key, names);
    }
    return out;
  }, [clipAssignments, labels]);


  /** Each playlist's report as last read this session: going back to a playlist doesn't read it again (opening the dialog and its changes still do). */
  const reportByPlaylistRef = useRef(new Map<string, MyScoutingReport | null>());
  const refreshMyReport = useCallback((opts?: { cached?: boolean }) => {
    const id = selected?.id;
    if (!id) {
      setMyReport(null);
      return;
    }
    if (opts?.cached && reportByPlaylistRef.current.has(id)) {
      setMyReport(reportByPlaylistRef.current.get(id) ?? null);
      return;
    }
    void getMyScoutingReport(id).then((r) => {
      reportByPlaylistRef.current.set(id, r);
      setMyReport((cur) => (selectedRef.current?.id === id ? r : cur));
    });
  }, [selected?.id]);
  useEffect(() => {
    refreshMyReport({ cached: true });
  }, [refreshMyReport]);
  const liveReport = isLiveReport(myReport) ? myReport : null;
  // New report (from a copy of these clips) only when it is known that this playlist has no report.
  const newReportHere = !!selected && !isReportClips(selected) && !liveReport && hasReport?.id === selected.id && !hasReport.has;

  /** Why the report can't be shared (a demo game), else null. */
  const reportShareDisabledReason = selected ? demoShipBlockReason(selected, matchLookup) : null;

  /** Prepares the clips and previews and publishes the report (lib/scouting-report.ts); the report view's share sheet drives it. */
  async function runReport(draft: ReportDraft, a: ScoutingReportRun, season: ReportSeasonSnapshot | null): Promise<GenerateOutcome> {
    const pl = selectedRef.current;
    if (!pl) throw new Error("No playlist is open");
    return generateScoutingReport({
      playlist: pl,
      draft,
      eventByKey,
      shipSegments: buildShipSegments(pl, matchLookup, eventByKey, customClipById),
      customClips: customClipById,
      gameFor: (matchId) => matchLookup.get(matchId),
      clipSource: (matchId) => {
        const m = matchLookup.get(matchId);
        return m?.videoUrl && m.syncPoint ? { videoPath: m.videoUrl, syncPoint: m.syncPoint } : null;
      },
      matchLabel: (id) => matchLookup.get(id)?.title ?? "",
      labelsByKey: labelNamesByClip,
      preRoll,
      postRoll,
      title: draft.title ?? pl.name,
      opponent: draft.opponent ?? defaultOpponent(draft),
      season,
      allowMissing: a.allowMissing,
      signal: a.signal,
      onProgress: a.onProgress,
      onShipped: (uploaded) => applyR2Urls(uploaded, pl.id),
    });
  }

  // ---------------------------------------------------------------------------

  // Machine-switch detection: matches sync via the DB but video files don't.
  // Probed per loaded match; gates export/share and swaps the silent black
  // player for an explanation + Locate action.
  const [videoStatusByMatch, setVideoStatusByMatch] = useState<Map<string, VideoFileStatus>>(new Map());
  // Re-probe on window focus (throttled): the user may have moved the file
  // back, or a transient probe hiccup recorded a false "missing" — either way
  // the gate self-heals when they return, without an app restart.
  const [probeTick, setProbeTick] = useState(0);
  const lastProbeAtRef = useRef(0);
  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastProbeAtRef.current < 30_000) return;
      setProbeTick((n) => n + 1);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  // Keyed on the PATHS (id:videoUrl), never on the matches array identity: an
  // event merge or a failed refresh re-running the probe against stale paths
  // used to overwrite a fresh relink's optimistic "ok" with "missing", leaving
  // export/share disabled while playback (which reads paths live) kept
  // working. Paths unchanged ⇒ no re-probe; `matches` in the closure is
  // captured on the same render the signature changed, so it's never staler
  // than the signature.
  const videoPathSignature = useMemo(
    () => clipMatches.map((m) => `${m.id}:${m.videoUrl ?? ""}`).join("\n"),
    [clipMatches],
  );
  useEffect(() => {
    if (clipMatches.length === 0) return;
    let cancelled = false;
    lastProbeAtRef.current = Date.now();
    probeMatches(clipMatches).then((map) => {
      // The same files with the same status keep the previous map, so a re-probe that found nothing new
      // (a window focus) does not hand the Add clips sheet a new one.
      if (!cancelled) {
        setVideoStatusByMatch((prev) =>
          prev.size === map.size && [...map].every(([id, status]) => prev.get(id) === status) ? prev : map,
        );
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- clipMatches is fully represented by videoPathSignature for probing purposes
  }, [videoPathSignature, probeTick]);

  // The scouting report plays a clip from the game's own video while it is
  // there (its file, as the export gate below: not found missing or unreadable,
  // not probed yet counts as here; or a cloud game's copy), else from the
  // clip's uploaded copy (reportGameVideo).
  const reportLocalVideoPath = useCallback(
    (matchId: string) => reportGameVideo(matchLookup.get(matchId)?.videoUrl, videoStatusByMatch.get(matchId)),
    [matchLookup, videoStatusByMatch],
  );

  /** Relink the ACTIVE game's video from the player overlay. */
  async function handleLocateActiveVideo() {
    const mId = activeMatchIdRef.current ?? (selected ? primaryMatchId(selected) : null);
    if (!mId) return;
    const result = await openFileDialog({
      multiple: false,
      filters: [{ name: "Video", extensions: ["mp4", "mov", "avi", "mkv", "webm", "m4v"] }],
    });
    if (typeof result !== "string") return;
    try {
      await updateVideoUrl(mId, result); // dispatches matches-changed → matches reload → re-probe
      // The src-swap effect keys on activeMatchId only — swap directly so the
      // player recovers without a re-navigation.
      setLocalVideoUrl(streamFileSrc(result));
      setVideoStatusByMatch((prev) => new Map(prev).set(mId, "ok"));
      toast.success("Video linked", {
        description: "Check a clip. If a play is at the wrong moment, use Fix sync on it.",
      });
    } catch (e) {
      toast.error("Couldn't save the video link", {
        description: e instanceof Error ? e.message : String(e),
      });
    }
  }

  const hasAnyClips = queueItems.some((i) => !isTextCard(i));
  // Gate on the matches of clips ACTUALLY in the queue (exactly like
  // exportDisabledReason below) — NOT primaryMatchId, which is the
  // playlist's first clip ROW. Unresolvable clips are hidden from the queue
  // (legacy unscoped matches, a failed events fetch), so a playlist that
  // renders empty could still steer primaryMatchId at an invisible match
  // and false-alarm "No sync point" the moment real clips were added.
  const queueClipMatchIds = [
    ...new Set(queueItems.filter((i) => !isTextCard(i)).map((i) => (i as QueueItem).matchId)),
  ];
  // A coach's own clip is in its video's own seconds: only a play's game needs a sync.
  const queuePlayMatchIds = [...new Set(queueItems.filter((i) => !isTextCard(i) && !isCustomQueue(i)).map((i) => (i as QueueItem).matchId))];
  const noSync =
    selected !== null && hasAnyClips && queuePlayMatchIds.some((id) => !matchLookup.get(id)?.syncPoint);
  const noVideo =
    selected !== null && hasAnyClips && queueClipMatchIds.some((id) => !matchLookup.get(id)?.videoUrl);

  // The one-time tip, the first time a playlist holds clips from the coach's
  // own game (not the sample) that can play: that Fix sync exists, and when
  // to reach for it. The no-tip-off notice and the breaks banner come first.
  const showSyncTip =
    !syncTipSeen &&
    selected !== null &&
    !noSync &&
    !syncHint &&
    !statsHint &&
    queueClipMatchIds.some((id) => {
      const m = matches.find((x) => x.id === id);
      // The breaks banner needs the video's length first: don't show, then swap.
      return !!m && !m.isDemo && !!m.videoUrl && !!m.syncPoint && videoDurations[m.videoUrl] !== undefined;
    });
  useEffect(() => {
    if (!showSyncTip || syncTipShownRef.current) return;
    syncTipShownRef.current = true;
    trackEvent("sync_tip_shown");
  }, [showSyncTip]);
  /** "Got it", or opening Fix sync: the tip has done its job. */
  function markSyncTipSeen(how: "got_it" | "fix_sync") {
    if (syncTipSeen) return;
    if (showSyncTip) trackEvent("sync_tip_dismissed", { how });
    setSyncTipSeen(user?.id);
    setSyncTipSeenState(true);
  }

  // Free users must stay able to CLICK export — the click is what opens the
  // UpgradeDialog. Mechanical blockers (demo game, missing video/sync) only
  // disable the button for paid users, who could otherwise actually export.
  const exportLocked = !exportAllowed;

  const exportDisabledReason = (() => {
    if (selected && openPlays === "loading") return "Loading clips…";
    if (selected && openPlays === "failed") return "Clips couldn't be loaded";
    if (!selected || queueItems.length === 0) return filtersActive ? "No clips match the filters" : "Playlist is empty";
    const involvedMatchIds = new Set(
      queueItems.filter((i) => !isTextCard(i)).map((i) => (i as QueueItem).matchId)
    );
    // A coach's own clip is in its video's own seconds: only a play's game needs its tip-off.
    const playMatchIds = new Set(queuePlayMatchIds);
    for (const mId of involvedMatchIds) {
      const m = matchLookup.get(mId);
      if (m?.isDemo)
        return "The sample game can't be exported — import your own game to export";
      if (!m?.videoUrl || (!isLocalPath(m.videoUrl) && !isCloudVideo(m.videoUrl)))
        return "All games need a local video file for export";
      if (videoStatusByMatch.get(mId) === "missing" || videoStatusByMatch.get(mId) === "unreadable")
        return "A game's video file can't be found — open the game to locate it";
      if (!m.syncPoint && playMatchIds.has(mId))
        return "Every game needs its tip-off set to export";
    }
    return null;
  })();

  // ---------------------------------------------------------------------------
  // Native menu: File → Export Playlist… (⌘E). menu-handler.tsx dispatches the
  // event; the item is only enabled while an exportable playlist is open
  // (menu-handler disables it again when this page unmounts).
  // ---------------------------------------------------------------------------

  const menuExportEnabled = !!selected && !exportDisabledReason && !isExporting;
  // ⌘E opens the same format step as the dropdown's "Save to computer…".
  const openExportPickerRef = useRef(openExportPicker);
  openExportPickerRef.current = openExportPicker;
  useEffect(() => {
    invoke("menu_set_enabled", { id: "export-playlist", enabled: menuExportEnabled }).catch(() => {});
    if (!menuExportEnabled) return;
    const handler = () => openExportPickerRef.current("save");
    window.addEventListener("menu-export-playlist", handler);
    return () => window.removeEventListener("menu-export-playlist", handler);
  }, [menuExportEnabled]);

  // ---------------------------------------------------------------------------
  // The playlist's games. The subtitle names them (one game, or "3 games" with a menu of them), and a clip
  // opens in its game at that play: Show in Game in the row's menu, Go → Show Clip in Game (⌘G), as Final
  // Cut's Reveal Source. The game's back button names this playlist and returns here, and the game's Add
  // collects into it (components/game/game-toolbar-parts.tsx, use-collect.ts).
  // ---------------------------------------------------------------------------

  const gamesInPlaylist = useMemo(() => (selected ? playlistGames(selected.items, matchLookup) : []), [selected, matchLookup]);
  const openGame = useCallback(
    (
      matchId: string,
      eventId: number | null,
      via: "subtitle" | "subtitle_menu" | "clip_menu" | "clip_row" | "menu" | "new_clip" | "edit_clip",
      opts: { compose?: boolean; editClipId?: string } = {},
    ) => {
      const pl = selectedRef.current;
      if (!pl || !matchLookup.has(matchId)) return;
      setCollectTarget(matchId, pl.id);
      trackEvent("game_opened_from_playlist", { via, at_play: eventId !== null, games: gamesInPlaylist.length });
      // `clip=1`: the game view opens its clip composer there (docs/custom-clips.md); Save and add puts the clip here.
      // `edit=<id>`: the game view opens that clip of the coach's own in its composer (Edit clip…).
      const params = [eventId !== null ? `play=${eventId}` : null, opts.compose ? "clip=1" : null, opts.editClipId ? `edit=${opts.editClipId}` : null]
        .filter(Boolean)
        .join("&");
      navigate(`/matches/${matchId}${params ? `?${params}` : ""}`, { state: { from: { playlistId: pl.id, title: pl.name } } });
    },
    [matchLookup, navigate, gamesInPlaylist.length],
  );
  // The clip Show Clip in Game is about: the row the keys are on, else the one playing; a text card has no game.
  const clipKeyForGame = focusKey && !focusKey.startsWith("text:") ? focusKey : activeKey && !activeKey.startsWith("text:") ? activeKey : null;
  const clipForGame = useMemo(() => {
    if (!clipKeyForGame) return null;
    const ref = parseClipKey(clipKeyForGame);
    if (!ref || !matchLookup.has(ref.matchId)) return null;
    // A coach's own clip opens its game at the play it follows.
    if (ref.kind === "custom") return { matchId: ref.matchId, eventId: customClipById.get(ref.clipId)?.anchorEventId ?? null };
    return { matchId: ref.matchId, eventId: ref.eventId };
  }, [clipKeyForGame, matchLookup, customClipById]);
  /**
   * "New clip from game…": the game view at the clip the keys are on (else the playlist's first game with its video),
   * its clip composer open there and this playlist its target, so Save and add puts the new clip here.
   */
  const newClipTarget = useMemo(() => {
    if (clipForGame && matchLookup.get(clipForGame.matchId)?.videoUrl) return clipForGame;
    const first = selected?.items.find((i) => isVideoItem(i) && !!matchLookup.get(i.matchId)?.videoUrl);
    return first && isVideoItem(first) ? { matchId: first.matchId, eventId: first.type === "clip" ? first.eventId : null } : null;
  }, [clipForGame, selected, matchLookup]);
  const newClipFromGame = () => {
    if (newClipTarget) openGame(newClipTarget.matchId, newClipTarget.eventId, "new_clip", { compose: true });
  };

  useEffect(() => {
    setShowClipInGameEnabled(!!selected && !reportView && clipForGame !== null);
    if (!selected || reportView || !clipForGame) return;
    const handler = () => openGame(clipForGame.matchId, clipForGame.eventId, "menu");
    window.addEventListener("menu-show-clip-in-game", handler);
    return () => window.removeEventListener("menu-show-clip-in-game", handler);
  }, [selected, reportView, clipForGame, openGame]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (!profileLoading && !canAccess) return null;

  // Theater and split layouts render the SAME player and clip-list stacks —
  // they were duplicated verbatim before; only the ResizablePanel wrappers
  // and padding differ per layout. Edit these once for both.
  // The card on the stage as the playlist holds it now, so edits show at once.
  const stageCard = activeTextCard
    ? (selected?.items.find((i): i is PlaylistTextCard => i.type === 'text' && i.id === activeTextCard.id) ?? activeTextCard)
    : null;

  // A card (text or stats) is on the stage, not footage: the video's errors are about a clip, not about it.
  const cardOnStage = !!stageCard;

  // The active game's file not looked for yet (a playlist opened as the page loads, before the probe
  // above answers): no controls until it is known to be there, as when it is opened from the list later.
  const activeMatchUrl = activeMatchId ? matchLookup.get(activeMatchId)?.videoUrl : undefined;
  const activeFileUnprobed =
    !cardOnStage && !!activeMatchUrl && isLocalPath(activeMatchUrl) && !videoStatusByMatch.has(activeMatchId!);
  // A warning about the video sits in the player's column, under the video (or its placeholder), as the game
  // view's does: what is wrong and one way to fix it.
  const syncWarning = syncHint ? (
    <Callout
      tone="warning"
      action={
        <span className="flex shrink-0 items-center gap-1">
          {syncHint.firstClip ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                openSyncFix(syncHint.firstClip!, "banner", {
                  scope: "quarter",
                  reason: "The video looks cut between quarters.",
                })
              }
            >
              Fix sync…
            </Button>
          ) : (
            <Button size="xs" variant="outline" onClick={() => navigate(`/matches/${syncHint.matchId}`, { state: { openQuarters: true } })}>
              Set quarters…
            </Button>
          )}
          <Button size="icon-xs" variant="ghost" aria-label="Dismiss" title="Dismiss" onClick={() => dismissSyncHint(syncHint.matchId, syncHint.reason)}>
            <X />
          </Button>
        </span>
      }
    >
      {/* The game is named as a link to it (docs/navigation.md). */}
      {syncHint.pastEnd > 0 ? (
        <>
          {syncHint.pastEnd} {syncHint.pastEnd === 1 ? "clip" : "clips"} from{" "}
          <GameLink gameId={syncHint.matchId} title={syncHint.title}>
            {syncHint.title}
          </GameLink>{" "}
          {syncHint.pastEnd === 1 ? "starts" : "start"} after the video ends, probably because it skips the breaks between quarters.{" "}
          {syncHint.firstClip ? "Fix the sync" : "Set the quarters"} to line them up.
        </>
      ) : (
        <>
          The plays of{" "}
          <GameLink gameId={syncHint.matchId} title={syncHint.title}>
            {syncHint.title}
          </GameLink>{" "}
          run past the end of its video, probably because it skips the breaks between quarters.{" "}
          {syncHint.firstClip ? "Fix the sync" : "Set the quarters"} to line them up.
        </>
      )}
    </Callout>
  ) : null;
  const playerStack = localVideoUrl || stageCard ? (
      <div className={playerFs.active ? "fixed inset-0 z-50 flex flex-col bg-black" : "contents"}>
        {/* Stage: in fullscreen it fills the layer; every overlay's coordinate
            system (crop window, keyframes, text cards) is the rendered video
            box in both cases. */}
        <div className={playerFs.active ? "relative min-h-0 flex-1" : "relative"}>
          <PlayerStage
            video={persistentVideo}
            src={localVideoUrl}
            fileMissing={
              !!activeMatchId &&
              videoStatusByMatch.get(activeMatchId) !== undefined &&
              videoStatusByMatch.get(activeMatchId) !== "ok" &&
              !cardOnStage
            }
            onCard={cardOnStage}
            fullscreen={playerFs.active}
            onToggleFullscreen={toggleFullscreen}
            onExitFullscreen={() => void playerFs.exit()}
            title={selected?.name}
            position={listPosition >= 0 ? { index: listPosition, total: playableItems.length } : null}
            clipWindow={
              activeClipKey && activeClipCrop.start !== null && activeClipCrop.end !== null
                ? { start: activeClipCrop.start, end: activeClipCrop.end }
                : null
            }
            drawings={draw.session ? undefined : effectDrawings.map((d) => ({ id: d.id, t: d.at, hold: d.hold }))}
            onDrawingClick={(id) => enterDraw(activeClipCrop.drawings?.find((d) => d.id === id))}
            hold={{ active: !!clipEffects.holding, cancel: clipEffects.cancel }}
            slows={draw.session ? undefined : activeClipCrop.slowMotion}
            selectedSlowId={slowEdit?.id ?? null}
            onSlowClick={(id) => {
              const s = activeClipCrop.slowMotion?.find((x) => x.id === id);
              if (!s) return;
              finishDraw();
              const video = videoRef.current;
              if (video) {
                clipEffects.cancel();
                video.currentTime = s.t;
              }
              selectSlow(s);
            }}
            onSeek={handleCropSeek}
            transport={{
              canPrev,
              canNext,
              isQueueActive,
              onPrev: handlePrev,
              onNext: handleNext,
              onReplay: handleReplay,
              onStop: handleStop,
              onPlayAll: () => startQueue(queueItems),
            }}
            speed={playbackSpeed}
            onSpeedChange={setPlaybackSpeed}
            interactive={!cropMode && !draw.session}
            hideChrome={(!playerFs.active && !!stageCard) || !!draw.session || activeFileUnprobed}
            playback={stageCard ? { paused: cardPaused, toggle: toggleCard } : undefined}
            trimBar={
              trim ? (
                <ClipTrimmer
                  key={trim.key}
                  video={persistentVideo}
                  eventTime={trim.eventTime}
                  initial={{ start: trim.start, end: trim.end }}
                  wholePossession={trim.possession}
                  onCancel={() => endTrim(null)}
                  onDone={(w) => endTrim(w)}
                />
              ) : undefined
            }
          >
            {framingOpen && <FramingOverlay editor={framing} dimmed={cropDimmed} />}
            {activeMatchId &&
              videoStatusByMatch.get(activeMatchId) !== undefined &&
              videoStatusByMatch.get(activeMatchId) !== "ok" &&
              !cardOnStage && (
              <div
                className="absolute inset-0 z-[12] flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center"
                onClick={(e) => e.stopPropagation()}
              >
                <VideoOff className="size-8 text-amber-400" />
                <p className="text-sm font-medium text-white">
                  This game's video file can't be found
                </p>
                <p className="max-w-sm text-xs text-white/70">
                  It may have been moved or renamed, or it's on another computer.
                  Point Scoutable at the file to keep working.
                </p>
                <Button size="sm" onClick={handleLocateActiveVideo}>
                  Locate file…
                </Button>
              </div>
            )}
            {draw.session && (
              <DrawOverlay
                session={draw.session}
                match={activeClipKey ? matchLookup.get(activeClipKey.matchId) : undefined}
                eventId={drawEventId}
                leagues={leagues}
                onAdd={draw.addShape}
                onUpdate={draw.updateShape}
                onRecord={draw.pushHistory}
                onRemove={draw.removeShape}
                onSelect={draw.select}
                onUndo={draw.undo}
                onRedo={draw.redo}
                onTool={draw.setTool}
                onArrowKind={draw.setArrowKind}
                onDone={() => finishDraw()}
              />
            )}
            {/* A drawing while its frame is held (or the playhead stands on it). */}
            {!draw.session && clipEffects.shown && !cardOnStage && (
              <DrawingLayer key={clipEffects.shown.id} shapes={clipEffects.shown.shapes} step={drawingStep(clipEffects.shown)} />
            )}
            {/* The note as the players and the export see it, following every keystroke. */}
            {activeRef !== null && !cardOnStage && !draw.session && clipNote.trim() && (
              <ClipCaption key={activeKey ?? "note"} text={clipNote} preview />
            )}
            {stageCard && (
              <div className="absolute inset-0 z-10 bg-black">
                <CardImage source={stageCard} aspect="16:9" className="size-full" />
              </div>
            )}
          </PlayerStage>
        </div>
        {!playerFs.active && (
          <div className="flex flex-col gap-2">
            {syncWarning}
            {stageCard?.card && (
              <StatsCardInspector
                cardId={stageCard.id}
                spec={stageCard.card}
                durationSeconds={stageCard.durationSeconds}
                games={statsGames}
                leagues={leagues}
                onChange={(spec) => handleStatsCardChange(stageCard.id, spec)}
                onDurationChange={(n) => handleTextCardDurationChange(stageCard.id, n)}
                onHold={pauseCard}
              />
            )}
            {draw.session && (
              <DrawBar
                session={draw.session}
                match={activeClipKey ? matchLookup.get(activeClipKey.matchId) : undefined}
                eventId={drawEventId}
                leagues={leagues}
                canUndo={draw.canUndo}
                canRedo={draw.canRedo}
                onTool={draw.setTool}
                onLook={draw.setLook}
                onName={draw.setName}
                onArrowKind={draw.setArrowKind}
                onVisionSpread={draw.setVisionSpread}
                onColor={draw.setColor}
                onHold={draw.setHold}
                onStepped={draw.setStepped}
                onUndo={draw.undo}
                onRedo={draw.redo}
                onRemove={() => finishDraw({ remove: true })}
                onDone={() => finishDraw()}
              />
            )}
            {activeClipKey && !draw.session && !framingOpen && (
              <div className="flex items-center px-1">
                <VerticalCropButton active={cropMode} onToggle={() => setCropMode((v) => !v)} />
              </div>
            )}
            {framingOpen && (
              <FramingBar
                editor={framing}
                preview={{ on: cropDimmed, toggle: () => setCropDimmed((v) => !v) }}
                onDone={() => setCropMode(false)}
              />
            )}
            {slowSection && !draw.session && activeClipCrop.start !== null && (
              <SlowBar
                section={slowSection}
                clipStart={activeClipCrop.start}
                maxLength={Math.min(SLOW_MAX_LENGTH, slowRoom(slowSection).max - slowSection.t)}
                onRate={(rate: SlowRate) => updateSlow(slowSection.id, { rate })}
                onLength={(n) =>
                  updateSlow(slowSection.id, {
                    length: clampSlowLength(activeClipCrop.slowMotion ?? [], slowSection, n, activeClipCrop.start ?? 0, activeClipCrop.end ?? Infinity),
                  })
                }
                onStartHere={() => {
                  const video = videoRef.current;
                  if (!video) return;
                  const moved = slowStartingAt(activeClipCrop.slowMotion ?? [], slowSection, video.currentTime, activeClipCrop.start ?? 0, activeClipCrop.end ?? Infinity);
                  updateSlow(slowSection.id, { t: moved.t, length: moved.length });
                }}
                onRemove={() => {
                  setActiveClipSlowMotion((activeClipCrop.slowMotion ?? []).filter((s) => s.id !== slowSection.id));
                  closeSlow();
                }}
                onDone={closeSlow}
              />
            )}
            {activeRef !== null && !draw.session && !slowSection && (() => {
              return (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1">
                  <span className="text-callout text-muted-foreground">This clip</span>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="xs" disabled={!!trim || !!activeTextCard} onClick={() => enterDraw()}>
                        <PenLine />
                        Draw
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent className="flex items-center gap-1.5">
                      Draw on this frame
                      <Kbd>D</Kbd>
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="xs" disabled={!!trim || !!activeTextCard} onClick={openSlowMotion}>
                        <Snail />
                        Slow motion
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Play from here at half or quarter speed</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={!!trim || cropMode || !!activeTextCard}
                        onClick={startTrim}
                      >
                        <Scissors />
                        {activeRef?.kind === "custom" ? "Trim here…" : "Trim…"}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent className="flex items-center gap-1.5">
                      {activeRef?.kind === "custom" ? "In this playlist only: the clip itself stays as it is" : "Drag the clip's start and end on the player"}
                      <Kbd>T</Kbd>
                    </TooltipContent>
                  </Tooltip>
                  {/* A coach's own clip is changed in its game, and changes everywhere it is used (Trim is this row's). */}
                  {activeRef?.kind === "custom" && matchLookup.get(activeRef.matchId)?.videoUrl && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="xs"
                          disabled={!!trim || cropMode}
                          onClick={() =>
                            openGame(activeRef.matchId, customClipById.get(activeRef.clipId)?.anchorEventId ?? null, "edit_clip", { editClipId: activeRef.clipId })
                          }
                        >
                          <Pencil />
                          Edit clip…
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Change the clip in its game: everywhere it is used</TooltipContent>
                    </Tooltip>
                  )}
                  {/* A coach's own clip follows the play it was made around: there is no sync of its own to fix. */}
                  {activeRef?.kind === "play" && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={!!trim || cropMode || !!activeTextCard}
                        onClick={() => {
                          const item = queueRef.current[queueIdxRef.current];
                          if (item && !isTextCard(item)) openSyncFix(item as QueueItem, "this_clip");
                        }}
                      >
                        Fix sync…
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Play at the wrong moment? Move this clip, or every clip of the game</TooltipContent>
                  </Tooltip>
                  )}
                  {(activeClipOffsets.pre !== 0 || activeClipOffsets.post !== 0) && !trim && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => adjustActiveClip(-activeClipOffsets.pre, -activeClipOffsets.post)}
                        >
                          Reset trim
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {activeRef?.kind === "custom"
                          ? "Back to the clip as it was saved"
                          : `Back to the playlist's clip length (${preRoll} s before, ${postRoll} s after). Also undoes a Fix sync made for this clip alone.`}
                      </TooltipContent>
                    </Tooltip>
                  )}
                </div>
              );
            })()}
            {activeClipKey && activeOrgId && !draw.session && (() => {
              const key = refKey(activeClipKey);
              const assignedIds = clipAssignments.get(key) ?? new Set<string>();
              const assigned = labels.filter((l) => assignedIds.has(l.id));
              return (
                <div className="flex flex-wrap items-center gap-1.5 px-1">
                  <LabelPickerPopover
                    trigger={
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs text-muted-foreground ring-1 ring-separator transition-[background-color,color,transform] duration-100 hover:bg-fill-1 hover:text-primary active:scale-95"
                        title="Labels"
                      >
                        <Tag className="size-3" />
                        {assigned.length === 0 ? "Add labels" : "Edit"}
                      </button>
                    }
                    labels={labels}
                    assignedAllIds={assignedIds}
                    onToggle={(labelId, state) =>
                      activeClipKey.kind === "custom"
                        ? handleToggleCustomLabel(activeClipKey.matchId, activeClipKey.clipId, labelId, state)
                        : handleToggleClipLabel(activeClipKey.matchId, activeClipKey.eventId, labelId, state)
                    }
                    onCreate={handleCreateLabel}
                    onRename={handleRenameLabel}
                    onRecolor={handleRecolorLabel}
                    onDelete={handleDeleteLabel}
                    onSetKey={handleSetLabelKey}
                    onSeedDefaults={handleSeedDefaultLabels}
                    align="start"
                  />
                  {assigned.map((l) => <LabelChip key={l.id} label={l} />)}
                </div>
              );
            })()}
            {activeRef !== null && !draw.session && (
              <ClipNoteField
                fieldRef={noteFieldRef}
                value={clipNote}
                onChange={handleNoteChange}
                onFocus={handleNoteFocus}
                onBlur={handleNoteBlur}
              />
            )}
          </div>
        )}
      </div>
    ) : (
      <div className="space-y-2">
        <VideoPlaceholder />
        {syncWarning}
        {noVideo && selected.items.filter(isClipItem).length > 0 && (
          <p className="text-center text-xs text-muted-foreground">
            No video linked. Add one in the game.
          </p>
        )}
      </div>
    );

  // The open playlist's list (and its report) while its games' plays aren't
  // all in memory: loading rows, or that they couldn't be read and a Try
  // again. Never "No clips yet" for a playlist that has clips.
  const playsPendingView =
    openPlays === "loading" ? (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading clips"
        className="overflow-hidden rounded-window bg-card ring-1 ring-separator [&>*:not(:first-child)]:shadow-[inset_0_1px_0_var(--separator)]"
      >
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex min-h-11 items-center px-3">
            <div className="h-3 animate-pulse rounded bg-fill-2" style={{ width: `${45 + ((i * 37) % 35)}%` }} />
          </div>
        ))}
      </div>
    ) : openPlays === "failed" ? (
      <div className="flex min-h-full flex-col items-center justify-center gap-3 py-16 text-center">
        <p className="text-callout text-muted-foreground">Couldn&apos;t load this playlist&apos;s clips.</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (selected) void ensureEventsFor(collectClipMatchIds([selected]));
          }}
        >
          Try again
        </Button>
      </div>
    ) : null;

  const shownClipCount = queueItems.filter((i) => !isTextCard(i)).length;
  const totalClipCount = sortedEvents.filter((i) => !isTextCard(i)).length;
  const clipListStack = (
    <div className="@container relative flex min-h-0 flex-1 flex-col">
      {statsHint && (
        <Callout className="mb-3 shrink-0" icon={<BarChart3 />}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="min-w-0 flex-1">
              {statsHint.severalGames ? "Show your season averages in the video" : "Show your stats in the video"}
            </span>
            <span className="flex shrink-0 gap-1.5">
              <Button size="xs" variant="ghost" onClick={dismissStatsHint}>
                Not now
              </Button>
              <Button size="xs" variant="outline" onClick={() => void handleInsertCard("stats", { at: "start" }, "suggestion")}>
                Add stats card
              </Button>
            </span>
          </div>
        </Callout>
      )}
      {noSync && selected.items.filter(isClipItem).length > 0 && (
        <Callout tone="warning" className="mb-3 shrink-0">
          No tip-off set. Set it in the game to play these clips.
        </Callout>
      )}
      {showSyncTip && (
        <Callout
          icon={<Info />}
          className="mb-3 shrink-0"
          action={
            <Button size="xs" variant="outline" onClick={() => markSyncTipSeen("got_it")}>
              Got it
            </Button>
          }
        >
          <p className="font-medium">Play a clip to check the timing</p>
          <p className="text-muted-foreground">
            If a play is at the wrong moment, use Fix sync in the This clip bar or the clip's menu to move it.
          </p>
        </Callout>
      )}

      {/* Filters sit above the scroller, so they stay put while the list
          moves. Opening, closing and the collapsed strip spring the height
          and cross-fade (a fade only under reduced motion). */}
      <AutoHeight className="shrink-0">
        <AnimatePresence mode="popLayout" initial={false}>
          {filtersActive ? (
            // Only while something is on: what is on, as tokens (each opens its page of the toolbar's Filter menu),
            // and the count with Clear filters, as every list of plays has.
            <motion.div key="filtered" variants={revealVariants} initial="hidden" animate="visible" exit="exit" className="flex flex-col gap-1.5 pb-1">
              {queueFilterUi.tokens}
              <PlaysCountLine
                count={shownClipCount}
                total={totalClipCount}
                noun={["clip", "clips"]}
                filtered
                onClear={() => setQueueFilters({ ...EMPTY_QUEUE_FILTERS })}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </AutoHeight>

      <div
        ref={playlistScrollRef}
        // A pixel of room above the list: the group's ring is drawn outside it, and the scroller would cut its top edge.
        className={cn("min-h-0 flex-1 overflow-y-auto pt-px", selectedClipIds.size > 0 && "pb-16")}
        // A click on the list's empty space lets go of the selection, as in Finder.
        onClick={(e) => {
          if (e.target === e.currentTarget && !e.metaKey && !e.shiftKey && selectedClipIds.size > 0) setSelectedClipIds(new Set());
        }}
      >
      {playsPendingView ?? (queueItems.length === 0 ? (
        <div
          className={cn(
            "flex min-h-full flex-col items-center justify-center rounded-window ring-2 ring-inset transition-[box-shadow,background-color] duration-150",
            clipDropGap === 0 ? "bg-primary/5 ring-selection" : "ring-transparent",
          )}
        >
          <EmptyState
            icon={<ListVideo />}
            title="No clips yet"
            body="Add plays from your games, or drag clips in from another playlist."
            action={
              <Button
                size="sm"
                className={cn(hl("add-clips"))}
                onClick={() => { setOnboardingHighlight(null); setShowClipBrowser(true); }}
              >
                <Plus />
                Add clips
              </Button>
            }
          />
        </div>
      ) : (
        <div
          ref={gridRef}
          role="grid"
          aria-label="Clips"
          aria-multiselectable="true"
          aria-activedescendant={focusKey !== null ? rowDomId(focusKey) : undefined}
          tabIndex={0}
          onFocus={(e) => {
            // Tabbing in shows where the keys will act.
            if (e.target !== e.currentTarget || lastInputRef.current !== "keyboard") return;
            setKeyboardNav(true);
            if (focusKey === null) setFocusKey(activeKey ?? visibleKeys[0] ?? null);
          }}
          className="overflow-hidden rounded-window bg-card ring-1 ring-separator outline-none [&>[role=row]:not(:first-child)]:shadow-[inset_0_1px_0_var(--separator)]"
        >
          {queueItems.map((item, index) => {
            const key = itemKey(item);
            const drag = { rowKey: key, onPointerDown: (e: React.PointerEvent) => listDrag.onRowPointerDown(e, key) };
            const focused = keyboardNav && focusKey === key;
            // One of several selected rows: its own actions act on the whole selection.
            const inSelection = selectedClipIds.size > 1 && selectedClipIds.has(key);
            if (isTextCard(item)) {
              const card = item as PlaylistTextCard;
              return (
                <TextCardRow
                  key={key}
                  domId={rowDomId(key)}
                  card={card}
                  index={index}
                  isActive={key === activeKey}
                  focused={focused}
                  isSelected={selectedClipIds.has(key)}
                  anySelected={selectedClipIds.size > 0}
                  onSelect={(e) => handleRowCheckbox(key, e)}
                  drag={drag}
                  onClick={(e) => handleRowPress(card, e)}
                  onTextChange={handleTextCardTextChange}
                  onTextSave={handleTextCardTextSave}
                  onDurationChange={handleTextCardDurationChange}
                  onRemove={inSelection ? handleRemoveSelected : () => handleRemoveSingleTextCard(card)}
                  removeCount={inSelection ? selectedClipIds.size : 1}
                  onInsertTextCardAbove={filtersActive ? undefined : () => void handleInsertCard("text", { at: "above", index }, "row")}
                  onInsertStatsCardAbove={statsCardDisabledReason ? undefined : () => void handleInsertCard("stats", { at: "above", index }, "row")}
                  autoFocusText={card.id === newlyInsertedCardId && !card.card}
                  groupPos={!filtersActive ? groupRuns.get(key)?.pos : undefined}
                  groupSize={groupRuns.get(key)?.size}
                  onUngroup={!filtersActive && groupRuns.get(key) ? () => handleUngroup(groupRuns.get(key)!.groupId) : undefined}
                />
              );
            }
            const queueItem = item as QueueItem;
            if (isCustomQueue(queueItem)) {
              const row = selected ? findItem(selected.items, refOfQueue(queueItem)) : undefined;
              const own = row?.type === "custom" ? row : queueItem.custom;
              return (
                <ClipRow
                  key={key}
                  domId={rowDomId(key)}
                  index={index}
                  ownClip={ownClipWords(queueItem)}
                  isActive={key === activeKey}
                  focused={focused}
                  isMultiMatch={isMultiMatch}
                  matchTitle={matchLookup.get(queueItem.matchId)?.title}
                  preOffset={own.preRollOffset ?? 0}
                  postOffset={own.postRollOffset ?? 0}
                  note={own.note}
                  isSelected={selectedClipIds.has(key)}
                  anySelected={selectedClipIds.size > 0}
                  onSelect={(e) => handleRowCheckbox(key, e)}
                  drag={drag}
                  onClick={(e) => handleRowPress(queueItem, e)}
                  onInsertTextCardAbove={filtersActive ? undefined : () => void handleInsertCard("text", { at: "above", index }, "row")}
                  onTrim={!matchLookup.get(queueItem.matchId)?.videoUrl ? undefined : () => trimRow(queueItem)}
                  onShowInGame={matchLookup.has(queueItem.matchId) ? () => openGame(queueItem.matchId, queueItem.clip.anchorEventId, "clip_menu") : undefined}
                  onRemove={inSelection ? handleRemoveSelected : () => handleRemoveSingleClip(own)}
                  removeCount={inSelection ? selectedClipIds.size : 1}
                  labelControls={activeOrgId && queueItem.clip.userId === user?.id ? {
                    labels,
                    assignedIds: clipAssignments.get(key) ?? new Set<string>(),
                    onToggle: (labelId, state) => handleToggleCustomLabel(queueItem.matchId, queueItem.clip.id, labelId, state),
                    onCreate: handleCreateLabel,
                    onRename: handleRenameLabel,
                    onRecolor: handleRecolorLabel,
                    onDelete: handleDeleteLabel,
                    onSetKey: handleSetLabelKey,
                    onSeedDefaults: handleSeedDefaultLabels,
                  } : undefined}
                  groupPos={!filtersActive ? groupRuns.get(key)?.pos : undefined}
                  groupSize={groupRuns.get(key)?.size}
                  onUngroup={!filtersActive && groupRuns.get(key) ? () => handleUngroup(groupRuns.get(key)!.groupId) : undefined}
                  canGroupSelection={!filtersActive && selectedClipIds.size >= 2}
                  selectionCount={selectedClipIds.size}
                  onGroupSelected={handleGroupSelected}
                />
              );
            }
            const clip = clipByKey.get(key);
            return (
              <ClipRow
                key={key}
                domId={rowDomId(key)}
                index={index}
                event={queueItem.event}
                isActive={key === activeKey}
                focused={focused}
                isMultiMatch={isMultiMatch}
                matchTitle={matchLookup.get(queueItem.matchId)?.title}
                preOffset={clip?.preRollOffset ?? 0}
                postOffset={clip?.postRollOffset ?? 0}
                note={clip?.note}
                isSelected={selectedClipIds.has(key)}
                anySelected={selectedClipIds.size > 0}
                onSelect={(e) => handleRowCheckbox(key, e)}
                drag={drag}
                onClick={(e) => handleRowPress(queueItem, e)}
                onInsertTextCardAbove={filtersActive ? undefined : () => void handleInsertCard("text", { at: "above", index }, "row")}
                onInsertStatsCardAbove={
                  statsCardDisabledReason || !statsKindOf(matchLookup.get(queueItem.matchId)) || !queueItem.event.player
                    ? undefined
                    : () => void handleInsertCard("stats", { at: "above", index }, "row", queueItem)
                }
                onTrim={noSync ? undefined : () => trimRow(queueItem)}
                onFixSync={
                  noSync || !matchLookup.get(queueItem.matchId)?.videoUrl ? undefined : () => openSyncFix(queueItem, "clip_menu")
                }
                onShowInGame={
                  matchLookup.has(queueItem.matchId) ? () => openGame(queueItem.matchId, queueItem.event.eventId, "clip_menu") : undefined
                }
                // No gameLink: the game's name in a row is plain text, a link there was clicked by mistake too
                // often (Leonard, 2026-11-29). Show in game (the row's menu, ⌘G) opens it.
                onRemove={inSelection ? handleRemoveSelected : () => { if (clip) handleRemoveSingleClip(clip); }}
                removeCount={inSelection ? selectedClipIds.size : 1}
                labelControls={activeOrgId ? {
                  labels,
                  assignedIds: clipAssignments.get(key) ?? new Set<string>(),
                  onToggle: (labelId, state) => handleToggleClipLabel(queueItem.matchId, queueItem.event.eventId, labelId, state),
                  selection: inSelection && selectedClipKeyPairs.length > 1
                    ? { count: selectedClipKeyPairs.length, allIds: bulkAssignedAll, someIds: bulkAssignedSome, onToggle: handleBulkToggleLabel }
                    : undefined,
                  onCreate: handleCreateLabel,
                  onRename: handleRenameLabel,
                  onRecolor: handleRecolorLabel,
                  onDelete: handleDeleteLabel,
                  onSetKey: handleSetLabelKey,
                  onSeedDefaults: handleSeedDefaultLabels,
                } : undefined}
                groupPos={!filtersActive ? groupRuns.get(key)?.pos : undefined}
                groupSize={groupRuns.get(key)?.size}
                onUngroup={!filtersActive && groupRuns.get(key) ? () => handleUngroup(groupRuns.get(key)!.groupId) : undefined}
                canGroupSelection={!filtersActive && selectedClipIds.size >= 2}
                selectionCount={selectedClipIds.size}
                onGroupSelected={handleGroupSelected}
              />
            );
          })}
        </div>
      ))}
      </div>

      <SelectionBar
        count={selectedClipIds.size}
        onRemove={handleRemoveSelected}
        onClear={() => setSelectedClipIds(new Set())}
        group={(() => {
          const keys = [...selectedClipIds];
          const gid = itemGroupIds.get(keys[0] ?? "");
          const groupTotal = gid ? [...itemGroupIds.values()].filter((g) => g === gid).length : 0;
          const isExactlyOneGroup = !!gid
            && keys.every((k) => itemGroupIds.get(k) === gid)
            && keys.length === groupTotal;
          if (isExactlyOneGroup) {
            return { kind: "ungroup" as const, disabled: filtersActive, onClick: () => void handleUngroup(gid!) };
          }
          if (keys.length >= 2) {
            return {
              kind: "group" as const,
              disabled: filtersActive,
              reason: filtersActive ? "Clear filters to group" : "Keep these items together when reordering",
              onClick: () => void handleGroupSelected(),
            };
          }
          return null;
        })()}
        labelPicker={selectedClipKeyPairs.length > 0 ? (
          <LabelPickerPopover
            trigger={
              <PillButton title="Labels">
                <Tag />
                <span className={PILL_LABEL}>Label</span>
                <ChevronDown className="size-3 text-muted-foreground" />
              </PillButton>
            }
            labels={labels}
            assignedAllIds={bulkAssignedAll}
            assignedSomeIds={bulkAssignedSome}
            onToggle={handleBulkToggleLabel}
            onCreate={handleCreateLabel}
            onRename={handleRenameLabel}
            onRecolor={handleRecolorLabel}
            onDelete={handleDeleteLabel}
            onSetKey={handleSetLabelKey}
            onSeedDefaults={handleSeedDefaultLabels}
            side="top"
          />
        ) : null}
        addTo={
          <AddToPopover
            playlists={listedPlaylists.filter((p) => !isUnsavedId(p.id))}
            activePlaylistId={selected?.id ?? null}
            onAddToPlaylist={handleAddSelectedToPlaylist}
            onCreatePlaylist={handleCreatePlaylistAndAdd}
            trigger={
              <PillButton title="Add to another playlist">
                <ListPlus />
                <span className={PILL_LABEL}>Add to</span>
                <ChevronDown className="size-3 text-muted-foreground" />
              </PillButton>
            }
          />
        }
      />
    </div>
  );

  // No playlists and no games of the space's own (the sample game doesn't count): the right pane
  // says to import one first, where Home's "Next up" used to.
  const importFirst = !loading && listedPlaylists.length === 0 && !matches.some((m) => !m.isDemo);
  const demoMatchId = matches.find((m) => m.isDemo)?.id ?? null;
  // A club player in their personal space: their coach's shares are in the club's space, one click away.
  const playerClub = activeOrgIsPersonal ? (myOrgs.find((o) => !o.isPersonal && o.role === "player") ?? null) : null;

  return (
    <>
    <Page>
    {selected && !reportView ? (
      <EditorToolbar
        name={selected.name}
        itemCount={selected.items.length}
        games={gamesInPlaylist}
        onOpenGame={(id, via) => openGame(id, null, via)}
        editing={editingPlaylistId === selected.id && editingVia === "header"}
        editValue={editPlaylistName}
        onEditValueChange={setEditPlaylistName}
        onStartRename={() => { setEditingVia("header"); setEditingPlaylistId(selected.id); setEditPlaylistName(selected.name); }}
        onCommitRename={() => handleRenamePlaylist(selected.id)}
        onCancelRename={() => setEditingPlaylistId(null)}
        onDeletePlaylist={() => setDeleteTarget(selected)}
        theaterMode={theaterMode}
        onTheaterModeChange={setTheaterMode}
        isPlaying={isPlaying}
        playDisabled={queueItems.length === 0 || noSync}
        playLabel={filtersActive ? `Play ${queueItems.filter((i) => !isTextCard(i)).length} filtered` : "Play"}
        onPlay={() => startQueue(queueItems)}
        onStop={handleStop}
        onAddClips={() => { setOnboardingHighlight(null); setShowClipBrowser(true); }}
        highlightAddClips={onboardingHighlight === "add-clips"}
        filter={queueFilterUi.button}
        onAddTextCard={() => void handleInsertCard("text", { at: "toolbar" }, "menu")}
        addTextCardDisabledReason={filtersActive ? "Clear filters to edit the playlist" : null}
        onAddStatsCard={() => void handleInsertCard("stats", { at: "toolbar" }, "menu")}
        addStatsCardDisabledReason={statsCardDisabledReason}
        onNewClipFromGame={customClipsEnabled() ? newClipFromGame : undefined}
        newClipDisabledReason={newClipTarget ? null : "Needs a clip from a game with its video"}
        onOpenReport={openReport}
        reportStatus={liveReport ? sharedStatusLabel(liveReport) : null}
        reportLabel={newReportHere ? "New report" : "Report"}
        preRoll={preRoll}
        postRoll={postRoll}
        onPreRollChange={setPreRoll}
        onPostRollChange={setPostRoll}
        clockSort={clockSort}
        clockSortLocked={clockSortLocked}
        onClockSortChange={setClockSort}
        hasItems={queueItems.length > 0}
        onSelectAll={() => setSelectedClipIds(new Set(queueItems.map(itemKey)))}
        exportLocked={exportLocked}
        exportLockedTitle={playerMode ? "Export opens when you buy a game or go Pro" : undefined}
        exportDisabledReason={exportDisabledReason}
        isExporting={isExporting}
        onStopExport={stopExport}
        exportProgress={exportProgress}
        exportLabel={
          selectedClipIds.size > 0
            ? `Export ${selectedClipIds.size} selected`
            : filtersActive
              ? `Export ${queueItems.filter((i) => !isTextCard(i)).length} filtered`
              : "Export"
        }
        highlightExport={onboardingHighlight === "export"}
        onExport={openExportPicker}
        canMakeVideo={HIGHLIGHTS_PAGE}
        onExportMenuOpen={() => setOnboardingHighlight(null)}
        // A report's own clips reach players as the report, never as a playlist (report_not_shareable).
        shareVisible={userTeams.length > 0 && !isReportClips(selected)}
        isShipping={isShipping}
        shipLabel={shipProgress ? `${shipProgress.done} of ${shipProgress.total}` : null}
        isShared={(selected.teamIds?.length ?? 0) > 0 || (selected.userIds?.length ?? 0) > 0}
        sharedLabel={(() => {
          const teamNames = (selected.teamIds ?? []).map((id) => userTeams.find((t) => t.id === id)?.name ?? "Team");
          const userCount = selected.userIds?.length ?? 0;
          const parts: string[] = [];
          if (teamNames.length > 0) parts.push(teamNames.join(", "));
          if (userCount > 0) parts.push(`${userCount} member${userCount !== 1 ? "s" : ""}`);
          return parts.join(" · ");
        })()}
        shareDisabledReason={exportDisabledReason}
        highlightShare={onboardingHighlight === "share"}
        onShare={() => {
          setOnboardingHighlight(null);
          setPendingShareTeamIds(new Set(selected.teamIds ?? []));
          setPendingShareUserIds(new Set(selected.userIds ?? []));
          setShareDialogOpen(true);
        }}
      />
    ) : selected ? (
      // Holds the toolbar's height from the first frame, so nothing below jumps while the report fills it.
      <div ref={setReportToolbarSlot} className="h-[var(--toolbar-height)] shrink-0" />
    ) : (
      <Toolbar
        variant="static"
        title="Playlists"
        actions={
          <Button size="sm" onClick={() => handleNewPlaylist()}>
            <ListPlus />
            New playlist
          </Button>
        }
      />
    )}
    <div className="flex min-h-0 flex-1">
      {/* LEFT — the playlist browser, a source list in its own column */}
      <BrowserColumn
        collapsed={browserCollapsed}
        width={browserWidth}
        onWidthChange={setBrowserWidth}
        onCollapse={() => setBrowserCollapsed(true)}
        onExpand={(w) => {
          setBrowserWidth(w);
          setBrowserCollapsed(false);
        }}
        className="bg-card"
      >
        <div className="flex h-11 shrink-0 items-center gap-1 px-3">
          <SearchField
            className="min-w-0 flex-1"
            placeholder="Search"
            aria-label="Search playlists"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label="New folder" onClick={() => handleNewFolder()}>
                <FolderPlus />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New folder</TooltipContent>
          </Tooltip>
          {/* New playlist beside the list it adds to, there whether or not a playlist is open (the toolbar's
              is the editor's while one is): as Notes keeps its compose button over its list. ⌘N does the same. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="New playlist"
                aria-keyshortcuts={IS_MACOS ? "Meta+N" : "Control+N"}
                disabled={loading}
                onClick={() => handleNewPlaylist()}
              >
                <ListPlus className="text-primary" />
              </Button>
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-1.5">
              New playlist
              <Kbd>{IS_MACOS ? "\u2318N" : "Ctrl N"}</Kbd>
            </TooltipContent>
          </Tooltip>
        </div>

        {playerClub && (
          <p className="shrink-0 px-4 pb-2 text-footnote text-muted-foreground">
            Playlists your coach shares live in the {playerClub.orgName} space.{" "}
            <button
              type="button"
              onClick={() => setActiveOrg(playerClub.orgId)}
              className="rounded-sm font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-selection"
            >
              Open {playerClub.orgName}
            </button>
          </p>
        )}

        <div ref={sidebarScrollRef} className="min-h-0 flex-1 overflow-y-auto pb-2">
        {loading ? (
          <div className="flex flex-col gap-1 px-2 py-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-7 animate-pulse rounded-md bg-fill-1" style={{ width: `${70 + ((i * 37) % 30)}%` }} />
            ))}
          </div>
        ) : listedPlaylists.length === 0 && folders.length === 0 ? (
          <EmptyState
            icon={<ListVideo />}
            title="No playlists yet"
            body="Give one a name and add clips from your games."
            action={
              <Button size="sm" variant="outline" onClick={() => handleNewPlaylist()}>
                New playlist
              </Button>
            }
          />
        ) : search.trim() && filteredPlaylists.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">No matches for &ldquo;{search}&rdquo;</p>
        ) : (
          <div className="py-1">
            {/* Folder tree (roots; renderFolderNode recurses) */}
            {(childFolders.get(null) ?? []).map((folder) => renderFolderNode(folder, 0))}

            {/* Uncategorized: a section only once there are folders to be apart from */}
            {(() => {
              const items = byFolder.get(null) ?? [];
              if (items.length === 0) return null;
              const sectioned = folders.length > 0;
              const isExpanded = !sectioned || search.trim() ? true : uncategorizedExpanded;
              const isDragOver = dragOverFolder === "uncategorized";
              return (
                <div
                  onDragEnter={(e) => {
                    e.preventDefault();
                    setDragOverFolder("uncategorized");
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDragOverFolder("uncategorized");
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOverFolder(null);
                  }}
                  onDrop={(e) => handleDrop(null, e)}
                >
                  {sectioned &&
                    renderSectionHeader({
                      id: "uncategorized",
                      label: "Uncategorized",
                      count: items.length,
                      expanded: isExpanded,
                      dragOver: isDragOver,
                      springLoading: clipExpandFolderId === "uncategorized",
                      onToggle: () => setUncategorizedExpanded((v) => !v),
                    })}
                  {isExpanded && items.map((pl) => renderPlaylistRow(pl, 0))}
                </div>
              );
            })()}

            {/* Shared by me */}
            {(() => {
              const sharedPlaylists = listedPlaylists.filter((p) => (p.teamIds?.length ?? 0) > 0);
              if (sharedPlaylists.length === 0) return null;
              return (
                <div className="mt-1">
                  {renderSectionHeader({
                    id: "shared",
                    label: "Shared by me",
                    count: sharedPlaylists.length,
                    expanded: sharedSectionExpanded,
                    onToggle: () => setSharedSectionExpanded((v) => !v),
                  })}
                  {sharedSectionExpanded &&
                    sharedPlaylists.map((pl) => {
                      const isActive = selected?.id === pl.id;
                      const teamNames = (pl.teamIds ?? [])
                        .map((id) => userTeams.find((t) => t.id === id)?.name)
                        .filter(Boolean)
                        .join(", ");
                      return (
                        <div
                          key={pl.id}
                          data-playlist-id={pl.id}
                          className={cn(
                            "group mx-2 flex min-h-7 cursor-default select-none items-center gap-1.5 rounded-md px-2 py-1 transition-[background-color,box-shadow] duration-100",
                            isActive ? "bg-row-selected text-foreground" : "text-foreground hover:bg-fill-1 active:bg-fill-2",
                            clipDragOverPlaylistId === pl.id && "bg-selection/20 ring-2 ring-inset ring-selection",
                          )}
                          onClick={() => selectPlaylist(pl)}
                        >
                          <Users className="size-4 shrink-0 text-primary" />
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-sm leading-tight">{pl.name}</span>
                            {teamNames && (
                              <span className={cn("truncate text-footnote", "text-muted-foreground")}>
                                {teamNames}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            className={cn(
                              "flex size-5 shrink-0 items-center justify-center rounded-sm opacity-0 outline-none transition-[opacity,background-color] duration-100 group-hover:opacity-100 focus-visible:opacity-100",
                              isActive ? "text-muted-foreground hover:bg-fill-3 hover:text-foreground" : "text-muted-foreground hover:bg-fill-2 hover:text-foreground",
                            )}
                            title="Manage sharing"
                            onClick={(e) => {
                              e.stopPropagation();
                              selectPlaylist(pl);
                              setPendingShareTeamIds(new Set(pl.teamIds ?? []));
                              setShareDialogOpen(true);
                            }}
                          >
                            <Share2 className="size-3.5" />
                          </button>
                        </div>
                      );
                    })}
                </div>
              );
            })()}

            {/* Strip below the sections: right-click to create at root,
                drop to move a folder to root / a playlist to Uncategorized.
                (Folders can also be moved via their right-click "Move to".) */}
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div
                  className="h-12"
                  onDragOver={(e) => {
                    if (
                      !e.dataTransfer.types.includes("text/folder-id") &&
                      !e.dataTransfer.types.includes("text/playlist-id")
                    ) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                  }}
                  onDrop={(e) => handleDrop(null, e)}
                />
              </ContextMenuTrigger>
              <ContextMenuContent onCloseAutoFocus={focusSidebarField}>
                <ContextMenuItem onSelect={() => handleNewPlaylist(null)}>
                  New Playlist
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => handleNewFolder()}>
                  New Folder
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          </div>
        )}
        </div>

      </BrowserColumn>

      {/* RIGHT — the editor */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {selected === null && importFirst ? (
          <div className="flex flex-1 items-center justify-center p-12">
            <EmptyState
              icon={<Film />}
              title="Import your first game"
              body="Every clip is generated automatically from the play-by-play."
              action={
                <div className="flex items-center justify-center gap-2">
                  {demoMatchId && (
                    <Button size="sm" variant="ghost" asChild>
                      <Link to={`/matches/${demoMatchId}`}>Browse the sample game</Link>
                    </Button>
                  )}
                  <Button size="sm" asChild>
                    <Link to="/upload">
                      <Plus />
                      Import game
                    </Link>
                  </Button>
                </div>
              }
            />
          </div>
        ) : selected === null ? (
          <div className="flex flex-1 items-center justify-center p-12">
            <EmptyState
              icon={<ListVideo />}
              title="Select a playlist"
              body="Choose one from the list, or start a new playlist and add clips to it."
              action={
                <Button size="sm" variant="outline" onClick={() => handleNewPlaylist()}>
                  New playlist
                </Button>
              }
            />
          </div>
        ) : (
          <>
          {reportView && playsPendingView ? (
            <div className="flex h-full flex-col p-4">{playsPendingView}</div>
          ) : reportView ? (
            <ReportView
              key={selected.id}
              toolbarSlot={reportToolbarSlot}
              playlist={selected}
              eventByKey={eventByKey}
              customClips={customClipById}
              matchLookup={matchLookup}
              leagues={leagues}
              isMultiMatch={isMultiMatch}
              labels={labels}
              clipAssignments={clipAssignments}
              labelNamesByClip={labelNamesByClip}
              myReport={myReport}
              onRefreshReport={() => refreshMyReport()}
              onOtherReportStopped={(playlistId) => reportByPlaylistRef.current.delete(playlistId)}
              plan={activeOrgPlan}
              onUpgrade={() => void goProForReports()}
              shareDisabledReason={reportShareDisabledReason}
              runReport={runReport}
              onBack={() => setReportFor(null)}
              onOpenClip={(key) => { pendingRevealKeyRef.current = key; setReportFor(null); }}
              preRoll={preRoll}
              postRoll={postRoll}
              localVideoPath={reportLocalVideoPath}
              autoOpenShare={shareOnOpen === selected.id}
              onAutoShared={clearShareOnOpen}
            />
          ) : (
          <div className="flex h-full flex-col gap-3 p-4">

            {/* Layout: horizontal split (default) or vertical theater mode */}
            {theaterMode ? (
              <ResizablePanelGroup key="theater" direction="vertical" autoSaveId="playlists-theater" className="min-h-0 flex-1">
                <ResizablePanel id="player" defaultSize="70" minSize="25">
                <div className="flex h-full flex-col gap-2 pb-3 min-w-0">
                {playerStack}
                </div>
                </ResizablePanel>

                <ResizableHandle />

                <ResizablePanel id="clips" defaultSize="30" minSize="20">
                <div className="flex h-full flex-col gap-3 overflow-hidden pt-3">
                {clipListStack}
                </div>
                </ResizablePanel>
              </ResizablePanelGroup>
            ) : (
              <ResizablePanelGroup key="split" direction="horizontal" autoSaveId="playlists-split" className="min-h-0 flex-1">
                <ResizablePanel id="clips" defaultSize="45" minSize="20">
                <div className="flex h-full flex-col gap-3 overflow-hidden pr-3">
                {clipListStack}
                </div>
                </ResizablePanel>

                <ResizableHandle />

                <ResizablePanel id="player" defaultSize="55" minSize="20">
                <div className="flex h-full flex-col gap-2 pl-3 min-w-0">
                {playerStack}
                </div>
                </ResizablePanel>
              </ResizablePanelGroup>
            )}
          </div>
          )}
          <Sheet open={!!syncFix} onOpenChange={(open) => !open && setSyncFix(null)}>
            {/* No first-button focus: the panel focuses itself, so Space plays.
                Sized to the task, not the window: the footage takes the height
                left after the sheet's header and transport (13rem with the
                sheet's own margins) at 16:9, plus the 24rem column beside it. */}
            <SheetContent
              onOpenAutoFocus={(e) => e.preventDefault()}
              className="h-auto max-h-full max-w-none w-[min(100%,80rem,calc((100dvh_-_var(--titlebar-inset)_-_13rem)_*_16_/_9_+_24rem))]"
            >
              {(() => {
                const match = syncFix ? matchLookup.get(syncFix.matchId) : undefined;
                const event = syncFix ? eventByKey.get(`${syncFix.matchId}:${syncFix.eventId}`) : undefined;
                if (!match?.syncPoint || !match.videoUrl || !event) return null;
                // The playlist's other plays of this game, with where each
                // clip starts, for watching one from another quarter.
                const otherPlays = (selected?.items ?? [])
                  .filter(isClipItem)
                  .filter((c) => c.matchId === syncFix!.matchId && c.eventId !== syncFix!.eventId)
                  .flatMap((c) => {
                    const e = eventByKey.get(`${c.matchId}:${c.eventId}`);
                    return e ? [{ ...e, leadSeconds: Math.max(0, preRoll + (c.preRollOffset ?? 0)) }] : [];
                  });
                return (
                  <SyncFixPanel
                    match={match}
                    event={event}
                    otherPlays={otherPlays}
                    initialScope={syncFix?.preset?.scope}
                    reason={syncFix?.preset?.reason}
                    videoDuration={videoDurations[match.videoUrl] ?? null}
                    leadSeconds={Math.max(0, preRoll + getClipOffsets({ kind: "play", matchId: syncFix!.matchId, eventId: syncFix!.eventId }).pre)}
                    onApply={applySyncFix}
                    onCancel={() => setSyncFix(null)}
                  />
                );
              })()}
            </SheetContent>
          </Sheet>
          <Sheet
            open={showClipBrowser}
            onOpenChange={(open) => {
              setShowClipBrowser(open);
              if (!open) setAddClipsFrom(null);
            }}
          >
            {/* A press on the dim scrim closes it, as a press outside the game's filters does, and so does a click
                on the title bar's band over it (the toolbar behind: SheetTitleStrip). Nothing else outside does: the
                window moved or resized by its edges, focus leaving with the window, an Undo on a toast. */}
            <SheetContent
              onInteractOutside={(e) => {
                const t = e.detail.originalEvent.target;
                if (!(t instanceof Element && t.closest('[data-slot="sheet-overlay"]'))) e.preventDefault();
              }}
            >
              <ClipBrowserPanel
                matches={addClipsMatches}
                matchLookup={matchLookup}
                playlist={selected}
                preferredMatchId={addClipsFrom}
                onAddClips={onAddClips}
                customClips
                activeOrgId={activeOrgId}
                labels={labels}
                labelAssignments={clipAssignments}
                onNeedLabels={ensureLabelsFor}
                videoStatusByMatch={videoStatusByMatch}
                labelHandlers={clipBrowserLabelHandlers}
              />
            </SheetContent>
          </Sheet>
          {/* Upgrade dialog — shown when free user tries a paid feature.
              With player passes on, a Free personal space gets the purchase
              sheet instead, and a purchase carries on with the export. */}
          <PurchaseSheet
            open={upgradeDialogOpen && playerMode}
            onClose={() => setUpgradeDialogOpen(false)}
            title={upsellContext?.action === "send" ? "Send your tape to your phone" : "Save your tape as an MP4"}
            surface={upsellContext?.action === "send" ? "send_to_phone" : "export_playlist"}
            game={null}
            analyticsFeature={
              (upsellContext?.action === "send" ? "send_to_phone" : "export_playlist") +
              (upsellContext?.format === "9:16" ? "_vertical" : "")
            }
            onPurchased={() => setResumeExport(upsellContext ?? { action: "save", format: "16:9" })}
          />
          <UpgradeDialog
            open={upgradeDialogOpen && !playerMode}
            onClose={() => setUpgradeDialogOpen(false)}
            featureName={upsellContext?.action === "send" ? "Send your tape to your phone" : "Save your tape as an MP4"}
            analyticsFeature={
              (upsellContext?.action === "send" ? "send_to_phone" : "export_playlist") +
              (upsellContext?.format === "9:16" ? "_vertical" : "")
            }
          />
          {/* Send to phone — render + upload + QR */}
          <ExportFormatDialog
            action={exportFormatAction}
            onClose={() => setExportFormatAction(null)}
            onPick={handleFormatPicked}
            pannedClipCount={exportPanCounts.panned}
            clipCount={exportPanCounts.total}
          />
          <SendToPhoneDialog
            open={sendToPhoneOpen}
            onClose={() => { setSendToPhoneOpen(false); setSendToPhoneVertical(false); }}
            playlist={selected ? { id: selected.id, name: selected.name } : null}
            segments={sendToPhoneSegments}
            preRoll={preRoll}
            postRoll={postRoll}
            isSelection={selectedClipIds.size > 0}
            vertical={sendToPhoneVertical}
          />
          {/* Share dialog — multi-team. One dialog, three phases that
              cross-fade in place while its height springs. Mid-upload and
              resolve exit only through their own buttons. */}
          <Dialog
            open={shareDialogOpen}
            onOpenChange={(open) => {
              // Mid-upload and resolve states must exit through their own
              // buttons — dismissing would leave the outcome ambiguous.
              if (!open && sharePhase.kind !== "pick") return;
              setShareDialogOpen(open);
            }}
          >
            <DialogContent
              showCloseButton={sharePhase.kind === "pick"}
              onEscapeKeyDown={(e) => { if (sharePhase.kind !== "pick") e.preventDefault(); }}
              onInteractOutside={(e) => { if (sharePhase.kind !== "pick") e.preventDefault(); }}
            >
              <AutoHeight>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.div
                    key={sharePhase.kind}
                    variants={fadeVariants}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    className="grid gap-4"
                  >
                    {sharePhase.kind === "uploading" ? (
                      <>
                        <DialogHeader>
                          <DialogTitle>Sharing playlist</DialogTitle>
                          <DialogDescription>Recipients are notified once every clip is watchable.</DialogDescription>
                        </DialogHeader>
                        <div className="flex flex-col gap-2">
                          <ProgressBar
                            percent={
                              shipProgress && shipProgress.total > 0
                                ? Math.round((shipProgress.done / shipProgress.total) * 100)
                                : null
                            }
                          />
                          <p className="text-callout text-muted-foreground nums">
                            {shipProgress
                              ? `Uploading clip ${Math.min(shipProgress.done + 1, shipProgress.total)} of ${shipProgress.total}`
                              : "Preparing clips…"}
                          </p>
                        </div>
                        <DialogFooter>
                          <Button variant="outline" onClick={() => shareAbortRef.current?.abort()}>
                            Cancel
                          </Button>
                        </DialogFooter>
                      </>
                    ) : sharePhase.kind === "resolve" ? (
                      <>
                        <DialogHeader>
                          <DialogTitle>
                            {sharePhase.result.failures.length} of {sharePhase.total} clips didn&apos;t upload
                          </DialogTitle>
                          <DialogDescription>
                            Uploaded clips are saved — trying again only retries the failed ones. Nothing has been
                            shared yet.
                          </DialogDescription>
                        </DialogHeader>
                        <div className="flex flex-col gap-1 rounded-md bg-fill-1 px-3 py-2">
                          {groupShipFailures(sharePhase.result.failures).map((g) => (
                            <p key={g.message} className="truncate text-callout text-muted-foreground" title={g.message}>
                              {g.message}
                              {g.count > 1 ? ` (${g.count})` : ""}
                            </p>
                          ))}
                          {sharePhase.result.failures.length > groupShipFailures(sharePhase.result.failures).reduce((n, g) => n + g.count, 0) && (
                            <p className="text-callout text-muted-foreground">and more…</p>
                          )}
                        </div>
                        <DialogFooter>
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setShareDialogOpen(false);
                              setSharePhase({ kind: "pick" });
                            }}
                          >
                            Cancel
                          </Button>
                          <Button
                            variant="outline"
                            onClick={() =>
                              finishResolvedShare(sharePhase.teamIds, sharePhase.userIds, sharePhase.result, sharePhase.total)
                            }
                          >
                            Share without them
                          </Button>
                          <Button onClick={() => handleShareRetry(sharePhase)}>Try again</Button>
                        </DialogFooter>
                      </>
                    ) : (
                      <>
                        <DialogHeader>
                          <DialogTitle>Share playlist</DialogTitle>
                          <DialogDescription>Pick the teams and members who should see it.</DialogDescription>
                        </DialogHeader>
                        {unnamedOwnClips.length > 0 && (
                          // Named only when others will read them: what players will see for the coach's unnamed clips.
                          <p className="flex items-start gap-2 rounded-md bg-fill-1 px-3 py-2 text-callout text-muted-foreground">
                            <Info className="mt-0.5 size-3.5 shrink-0" />
                            <span>
                              {unnamedOwnClips.length === 1 ? "One of your own clips has no name" : `${unnamedOwnClips.length} of your own clips have no name`}
                              {`: players see ${[...new Set(unnamedOwnClips)].slice(0, 3).map((t) => `"${t}"`).join(", ")}. Name them with Edit clip… if that says too little.`}
                            </span>
                          </p>
                        )}
                        <ShareRecipients
                          teams={userTeams}
                          members={shareableMembers}
                          teamIds={pendingShareTeamIds}
                          userIds={pendingShareUserIds}
                          onToggleTeam={(id) =>
                            setPendingShareTeamIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(id)) next.delete(id);
                              else next.add(id);
                              return next;
                            })
                          }
                          onToggleUser={(id) =>
                            setPendingShareUserIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(id)) next.delete(id);
                              else next.add(id);
                              return next;
                            })
                          }
                        />
                        <DialogFooter>
                          {((selected?.teamIds?.length ?? 0) > 0 || (selected?.userIds?.length ?? 0) > 0) && (
                            <Button variant="ghost" className="mr-auto text-destructive" onClick={() => handleShare([], [])}>
                              Stop sharing
                            </Button>
                          )}
                          <Button variant="outline" onClick={() => setShareDialogOpen(false)}>
                            Cancel
                          </Button>
                          <Button onClick={() => handleShare([...pendingShareTeamIds], [...pendingShareUserIds])}>
                            Done
                          </Button>
                        </DialogFooter>
                      </>
                    )}
                  </motion.div>
                </AnimatePresence>
              </AutoHeight>
            </DialogContent>
          </Dialog>
          </>
        )}
      </div>
    </div>
    </Page>

    {/* Playlist deletion is irreversible and unshares it everywhere.
        Lives at the page root (not inside the selected-playlist branch):
        deletion is triggered from the always-visible sidebar, so the dialog
        must exist even when no playlist is open. */}
    <Dialog
      open={!!deleteTarget}
      onOpenChange={(o) => { if (!o && !deletingPlaylist) setDeleteTarget(null); }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete &quot;{deleteTarget?.name}&quot;?</DialogTitle>
          <DialogDescription>
            {deleteTarget && (() => {
              const clips = deleteTarget.items.filter(isClipItem).length;
              const shared =
                (deleteTarget.teamIds?.length ?? 0) + (deleteTarget.userIds?.length ?? 0) > 0;
              const parts: string[] = [];
              if (clips > 0) parts.push(`This deletes the playlist and its ${clips} clip${clips !== 1 ? "s" : ""}.`);
              if (shared) parts.push("Everyone it's shared with loses access.");
              parts.push("This can't be undone.");
              return parts.join(" ");
            })()}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={deletingPlaylist}
            onClick={() => setDeleteTarget(null)}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={deletingPlaylist || !deleteTarget}
            onClick={() => void confirmDeletePlaylist()}
          >
            {deletingPlaylist ? "Deleting…" : "Delete playlist"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Subtree-delete confirmation — only opened for non-empty folders. */}
    <Dialog open={!!deleteFolderTarget} onOpenChange={(o) => !o && setDeleteFolderTarget(null)}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete &quot;{deleteFolderTarget?.name}&quot;?</DialogTitle>
          <DialogDescription>
            {(() => {
              if (!deleteFolderTarget) return null;
              const stats = subtreeStats(folders, playlists, deleteFolderTarget.id);
              const parts: string[] = [];
              if (stats.folderCount > 0) {
                parts.push(
                  `This also deletes ${stats.folderCount} subfolder${stats.folderCount === 1 ? "" : "s"}.`,
                );
              }
              if (stats.playlistCount > 0) {
                parts.push(
                  `${stats.playlistCount} playlist${stats.playlistCount === 1 ? "" : "s"} will move to Uncategorized.`,
                );
              }
              return parts.join(" ");
            })()}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => setDeleteFolderTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              if (deleteFolderTarget) void handleDeleteFolder(deleteFolderTarget.id);
              setDeleteFolderTarget(null);
            }}
          >
            Delete folder
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    </>
  );
}
