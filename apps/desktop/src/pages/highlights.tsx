/**
 * Highlights: the videos made from a space's games (2026-12-02, the highlight editor, steps 2 and 10).
 *
 * The list of the space's highlights, each a saved project (lib/use-highlight-project.ts) opened in the editor
 * (pages/highlight-project.tsx), and New highlight: the kind of video, the games and whose plays. In a personal
 * space that's the player the account is (asked once); in a club, the staff pick a team in its games (the space's
 * own team first) and the whole team or one of its players. With no highlight yet, New highlight is the page.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence, motion, type Variants } from "framer-motion";
import { toast } from "sonner";
import { Film, MoreHorizontal, Plus } from "lucide-react";
import { cropWidthFrac, cxAt } from "@scoutable/shared/lib/crop-path";
import { ownTeamGuess, subjectGames, teamPlayers, teamsInGames, type MyGame, type Who } from "@scoutable/shared/lib/highlight-games";
import { finalScore } from "@scoutable/shared/lib/highlight-render";
import {
  clipKeyframes,
  createProject,
  defaultProjectTitle,
  projectSeconds,
  type HighlightClipItem,
  type HighlightSubject,
  type ProjectGameInput,
} from "@scoutable/shared/lib/highlight-project";
import type { StoredMatch } from "@scoutable/shared/types/match";
import { formatLength, PlayerPicker, playName } from "@/components/highlight/highlight-parts";
import { CLUB_PLAYER_KINDS, ClubWho, NewHighlightForm, TEAM_KINDS, type NewHighlightChoice } from "@/components/highlight/new-highlight";
import { EmptyState } from "@/components/empty-state";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { trackEvent } from "@/lib/analytics";
import { springs } from "@/lib/motion";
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
import { useSpaceTeam } from "@/lib/use-my-team-ids";
import { forgetHighlightProject } from "@/lib/use-highlight-project";

const CROP_W = cropWidthFrac(1920, 1080);

/** A page pushed in from the right (custom 1) or back from the left (-1), leaving the other way. */
const swapVariants: Variants = {
  hidden: (dir: number) => ({ opacity: 0, x: 40 * dir }),
  visible: { opacity: 1, x: 0, transition: springs.gentle },
  exit: (dir: number) => ({ opacity: 0, x: -40 * dir, transition: springs.exit }),
};
const newId = () => crypto.randomUUID();

/** The project's games as its suggestions read them, with the subject's line and the result for its cards. */
function gameInputs(ids: readonly string[], games: readonly StoredMatch[], subjectGame: (id: string) => MyGame | undefined): ProjectGameInput[] {
  return ids.flatMap((id) => {
    const m = games.find((g) => g.id === id);
    if (!m) return [];
    const sg = subjectGame(id);
    return [{
      game: { matchId: m.id, sourceGameId: m.sourceGameId, title: `${m.homeTeam.name} – ${m.awayTeam.name}`, date: m.date },
      syncPoint: m.syncPoint,
      candidates: sg?.candidates ?? [],
      line: sg?.line,
      result: { home: m.homeTeam.name, away: m.awayTeam.name, score: finalScore(m.events) },
    }];
  });
}

/** The team in the games that is the space's own ("Your team"): the same name, or the same first word. */
function ownTeamIn(teams: readonly { name: string }[], own: string | null): string | null {
  if (!own) return null;
  const exact = teams.find((t) => t.name === own);
  if (exact) return exact.name;
  const word = own.split(" ")[0].toLowerCase();
  return teams.find((t) => t.name.toLowerCase().split(" ")[0] === word)?.name ?? null;
}

export function HighlightsPage() {
  const { activeOrgId, activeOrgIsPersonal } = useAuth();
  const club = !activeOrgIsPersonal;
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

  // A club's choice of whose plays: a team in its games (its own first) and the whole team or one of its players.
  const spaceTeam = useSpaceTeam();
  const teams = useMemo(() => teamsInGames(g.games), [g.games]);
  const [teamPick, setTeamPick] = useState<string | null>(null);
  const team = teamPick && teams.some((t) => t.name === teamPick) ? teamPick : (ownTeamIn(teams, spaceTeam?.name ?? null) ?? teams[0]?.name ?? null);
  const roster = useMemo(() => (club && team ? teamPlayers(g.games, team) : []), [club, team, g.games]);
  const [playerPick, setPlayerPick] = useState<string | null>(null);
  const clubPlayer = playerPick ? (roster.find((p) => p.personId === playerPick) ?? null) : null;
  const clubWho: Who | null = !club || !team ? null : clubPlayer ? { kind: "player", personKey: clubPlayer.personId } : { kind: "team", teamName: team };
  const whoKey = clubWho ? JSON.stringify(clubWho) : "";
  const clubGames = useMemo(() => (whoKey ? subjectGames(g.games, JSON.parse(whoKey) as Who) : []), [g.games, whoKey]);
  /** The subject's games: the club's choice, or the account's own player's. */
  const subjectList = club ? clubGames : g.mine;

  const create = async (choice: NewHighlightChoice) => {
    if (!activeOrgId) return;
    let subject: HighlightSubject;
    if (club) {
      if (!team) return;
      subject = clubPlayer
        ? { kind: "player", personKey: clubPlayer.personId, name: clubPlayer.name, number: clubPlayer.number, teamName: team }
        : { kind: "team", teamName: team, ...(spaceTeam && ownTeamIn(teams, spaceTeam.name) === team ? { leagueTeamId: spaceTeam.id } : {}) };
    } else {
      if (!g.player) return;
      const teamName = g.players.find((p) => p.personId === g.player!.personId)?.teamName ?? null;
      subject = { kind: "player", personKey: g.player.personId, name: g.player.name, number: g.player.number, teamName };
    }
    setCreating(true);
    try {
      const inputs = gameInputs(choice.gameIds, g.games, (id) => subjectList.find((m) => m.id === id));
      const framing = highlightFramingEnabled();
      const content = createProject({ preset: choice.preset, subject, games: inputs, framing, newId });
      const firstClip = content.items.find((i): i is HighlightClipItem => i.kind === "clip");
      const first = firstClip?.source.playKey ?? null;
      const firstPlay = first ? subjectList.flatMap((m) => m.candidates).find((c) => c.key === first) : undefined;
      const title = defaultProjectTitle(choice.preset, content.games, firstPlay ? playName(firstPlay) : undefined);
      const row = await createHighlightProject({ orgId: activeOrgId, title, content });
      trackEvent("highlight_project_created", { preset: choice.preset, clips: content.items.length, games: content.games.length, framing, subject: subject.kind });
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

  // "Who are you?" opens on this team's players: the one in most of the games (a tie goes to the space's own team).
  const ownTeam = useMemo(() => ownTeamGuess(g.games, ownTeamIn(teams, spaceTeam?.name ?? null)), [g.games, teams, spaceTeam?.name]);

  const loading = g.loading || projects === null;
  const empty = !loading && projects!.length === 0;

  const newHighlight = () => {
    if (club) {
      if (!team) return null;
      const who = (
        <ClubWho
          teams={teams}
          team={team}
          onTeam={(t) => {
            setTeamPick(t);
            setPlayerPick(null);
          }}
          players={roster}
          playerKey={clubPlayer?.personId ?? null}
          onPlayer={setPlayerPick}
        />
      );
      return (
        <NewHighlightForm
          who={who}
          kinds={clubPlayer ? CLUB_PLAYER_KINDS : TEAM_KINDS}
          mine={clubGames}
          missingVideo={g.missingVideo}
          creating={creating}
          onCreate={(c) => void create(c)}
          onCancel={empty ? undefined : () => setNewOpen(false)}
        />
      );
    }
    // "Who are you?" and what follows it trade places like pages: the form comes in from the right once the pick is
    // saved, and Change brings the picker back from the left. A cross-fade under reduced motion (MotionConfig).
    const picking = !g.player || choosing;
    return (
      // Clipped sideways only, with room for the cards' focus rings: a dialog that scrolls would show a scroll bar.
      <div className="-mx-2 overflow-x-clip px-2">
        <AnimatePresence mode="wait" initial={false} custom={picking ? -1 : 1}>
          <motion.div key={picking ? "picker" : "form"} custom={picking ? -1 : 1} variants={swapVariants} initial="hidden" animate="visible" exit="exit">
            {picking ? (
              <PlayerPicker players={g.players} ownTeam={ownTeam} onPick={async (p) => { await g.choosePlayer(p); setChoosing(false); }} onCancel={g.player ? () => setChoosing(false) : undefined} />
            ) : (
              personalForm()
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    );
  };

  const personalForm = () => {
    if (!g.player) return null;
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
          body={club ? "Import one of your team's games to make a highlight from it." : "Import a game you played in to make a highlight from it."}
          action={<Button asChild><Link to="/upload">Import game</Link></Button>}
        />
      );
    }
    if (empty) {
      return (
        <div className="flex flex-col gap-6">
          <div className="px-1">
            <h2 className="text-title-3">Make your first highlight</h2>
            <p className="mt-1 text-sm text-muted-foreground">{club ? "The best plays land on a timeline. Move them, cut them and make the video." : "Your best plays land on a timeline. Move them, cut them and make the video."}</p>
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
        subtitle={club ? "Your team's best plays, cut for social media" : "Your best plays, cut for your phone"}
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
            <DialogDescription>{club ? "Pick whose plays and what to make. The best plays land on the timeline, ready to change." : "Pick what to make. Your best plays land on the timeline, ready to change."}</DialogDescription>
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
