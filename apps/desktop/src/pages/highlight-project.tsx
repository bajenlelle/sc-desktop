/**
 * One highlight, open in the editor (2026-12-02, the highlight editor, step 4; the Review view 2026-12-05).
 *
 * Two views of the same video, switched at the toolbar's leading edge and remembered per user:
 * - Plays (Review, the default): the plays in the video as a list beside a large preview, more of the subject's best
 *   plays, and three switches (components/highlight/review-view.tsx).
 * - Timeline: plays on the left (every play of the subject's in the project's games, and a way to cut any stretch of
 *   a game), the preview in the middle, the inspector on the right (the selected clip, or the whole video), the
 *   clips in order below.
 * The preview (lib/sequence-player.ts, one video element, the export's own graphics) is one element in both: only
 * its neighbours change, so a switch never stops the video.
 *
 * Everything edits the saved project (lib/use-highlight-project.ts), each change a step of ⌘Z / ⇧⌘Z, saved a moment
 * later. Clips are framed with Claude as they come (lib/use-project-framing.ts) and centred until then. The
 * timeline (components/highlight/timeline.tsx) moves, trims, splits and zooms (step 5).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { Download, MoreHorizontal, Redo2, Smartphone, Undo2 } from "lucide-react";
import { cropWidthFrac, cxAt, placeAt, thinPoints, type CropKeyframe } from "@scoutable/shared/lib/crop-path";
import { playClock } from "@scoutable/shared/lib/events";
import { isExportCancelled, type ExportProgress } from "@scoutable/shared/lib/export-progress";
import { HOLD_MIN, type ClipDrawing } from "@scoutable/shared/lib/clip-drawing";
import { clipIdOf, labelRules, planSequenceItems, renderedTimeOf, replayId, type PlannedMusic } from "@scoutable/shared/lib/highlight-export-plan";
import { bestClipId, bestReplayOn, clipPosterTime, gameSoundOn, nextBestPlays, setBestReplay, setGameSound } from "@scoutable/shared/lib/highlight-review";
import { subjectGames, subjectPlays, type SubjectPlay, type Who } from "@scoutable/shared/lib/highlight-games";
import {
  addClip,
  clipFromPlay,
  clipKeyframes,
  customClip,
  cutClock,
  cutsByGame,
  projectUsage,
  duplicateItem,
  fillToTarget,
  forgetCustomClip,
  moveItem,
  introCard,
  potgCard,
  resultCard,
  playKeysInProject,
  projectGameIds,
  projectSeconds,
  defaultReplay,
  removeDrawing,
  removeItem,
  reorderItems,
  setClipSound,
  setClipTexts,
  setCard,
  setCardSeconds,
  setCrop,
  setFormat,
  setGameVolume,
  setMusic,
  setMusicRange,
  setGraphic,
  setLabels,
  setReplay,
  setSlows,
  setZoom,
  duplicateEffect,
  removeEffect,
  type EffectKind,
  textCard,
  trimClip,
  upsertDrawing,
  usedStretches,
  whoOf,
  type ClipGraphic,
  type HighlightCardItem,
  type HighlightClipItem,
} from "@scoutable/shared/lib/highlight-project";
import { buildSequence, locate } from "@scoutable/shared/lib/highlight-sequence";
import { splitClip } from "@scoutable/shared/lib/highlight-timeline";
import { heldZooms, newZoom, type ZoomSection } from "@scoutable/shared/lib/highlight-zoom";
import { ZoomPoint } from "@/components/highlight/zoom-point";
import { EffectInspector } from "@/components/highlight/effect-inspector";
import type { EffectsLaneActions } from "@/components/highlight/effects-lane";
import { segmentTimeline, slowAtPlayhead } from "@scoutable/shared/lib/clip-timeline";
import { highlightEndCard, highlightExportAllowed, highlightWatermark } from "@scoutable/shared/lib/player-access";
import { FramingBar } from "@/components/framing/framing-bar";
import { FramingOverlay } from "@/components/framing/framing-overlay";
import { useFramingEditor, type FramingClock } from "@/components/framing/use-framing-editor";
import { EmptyState } from "@/components/empty-state";
import { DrawBar } from "@/components/editor/draw-bar";
import { DrawOverlay } from "@/components/editor/draw-overlay";
import { useDrawSession } from "@/components/editor/use-draw-session";
import { EffectsSection, TextSection } from "@/components/highlight/clip-effects";
import { ClipSoundSection, MusicInspector, VideoSoundSection } from "@/components/highlight/sound-controls";
import { CardInspector, ClipInspector, VideoInspector } from "@/components/highlight/clip-inspector";
import { formatLength, MadeDialog } from "@/components/highlight/highlight-parts";
import { PlaysPanel, subjectPlayName, type PlaysPanelGame } from "@/components/highlight/plays-panel";
import { clockText, ProjectPreview } from "@/components/highlight/project-preview";
import { ReviewPanel, type ReviewRow } from "@/components/highlight/review-view";
import { HighlightViewSwitch } from "@/components/highlight/highlight-view-switch";
import { cardName, Timeline, type TimelineZoomKeys } from "@/components/highlight/timeline";
import { PanelEdge } from "@/components/highlight/panel-edge";
import { PANEL_LIMITS, usePanelWidths } from "@/components/highlight/use-panel-widths";
import { SendToPhoneDialog } from "@/components/send-to-phone-dialog";
import { PurchaseSheet } from "@/components/purchase-sheet";
import { UpgradeDialog } from "@/components/upgrade-dialog";
import { usePlayerAccess } from "@/lib/player-access";
import { Page } from "@/components/shell/page";
import { Toolbar, ToolbarAction } from "@/components/shell/toolbar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { trackEvent } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import type { ExportSegment } from "@/lib/export";
import { planSegments, projectPlan, savedRender, saveHighlightVideo } from "@/lib/highlight-export";
import { createHighlightProject, deleteHighlightProject } from "@/lib/highlight-projects-db";
import { useHotkeys, useKeyScope, useSpaceToPlay } from "@/lib/key-scope";
import { usePageTitle } from "@/lib/nav-history";
import { getExportWatermarkDisabled, getHighlightView, setHighlightView, type HighlightView } from "@/lib/prefs";
import { customClipsEnabled, highlightFramingEnabled } from "@/lib/release-flags";
import { createCustomClip } from "@/lib/custom-clips-db";
import { anchorFor, CUSTOM_CLIP_MAX_SECONDS, CUSTOM_CLIP_MIN_SECONDS, keyPlayOf } from "@scoutable/shared/lib/custom-clip";
import { personOf } from "@scoutable/shared/lib/clip-composer";
import { computeVideoTime } from "@scoutable/shared/lib/clip-timing";
import { Sentry } from "@/lib/sentry";
import { useBridgeStills } from "@/lib/use-bridge-stills";
import { useHighlightGames } from "@/lib/use-highlight-games";
import { useLeagues } from "@/lib/use-leagues";
import { useProjectGames } from "@/lib/use-project-games";
import { forgetHighlightProject, useHighlightProject } from "@/lib/use-highlight-project";
import { usePlanImages, usePlanTexts } from "@/lib/use-plan-images";
import { usePreviewSound } from "@/lib/use-preview-sound";
import { useProjectFraming } from "@/lib/use-project-framing";
import { useSequencePlayer } from "@/lib/use-sequence-player";
import { useUnstickClicks } from "@/lib/use-unstick-clicks";
import { probeVideo } from "@/lib/video-frames";
import { RenameDialog } from "@/pages/highlights";
import { finalScore } from "@scoutable/shared/lib/highlight-render";
import { IS_MACOS } from "@/lib/platform";
import { cn } from "@/lib/utils";

const HIGHLIGHTS_FALLBACK = { label: "Highlights", path: "/highlights" };
/** One frame of a 25 fps game: what the arrow keys step while paused. */
const FRAME = 1 / 25;
const newId = () => crypto.randomUUID();
const NO_IMAGES: ReadonlyMap<string, string> = new Map();
const NO_TEXTS: ReadonlyMap<string, never[]> = new Map();
/** What `selected` holds when the song is selected on the timeline. */
const MUSIC_ID = "music";
/** A 9:16 still's window width on the app's 1920×1080 game video (as the Highlights page's cards). */
const CROP_W = cropWidthFrac(1920, 1080);
/** Highlights that have played by themselves once, as they were opened just after being made: never again. */
const autoplayed = new Set<string>();

/** What the Highlights page hands over when it opens a highlight it just made. */
export interface HighlightRouteState {
  view?: HighlightView;
  /** Play it once, as it opens. */
  play?: boolean;
}

/** Cutting a stretch of one game by hand: the whole game in the preview, with the marks set so far. */
interface Cutting {
  matchId: string;
  title: string;
  file: string;
  duration: number;
  start: number;
  from: number | null;
  to: number | null;
  /** The last clip added from here, said in the bar until the next mark. */
  added?: { label: string; seconds: number } | null;
}

/** One editor per highlight: another one opened in its place (Back, ⌘K) starts fresh, its games read again. */
export function HighlightProjectPage() {
  const { projectId = "" } = useParams();
  return <HighlightProjectEditor key={projectId} projectId={projectId} />;
}

function HighlightProjectEditor({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = (location.state ?? null) as HighlightRouteState | null;
  const { activeOrgId, activeOrgPlan, activeOrgIsPersonal, user } = useAuth();
  // The view: what the page that opened it asked for, else the one used last, else Review.
  const [view, setViewState] = useState<HighlightView>(() => routeState?.view ?? getHighlightView(user?.id));
  const review = view === "review";
  // The space's games, and any other game the project cuts from (an archived one, a playlist's), read by id.
  const spaceGames = useHighlightGames();
  const [gameIds, setGameIds] = useState<string[] | null>(null);
  const pg = useProjectGames(spaceGames, gameIds);
  const g = useMemo(
    () => ({ ...spaceGames, loading: spaceGames.loading || (gameIds !== null && !pg.ready), games: pg.games, missingVideo: pg.missingVideo }),
    [spaceGames, gameIds, pg.ready, pg.games, pg.missingVideo],
  );
  const p = useHighlightProject(projectId, pg.ready ? pg.games : null);
  const doc = p.doc;
  const gameIdsKey = doc ? projectGameIds(doc).join(",") : null;
  useEffect(() => {
    if (gameIdsKey !== null) setGameIds(gameIdsKey ? gameIdsKey.split(",") : []);
  }, [gameIdsKey]);
  usePageTitle(p.title || null);

  const matchById = useMemo(() => new Map(g.games.map((m) => [m.id, m])), [g.games]);
  // Whose plays: the project's player, or every player of its team.
  const subjectKey = doc ? JSON.stringify(whoOf(doc.subject)) : null;
  const who = useMemo(() => (subjectKey ? (JSON.parse(subjectKey) as Who) : null), [subjectKey]);
  // By the games' ids, not the doc: an edit doesn't work out every game's plays again.
  const docGameIds = doc ? doc.games.map((pg) => pg.matchId).join(",") : "";
  const projectGames = useMemo(() => (docGameIds ? docGameIds.split(",").flatMap((id) => matchById.get(id) ?? []) : []), [docGameIds, matchById]);
  const subjectGamesOf = useMemo(() => (who ? subjectGames(projectGames, who) : []), [projectGames, who]);
  const playsByGame = useMemo(() => new Map(projectGames.map((m) => [m.id, who ? subjectPlays(m, who) : []])), [projectGames, who]);
  const playByKey = useMemo(() => new Map([...playsByGame.values()].flat().map((pl) => [pl.key, pl])), [playsByGame]);
  const candidateByKey = useMemo(
    () => new Map([...playByKey.values()].flatMap((pl) => (pl.candidate ? [[pl.key, pl.candidate] as const] : []))),
    [playByKey],
  );
  const framing = useProjectFraming({ doc, matchById, candidateByKey, missingVideo: g.missingVideo, ready: p.settled && !g.loading, system: p.system });

  const clips = useMemo(() => (doc?.items ?? []).filter((i): i is HighlightClipItem => i.kind === "clip"), [doc]);
  const clipById = useMemo(() => new Map(clips.map((c) => [c.id, c])), [clips]);
  const inProject = useMemo(() => (doc ? playKeysInProject(doc) : new Set<string>()), [doc]);
  const seconds = doc ? projectSeconds(doc) : 0;
  const vertical = doc?.format !== "16:9";

  // A playlist's video ends without the end card when its export has no watermark (Pro, Franchise); others keep it.
  const endCardOn = highlightEndCard(doc?.preset ?? "", activeOrgPlan, getExportWatermarkDisabled());
  // The video as it would render now, and as the preview plays it.
  const lines = useMemo(() => new Map(subjectGamesOf.map((sg) => [sg.id, sg.line])), [subjectGamesOf]);
  const plan = useMemo(
    () => (doc ? projectPlan(doc, { matchById, missingVideo: g.missingVideo, candidateByKey, lines, endCard: endCardOn }) : null),
    [doc, matchById, g.missingVideo, candidateByKey, lines, endCardOn],
  );
  const images = usePlanImages(plan);
  const textImages = usePlanTexts(plan);
  // Rebuilt only when what plays changes: a new pan or label doesn't stop the preview.
  const itemsKey = JSON.stringify(plan ? planSequenceItems(plan) : []);
  const projectSequence = useMemo(() => buildSequence(JSON.parse(itemsKey)), [itemsKey]);

  const [cutting, setCutting] = useState<Cutting | null>(null);
  const cutFile = cutting?.file;
  const cutDuration = cutting?.duration;
  const cutSequence = useMemo(
    () => (cutFile && cutDuration ? buildSequence([{ kind: "clip", id: "source", file: cutFile, in: 0, out: cutDuration }]) : null),
    [cutFile, cutDuration],
  );
  // Framing one clip: its own stretch of its game, nothing slowed or held, so the picture's second is the clip's.
  const [framingId, setFramingId] = useState<string | null>(null);
  const framingClip = framingId ? clipById.get(framingId) : undefined;
  const framingFile = framingClip ? (matchById.get(framingClip.source.matchId)?.videoUrl ?? null) : null;
  const framingIn = framingClip?.in;
  const framingOut = framingClip?.out;
  const framingSequence = useMemo(
    () =>
      framingId && framingFile && framingIn !== undefined && framingOut !== undefined
        ? buildSequence([{ kind: "clip", id: framingId, file: framingFile, in: framingIn, out: framingOut }])
        : null,
    [framingId, framingFile, framingIn, framingOut],
  );
  const sequence = cutSequence ?? framingSequence ?? projectSequence;
  const { player, videos, snapshot } = useSequencePlayer(sequence, 1, { keepPlaying: review });
  // Something just added and selected (a play, a cut, a card, a copy, a replay, an effect): the playhead goes to its
  // start once the edit is in, ready to play from there; an effect, where selecting it puts the playhead (seekEffect).
  // While cutting it waits for Done, the game's own video being on the player. After useSequencePlayer's own effect,
  // which puts a new sequence on the player where the playhead was.
  const seekOnAdd = useRef<{ item: string } | { clipId: string; kind: EffectKind; id: string } | null>(null);
  useEffect(() => {
    const want = seekOnAdd.current;
    if (!want || sequence !== projectSequence) return;
    if ("item" in want) {
      const range = projectSequence.itemRange.get(want.item);
      if (!range) return;
      seekOnAdd.current = null;
      player.seek(range[0]);
      return;
    }
    const clip = clipById.get(want.clipId);
    if (clip && seekEffect(clip, want.kind, want.id)) seekOnAdd.current = null;
  });
  const aside = !!cutting || !!framingSequence;
  const stillOf = useBridgeStills(projectSequence, !aside);
  usePreviewSound(player, snapshot, plan, !aside);
  const bridgeStill = snapshot.bridge && !aside ? stillOf(snapshot.bridge.file, snapshot.bridge.at) : null;

  // Into a game to cut from it: at the chosen second, once its sequence is the player's.
  const cutStart = cutting?.start;
  useEffect(() => {
    if (cutStart !== undefined && cutSequence) player.seek(cutStart);
  }, [player, cutSequence, cutStart]);

  const [selected, setSelected] = useState<string | null>(null);
  // A clip that just came in, for the timeline to bring into view and make glow.
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const revealItem = useCallback((id: string) => setReveal((r) => ({ id, n: (r?.n ?? 0) + 1 })), []);
  const selectedClip = selected ? clipById.get(selected) : undefined;
  const selectedCard = useMemo(
    () => (selected ? doc?.items.find((i): i is HighlightCardItem => i.kind === "card" && i.id === selected) : undefined),
    [doc, selected],
  );
  const musicSelected = selected === MUSIC_ID && !!doc?.music;
  // A zoom being changed: its clip is selected, and its point shows over the picture.
  // An effect selected on its own (a zoom, a slow motion, a held frame): its clip is the context, not the selection.
  const [effectSel, setEffectSel] = useState<{ clipId: string; kind: EffectKind; id: string } | null>(null);
  /** How far the picture is out of the zoom being aimed, 0–1 (components/highlight/zoom-point.tsx). */
  const zoomPeek = useRef(0);
  const effectClip = effectSel && effectSel.clipId === selected ? clipById.get(effectSel.clipId) : undefined;
  const effectExists =
    !!effectSel &&
    !!effectClip &&
    (effectSel.kind === "zoom" ? effectClip.zooms : effectSel.kind === "slow" ? effectClip.slows : effectClip.drawings)?.some((x) => x.id === effectSel.id);
  const selectedZoom = effectSel?.kind === "zoom" && effectExists ? (effectClip?.zooms?.find((z) => z.id === effectSel.id) ?? null) : null;
  // Kept apart for the zoom point over the picture.
  const zoomSel = selectedZoom && effectSel ? { clipId: effectSel.clipId, zoomId: effectSel.id } : null;
  useEffect(() => {
    if (effectSel && !effectExists) setEffectSel(null);
  }, [effectSel, effectExists]);
  useEffect(() => {
    if (selected && !(selected === MUSIC_ID ? doc?.music : doc?.items.some((i) => i.id === selected))) setSelected(null);
  }, [selected, doc]);
  const [fullFrame, setFullFrame] = useState(false);

  const [renaming, setRenaming] = useState(false);
  const [making, setMaking] = useState<{ progress: ExportProgress | null; saving: boolean } | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [sending, setSending] = useState<{ name: string; segments: ExportSegment[]; watermark: boolean; music: PlannedMusic | null } | null>(null);
  const stopRef = useRef<AbortController | null>(null);

  // A drag of the picture moves the window here first; it's one step of the history when it's let go.
  const live = useRef<{ itemId: string; t: number; base: CropKeyframe[]; kfs: CropKeyframe[] } | null>(null);
  const keyframesOf = useCallback(
    (seqId: string) => {
      const id = clipIdOf(seqId);
      if (live.current?.itemId === id) return live.current.kfs;
      const clip = clipById.get(id);
      return clip ? clipKeyframes(clip) : undefined;
    },
    [clipById],
  );
  const onReframe = useCallback(
    (phase: "start" | "move" | "end", cx: number) => {
      if (phase === "start") {
        player.pause();
        const id = player.getSnapshot().itemId;
        const t = player.pictureTime();
        const clip = id ? clipById.get(clipIdOf(id)) : undefined;
        live.current = clip && t !== null ? { itemId: clip.id, t, base: clipKeyframes(clip), kfs: placeAt(clipKeyframes(clip), t, cx).keyframes } : null;
        if (clip) setSelected(clip.id);
        return;
      }
      const l = live.current;
      if (!l) return;
      l.kfs = placeAt(l.base, l.t, cx).keyframes;
      if (phase === "end") {
        const kfs = l.kfs;
        p.edit("Move the window", (d) => setCrop(d, l.itemId, { mode: "manual", keyframes: kfs }));
        trackEvent("highlight_crop_adjusted", { how: "drag" });
        live.current = null;
      }
    },
    [player, clipById, p],
  );
  // The framing editor (components/framing) on the clip being framed, in its own stretch of the game.
  const framingAt = useRef<number | null>(null);
  const framingClock = useMemo<FramingClock>(
    () => ({
      video: () => player.video(),
      time: () => player.pictureTime() ?? (framingIn ?? 0) + player.time(),
      seek: (t) => player.seek(t - (framingIn ?? 0)),
      play: () => player.play(),
      pause: () => player.pause(),
      playing: () => player.getSnapshot().playing,
      setRate: (r) => player.setRateScale(r),
    }),
    [player, framingIn],
  );
  // An automatic path is shown (and edited) as its few points that matter.
  const framingKeyframes = useMemo(() => {
    if (!framingClip) return undefined;
    const kfs = clipKeyframes(framingClip);
    return framingClip.crop.mode === "auto" ? thinPoints(kfs, 0.008) : kfs;
  }, [framingClip]);
  const closeFraming = useCallback(() => {
    const id = framingId;
    // Stopped first: in Review the change back to the whole video would otherwise play on from the clip's second.
    player.pause();
    setFramingId(null);
    setFullFrame(false);
    player.setRateScale(1);
    if (id) {
      const range = projectSequence.itemRange.get(id);
      if (range) window.setTimeout(() => player.seek(range[0]), 0);
    }
  }, [framingId, player, projectSequence]);
  const framer = useFramingEditor({
    keyframes: framingKeyframes,
    clip: { start: framingIn ?? 0, end: framingOut ?? 0 },
    clock: framingClock,
    onChange: (kfs, label) => {
      if (!framingId) return;
      p.edit(label, (d) => setCrop(d, framingId, kfs ? { mode: "manual", keyframes: kfs } : { mode: "centre" }));
      trackEvent("highlight_crop_adjusted", { how: label === "Record the window" ? "record" : "framing" });
    },
    undo: () => p.undo(),
    redo: () => p.redo(),
    onExit: closeFraming,
    active: !!framingSequence,
  });
  /** Frame a clip over the whole picture, from its first frame: framing starts with where the window begins. */
  const openFraming = useCallback(
    (id: string) => {
      const clip = clipById.get(id);
      if (!clip || !matchById.get(clip.source.matchId)?.videoUrl) return;
      framingAt.current = clip.in;
      player.pause();
      setCutting(null);
      setSelected(id);
      setFullFrame(true);
      setFramingId(id);
    },
    [clipById, matchById, player],
  );
  // Into the clip's stretch: at the second it was opened on, once its sequence is the player's.
  useEffect(() => {
    if (!framingSequence || framingAt.current === null || framingIn === undefined) return;
    player.seek(framingAt.current - framingIn);
    framingAt.current = null;
  }, [player, framingSequence, framingIn]);
  // The clip went away (undone, removed): leave.
  useEffect(() => {
    if (framingId && !framingClip) {
      setFramingId(null);
      setFullFrame(false);
    }
  }, [framingId, framingClip]);

  const select = useCallback(
    (id: string) => {
      setSelected(id);
      // A click wins over a seek still waiting for an edit.
      seekOnAdd.current = null;
      const range = projectSequence.itemRange.get(id);
      if (range && !cutting) player.seek(range[0]);
    },
    [projectSequence, player, cutting],
  );

  const add = useCallback(
    (pl: SubjectPlay) => {
      const match = matchById.get(pl.matchId);
      const clip = match ? clipFromPlay(pl, match.syncPoint, highlightFramingEnabled(), newId()) : null;
      if (!clip) return;
      // Before a closing result card: the video still ends on the result.
      p.edit(`Add ${subjectPlayName(pl)}`, (d) => {
        const last = d.items.at(-1);
        return addClip(d, clip, last?.kind === "card" && last.card.type === "result" ? d.items.length - 1 : undefined);
      });
      setSelected(clip.id);
      seekOnAdd.current = { item: clip.id };
      revealItem(clip.id);
      trackEvent("highlight_clip_toggled", { on: true, kind: pl.kind });
    },
    [p, matchById, revealItem],
  );

  const remove = useCallback(
    (clip: HighlightClipItem) => {
      const pl = clip.source.playKey ? playByKey.get(clip.source.playKey) : undefined;
      p.edit(`Remove ${pl ? subjectPlayName(pl) : "clip"}`, (d) => removeItem(d, clip.id));
      trackEvent("highlight_clip_toggled", { on: false, kind: pl?.kind });
    },
    [p, playByKey],
  );

  const duplicate = useCallback(
    (id: string) => {
      const copy = newId();
      p.edit(clipById.has(id) ? "Duplicate clip" : "Duplicate card", (d) => duplicateItem(d, id, copy));
      setSelected(copy);
      seekOnAdd.current = { item: copy };
    },
    [p, clipById],
  );

  const removeCard = useCallback(
    (card: HighlightCardItem) => {
      p.edit(`Remove ${cardName(card)}`, (d) => removeItem(d, card.id));
    },
    [p],
  );

  /** A card put in: an intro first, a text card after the item at the playhead. */
  /** The first game's teams and score, and the subject's line there: what a result or player-of-the-game card says. */
  const firstGame = () => {
    const m = doc?.games[0] ? matchById.get(doc.games[0].matchId) : undefined;
    if (!m) return null;
    return { line: lines.get(m.id) ?? "", result: { home: m.homeTeam.name, away: m.awayTeam.name, score: finalScore(m.events) } };
  };

  /** A card put in: an intro or a player-of-the-game card first, a result last, a text card after the item at the playhead. */
  const addCard = (kind: "intro" | "text" | "potg" | "result") => {
    if (!doc) return;
    let card: HighlightCardItem | null = null;
    let at: number | undefined;
    if (kind === "intro" && doc.subject.kind === "player") [card, at] = [introCard(doc.subject, newId()), 0];
    else if (kind === "potg" && doc.subject.kind === "player") {
      const fg = firstGame();
      if (fg) [card, at] = [potgCard(doc.subject, fg, newId()), 0];
    } else if (kind === "result") {
      const fg = firstGame();
      if (fg?.result.score) card = resultCard(fg.result, doc.subject, newId());
    } else if (kind === "text") {
      card = textCard(newId());
      const under = (() => {
        const l = locate(projectSequence, player.time());
        return l ? doc.items.findIndex((i) => i.id === clipIdOf(l.span.itemId)) : -1;
      })();
      at = under >= 0 ? under + 1 : 0;
    }
    if (!card) return;
    const label = kind === "intro" ? "Add intro card" : kind === "potg" ? "Add player of the game" : kind === "result" ? "Add result card" : "Add text card";
    const item = card;
    p.edit(label, (d) => addClip(d, item, at));
    setSelected(item.id);
    seekOnAdd.current = { item: item.id };
    trackEvent("highlight_card_added", { kind });
  };

  const startCutting = async (gameId: string) => {
    const match = matchById.get(gameId);
    if (!match?.videoUrl) return;
    try {
      const probe = await probeVideo(match.videoUrl);
      const from = selectedClip?.source.matchId === gameId ? selectedClip.in : (match.syncPoint?.syncVideoTime ?? 0);
      setFullFrame(false);
      player.pause();
      setCutting({ matchId: gameId, title: `${match.homeTeam.name} – ${match.awayTeam.name}`, file: match.videoUrl, duration: probe.durationMs / 1000, start: from, from: null, to: null });
    } catch (err) {
      Sentry.captureException(err, { tags: { feature: "highlights", step: "cut" } });
      toast.error("Couldn't open the game's video");
    }
  };

  /**
   * A cut from the game is also the coach's own clip (custom clips, step 8): saved once, here, as the stretch it was
   * cut as, and its id put on the cut's source at once (so undo and redo of the cut keep it). Later trims, splits and
   * duplicates in the highlight don't change the saved clip or save another: they are the highlight's own edits, and
   * an undone cut leaves the clip in the game. Off without the flag, a space or footage of the coach's own (the
   * sample game). A failed save never stops the cut: reported, and the id taken off again (out of the history).
   * Returns the new clip's id, or null when none is saved.
   */
  const saveCutAsClip = (
    cut: HighlightClipItem,
    match: (typeof g.games)[number] | undefined,
    anchor: ReturnType<typeof anchorFor> | null,
  ): string | null => {
    const length = cut.out - cut.in;
    if (!customClipsEnabled() || !activeOrgId || !match || match.isDemo) return null;
    if (length < CUSTOM_CLIP_MIN_SECONDS || length > CUSTOM_CLIP_MAX_SECONDS) return null;
    const id = crypto.randomUUID();
    const { matchId } = cut.source;
    const own = anchor ?? { anchorEventId: null, anchorAt: null, anchorIsKey: false };
    // Who is in it: its key play's player, as the game view's composer starts it.
    const key = keyPlayOf(own, match.events);
    const who = key ? personOf(key) : null;
    // Cut by hand against the footage: it keeps its edges when the sync changes (custom-clip.ts customClipWindow).
    createCustomClip({ id, orgId: activeOrgId, matchId, start: cut.in, end: cut.out, ...own, edgesSet: true, players: who ? [who] : [] })
      .then(() => trackEvent("custom_clip_created", { via: "highlight_cut", length_s: Math.round(length) }))
      .catch((err) => {
        Sentry.captureException(err, { tags: { feature: "highlights", step: "save_cut_clip" } });
        p.system((d) => forgetCustomClip(d, id));
      });
    return id;
  };

  const addCut = () => {
    if (!cutting) return;
    const match = matchById.get(cutting.matchId);
    const now = player.time();
    const from = cutting.from ?? Math.max(0, (cutting.to ?? now) - 6);
    const to = Math.max(cutting.to ?? (cutting.from !== null ? Math.max(cutting.from + 1, now) : now), from + 1);
    // The cut's anchor is the play the coach's own clip names it by; the cut follows a resync by that play's place
    // now (rebaseProject), while the clip keeps the edges cut by hand.
    const anchor = match ? anchorFor(from, to, match.events, match.syncPoint) : null;
    const anchorEvent = anchor?.anchorEventId != null ? match?.events.find((e) => e.eventId === anchor.anchorEventId) : undefined;
    const anchorNow = anchorEvent && match?.syncPoint ? computeVideoTime(anchorEvent, match.syncPoint) : null;
    const cut = customClip(cutting.matchId, from, to, anchorEvent && anchorNow !== null ? { eventId: anchorEvent.eventId, at: Math.round(anchorNow * 1000) / 1000 } : null, newId());
    const saved = saveCutAsClip(cut, match, anchor);
    const clip: HighlightClipItem = saved ? { ...cut, source: { ...cut.source, customClipId: saved } } : cut;
    const after = selected ? (doc?.items.findIndex((i) => i.id === selected) ?? -1) : -1;
    p.edit("Cut a clip", (d) => addClip(d, clip, after >= 0 ? after + 1 : undefined));
    trackEvent("highlight_clip_cut", { seconds: Math.round(clip.out - clip.in) });
    // Still cutting: the next one goes after this one, and the bar says it's in.
    setCutting({ ...cutting, start: clip.out, from: null, to: null, added: { label: (match && cutClock(clip, match.events)) || "Your cut", seconds: clip.out - clip.in } });
    setSelected(clip.id);
    seekOnAdd.current = { item: clip.id };
    revealItem(clip.id);
  };

  /** A zoom at the playhead in the clip there (or the selected one), selected so its point can be put on the player. */
  const addZoom = () => {
    const at = locate(projectSequence, player.time());
    const clip = (at && clipById.get(clipIdOf(at.span.itemId))) || selectedClip;
    if (!clip) return;
    const t = at?.source != null && clipIdOf(at.span.itemId) === clip.id ? at.source : (clip.source.anchorAt ?? clip.in);
    const z = newZoom(clip.zooms, Math.min(clip.out, Math.max(clip.in, t)), { start: clip.in, end: clip.out }, newId());
    if (!z) {
      toast("There's a zoom here already", { description: "Select it on the timeline to change it." });
      return;
    }
    player.pause();
    p.edit("Zoom in", (d) => setZoom(d, clip.id, z.id, z));
    setSelected(clip.id);
    setEffectSel({ clipId: clip.id, kind: "zoom", id: z.id });
    seekSource(clip, (z.from + z.to) / 2);
    trackEvent("highlight_zoom_added");
  };
  const changeZoom = (clipId: string, z: ZoomSection | null, zoomId = z?.id ?? "") =>
    p.edit(z ? "Change the zoom" : "Remove zoom", (d) => setZoom(d, clipId, zoomId, z));

  /** The playhead onto source second `t` of a clip, slowed stretches and held frames counted. */
  function seekSource(clip: HighlightClipItem, t: number) {
    const range = projectSequence.itemRange.get(clip.id);
    if (!range) return;
    const pieces = segmentTimeline(clip.drawings ?? [], clip.slows ?? [], clip.in, clip.out, { ease: true }).pieces;
    player.seek(range[0] + renderedTimeOf(pieces, clip.in, clip.out, Math.min(clip.out, Math.max(clip.in, t))));
  }
  /** One effect selected on its own: its inspector, and the playhead on it (a zoom at its middle, fully in). */
  const selectEffect = (clipId: string, kind: EffectKind, id: string) => {
    const clip = clipById.get(clipId);
    setSelected(clipId);
    setEffectSel({ clipId, kind, id });
    player.pause();
    // One just added isn't on the clip this render has yet: the playhead goes there once the edit is in.
    if (!clip || !seekEffect(clip, kind, id)) seekOnAdd.current = { clipId, kind, id };
  };
  /** The playhead onto an effect: a zoom at its middle (fully in), slow motion and a held frame at their start. */
  function seekEffect(clip: HighlightClipItem, kind: EffectKind, id: string): boolean {
    const z = kind === "zoom" ? clip.zooms?.find((x) => x.id === id) : undefined;
    const sl = kind === "slow" ? clip.slows?.find((x) => x.id === id) : undefined;
    const d = kind === "freeze" ? clip.drawings?.find((x) => x.id === id) : undefined;
    const at = z ? (z.from + z.to) / 2 : sl ? sl.t : d ? d.t : null;
    if (at === null) return false;
    seekSource(clip, at);
    return true;
  }
  /** The selected effect copied next to it (and selected), or taken out. */
  const duplicateSelectedEffect = () => {
    if (!effectSel) return;
    const copy = newId();
    const { clipId, kind, id } = effectSel;
    const before = doc;
    p.edit(`Duplicate ${kind === "zoom" ? "zoom" : kind === "slow" ? "slow motion" : "freeze frame"}`, (d) => duplicateEffect(d, clipId, kind, id, copy));
    if (before && duplicateEffect(before, clipId, kind, id, copy) === before) {
      toast("No room for a copy here", { description: "Make room on the clip, or shorten this one." });
      return;
    }
    setEffectSel({ clipId, kind, id: copy });
    player.pause();
    seekOnAdd.current = { clipId, kind, id: copy };
  };
  const removeSelectedEffect = () => {
    if (!effectSel) return;
    const { clipId, kind, id } = effectSel;
    p.edit(kind === "zoom" ? "Remove zoom" : kind === "slow" ? "Remove slow motion" : "Remove freeze frame", (d) => removeEffect(d, clipId, kind, id));
    setEffectSel(null);
  };

  /** The source second under the playhead, when the playhead is in this clip. */
  const playheadIn = useCallback(
    (clip: HighlightClipItem) => {
      const snap = player.getSnapshot();
      const t = player.pictureTime();
      return snap.itemId === clip.id && t !== null && t >= clip.in && t <= clip.out ? t : null;
    },
    [player],
  );

  // Freezing a frame and drawing on it, with the playlist editor's own tools, on the whole picture.
  const draw = useDrawSession();
  const leagues = useLeagues();
  const [drawingClip, setDrawingClip] = useState<{ clipId: string; existing: boolean } | null>(null);
  const drawSource = drawingClip ? clipById.get(drawingClip.clipId)?.source : undefined;
  const startDraw = (clip: HighlightClipItem, existing: ClipDrawing | null, at?: number) => {
    player.pause();
    const t = existing?.t ?? at ?? playheadIn(clip) ?? Math.min(clip.out - 0.2, Math.max(clip.in + 0.2, (clip.source.anchorAt ?? clip.in) - 0.6));
    const file = matchById.get(clip.source.matchId)?.videoUrl;
    if (file) player.peek(clip.id, file, t);
    setSelected(clip.id);
    setFullFrame(true);
    draw.start(clip.id, existing ?? { id: newId(), t, hold: Math.max(HOLD_MIN, 2), shapes: [] });
    setDrawingClip({ clipId: clip.id, existing: !!existing });
  };
  const finishDraw = (opts: { remove?: boolean } = {}) => {
    const d = draw.end();
    const at = drawingClip;
    setDrawingClip(null);
    setFullFrame(false);
    if (!d || !at) return;
    if (opts.remove || d.shapes.length === 0) {
      if (at.existing) p.edit("Remove freeze frame", (doc) => removeDrawing(doc, at.clipId, d.id));
    } else {
      p.edit(at.existing ? "Change drawing" : "Freeze and draw", (doc) => upsertDrawing(doc, at.clipId, d));
      trackEvent("highlight_drawing_saved", { shapes: d.shapes.length });
    }
    const range = projectSequence.itemRange.get(at.clipId);
    if (range) player.seek(range[0]);
  };

  // The selected clip's graphic: which one it has now, and how each would read with nothing of the user's words.
  const clipGraphics = useMemo(() => {
    if (!doc || !selected || !clipById.has(selected)) return null;
    const ctx = { matchById, missingVideo: g.missingVideo, candidateByKey, lines };
    const overlayOf = (d: typeof doc) => {
      const seg = projectPlan(d, ctx).segments.find((x) => x.kind === "clip" && x.itemId === selected);
      return seg?.kind === "clip" ? seg.overlay : null;
    };
    const plain = setClipTexts(doc, selected, (clipById.get(selected)?.texts ?? []).filter((x) => x.role === "text"));
    const hook = overlayOf(setGraphic(plain, selected, "hook"));
    const label = overlayOf(setGraphic(plain, selected, "label"));
    const now = overlayOf(doc);
    return {
      graphic: (now?.kind ?? "none") as ClipGraphic,
      hook: hook?.kind === "hook" ? hook : null,
      label: label?.kind === "label" ? label : null,
    };
  }, [doc, selected, clipById, matchById, g.missingVideo, candidateByKey, lines]);

  const holdDrawing = useMemo(() => {
    const id = snapshot.holdDrawingId;
    if (!id || !snapshot.itemId) return null;
    return clipById.get(clipIdOf(snapshot.itemId))?.drawings?.find((d) => d.id === id) ?? null;
  }, [snapshot.holdDrawingId, snapshot.itemId, clipById]);

  const fill = () => {
    const all = [...candidateByKey.values()];
    p.edit("Add your next best plays", (d) => fillToTarget(d, all, (id) => matchById.get(id)?.syncPoint, highlightFramingEnabled(), newId));
  };
  const custom = doc?.preset === "custom";
  const canFill = !custom && [...candidateByKey.keys()].some((k) => !inProject.has(k));
  /** A playlist's video in 9:16: the clips that can follow their player and don't yet (asked for: each is a model call). */
  const followable = custom && vertical && highlightFramingEnabled() ? clips.filter((c) => c.source.playKey && candidateByKey.has(c.source.playKey) && c.crop.mode === "centre") : [];
  const followAll = followable.length
    ? () => {
        const ids = followable.map((c) => c.id);
        p.edit("Follow the players", (d) => ids.reduce((x, id) => setCrop(x, id, { mode: "pending" }), d));
      }
    : null;

  // How long each game's video is: how far a clip's end may be dragged.
  const [durations, setDurations] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    let cancelled = false;
    for (const m of projectGames) {
      if (!m.videoUrl || g.missingVideo.has(m.id) || durations.has(m.id)) continue;
      probeVideo(m.videoUrl)
        .then((probe) => !cancelled && setDurations((d) => new Map(d).set(m.id, probe.durationMs / 1000)))
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
    // Each game once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectGames, g.missingVideo]);

  /** The clip under the playhead cut in two there. */
  const split = useCallback(() => {
    const at = locate(projectSequence, player.time());
    if (!at || at.span.kind !== "play" || at.source === null) return;
    const itemId = at.span.itemId;
    const source = at.source;
    const second = newId();
    p.edit("Split clip", (d) => splitClip(d, itemId, source, second));
    setSelected(itemId);
    trackEvent("highlight_clip_split");
  }, [projectSequence, player, p]);

  // ── The Review view ──

  /** The other view: what only the timeline has (cutting, drawing, an effect on its own) is left first. */
  const changeView = (next: HighlightView) => {
    if (next === view) return;
    if (drawingClip) finishDraw();
    setCutting(null);
    setEffectSel(null);
    setViewState(next);
    setHighlightView(user?.id, next);
    trackEvent("highlight_view_changed", { view: next });
  };

  // Opened just after it was made (a suggestion on the Highlights page): it plays once, by itself.
  const playOnOpen = !!routeState?.play;
  useEffect(() => {
    if (!playOnOpen || autoplayed.has(projectId) || !p.settled || sequence !== projectSequence || projectSequence.duration <= 0) return;
    autoplayed.add(projectId);
    player.play();
  }, [playOnOpen, projectId, p.settled, sequence, projectSequence, player]);

  /** What an item is called in the Review list and its messages. */
  const itemName = useCallback(
    (item: HighlightClipItem | HighlightCardItem) => {
      if (item.kind === "card") return cardName(item);
      const pl = item.source.playKey ? playByKey.get(item.source.playKey) : undefined;
      return pl ? subjectPlayName(pl) : "Your cut";
    },
    [playByKey],
  );

  /** An item one place up or down the video. */
  const moveBy = (id: string, by: -1 | 1) => {
    const at = doc?.items.findIndex((i) => i.id === id) ?? -1;
    const item = at >= 0 ? doc?.items[at] : undefined;
    if (!item || at + by < 0 || at + by >= (doc?.items.length ?? 0)) return;
    p.edit(`Move ${itemName(item)}`, (d) => moveItem(d, id, at + by));
  };

  /** Out of the video, with an Undo on the message that puts it back where it was (not ⌘Z: other edits may follow). */
  const removeWithUndo = (id: string) => {
    const index = doc?.items.findIndex((i) => i.id === id) ?? -1;
    const item = index >= 0 ? doc?.items[index] : undefined;
    if (!item) return;
    const name = itemName(item);
    if (item.kind === "clip") remove(item);
    else removeCard(item);
    toast(`Removed ${name}`, {
      action: { label: "Undo", onClick: () => p.edit(`Put back ${name}`, (d) => (d.items.some((i) => i.id === id) ? d : addClip(d, item, index))) },
    });
  };

  const scoreOf = useCallback((k: string) => candidateByKey.get(k)?.score, [candidateByKey]);
  const reviewRows: ReviewRow[] = useMemo(() => {
    if (!doc) return [];
    const many = doc.games.length > 1;
    return doc.items.map((item): ReviewRow => {
      const range = projectSequence.itemRange.get(item.id);
      const length = range ? range[1] - range[0] : item.kind === "card" ? item.seconds : item.out - item.in;
      if (item.kind === "card") {
        return { id: item.id, kind: "card", name: cardName(item), detail: "Card", seconds: length, still: null, framing: null, canFrame: false, missing: false };
      }
      const pl = item.source.playKey ? playByKey.get(item.source.playKey) : undefined;
      const match = matchById.get(item.source.matchId);
      const missing = !match?.videoUrl || g.missingVideo.has(item.source.matchId);
      const clock = pl ? playClock(pl.anchor) : match ? cutClock(item, match.events) : null;
      const game = many && match ? `${match.homeTeam.name} – ${match.awayTeam.name}` : null;
      const at = clipPosterTime(item);
      const busy = !!item.source.playKey && framing.framing.has(item.source.playKey);
      const crop = item.crop;
      const status: ReviewRow["framing"] = !vertical
        ? null
        : busy
          ? { label: "Following…", attention: false, busy: true }
          : crop.mode === "auto" && (crop.check || crop.shotMissing)
            ? { label: "Check framing", attention: true, busy: false }
            : crop.mode === "centre" && crop.reason === "failed"
              ? { label: "Couldn't follow. Centred", attention: false, busy: false }
              : null;
      return {
        id: item.id,
        kind: "clip",
        name: pl ? subjectPlayName(pl) : "Your cut",
        detail: [clock, game].filter(Boolean).join(" · ") || null,
        seconds: length,
        still: missing || !match?.videoUrl ? null : { path: match.videoUrl, at, crop: vertical ? { cx: cxAt(clipKeyframes(item), at), w: CROP_W } : null },
        framing: status,
        canFrame: vertical && !missing,
        missing,
      };
    });
  }, [doc, projectSequence, playByKey, matchById, g.missingVideo, framing.framing, vertical]);

  const morePlays = useMemo(() => {
    if (!doc || doc.preset === "custom") return [];
    const many = doc.games.length > 1;
    const usable = (id: string) => {
      const m = matchById.get(id);
      return !!m?.videoUrl && !!m.syncPoint && !g.missingVideo.has(id);
    };
    return nextBestPlays(doc, [...playsByGame.values()].flat(), (pl) => usable(pl.matchId), 5).map((pl) => {
      const m = matchById.get(pl.matchId);
      return { key: pl.key, name: subjectPlayName(pl), detail: [playClock(pl.anchor), many && m ? `${m.homeTeam.name} – ${m.awayTeam.name}` : null].filter(Boolean).join(" · ") };
    });
  }, [doc, playsByGame, matchById, g.missingVideo]);

  useUnstickClicks();
  const zoomKeys = useRef<TimelineZoomKeys>(null);
  const panels = usePanelWidths();
  useKeyScope("highlight-project");
  // Space plays and pauses wherever focus is on the page (key-scope.ts), not only when nothing has it.
  useSpaceToPlay("highlight-project", () => player.toggle());
  useHotkeys("highlight-project", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      let done = false;
      if (k === "z") done = e.shiftKey ? p.redo() : p.undo();
      else if (k === "y" && !IS_MACOS && !e.shiftKey) done = p.redo();
      else if (k === "d" && effectSel && !cutting) {
        duplicateSelectedEffect();
        done = true;
      } else if (k === "d" && selected && !cutting) {
        duplicate(selected);
        done = true;
      } else if (k === "b" && !cutting && !review) {
        split();
        done = true;
      }
      if (done) e.preventDefault();
      return;
    }
    // ⌥↑ / ⌥↓: the selected clip or card one place up or down (the Review list's keys; the timeline's too).
    if (e.altKey && !mod && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      if (selected && selected !== MUSIC_ID && !cutting) {
        e.preventDefault();
        moveBy(selected, e.key === "ArrowUp" ? -1 : 1);
      }
      return;
    }
    if (e.altKey || mod) return;
    const t = player.time();
    switch (e.key) {
      case "k":
      case "K":
        player.pause();
        return;
      case "l":
      case "L":
        player.play();
        return;
      case "s":
      case "S":
        if (!cutting && !review) split();
        return;
      case "j":
      case "J":
        // WebKit can't play backwards: J steps back a second.
        player.pause();
        player.seek(t - 1);
        return;
      case "ArrowLeft":
      case "ArrowRight": {
        e.preventDefault();
        player.pause();
        player.seek(t + (e.shiftKey ? 1 : FRAME) * (e.key === "ArrowLeft" ? -1 : 1));
        return;
      }
      case "ArrowUp":
      case "ArrowDown": {
        const all = doc?.items ?? [];
        if (cutting || all.length === 0) return;
        e.preventDefault();
        const at = selected ? all.findIndex((c) => c.id === selected) : -1;
        const next = e.key === "ArrowUp" ? Math.max(0, at - 1) : Math.min(all.length - 1, at + 1);
        select(all[next].id);
        return;
      }
      case "i":
      case "I":
        if (cutting) setCutting({ ...cutting, added: null, from: t, to: cutting.to !== null && cutting.to <= t ? null : cutting.to });
        return;
      case "o":
      case "O":
        if (cutting) setCutting({ ...cutting, added: null, to: t, from: cutting.from !== null && cutting.from >= t ? null : cutting.from });
        return;
      case "z":
      case "Z":
        if (cutting || framingSequence || draw.session || review) return;
        // Shift+Z shows the whole timeline (Final Cut's key); Z alone zooms the picture at the playhead.
        if (e.shiftKey) zoomKeys.current?.fit();
        else addZoom();
        return;
      // The timeline's zoom, around the playhead: + (= on a US keyboard) and −.
      case "+":
      case "=":
      case "-":
        if (cutting || review) return;
        e.preventDefault();
        if (e.key === "-") zoomKeys.current?.zoomOut();
        else zoomKeys.current?.zoomIn();
        return;
      case "Backspace":
      case "Delete":
        if (effectSel && !cutting) {
          e.preventDefault();
          removeSelectedEffect();
        } else if (musicSelected && !cutting) {
          e.preventDefault();
          p.edit("Remove music", (d) => setMusic(d, null));
        } else if (review && (selectedClip || selectedCard) && !framingSequence) {
          e.preventDefault();
          removeWithUndo((selectedClip ?? selectedCard)!.id);
        } else if (selectedClip && !cutting) {
          e.preventDefault();
          remove(selectedClip);
        } else if (selectedCard && !cutting) {
          e.preventDefault();
          removeCard(selectedCard);
        }
        return;
      case "Escape":
        if (effectSel && !drawingClip) setEffectSel(null);
        else if (drawingClip) finishDraw();
        else if (cutting) setCutting(null);
        else if (fullFrame) setFullFrame(false);
        else setSelected(null);
        return;
    }
  });

  const renderable = plan?.segments.filter((s) => s.kind === "clip").length ?? 0;
  const canCreate = renderable > 0 && !making;
  const blockedBy = renderable === 0 ? (clips.length === 0 ? "Add plays to the video first" : "The games' videos aren't on this computer") : undefined;
  const watermark = highlightWatermark(activeOrgPlan, getExportWatermarkDisabled());

  // A playlist's video is that playlist's export: on a plan without export, the same sheet the playlist shows.
  const { access: playerAccess, playerMode } = usePlayerAccess();
  const [upsell, setUpsell] = useState<"save" | "send" | null>(null);
  const exportAllowed = highlightExportAllowed(doc?.preset ?? "", activeOrgPlan, playerAccess);

  const sendToPhone = async () => {
    if (!canCreate || !plan) return;
    if (!exportAllowed) return setUpsell("send");
    player.pause();
    try {
      const segments = await planSegments(plan);
      setSending({ name: p.title, segments, watermark, music: plan.music });
    } catch (e) {
      Sentry.captureException(e, { tags: { feature: "highlights", step: "send" } });
      toast.error("Couldn't send the video", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const create = async () => {
    if (!canCreate || !plan) return;
    if (!exportAllowed) return setUpsell("save");
    player.pause();
    const stop = new AbortController();
    stopRef.current = stop;
    setMaking({ progress: null, saving: false });
    try {
      const segments = await planSegments(plan);
      const path = await saveHighlightVideo({
        segments,
        title: p.title,
        watermark,
        vertical,
        hardCuts: plan.hardCuts,
        music: plan.music,
        opts: {
          signal: stop.signal,
          onPathChosen: () => setMaking({ progress: null, saving: true }),
          onProgress: (progress) => setMaking({ progress, saving: true }),
        },
      });
      if (path) {
        trackEvent("highlight_rendered", { ...(doc ? projectUsage(doc) : {}), clips: renderable, seconds: Math.round(plan.seconds), watermark, preset: doc?.preset });
        setMade(path);
      }
    } catch (e) {
      if (isExportCancelled(e)) toast("Video stopped");
      else {
        Sentry.captureException(e, { tags: { feature: "highlights", step: "render" } });
        toast.error("Couldn't make the video", { description: e instanceof Error ? e.message : String(e) });
      }
    } finally {
      setMaking(null);
      stopRef.current = null;
    }
  };

  const deleteProject = async () => {
    if (!doc || !activeOrgId) return;
    const kept = { title: p.title, content: doc };
    try {
      await deleteHighlightProject(projectId);
      forgetHighlightProject(projectId);
      trackEvent("highlight_project_deleted");
      navigate("/highlights");
      toast(`Deleted “${kept.title}”`, {
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await createHighlightProject({ id: projectId, orgId: activeOrgId, title: kept.title, content: kept.content });
              navigate(`/highlights/${projectId}`);
            } catch (err) {
              Sentry.captureException(err, { tags: { feature: "highlights", step: "undelete" } });
              toast.error("Couldn't bring the highlight back");
            }
          },
        },
      });
    } catch (err) {
      Sentry.captureException(err, { tags: { feature: "highlights", step: "delete" } });
      toast.error("Couldn't delete the highlight");
    }
  };

  const cuts = useMemo(() => (doc ? cutsByGame(doc) : new Map<string, HighlightClipItem[]>()), [doc]);
  const panelGames: PlaysPanelGame[] = useMemo(
    () =>
      projectGames.map((m) => ({
        id: m.id,
        title: `${m.homeTeam.name} – ${m.awayTeam.name}`,
        plays: playsByGame.get(m.id) ?? [],
        cuts: (cuts.get(m.id) ?? []).map((c) => ({ id: c.id, at: cutClock(c, m.events), seconds: c.out - c.in })),
        usable: !!m.videoUrl && !!m.syncPoint && !g.missingVideo.has(m.id),
      })),
    [projectGames, playsByGame, cuts, g.missingVideo],
  );
  // What of the game being cut from is in the video already: marked on its scrubber.
  const cutUsed = useMemo(() => (doc && cutting ? usedStretches(doc, cutting.matchId) : undefined), [doc, cutting]);

  // The Effects lane under each clip on the timeline.
  const laneActions: EffectsLaneActions = {
    onSlows: (clipId, slows) => p.edit("Slow motion", (d) => setSlows(d, clipId, slows)),
    onSlowClick: (clipId, slowId) => selectEffect(clipId, "slow", slowId),
    onFreezeMove: (clipId, drawing) => p.edit("Move freeze frame", (d) => upsertDrawing(d, clipId, drawing)),
    onFreezeOpen: (clipId, drawing) => selectEffect(clipId, "freeze", drawing.id),
    onFreezeEdit: (clipId, drawing) => {
      const clip = clipById.get(clipId);
      if (clip) startDraw(clip, drawing);
    },
    onZoom: (clipId, z) => changeZoom(clipId, z),
    onPeek: (clipId, t) => {
      const clip = clipById.get(clipId);
      const file = clip ? matchById.get(clip.source.matchId)?.videoUrl : undefined;
      if (clip && file) {
        player.pause();
        player.peek(clip.id, file, Math.min(clip.out - 0.04, Math.max(clip.in, t)));
      }
    },
    // Let go: the playhead on the frame that was showing (after the edit lands, so slowed stretches count).
    onPeekEnd: (clipId, t) => {
      window.setTimeout(() => {
        const clip = clipById.get(clipId);
        if (clip) seekSource(clip, t);
      }, 0);
    },
    onZoomSelect: (clipId, zoomId) => selectEffect(clipId, "zoom", zoomId),
    onAdd: (clipId, kind, t) => {
      const clip = clipById.get(clipId);
      if (!clip) return;
      if (kind === "freeze") {
        startDraw(clip, null, t);
        return;
      }
      if (kind === "zoom") {
        const z = newZoom(clip.zooms, t, { start: clip.in, end: clip.out }, newId());
        if (!z) return;
        p.edit("Zoom in", (d) => setZoom(d, clipId, z.id, z));
        trackEvent("highlight_zoom_added");
        setSelected(clipId);
        setEffectSel({ clipId, kind: "zoom", id: z.id });
        player.pause();
        // At its middle, fully in: what it does shows straight away.
        seekSource(clip, (z.from + z.to) / 2);
        return;
      }
      const hit = slowAtPlayhead(clip.slows ?? [], t, clip.in, clip.out, newId);
      if (hit?.created) p.edit("Slow motion", (d) => setSlows(d, clipId, [...(clip.slows ?? []), hit.open]));
      setSelected(clipId);
      if (hit) {
        setEffectSel({ clipId, kind: "slow", id: hit.open.id });
        seekSource(clip, hit.open.t);
      }
    },
  };

  const inspector = () => {
    if (!doc) return null;
    if (musicSelected && doc.music) {
      return <MusicInspector music={doc.music} onMusic={(m, label) => p.edit(label, (d) => setMusic(d, m))} onBack={() => setSelected(null)} />;
    }
    if (selectedCard) {
      return (
        <CardInspector
          item={selectedCard}
          onCard={(card) => p.edit("Change card", (d) => setCard(d, selectedCard.id, card))}
          onSeconds={(s) => p.edit("Card length", (d) => setCardSeconds(d, selectedCard.id, s))}
          onDuplicate={() => duplicate(selectedCard.id)}
          onRemove={() => removeCard(selectedCard)}
          onBack={() => setSelected(null)}
        />
      );
    }
    if (!selectedClip) {
      const hasIntro = doc.items.some((i) => i.kind === "card" && i.card.type === "intro");
      return (
        <VideoInspector
          doc={doc}
          seconds={seconds}
          clips={clips.length}
          onFill={fill}
          canFill={canFill}
          onFormat={(f) => {
            setFullFrame(false);
            p.edit(f === "16:9" ? "Make it wide" : "Make it vertical", (d) => setFormat(d, f));
            trackEvent("highlight_format_changed", { format: f });
          }}
          onAddIntro={doc.subject.kind === "player" && !hasIntro ? () => addCard("intro") : null}
          onAddPotg={doc.subject.kind === "player" && !doc.items.some((i) => i.kind === "card" && i.card.type === "potg") ? () => addCard("potg") : null}
          onAddResult={!doc.items.some((i) => i.kind === "card" && i.card.type === "result") ? () => addCard("result") : null}
          onAddText={() => addCard("text")}
          onLabels={(on) => p.edit(on ? "Labels on" : "Labels off", (d) => setLabels(d, on))}
          onFollowAll={followAll}
        >
          <VideoSoundSection
            gameVolume={doc.audio.gameVolume}
            music={doc.music}
            onGameVolume={(v) => p.edit("Game sound", (d) => setGameVolume(d, v))}
            onMusic={(m, label) => {
              p.edit(label, (d) => setMusic(d, m));
              if (m && !doc.music) trackEvent("highlight_music_added");
            }}
          />
        </VideoInspector>
      );
    }
    const pl = selectedClip.source.playKey ? playByKey.get(selectedClip.source.playKey) : undefined;
    const match = matchById.get(selectedClip.source.matchId);
    const gameTitle = match ? `${match.homeTeam.name} – ${match.awayTeam.name}` : null;
    const clipTitle = pl ? subjectPlayName(pl) : (match && cutClock(selectedClip, match.events)) || "Your cut";
    if (effectSel && effectExists && effectSel.clipId === selectedClip.id) {
      const clipId = selectedClip.id;
      return (
        <EffectInspector
          clip={selectedClip}
          clipTitle={clipTitle}
          kind={effectSel.kind}
          id={effectSel.id}
          onBack={() => setEffectSel(null)}
          onZoom={(z) => changeZoom(clipId, z)}
          onSlows={(slows) => p.edit("Slow motion", (d) => setSlows(d, clipId, slows))}
          onDrawing={(dr) => p.edit("Freeze frame", (d) => upsertDrawing(d, clipId, dr))}
          onEditDrawing={(dr) => startDraw(selectedClip, dr)}
          onDuplicate={duplicateSelectedEffect}
          onRemove={removeSelectedEffect}
        />
      );
    }
    return (
      <ClipInspector
        clip={selectedClip}
        title={pl ? subjectPlayName(pl) : "Your cut"}
        subtitle={[pl ? playClock(pl.anchor) : match ? cutClock(selectedClip, match.events) : null, gameTitle].filter(Boolean).join(" · ") || null}
        framing={!!selectedClip.source.playKey && framing.framing.has(selectedClip.source.playKey)}
        canFrame={!!pl?.candidate && highlightFramingEnabled()}
        vertical={vertical}
        onTrim={(ends) => p.edit("Change the length", (d) => trimClip(d, selectedClip.id, ends))}
        onFullFrame={() => openFraming(selectedClip.id)}
        onCentre={() => p.edit("Centre the window", (d) => setCrop(d, selectedClip.id, { mode: "centre" }))}
        onFrameAgain={() => p.edit("Follow the player", (d) => setCrop(d, selectedClip.id, { mode: "pending" }))}
        onDuplicate={() => duplicate(selectedClip.id)}
        onRemove={() => remove(selectedClip)}
        onBack={() => setSelected(null)}
        own={doc.subject.kind === "player" && activeOrgIsPersonal}
      >
        <EffectsSection
          clip={selectedClip}
          playheadAt={() => playheadIn(selectedClip)}
          onSlows={(slows) => p.edit("Slow motion", (d) => setSlows(d, selectedClip.id, slows))}
          onReplay={(r) => {
            p.edit(r ? "Slow-mo replay" : "Remove replay", (d) => setReplay(d, selectedClip.id, r && r.to <= r.from ? defaultReplay(selectedClip) : r));
            // Switched on: the playhead to the replay's start, to watch it.
            if (r && !selectedClip.replay) seekOnAdd.current = { item: replayId(selectedClip.id) };
          }}
          onDraw={(existing) => startDraw(selectedClip, existing)}
          onAddZoom={addZoom}
          onSelectEffect={(kind, id) => selectEffect(selectedClip.id, kind, id)}
        />
        <TextSection
          clip={selectedClip}
          graphics={clipGraphics}
          playheadAt={() => playheadIn(selectedClip)}
          onGraphic={(gr) =>
            p.edit(gr === "none" ? "No text on the clip" : gr === "hook" ? "Name and stats" : "Play label", (d) => setGraphic(d, selectedClip.id, gr))
          }
          onTexts={(texts) => p.edit("Change text", (d) => setClipTexts(d, selectedClip.id, texts))}
        />
        <ClipSoundSection clip={selectedClip} onSound={(sound) => p.edit("Clip sound", (d) => setClipSound(d, selectedClip.id, sound))} />
      </ClipInspector>
    );
  };

  const cutBar = cutting && (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-fill-1 px-3 py-2 text-sm" role="group" aria-label="Cut from the game">
      <span className="min-w-0 flex-1 truncate" aria-live="polite">
        {cutting.added ? (
          <>
            <span className="font-medium">Added {cutting.added.label}</span>
            <span className="text-muted-foreground nums"> · {formatLength(cutting.added.seconds)}</span>
          </>
        ) : (
          <>
            Cutting from <span className="font-medium">{cutting.title}</span>
            <span className="text-muted-foreground nums">
              {cutting.from !== null ? ` · from ${clockText(cutting.from)}` : ""}
              {cutting.to !== null ? ` to ${clockText(cutting.to)}` : ""}
            </span>
          </>
        )}
      </span>
      <Button variant="ghost" size="sm" onClick={() => setCutting({ ...cutting, added: null, from: player.time() })}>Start here <Kbd>I</Kbd></Button>
      <Button variant="ghost" size="sm" onClick={() => setCutting({ ...cutting, added: null, to: player.time() })}>End here <Kbd>O</Kbd></Button>
      <Button size="sm" onClick={addCut}>Add clip</Button>
      <Button variant="outline" size="sm" onClick={() => setCutting(null)}>Done</Button>
    </div>
  );

  const body = () => {
    if (p.status === "missing") {
      return <EmptyState title="This highlight isn't here" body="It was deleted, or it belongs to another account." action={<Button asChild variant="outline"><Link to="/highlights">Back to highlights</Link></Button>} />;
    }
    if (p.status === "error") {
      return <EmptyState title="Couldn't open the highlight" body="Check your connection and try again." action={<Button variant="outline" onClick={() => window.location.reload()}>Try again</Button>} />;
    }
    if (!doc || g.loading) {
      return <div className="m-6 h-64 animate-pulse rounded-xl bg-fill-1" aria-busy="true" />;
    }
    // One grid for both views, the preview always its second child: switching keeps the same element, its stage and
    // the video in it. In Review, framing a clip gives the whole width to the picture.
    const own = activeOrgIsPersonal;
    // The side panels as wide as they were dragged (use-panel-widths.ts), the preview taking the rest.
    const listOnly = review && !framingSequence;
    const [reviewList] = listOnly ? panels.shown(["review-list"]) : [0];
    const [timelinePlays, timelineInspector] = review ? [0, 0] : panels.shown(["timeline-plays", "timeline-inspector"]);
    const columns = review
      ? framingSequence
        ? "minmax(0,1fr)"
        : `${reviewList}px minmax(0,1fr)`
      : `${timelinePlays}px minmax(0,1fr) ${timelineInspector}px`;
    return (
      <div
        ref={panels.ref}
        data-view={view}
        style={{ gridTemplateColumns: columns }}
        className={cn("grid min-h-0 flex-1", review ? "grid-rows-[minmax(0,1fr)]" : "grid-rows-[minmax(0,1fr)_auto]")}
      >
        {!review ? (
          <aside className="relative min-h-0 border-r border-separator">
            <PanelEdge
              label="Resize the plays"
              side="left"
              width={timelinePlays}
              min={PANEL_LIMITS["timeline-plays"].min}
              max={panels.maxFor("timeline-plays", timelineInspector)}
              onWidth={(w, done) => panels.setWidth("timeline-plays", w, done)}
              onReset={() => panels.setWidth("timeline-plays", PANEL_LIMITS["timeline-plays"].default, true)}
            />
            <PlaysPanel
              games={panelGames}
              withPlayer={doc.subject.kind !== "player"}
              inProject={inProject}
              onAdd={add}
              onShow={(pl) => {
                const clip = clips.find((c) => c.source.playKey === pl.key);
                if (clip) select(clip.id);
              }}
              onCut={(id) => void startCutting(id)}
              onShowCut={(id) => {
                setCutting(null);
                select(id);
                revealItem(id);
              }}
            />
          </aside>
        ) : framingSequence ? null : (
          <aside className="relative min-h-0 border-r border-separator">
            <PanelEdge
              label="Resize the list"
              side="left"
              width={reviewList}
              min={PANEL_LIMITS["review-list"].min}
              max={panels.maxFor("review-list", 0)}
              onWidth={(w, done) => panels.setWidth("review-list", w, done)}
              onReset={() => panels.setWidth("review-list", PANEL_LIMITS["review-list"].default, true)}
            />
            <ReviewPanel
              title={own && doc.subject.kind === "player" ? "In your video" : "In the video"}
              rows={reviewRows}
              clips={clips.length}
              seconds={plan?.seconds ?? seconds}
              vertical={vertical}
              selected={selected}
              playing={snapshot.itemId ? clipIdOf(snapshot.itemId) : null}
              onSelect={select}
              onRemove={removeWithUndo}
              onMove={moveBy}
              onReorder={(ids) => p.edit("Move clip", (d) => reorderItems(d, ids))}
              onFraming={openFraming}
              moreTitle={own ? "More of your plays" : "More plays"}
              more={morePlays}
              onAdd={(key) => {
                const pl = playByKey.get(key);
                if (pl) add(pl);
              }}
              settings={{ labels: labelRules(doc).labels, replay: clips.length > 0 ? bestReplayOn(doc, scoreOf) : null, sound: gameSoundOn(doc) }}
              replayLabel={own && doc.subject.kind === "player" ? "Your best play again, slowed down" : "The best play again, slowed down"}
              onLabels={(on) => p.edit(on ? "Text on plays" : "No text on plays", (d) => setLabels(d, on))}
              onReplay={(on) => {
                const best = bestClipId(doc, scoreOf);
                p.edit(on ? "Slow-mo replay" : "Remove replay", (d) => setBestReplay(d, on, scoreOf));
                // Switched on: the playhead to the replay, to watch what it adds.
                if (on && best) seekOnAdd.current = { item: replayId(best) };
              }}
              onSound={(on) => p.edit(on ? "Game sound on" : "Game sound off", (d) => setGameSound(d, on))}
              onFollowAll={followAll}
            />
          </aside>
        )}
        <main
          className={cn("min-h-0 min-w-0", review ? "p-4" : "p-3")}
          aria-label="Preview"
          // The space around the picture is empty space too: a click there shows the whole video's settings.
          onPointerDown={(e) => {
            if (e.target === e.currentTarget && !aside) setSelected(null);
          }}
        >
          <ProjectPreview
            player={player}
            videos={videos}
            snapshot={snapshot}
            sequence={sequence}
            format={cutting ? "16:9" : doc.format === "16:9" ? "16:9" : "9:16"}
            fullFrame={fullFrame && !cutting}
            onFullFrame={
              cutting || draw.session
                ? undefined
                : (on) => {
                    if (!on) closeFraming();
                    else {
                      const at = snapshot.itemId ? clipIdOf(snapshot.itemId) : selected;
                      const clip = (at && clipById.get(at)) || (selected && clipById.get(selected)) || clips[0];
                      if (clip) openFraming(clip.id);
                    }
                  }
            }
            keyframesOf={keyframesOf}
            zoomsOf={
              aside
                ? undefined
                : (seqId) => {
                    const clip = clipById.get(clipIdOf(seqId));
                    if (!clip?.zooms?.length) return undefined;
                    // Held at the edges of what plays: the clip, or its replay (as the export's segmentZooms).
                    const replay = seqId !== clip.id ? clip.replay : undefined;
                    return heldZooms(clip.zooms, replay?.from ?? clip.in, replay?.to ?? clip.out);
                  }
            }
            zoomPeek={zoomPeek}
            stageOverlay={
              selectedZoom && zoomSel && !aside && snapshot.itemId && clipIdOf(snapshot.itemId) === zoomSel.clipId ? (
                <ZoomPoint key={selectedZoom.id} zoom={selectedZoom} peek={zoomPeek} onCommit={(pt) => changeZoom(zoomSel.clipId, { ...selectedZoom, ...pt })} />
              ) : undefined
            }
            bridgeStill={bridgeStill}
            images={aside ? NO_IMAGES : images}
            textImages={aside ? NO_TEXTS : textImages}
            holdDrawing={aside ? null : holdDrawing}
            drawOverlay={
              framingSequence ? (
                <FramingOverlay editor={framer} />
              ) : draw.session ? (
                <DrawOverlay
                  session={draw.session}
                  match={drawSource ? matchById.get(drawSource.matchId) : undefined}
                  eventId={drawSource?.anchorEventId ?? null}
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
              ) : undefined
            }
            watermark={!aside && watermark}
            onReframe={aside ? undefined : onReframe}
            marks={cutting ? { from: cutting.from, to: cutting.to, used: cutUsed } : undefined}
            below={
              framingSequence ? (
                <FramingBar editor={framer} onDone={closeFraming} />
              ) : draw.session ? (
                <DrawBar
                  session={draw.session}
                  match={drawSource ? matchById.get(drawSource.matchId) : undefined}
                  eventId={drawSource?.anchorEventId ?? null}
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
              ) : (
                cutBar
              )
            }
            startGlyph={review}
          />
        </main>
        {!review && (
          <aside className="relative min-h-0 border-l border-separator">
            <div className="h-full overflow-y-auto">{inspector()}</div>
            <PanelEdge
              label="Resize the inspector"
              side="right"
              width={timelineInspector}
              min={PANEL_LIMITS["timeline-inspector"].min}
              max={panels.maxFor("timeline-inspector", timelinePlays)}
              onWidth={(w, done) => panels.setWidth("timeline-inspector", w, done)}
              onReset={() => panels.setWidth("timeline-inspector", PANEL_LIMITS["timeline-inspector"].default, true)}
            />
          </aside>
        )}
        {!review && <div className="col-span-3 border-t border-separator">
          {doc.items.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">No clips in the video. Add plays from the list on the left.</p>
          ) : (
            <Timeline
              items={doc.items}
              sequence={projectSequence}
              player={player}
              // An effect selected on its own: its clip shows as not selected.
              selected={effectSel && effectExists ? null : selected}
              playing={!aside && snapshot.itemId ? clipIdOf(snapshot.itemId) : null}
              vertical={vertical}
              matchById={matchById}
              missingVideo={g.missingVideo}
              playOf={(k) => (k ? playByKey.get(k) : undefined)}
              framing={framing.framing}
              sourceDuration={(id) => durations.get(id)}
              inactive={aside}
              music={doc.music}
              videoSeconds={plan?.seconds ?? 0}
              musicSelected={musicSelected}
              onSelectMusic={() => setSelected(MUSIC_ID)}
              onMusicPlace={(next, label) => p.edit(label, (d) => setMusicRange(d, plan?.seconds ?? 0, next))}
              onMusicFades={(f) => doc.music && p.edit("Song fades", (d) => (d.music ? setMusic(d, { ...d.music, ...f }) : d))}
              reveal={reveal}
              effectSelected={effectSel && effectExists ? effectSel.id : null}
              effects={laneActions}
              onSelect={(id) => {
                setSelected(id);
                setEffectSel(null);
              }}
              onDeselect={() => setSelected(null)}
              onFraming={openFraming}
              onReorder={(ids) => p.edit("Move clip", (d) => reorderItems(d, ids))}
              onTrim={(id, ends) => p.edit("Trim clip", (d) => trimClip(d, id, ends))}
              onReplay={(id, [from, to]) => {
                const r = clipById.get(id)?.replay;
                if (r) p.edit("Change the replay", (d) => setReplay(d, id, { ...r, from, to }));
              }}
              onSplit={split}
              zoomKeys={zoomKeys}
            />
          )}
        </div>}
      </div>
    );
  };

  const unsaved = p.saveState === "failed" || p.saveState === "conflict";
  return (
    <Page>
      <Toolbar
        variant="static"
        back={HIGHLIGHTS_FALLBACK}
        title={p.title || "Highlight"}
        subtitle={
          unsaved ? (
            "Not saved"
          ) : doc?.origin ? (
            // A playlist's video says where it came from, and goes back there.
            <Link to="/playlists" state={{ restore: { playlistId: doc.origin.id } }} className="min-w-0 truncate hover:text-foreground hover:underline">
              {p.title === doc.origin.name ? "From the playlist" : `From ${doc.origin.name}`}
            </Link>
          ) : undefined
        }
        leading={doc && p.status === "ready" ? <HighlightViewSwitch value={view} onChange={changeView} /> : undefined}
        compactBelow="auto"
        actions={
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!p.canUndo} onClick={() => p.undo()}>
                  <Undo2 />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{p.undoLabel ? `Undo: ${p.undoLabel}` : "Undo"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!p.canRedo} onClick={() => p.redo()}>
                  <Redo2 />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{p.redoLabel ? `Redo: ${p.redoLabel}` : "Redo"}</TooltipContent>
            </Tooltip>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="More">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename…</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={() => void deleteProject()}>Delete highlight</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {/* One primary action: the phone for a player's own video, the file for a club's. */}
            <ToolbarAction label={blockedBy ?? "Send to phone"}>
              {(compact) => (
                <Button variant={activeOrgIsPersonal ? "default" : "ghost"} size={compact ? "icon-sm" : "default"} aria-label="Send to phone" disabled={!canCreate} onClick={() => void sendToPhone()} title={compact ? undefined : blockedBy}>
                  <Smartphone />
                  {!compact && "Send to phone"}
                </Button>
              )}
            </ToolbarAction>
            <ToolbarAction label={blockedBy ?? "Save video"}>
              {(compact) => (
                <Button variant={activeOrgIsPersonal ? "ghost" : "default"} size={compact ? "icon-sm" : "default"} aria-label="Save video" disabled={!canCreate} onClick={() => void create()} title={compact ? undefined : blockedBy}>
                  <Download />
                  {!compact && "Save video"}
                </Button>
              )}
            </ToolbarAction>
          </>
        }
      />
      {body()}
      {making?.saving && (
        <Dialog open onOpenChange={() => {}}>
          <DialogContent className="max-w-sm" onInteractOutside={(e) => e.preventDefault()}>
            <DialogHeader>
              <DialogTitle>Making your video</DialogTitle>
              <DialogDescription className="nums">
                {making.progress?.phase === "stitching"
                  ? "Putting the clips together…"
                  : making.progress
                    ? `${making.progress.done} of ${making.progress.total} parts done`
                    : "Starting…"}
              </DialogDescription>
            </DialogHeader>
            <ProgressBar percent={making.progress ? (making.progress.phase === "stitching" ? 95 : (90 * making.progress.done) / Math.max(1, making.progress.total)) : null} />
            <DialogFooter>
              <Button variant="outline" onClick={() => stopRef.current?.abort()}>Stop</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {made && <MadeDialog path={made} vertical={vertical} onClose={() => setMade(null)} onSend={() => { setMade(null); void sendToPhone(); }} />}
      <SendToPhoneDialog
        open={!!sending}
        onClose={() => setSending(null)}
        playlist={sending ? { id: null, name: sending.name } : null}
        segments={sending?.segments ?? []}
        preRoll={0}
        postRoll={0}
        isSelection={false}
        vertical={vertical}
        highlight={sending ? { watermark: sending.watermark, savedRender, music: sending.music } : undefined}
      />
      <PurchaseSheet
        open={!!upsell && playerMode}
        onClose={() => setUpsell(null)}
        title={upsell === "send" ? "Send the video to your phone" : "Save the video as an MP4"}
        surface={upsell === "send" ? "send_to_phone" : "export_playlist"}
        game={null}
        analyticsFeature={upsell === "send" ? "send_to_phone" : "export_playlist"}
        onPurchased={() => setUpsell(null)}
      />
      <UpgradeDialog
        open={!!upsell && !playerMode}
        onClose={() => setUpsell(null)}
        featureName={upsell === "send" ? "Send the video to your phone" : "Save the video as an MP4"}
        analyticsFeature={upsell === "send" ? "send_to_phone" : "export_playlist"}
      />
      {renaming && <RenameDialog title={p.title} onClose={() => setRenaming(false)} onSave={(t) => { setRenaming(false); void p.rename(t); }} />}
    </Page>
  );
}
