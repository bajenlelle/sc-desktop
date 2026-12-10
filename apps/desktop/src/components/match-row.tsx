import { Link } from "react-router-dom";
import { Archive, ArchiveRestore, ChevronRight, Cloud, TriangleAlert, Trash2, VideoOff } from "lucide-react";
import { DeleteMatchDialog } from "@/components/delete-match-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { StoredMatch } from "@/types/match";
import { resultFor, teamSide, videoKind, type GameIssue } from "@scoutable/shared/lib/library-summary";
import { cn } from "@/lib/utils";
import { Crest } from "@/components/crest";

/** The day of the game inside its month group: "Sat 6". */
function dayOf(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  if (!date || Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" });
}

/**
 * The columns every row shares, so the scores line up down the page as on a fixture list. The list is a
 * container (`@container/games`): below a width League goes, then the status's words.
 */
const COL = {
  date: "w-12 shrink-0",
  score: "w-[4.75rem] shrink-0 text-center",
  league: "w-32 shrink-0 @max-[56rem]/games:hidden",
  mark: "w-4 shrink-0 text-center",
  video: "w-5 shrink-0",
  status: "w-36 shrink-0 @max-[44rem]/games:w-5",
  actions: "w-[4.75rem] shrink-0",
} as const;

const ISSUE_TONE: Record<GameIssue["severity"], string> = {
  error: "text-destructive",
  warning: "text-amber-600 dark:text-amber-400",
  note: "text-muted-foreground",
};

/** The worst thing wrong with the game, in words, and everything in its tooltip. Nothing when all is well. */
function StatusCell({ issues, fresh }: { issues: readonly GameIssue[]; fresh?: boolean }) {
  const worst = issues[0];
  if (!worst) return <span className={COL.status} />;
  const Icon = worst.kind === "missing" || worst.kind === "unreadable" || worst.kind === "no_video" ? VideoOff : worst.severity === "warning" ? TriangleAlert : null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          key={worst.kind}
          data-status={worst.kind}
          className={cn(COL.status, "flex min-w-0 items-center gap-1.5 text-callout", ISSUE_TONE[worst.severity], fresh && "reading-in")}
        >
          {Icon ? <Icon className="size-3.5 shrink-0" /> : <span className="size-3.5 shrink-0 @min-[44rem]/games:hidden" />}
          <span className="truncate @max-[44rem]/games:sr-only">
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
 * One game in the Games list, as a line of a fixture list: the day, the home team's name and crest, the score
 * in the middle (the winner's figure in ink), the away team's crest and name; then the league (when the list
 * holds more than one), W or L when the space's team played, a cloud where the video plays from the cloud, and
 * only when something is wrong or left to do, what (the worst first; lib/library-summary.ts). Fills on hover,
 * presses on pointer-down, focusable from the keyboard; archive and delete appear on hover.
 */
export function MatchRow({
  match,
  issues,
  teamName,
  leagueName,
  crestOf,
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
  /** A team's crest by its name in this game's league (lib/team-crests.ts). */
  crestOf: (teamName: string, leagueId?: string | null) => string | null;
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
  const score = match.finalScore ?? null;
  const cloud = videoKind(match) === "cloud";
  const plays = match.eventCount ?? match.events.length;
  const homeWon = score ? score.home > score.away : false;
  const awayWon = score ? score.away > score.home : false;
  const crest = (name: string) => <Crest key={crestOf(name, match.leagueId) ?? "none"} url={crestOf(name, match.leagueId)} />;
  return (
    <Link
      to={`/matches/${match.id}`}
      // A game with a tab comes back as its tab does: as it was left, with nothing to load.
      state={openInTab ? { via: "library_tab" } : undefined}
      data-game-row={match.id}
      data-game-date={match.date}
      data-home-team={match.homeTeam.name}
      title={`${match.title} · ${plays} plays`}
      className="group flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection"
    >
      <span data-game-title className="sr-only">{match.title}</span>
      <span data-clips className="sr-only">{plays} plays</span>
      <span className={cn(COL.date, "text-subheadline nums text-muted-foreground")}>{dayOf(match.date)}</span>

      {/* Home: name toward the score, then the crest. */}
      <span className="flex min-w-0 flex-1 items-center justify-end gap-2">
        <span className={cn("truncate text-sm", side === "home" ? "font-semibold text-foreground" : "text-foreground/90")}>{match.homeTeam.name}</span>
        {crest(match.homeTeam.name)}
      </span>

      <span
        key={score ? `${score.home}-${score.away}` : "none"}
        data-score
        className={cn(COL.score, "text-[0.9375rem] font-semibold nums", fresh && score && "reading-in")}
      >
        {score ? (
          <>
            <span className={homeWon ? "text-foreground" : "text-muted-foreground"}>{score.home}</span>
            <span className="px-1 text-muted-foreground/60">–</span>
            <span className={awayWon ? "text-foreground" : "text-muted-foreground"}>{score.away}</span>
          </>
        ) : (
          <span className="text-callout font-normal text-muted-foreground">vs</span>
        )}
      </span>

      {/* Away: the crest, then the name, then the game's own marks. */}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {crest(match.awayTeam.name)}
        <span className={cn("truncate text-sm", side === "away" ? "font-semibold text-foreground" : "text-foreground/90")}>{match.awayTeam.name}</span>
        {match.isDemo && (
          <span className="shrink-0 rounded-full bg-fill-2 px-1.5 py-px text-caption text-muted-foreground">Sample game</span>
        )}
        {openInTab && <span className="shrink-0 rounded-full bg-fill-2 px-1.5 py-px text-caption text-muted-foreground">Open</span>}
      </span>

      {leagueName !== undefined && (
        <span className={cn(COL.league, "truncate text-subheadline text-muted-foreground")} title={leagueName ?? undefined}>
          {leagueName ?? ""}
        </span>
      )}

      <span
        data-result={result?.outcome ?? undefined}
        aria-label={result?.outcome === "W" ? "Won" : result?.outcome === "L" ? "Lost" : undefined}
        className={cn(COL.mark, "text-subheadline font-semibold", result?.outcome === "W" ? "text-foreground" : "text-muted-foreground")}
      >
        {result?.outcome ?? ""}
      </span>

      <span className={cn(COL.video, "flex items-center justify-center")}>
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

      <div className={cn(COL.actions, "flex items-center justify-end")}>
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
