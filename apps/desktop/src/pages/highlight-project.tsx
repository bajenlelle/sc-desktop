/**
 * One highlight, open (2026-12-02, the highlight editor, step 2): its clips as a row of tiles in the video's
 * order, the other plays of its games to add, and the video made from it.
 *
 * Everything here edits the saved project (lib/use-highlight-project.ts): add, remove, move and frame a clip, each
 * a step of ⌘Z / ⇧⌘Z, saved a moment later. Clips are framed with Claude as they come (lib/use-project-framing.ts)
 * and are centred until then; nothing waits for the framing. The timeline editor replaces the row in step 5.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { Reorder } from "framer-motion";
import { AlertTriangle, MoreHorizontal, Pause, Play, Plus, Redo2, RotateCcw, Smartphone, Sparkles, Undo2, X } from "lucide-react";
import { cropWidthFrac, cxAt, type CropKeyframe } from "@scoutable/shared/lib/crop-path";
import { playClock } from "@scoutable/shared/lib/events";
import { isExportCancelled, type ExportProgress } from "@scoutable/shared/lib/export-progress";
import { myGames } from "@scoutable/shared/lib/highlight-games";
import type { HighlightCandidate } from "@scoutable/shared/lib/highlight-picks";
import {
  addClip,
  clipFromCandidate,
  clipKeyframes,
  playKeysInProject,
  projectSeconds,
  removeItem,
  reorderItems,
  retryFraming,
  setCrop,
  type HighlightClipItem,
} from "@scoutable/shared/lib/highlight-project";
import { highlightWatermark } from "@scoutable/shared/lib/player-access";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { CropOverlay, upsertKeyframe } from "@/components/crop-editor";
import { EmptyState } from "@/components/empty-state";
import { formatLength, MadeDialog, playName, scoreLine } from "@/components/highlight/highlight-parts";
import { SendToPhoneDialog } from "@/components/send-to-phone-dialog";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { VideoPlayer } from "@/components/video-player";
import { trackEvent } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import type { ExportSegment } from "@/lib/export";
import { buildHighlightSegments, createHighlightVideo, type HighlightClipInput } from "@/lib/highlight-create";
import { createHighlightProject, deleteHighlightProject } from "@/lib/highlight-projects-db";
import { useHighlightStill } from "@/lib/highlight-stills";
import { useHotkeys, useKeyScope } from "@/lib/key-scope";
import { usePageTitle } from "@/lib/nav-history";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { getExportWatermarkDisabled } from "@/lib/prefs";
import { Sentry } from "@/lib/sentry";
import { streamFileSrc } from "@/lib/stream";
import { useHighlightGames } from "@/lib/use-highlight-games";
import { forgetHighlightProject, useHighlightProject } from "@/lib/use-highlight-project";
import { useProjectFraming } from "@/lib/use-project-framing";
import { cn } from "@/lib/utils";
import { RenameDialog } from "@/pages/highlights";

const CROP_W = cropWidthFrac(1920, 1080);
const HIGHLIGHTS_FALLBACK = { label: "Highlights", path: "/highlights" };
const IS_MACOS = navigator.userAgent.includes("Mac");

/** Where a clip's tile still is taken: just before its play, inside the clip. */
const stillAt = (c: HighlightClipItem) => Math.min(c.out - 0.05, Math.max(c.in, (c.source.anchorAt ?? (c.in + c.out) / 2) - 0.8));

export function HighlightProjectPage() {
  const { projectId = "" } = useParams();
  const navigate = useNavigate();
  const { activeOrgId, activeOrgPlan } = useAuth();
  const g = useHighlightGames();
  const p = useHighlightProject(projectId, g.loading ? null : g.games);
  const doc = p.doc;
  usePageTitle(p.title || null);

  const matchById = useMemo(() => new Map(g.games.map((m) => [m.id, m])), [g.games]);
  const personKey = doc?.subject.kind === "player" ? doc.subject.personKey : null;
  const subjectGames = useMemo(
    () => (doc && personKey ? myGames(doc.games.flatMap((pg) => matchById.get(pg.matchId) ?? []), personKey) : []),
    [doc, personKey, matchById],
  );
  const candidateByKey = useMemo(() => new Map(subjectGames.flatMap((sg) => sg.candidates.map((c) => [c.key, c] as const))), [subjectGames]);
  const framing = useProjectFraming({ doc, matchById, candidateByKey, missingVideo: g.missingVideo, ready: p.settled && !g.loading, system: p.system });

  const [editing, setEditing] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [making, setMaking] = useState<{ progress: ExportProgress | null; saving: boolean } | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [sending, setSending] = useState<{ name: string; segments: ExportSegment[]; watermark: boolean } | null>(null);
  const stopRef = useRef<AbortController | null>(null);

  useKeyScope("highlight-project");
  useHotkeys("highlight-project", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    const done = k === "z" ? (e.shiftKey ? p.redo() : p.undo()) : k === "y" && !IS_MACOS && !e.shiftKey ? p.redo() : false;
    if (done) e.preventDefault();
  });

  const clips = useMemo(() => (doc?.items ?? []).filter((i): i is HighlightClipItem => i.kind === "clip"), [doc]);
  const inProject = useMemo(() => (doc ? playKeysInProject(doc) : new Set<string>()), [doc]);
  const more = useMemo(
    () => subjectGames.flatMap((sg) => sg.candidates.filter((c) => !inProject.has(c.key)).map((c) => ({ candidate: c, match: matchById.get(sg.id)! }))),
    [subjectGames, inProject, matchById],
  );
  const seconds = doc ? projectSeconds(doc) : 0;

  // The clips the video is made from: each with its play, its game and its pan. A clip waiting for framing is centred.
  const inputs: HighlightClipInput[] = useMemo(
    () =>
      clips.flatMap((c) => {
        const candidate = c.source.playKey ? candidateByKey.get(c.source.playKey) : undefined;
        const match = matchById.get(c.source.matchId);
        if (!candidate || !match?.videoUrl || !match.syncPoint || g.missingVideo.has(match.id)) return [];
        return [{ candidate, match, window: { start: c.in, end: c.out }, keyframes: clipKeyframes(c) }];
      }),
    [clips, candidateByKey, matchById, g.missingVideo],
  );
  const lines = useMemo(() => new Map(subjectGames.map((sg) => [sg.id, sg.line])), [subjectGames]);
  const player = doc?.subject.kind === "player" ? { name: doc.subject.name, number: doc.subject.number } : { name: "", number: null };
  const canCreate = inputs.length > 0 && !making;
  const blockedBy = inputs.length === 0 ? (clips.length === 0 ? "Add plays to the video first" : "The games' videos aren't on this computer") : undefined;
  const watermarkOn = () => highlightWatermark(activeOrgPlan, getExportWatermarkDisabled());

  const sendToPhone = async () => {
    if (!canCreate) return;
    try {
      const { segments } = await buildHighlightSegments({ clips: inputs, lines, player });
      setSending({ name: p.title, segments, watermark: watermarkOn() });
    } catch (e) {
      Sentry.captureException(e, { tags: { feature: "highlights", step: "send" } });
      toast.error("Couldn't send the video", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const create = async () => {
    if (!canCreate) return;
    const watermark = watermarkOn();
    const stop = new AbortController();
    stopRef.current = stop;
    setMaking({ progress: null, saving: false });
    try {
      const { path, clips: count, seconds: length } = await createHighlightVideo({
        clips: inputs,
        lines,
        player,
        title: p.title,
        watermark,
        opts: {
          signal: stop.signal,
          onPathChosen: () => setMaking({ progress: null, saving: true }),
          onProgress: (progress) => setMaking({ progress, saving: true }),
        },
      });
      if (path) {
        trackEvent("highlight_rendered", { clips: count, seconds: Math.round(length), watermark });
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

  const add = useCallback(
    (c: HighlightCandidate, match: StoredMatch) => {
      const clip = clipFromCandidate(c, match.syncPoint, true, crypto.randomUUID());
      if (!clip) return;
      p.edit(`Add ${playName(c)}`, (d) => addClip(d, clip));
      trackEvent("highlight_clip_toggled", { on: true, kind: c.kind });
    },
    [p],
  );

  const remove = useCallback(
    (clip: HighlightClipItem) => {
      const c = clip.source.playKey ? candidateByKey.get(clip.source.playKey) : undefined;
      p.edit(`Remove ${c ? playName(c) : "clip"}`, (d) => removeItem(d, clip.id));
      trackEvent("highlight_clip_toggled", { on: false, kind: c?.kind });
    },
    [p, candidateByKey],
  );

  const deleteProject = async () => {
    if (!doc || !activeOrgId) return;
    const snapshot = { title: p.title, content: doc };
    try {
      await deleteHighlightProject(projectId);
      forgetHighlightProject(projectId);
      trackEvent("highlight_project_deleted");
      navigate("/highlights");
      toast(`Deleted “${snapshot.title}”`, {
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await createHighlightProject({ id: projectId, orgId: activeOrgId, title: snapshot.title, content: snapshot.content });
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

  const editingClip = editing ? clips.find((c) => c.id === editing) : undefined;
  const editingMatch = editingClip ? matchById.get(editingClip.source.matchId) : undefined;
  const framingCount = clips.filter((c) => c.source.playKey && framing.framing.has(c.source.playKey)).length;

  const body = () => {
    if (p.status === "missing") {
      return <EmptyState title="This highlight isn't here" body="It was deleted, or it belongs to another account." action={<Button asChild variant="outline"><Link to="/highlights">Back to highlights</Link></Button>} />;
    }
    if (p.status === "error") {
      return <EmptyState title="Couldn't open the highlight" body="Check your connection and try again." action={<Button variant="outline" onClick={() => window.location.reload()}>Try again</Button>} />;
    }
    if (!doc || g.loading) {
      return (
        <div className="flex gap-3" aria-busy="true">
          {[0, 1, 2, 3].map((i) => <div key={i} className="aspect-[9/16] w-[150px] animate-pulse rounded-xl bg-fill-1" />)}
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-8">
        <section aria-label="Your video">
          <div className="mb-2 flex items-baseline justify-between px-1">
            <h2 className="text-headline">Your video</h2>
            <p className="text-subheadline text-muted-foreground nums">
              {clips.length === 1 ? "1 play" : `${clips.length} plays`} · {formatLength(seconds)} of about {formatLength(doc.targetSeconds)}
              {framingCount > 0 && ` · Framing ${framingCount}…`}
            </p>
          </div>
          {clips.length === 0 ? (
            <p className="rounded-lg bg-fill-1 px-4 py-6 text-center text-sm text-muted-foreground">
              {more.length > 0 ? "No plays in the video. Add plays from below." : "No made baskets, blocks or steals in these games."}
            </p>
          ) : (
            <ClipStrip
              clips={clips}
              candidateByKey={candidateByKey}
              matchById={matchById}
              missingVideo={g.missingVideo}
              framing={framing.framing}
              failure={framing.failure}
              onReorder={(ids) => p.edit("Move play", (d) => reorderItems(d, ids))}
              onRemove={remove}
              onOpen={setEditing}
              onRetry={(id) => p.system((d) => retryFraming(d, id))}
            />
          )}
        </section>

        {more.length > 0 && (
          <section aria-label="More plays">
            <h2 className="mb-2 px-1 text-headline">More plays</h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
              {more.map((m) => <MoreTile key={m.candidate.key} candidate={m.candidate} match={m.match} onAdd={() => add(m.candidate, m.match)} />)}
            </div>
          </section>
        )}
      </div>
    );
  };

  const unsaved = p.saveState === "failed" || p.saveState === "conflict";
  return (
    <Page>
      <Toolbar
        back={HIGHLIGHTS_FALLBACK}
        title={p.title || "Highlight"}
        subtitle={unsaved ? "Not saved" : undefined}
        actions={
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!p.canUndo} onClick={() => p.undo()}>
                  <Undo2 />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{p.undoLabel ? `Undo ${p.undoLabel.charAt(0).toLowerCase()}${p.undoLabel.slice(1)}` : "Undo"}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!p.canRedo} onClick={() => p.redo()}>
                  <Redo2 />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{p.redoLabel ? `Redo ${p.redoLabel.charAt(0).toLowerCase()}${p.redoLabel.slice(1)}` : "Redo"}</TooltipContent>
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
            <Button variant="ghost" disabled={!canCreate} onClick={() => void sendToPhone()} title={blockedBy}>
              <Smartphone />
              Send to phone
            </Button>
            <Button disabled={!canCreate} onClick={() => void create()} title={blockedBy}>
              <Sparkles />
              Create video
            </Button>
          </>
        }
      />
      <PageContent width="wide">{body()}</PageContent>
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
      {made && <MadeDialog path={made} onClose={() => setMade(null)} onSend={() => { setMade(null); void sendToPhone(); }} />}
      <SendToPhoneDialog
        open={!!sending}
        onClose={() => setSending(null)}
        playlist={sending ? { id: null, name: sending.name } : null}
        segments={sending?.segments ?? []}
        preRoll={0}
        postRoll={0}
        isSelection={false}
        vertical
        highlight={sending ? { watermark: sending.watermark } : undefined}
      />
      {editingClip && editingMatch?.videoUrl && (
        <CropDialog
          clip={editingClip}
          title={(() => {
            const c = editingClip.source.playKey ? candidateByKey.get(editingClip.source.playKey) : undefined;
            return c ? `${playName(c)} · ${playClock(c.anchor)}` : "Clip";
          })()}
          videoPath={editingMatch.videoUrl}
          onClose={() => setEditing(null)}
          onSave={(kfs) => {
            p.edit("Adjust framing", (d) => setCrop(d, editingClip.id, { mode: "manual", keyframes: kfs }));
            trackEvent("highlight_crop_adjusted", { kind: editingClip.crop.mode });
            setEditing(null);
          }}
        />
      )}
      {renaming && <RenameDialog title={p.title} onClose={() => setRenaming(false)} onSave={(t) => { setRenaming(false); void p.rename(t); }} />}
    </Page>
  );
}

function ClipStrip({ clips, candidateByKey, matchById, missingVideo, framing, failure, onReorder, onRemove, onOpen, onRetry }: {
  clips: HighlightClipItem[];
  candidateByKey: ReadonlyMap<string, HighlightCandidate>;
  matchById: ReadonlyMap<string, StoredMatch>;
  missingVideo: ReadonlySet<string>;
  framing: ReadonlySet<string>;
  failure: (playKey: string | null) => string | null;
  onReorder: (ids: string[]) => void;
  onRemove: (clip: HighlightClipItem) => void;
  onOpen: (id: string) => void;
  onRetry: (id: string) => void;
}) {
  const reduced = useReducedMotionSafe();
  // The order while a tile is dragged; it becomes one step of the history when the tile is let go.
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const dragOrderRef = useRef<string[] | null>(null);
  const byId = useMemo(() => new Map(clips.map((c) => [c.id, c])), [clips]);
  const ids = dragOrder ?? clips.map((c) => c.id);
  // A drop ends with a click on the tile under the pointer: ignore the click that comes right after a drag.
  const dragging = useRef(false);
  useEffect(() => {
    setDragOrder(null);
    dragOrderRef.current = null;
  }, [clips]);
  return (
    <Reorder.Group
      axis="x"
      values={ids}
      onReorder={(next) => {
        dragOrderRef.current = next;
        setDragOrder(next);
      }}
      className="flex gap-3 overflow-x-auto pb-2"
    >
      {ids.flatMap((id, i) => {
        const clip = byId.get(id);
        if (!clip) return [];
        const key = clip.source.playKey;
        return [
          <Reorder.Item
            key={id}
            value={id}
            transition={reduced ? { duration: 0 } : springs.standard}
            whileDrag={{ scale: 1.03 }}
            onDragStart={() => { dragging.current = true; }}
            onDragEnd={() => {
              window.setTimeout(() => { dragging.current = false; }, 100);
              const next = dragOrderRef.current;
              if (next && next.some((x, k) => x !== clips[k]?.id)) onReorder(next);
              else setDragOrder(null);
            }}
            className="shrink-0 cursor-grab active:cursor-grabbing"
          >
            <ClipTile
              clip={clip}
              index={i}
              candidate={key ? candidateByKey.get(key) : undefined}
              match={matchById.get(clip.source.matchId)}
              missing={missingVideo.has(clip.source.matchId)}
              framing={!!key && framing.has(key)}
              failure={failure(key)}
              onRemove={() => onRemove(clip)}
              onOpen={() => { if (!dragging.current) onOpen(clip.id); }}
              onRetry={() => onRetry(clip.id)}
            />
          </Reorder.Item>,
        ];
      })}
    </Reorder.Group>
  );
}

function ClipTile({ clip, index, candidate, match, missing, framing, failure, onRemove, onOpen, onRetry }: {
  clip: HighlightClipItem;
  index: number;
  candidate: HighlightCandidate | undefined;
  match: StoredMatch | undefined;
  missing: boolean;
  framing: boolean;
  failure: string | null;
  onRemove: () => void;
  onOpen: () => void;
  onRetry: () => void;
}) {
  const at = stillAt(clip);
  const path = match?.videoUrl && !missing ? match.videoUrl : null;
  const still = useHighlightStill(path ? { path, at, crop: { cx: cxAt(clipKeyframes(clip), at), w: CROP_W } } : null);
  const auto = clip.crop.mode === "auto" ? clip.crop : null;
  const failed = clip.crop.mode === "centre" && clip.crop.reason === "failed";
  const name = candidate ? playName(candidate) : "Clip";
  return (
    <div className="group relative flex w-[150px] flex-col gap-1.5" data-clip-id={clip.id} data-crop={clip.crop.mode}>
      <button
        type="button"
        onClick={path ? onOpen : undefined}
        aria-label={candidate ? `${name}, ${playClock(candidate.anchor)}` : name}
        className="relative aspect-[9/16] w-full overflow-hidden rounded-xl bg-fill-1 outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-selection"
      >
        {still ? (
          <img src={still} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
        ) : (
          <div className={cn("absolute inset-0", path && "animate-pulse bg-fill-2")} />
        )}
        <span className="absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-full bg-black/55 text-[11px] font-semibold text-white nums">{index + 1}</span>
        {framing && (
          <span className="absolute inset-x-2 bottom-2 rounded-md bg-black/55 py-0.5 text-center text-[11px] font-medium text-white">Framing…</span>
        )}
        {missing && (
          <span className="absolute inset-0 flex items-center justify-center px-3 text-center text-xs text-muted-foreground">The game's video isn't on this computer</span>
        )}
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove from the video"
        className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity duration-100 group-hover:opacity-100 focus-visible:opacity-100"
      >
        <X className="size-3.5" />
      </button>
      <div className="px-0.5 text-xs leading-tight">
        <p className="font-medium text-foreground">{name}</p>
        {candidate && <p className="text-muted-foreground nums">{playClock(candidate.anchor)}{scoreLine(candidate) ? ` · ${scoreLine(candidate)}` : ""}</p>}
        {failed ? (
          <button type="button" onClick={onRetry} className="mt-1 inline-flex items-center gap-1 text-left font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-selection">
            <RotateCcw className="size-3 shrink-0" />
            {failure === "too_many_requests" ? "Centred. Framing's daily limit is reached." : "Centred. Frame again"}
          </button>
        ) : auto?.shotMissing ? (
          <p className="mt-1 flex items-start gap-1 font-medium text-warning" title="The play may happen outside this clip. Fix sync in the game view, then come back.">
            <AlertTriangle className="mt-px size-3 shrink-0" />
            Shot not found. The game's sync may be off.
          </p>
        ) : auto?.check ? (
          <button type="button" onClick={onOpen} className="mt-1 inline-flex items-center gap-1 font-medium text-warning outline-none hover:underline focus-visible:ring-2 focus-visible:ring-selection">
            <AlertTriangle className="size-3" />
            Check framing
          </button>
        ) : null}
      </div>
    </div>
  );
}

function MoreTile({ candidate, match, onAdd }: { candidate: HighlightCandidate; match: StoredMatch; onAdd: () => void }) {
  const clip = useMemo(() => clipFromCandidate(candidate, match.syncPoint, false, "preview"), [candidate, match]);
  const still = useHighlightStill(clip && match.videoUrl ? { path: match.videoUrl, at: stillAt(clip), crop: null } : null);
  return (
    <button
      type="button"
      onClick={onAdd}
      disabled={!clip}
      className="group flex flex-col gap-1.5 rounded-xl text-left outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-selection disabled:opacity-50"
    >
      <span className="relative aspect-video w-full overflow-hidden rounded-xl bg-fill-1">
        {still && <img src={still} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />}
        <span className="absolute right-1.5 bottom-1.5 flex size-7 items-center justify-center rounded-full bg-black/55 text-white transition-colors group-hover:bg-primary"><Plus className="size-4" /></span>
      </span>
      <span className="px-0.5 text-xs leading-tight">
        <span className="block font-medium text-foreground">{playName(candidate)}</span>
        <span className="block text-muted-foreground nums">{playClock(candidate.anchor)}{scoreLine(candidate) ? ` · ${scoreLine(candidate)}` : ""}</span>
      </span>
    </button>
  );
}

/** The clip with the 9:16 window over it, playing on a loop; dragging the window sets the frame at that moment. */
function CropDialog({ clip, title, videoPath, onClose, onSave }: {
  clip: HighlightClipItem;
  title: string;
  videoPath: string;
  onClose: () => void;
  onSave: (keyframes: CropKeyframe[]) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [kfs, setKfs] = useState<CropKeyframe[]>(clipKeyframes(clip));
  const [playing, setPlaying] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Drag the window to keep yourself in the frame. Each drag sets the window at that moment.</DialogDescription>
        </DialogHeader>
        <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
          <LoopingClip src={streamFileSrc(videoPath)} videoRef={videoRef} start={clip.in} end={clip.out} onPlaying={setPlaying} />
          <CropOverlay videoRef={videoRef} keyframes={kfs} dimmed={false} onCommit={(t, cx) => setKfs((k) => upsertKeyframe(k, t, cx))} />
        </div>
        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            onClick={() => {
              const v = videoRef.current;
              if (!v) return;
              if (v.paused) void v.play().catch(() => {});
              else v.pause();
            }}
          >
            {playing ? <Pause /> : <Play />}
            {playing ? "Pause" : "Play"}
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => onSave(kfs)}>Save framing</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The clip on a loop, muted, from its start. Its own component so the effect runs once the video exists: the
 * dialog's content mounts after the dialog itself (Radix portal). Media events don't bubble, so they're on the video.
 * A second decoder next to none: the editor's own stage (step 4) replaces it.
 */
function LoopingClip({ src, videoRef, start, end, onPlaying }: {
  src: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  start: number;
  end: number;
  onPlaying: (playing: boolean) => void;
}) {
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const begin = () => {
      v.currentTime = start;
      v.muted = true;
      void v.play().catch(() => {});
    };
    const loop = () => {
      if (v.currentTime >= end || v.currentTime < start - 0.5) v.currentTime = start;
    };
    const onPlay = () => onPlaying(true);
    const onPause = () => onPlaying(false);
    if (v.readyState >= HTMLMediaElement.HAVE_METADATA) begin();
    else v.addEventListener("loadedmetadata", begin, { once: true });
    v.addEventListener("timeupdate", loop);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    return () => {
      v.removeEventListener("loadedmetadata", begin);
      v.removeEventListener("timeupdate", loop);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
    };
  }, [videoRef, start, end, onPlaying]);
  return <VideoPlayer src={src} videoRef={videoRef} />;
}
