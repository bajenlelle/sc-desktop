/**
 * Highlights: the videos a player is making from their games (2026-12-02, the highlight editor, step 2).
 *
 * The list of their highlights, each a saved project (lib/use-highlight-project.ts) opened in the editor
 * (pages/highlight-project.tsx), and New highlight: the kind of video, the games and, once, who the player is.
 * With no highlight yet, New highlight is the page.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Film, MoreHorizontal, Plus } from "lucide-react";
import { cropWidthFrac, cxAt } from "@scoutable/shared/lib/crop-path";
import {
  clipKeyframes,
  createProject,
  defaultProjectTitle,
  projectSeconds,
  type HighlightClipItem,
  type ProjectGameInput,
} from "@scoutable/shared/lib/highlight-project";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { formatLength, PlayerPicker, playName } from "@/components/highlight/highlight-parts";
import { NewHighlightForm, type NewHighlightChoice } from "@/components/highlight/new-highlight";
import { EmptyState } from "@/components/empty-state";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { trackEvent } from "@/lib/analytics";
import { useAuth } from "@/lib/auth-context";
import { usePageTitle } from "@/lib/nav-history";
import { relativeTime } from "@/lib/format-date";
import {
  createHighlightProject,
  deleteHighlightProject,
  listHighlightProjects,
  renameHighlightProject,
  type HighlightProjectRow,
} from "@/lib/highlight-projects-db";
import { useHighlightStill } from "@/lib/highlight-stills";
import { highlightFramingEnabled } from "@/lib/release-flags";
import { Sentry } from "@/lib/sentry";
import { useHighlightGames } from "@/lib/use-highlight-games";
import { forgetHighlightProject } from "@/lib/use-highlight-project";

const CROP_W = cropWidthFrac(1920, 1080);
const newId = () => crypto.randomUUID();

/** The project's games as its suggestions read them. */
function gameInputs(ids: readonly string[], games: readonly StoredMatch[], candidatesOf: (id: string) => ProjectGameInput["candidates"]): ProjectGameInput[] {
  return ids.flatMap((id) => {
    const m = games.find((g) => g.id === id);
    if (!m) return [];
    return [{
      game: { matchId: m.id, sourceGameId: m.sourceGameId, title: `${m.homeTeam.name} – ${m.awayTeam.name}`, date: m.date },
      syncPoint: m.syncPoint,
      candidates: candidatesOf(id),
    }];
  });
}

export function HighlightsPage() {
  const { activeOrgId } = useAuth();
  const navigate = useNavigate();
  const g = useHighlightGames();
  const [projects, setProjects] = useState<HighlightProjectRow[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<HighlightProjectRow | null>(null);
  usePageTitle("Highlights");

  useEffect(() => {
    if (!activeOrgId) return;
    let cancelled = false;
    listHighlightProjects(activeOrgId)
      .then((rows) => !cancelled && setProjects(rows))
      .catch(() => !cancelled && setProjects([]));
    trackEvent("highlight_page_opened", {});
    return () => {
      cancelled = true;
    };
  }, [activeOrgId]);

  const videoOf = useMemo(() => new Map(g.games.map((m) => [m.id, m.videoUrl ?? null])), [g.games]);

  const create = async (choice: NewHighlightChoice) => {
    if (!activeOrgId || !g.player) return;
    setCreating(true);
    try {
      const inputs = gameInputs(choice.gameIds, g.games, (id) => g.mine.find((m) => m.id === id)?.candidates ?? []);
      const teamName = g.players.find((p) => p.personId === g.player!.personId)?.teamName ?? null;
      const framing = highlightFramingEnabled();
      const content = createProject({
        preset: choice.preset,
        subject: { kind: "player", personKey: g.player.personId, name: g.player.name, number: g.player.number, teamName },
        games: inputs,
        framing,
        newId,
      });
      const first = content.items[0]?.kind === "clip" ? (content.items[0] as HighlightClipItem).source.playKey : null;
      const firstPlay = first ? g.mine.flatMap((m) => m.candidates).find((c) => c.key === first) : undefined;
      const title = defaultProjectTitle(choice.preset, content.games, firstPlay ? playName(firstPlay) : undefined);
      const row = await createHighlightProject({ orgId: activeOrgId, title, content });
      trackEvent("highlight_project_created", { preset: choice.preset, clips: content.items.length, games: content.games.length, framing });
      navigate(`/highlights/${row.id}`);
    } catch (err) {
      Sentry.captureException(err, { tags: { feature: "highlights", step: "create" } });
      toast.error("Couldn't create the highlight", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setCreating(false);
    }
  };

  const remove = useCallback(
    async (row: HighlightProjectRow) => {
      if (!activeOrgId) return;
      setProjects((list) => list?.filter((p) => p.id !== row.id) ?? null);
      try {
        await deleteHighlightProject(row.id);
        forgetHighlightProject(row.id);
        trackEvent("highlight_project_deleted");
        toast(`Deleted “${row.title}”`, {
          action: {
            label: "Undo",
            onClick: async () => {
              try {
                const back = await createHighlightProject({ id: row.id, orgId: activeOrgId, title: row.title, content: row.content, revision: row.revision });
                setProjects((list) => [back, ...(list ?? [])].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)));
              } catch (err) {
                Sentry.captureException(err, { tags: { feature: "highlights", step: "undelete" } });
                toast.error("Couldn't bring the highlight back");
              }
            },
          },
        });
      } catch (err) {
        Sentry.captureException(err, { tags: { feature: "highlights", step: "delete" } });
        setProjects((list) => (list ? [row, ...list] : list));
        toast.error("Couldn't delete the highlight");
      }
    },
    [activeOrgId],
  );

  const rename = async (row: HighlightProjectRow, title: string) => {
    const clean = title.trim();
    setRenaming(null);
    if (!clean || clean === row.title) return;
    setProjects((list) => list?.map((p) => (p.id === row.id ? { ...p, title: clean } : p)) ?? null);
    forgetHighlightProject(row.id);
    try {
      await renameHighlightProject(row.id, clean);
    } catch (err) {
      Sentry.captureException(err, { tags: { feature: "highlights", step: "rename" } });
      setProjects((list) => list?.map((p) => (p.id === row.id ? row : p)) ?? null);
      toast.error("Couldn't rename the highlight");
    }
  };

  const loading = g.loading || projects === null;
  const empty = !loading && projects!.length === 0;

  const newHighlight = () => {
    if (!g.player || choosing) {
      return <PlayerPicker players={g.players} onPick={async (p) => { await g.choosePlayer(p); setChoosing(false); }} onCancel={g.player ? () => setChoosing(false) : undefined} />;
    }
    if (g.mine.length === 0) {
      return (
        <EmptyState
          icon={<Film />}
          title={`No games with ${g.player.name}`}
          body="None of your imported games has a play of yours. Import a game you played in, or pick a different player."
          action={<Button variant="outline" onClick={() => setChoosing(true)}>Change player</Button>}
        />
      );
    }
    return (
      <NewHighlightForm
        player={g.player}
        mine={g.mine}
        missingVideo={g.missingVideo}
        creating={creating}
        onChangePlayer={() => setChoosing(true)}
        onCreate={(c) => void create(c)}
        onCancel={empty ? undefined : () => setNewOpen(false)}
      />
    );
  };

  const body = () => {
    if (loading) {
      return (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-5" aria-busy="true">
          {[0, 1, 2].map((i) => <div key={i} className="aspect-[9/16] animate-pulse rounded-xl bg-fill-1" />)}
        </div>
      );
    }
    if (g.games.length === 0) {
      return (
        <EmptyState
          icon={<Film />}
          title="No games yet"
          body="Import a game you played in to make a highlight from it."
          action={<Button asChild><Link to="/upload">Import game</Link></Button>}
        />
      );
    }
    if (empty) {
      return (
        <div className="flex flex-col gap-6">
          <div className="px-1">
            <h2 className="text-title-3">Make your first highlight</h2>
            <p className="mt-1 text-sm text-muted-foreground">Your best plays land on a timeline. Move them, cut them and make the video.</p>
          </div>
          {newHighlight()}
        </div>
      );
    }
    return (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-5 gap-y-6">
        {projects!.map((p) => (
          <ProjectCard key={p.id} row={p} videoOf={videoOf} onRename={() => setRenaming(p)} onDelete={() => void remove(p)} />
        ))}
      </div>
    );
  };

  return (
    <Page>
      <Toolbar
        title="Highlights"
        subtitle="Your best plays, cut for your phone"
        actions={
          <>
            {/* The way into the editor's measuring page (pages/highlight-sequence-lab.tsx), in a dev build only. */}
            {import.meta.env.DEV && (
              <Button variant="ghost" asChild>
                <Link to="/highlights/sequence-lab">Sequence lab</Link>
              </Button>
            )}
            {!empty && !loading && g.games.length > 0 && (
              <Button onClick={() => { setChoosing(false); setNewOpen(true); }}>
                <Plus />
                New highlight
              </Button>
            )}
          </>
        }
      />
      <PageContent width={empty ? "medium" : "wide"}>{body()}</PageContent>
      <Dialog open={newOpen && !empty} onOpenChange={setNewOpen}>
        <DialogContent className="max-h-[85vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New highlight</DialogTitle>
            <DialogDescription>Pick what to make. Your best plays land on the timeline, ready to change.</DialogDescription>
          </DialogHeader>
          {newHighlight()}
        </DialogContent>
      </Dialog>
      {renaming && <RenameDialog title={renaming.title} onClose={() => setRenaming(null)} onSave={(t) => void rename(renaming, t)} />}
    </Page>
  );
}

function ProjectCard({ row, videoOf, onRename, onDelete }: {
  row: HighlightProjectRow;
  videoOf: ReadonlyMap<string, string | null>;
  onRename: () => void;
  onDelete: () => void;
}) {
  const doc = row.content;
  const clips = doc.items.filter((i): i is HighlightClipItem => i.kind === "clip");
  const first = clips[0];
  const path = first ? videoOf.get(first.source.matchId) : null;
  const at = first ? Math.min(first.out, Math.max(first.in, (first.source.anchorAt ?? (first.in + first.out) / 2) - 0.8)) : 0;
  const vertical = doc.format === "9:16";
  const still = useHighlightStill(first && path ? { path, at, crop: vertical ? { cx: cxAt(clipKeyframes(first), at), w: CROP_W } : null } : null);
  const seconds = projectSeconds(doc);
  const edited = relativeTime(row.updatedAt);
  return (
    <div className="group relative flex flex-col gap-2">
      <Link
        to={`/highlights/${row.id}`}
        aria-label={row.title}
        className={`relative block w-full overflow-hidden rounded-xl bg-fill-1 outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-selection ${vertical ? "aspect-[9/16]" : "aspect-video"}`}
      >
        {still && <img src={still} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />}
      </Link>
      <div className="flex items-start gap-1 px-0.5">
        <div className="min-w-0 flex-1 text-xs leading-tight">
          <p className="truncate text-sm font-medium text-foreground">{row.title}</p>
          <p className="mt-0.5 text-muted-foreground nums">
            {clips.length === 1 ? "1 play" : `${clips.length} plays`} · {formatLength(seconds)}{edited ? ` · ${edited}` : ""}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label={`More for ${row.title}`} className="-mr-1 shrink-0 text-muted-foreground">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onRename}>Rename…</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={onDelete}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

export function RenameDialog({ title, onClose, onSave }: { title: string; onClose: () => void; onSave: (title: string) => void }) {
  const [value, setValue] = useState(title);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave(value);
          }}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>Rename highlight</DialogTitle>
          </DialogHeader>
          <Input autoFocus value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} aria-label="Name" onFocus={(e) => e.currentTarget.select()} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!value.trim()}>Rename</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
