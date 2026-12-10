import { Link } from "react-router-dom";
import { Archive, ArchiveRestore, ChevronRight, Cloud, TriangleAlert, Trash2, VideoOff } from "lucide-react";
import { DeleteMatchDialog } from "@/components/delete-match-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { StoredMatch } from "@/types/match";
import { resultFor, teamSide, videoKind, type GameIssue } from "@scoutable/shared/lib/library-summary";
import { cn } from "@/lib/utils";

/** The day of the game inside its month group: "Sat 6". */
function dayOf(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  if (!date || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" });
}

/**
 * The columns every row shares, so a list of games reads down as well as across (Linear, Hudl). Each cell has
 * its own width; the list is a container, and below a width League goes, then Clips, then the status's words.
 */
export const GAME_COLUMNS = {
  date: "w-14 shrink-0",
  league: "w-36 shrink-0 @max-[52rem]/games:hidden",
  result: "w-20 shrink-0",
  clips: "w-12 shrink-0 text-right @max-[40rem]/games:hidden",
  video: "w-5 shrink-0",
  status: "w-36 shrink-0 @max-[40rem]/games:w-5",
} as const;

/** The column titles over the rows, in the same cells. */
export function GameColumnHeads({ showLeague }: { showLeague: boolean }) {
  const head = "text-caption font-medium text-muted-foreground";
  return (
    <div aria-hidden className={cn("flex items-center gap-3 px-4 pb-1.5", head)}>
      <span className={GAME_COLUMNS.date}>Date</span>
      {/* The colour bar's width, then the game. */}
      <span className="min-w-0 flex-1 pl-[15px]">Game</span>
      {showLeague && <span className={GAME_COLUMNS.league}>League</span>}
      <span className={GAME_COLUMNS.result}>Result</span>
      <span className={GAME_COLUMNS.clips}>Clips</span>
      <span className={GAME_COLUMNS.video} />
      <span className={GAME_COLUMNS.status} />
      {/* The hover actions and the chevron. */}
      <span className="w-[4.75rem] shrink-0" />
    </div>
  );
}

const ISSUE_TONE: Record<GameIssue["severity"], string> = {
  error: "text-destructive",
  warning: "text-amber-600 dark:text-amber-400",
  note: "text-muted-foreground",
};

/** The worst thing wrong with the game, in words, and everything in its tooltip. Nothing when all is well. */
function StatusCell({ issues, fresh }: { issues: readonly GameIssue[]; fresh?: boolean }) {
  const worst = issues[0];
  if (!worst) return <span className={GAME_COLUMNS.status} />;
  const Icon = worst.kind === "missing" || worst.kind === "unreadable" || worst.kind === "no_video" ? VideoOff : worst.severity === "warning" ? TriangleAlert : null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          key={worst.kind}
          data-status={worst.kind}
          className={cn(GAME_COLUMNS.status, "flex min-w-0 items-center gap-1.5 text-callout", ISSUE_TONE[worst.severity], fresh && "reading-in")}
        >
          {Icon ? <Icon className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0 @min-[40rem]/games:hidden" />}
          <span className="truncate @max-[40rem]/games:sr-only">
            {worst.label}
            {issues.length > 1 && <span className="text-muted-foreground"> +{issues.length - 1}</span>}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="left" className="max-w-72">
        <ul className="space-y-1">
          {issues.map((i) => (
            <li key={i.kind}>
              <span className="font-medium">{i.label}.</span> {i.detail}
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * One game in the Games list, one line in shared columns: the day, the game with its team colours, its league,
 * the result from the space's team's side, how many clips, a cloud where the video plays from the cloud, and
 * only when something is wrong or left to do, what (the worst first; lib/library-summary.ts). Fills on hover,
 * presses on pointer-down, focusable from the keyboard; archive and delete appear on hover.
 */
export function MatchRow({
  match,
  issues,
  teamName,
  leagueName,
  onDelete,
  onArchive,
  openInTab,
  fresh,
}: {
  match: StoredMatch;
  /** What is wrong or left to do, worst first (gameIssues). */
  issues: readonly GameIssue[];
  /** The space's team, for the result's side; null without one. */
  teamName: string | null;
  /** The league's name; undefined hides the column (one league in the list). */
  leagueName?: string | null;
  onDelete?: () => void;
  /** Library only: archive, or bring back an archived game. */
  onArchive?: (archived: boolean) => void;
  /** The game is open on this computer (the sidebar's Open games): marked Open, and it comes back as it was left. */
  openInTab?: boolean;
  /** Its readings arrived after the page drew it: they fade in. */
  fresh?: boolean;
}) {
  const side = teamSide(match, teamName);
  const result = resultFor(match.finalScore, side);
  const cloud = videoKind(match) === "cloud";
  return (
    <Link
      to={`/matches/${match.id}`}
      // A game with a tab comes back as its tab does: as it was left, with nothing to load.
      state={openInTab ? { via: "library_tab" } : undefined}
      data-game-row={match.id}
      data-game-date={match.date}
      data-home-team={match.homeTeam.name}
      className="group flex min-h-11 items-center gap-3 px-4 py-2 outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection"
    >
      <span className={cn(GAME_COLUMNS.date, "text-subheadline nums text-muted-foreground")}>{dayOf(match.date)}</span>

      <div className="flex min-w-0 flex-1 items-center gap-3">
        {/* Team colours */}
        <div className="flex h-7 w-[3px] shrink-0 flex-col gap-px overflow-hidden rounded-full">
          <div className="flex-1" style={{ backgroundColor: match.homeTeam.color }} />
          <div className="flex-1" style={{ backgroundColor: match.awayTeam.color }} />
        </div>
        <span data-game-title className={cn("truncate text-sm text-foreground", side ? "font-semibold" : "font-medium")} title={`${match.homeTeam.name} – ${match.awayTeam.name}`}>
          {match.title}
        </span>
        {match.isDemo && (
          <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-px text-caption text-primary">Sample game</span>
        )}
        {openInTab && <span className="shrink-0 rounded-full bg-fill-2 px-1.5 py-px text-caption text-muted-foreground">Open</span>}
      </div>

      {leagueName !== undefined && (
        <span className={cn(GAME_COLUMNS.league, "truncate text-subheadline text-muted-foreground")} title={leagueName ?? undefined}>
          {leagueName ?? ""}
        </span>
      )}

      <span key={result?.text ?? "none"} className={cn(GAME_COLUMNS.result, "text-subheadline nums", fresh && result && "reading-in")}>
        {result ? (
          <>
            {result.outcome && (
              <span className={cn("mr-1 font-semibold", result.outcome === "W" ? "text-foreground" : "text-muted-foreground")}>{result.outcome}</span>
            )}
            <span className={result.outcome === "W" ? "text-foreground" : "text-muted-foreground"}>{result.text}</span>
          </>
        ) : (
          <span className="text-muted-foreground/60">—</span>
        )}
      </span>

      <span data-clips className={cn(GAME_COLUMNS.clips, "text-subheadline nums text-muted-foreground")}>{match.eventCount ?? match.events.length}</span>

      <span className={cn(GAME_COLUMNS.video, "flex items-center justify-center")}>
        {cloud && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Cloud aria-label="Cloud video" data-video="cloud" className="size-3.5 text-muted-foreground" />
            </TooltipTrigger>
            <TooltipContent side="left">Plays from the cloud, on any computer</TooltipContent>
          </Tooltip>
        )}
      </span>

      <StatusCell issues={issues} fresh={fresh} />

      <div className="flex w-[4.75rem] shrink-0 items-center justify-end">
        {/* Archive — hover-reveal, stops navigation */}
        {onArchive && (
          <div onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
            <button
              type="button"
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-100 group-hover:opacity-100 hover:bg-fill-2 hover:text-foreground focus-visible:opacity-100 active:scale-95"
              title={match.archivedAt ? "Bring back to Games" : "Archive game"}
              aria-label={match.archivedAt ? "Bring back to Games" : "Archive game"}
              onClick={() => onArchive(!match.archivedAt)}
            >
              {match.archivedAt ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
            </button>
          </div>
        )}

        {/* Delete — hover-reveal, stops navigation */}
        {onDelete && (
          <div onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
            <DeleteMatchDialog
              matchId={match.id}
              matchTitle={match.title}
              isDemo={match.isDemo}
              trigger={
                <button
                  type="button"
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-[opacity,background-color,color] duration-100 group-hover:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 active:scale-95"
                  title="Delete game"
                >
                  <Trash2 className="size-4" />
                </button>
              }
              onDeleted={onDelete}
            />
          </div>
        )}

        <ChevronRight className="size-4 shrink-0 text-muted-foreground/50 transition-colors group-hover:text-muted-foreground" />
      </div>
    </Link>
  );
}
