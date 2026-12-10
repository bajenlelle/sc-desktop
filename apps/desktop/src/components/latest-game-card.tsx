import { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Cloud, TriangleAlert, VideoOff } from "lucide-react";
import type { StoredMatch } from "@/types/match";
import { resultFor, teamSide, videoKind, type GameIssue } from "@scoutable/shared/lib/library-summary";
import { Crest } from "@/components/crest";
import { buttonVariants } from "@/components/ui/button";
import { formatDate } from "@/lib/format-date";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { useVideoSrc } from "@/lib/stream";
import { cn } from "@/lib/utils";

/** Where the frame is taken: a minute and a half into play, or ten minutes in a game with no sync. */
function frameAt(match: StoredMatch): number {
  return match.syncPoint ? Math.max(0, match.syncPoint.syncVideoTime + 90) : 600;
}

/**
 * A real frame from the game's video (a file on this computer over stream://, a cloud copy over its signed
 * URL), loaded with its metadata only and shown once it has drawn. Until then, and for a game whose video
 * can't be read, the two crests on a quiet fill.
 */
function GameFrame({ match, crests, playable }: { match: StoredMatch; crests: [string | null, string | null]; playable: boolean }) {
  const src = useVideoSrc(playable ? match.videoUrl : null);
  const [shown, setShown] = useState(false);
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-[14px] bg-fill-1 ring-1 ring-separator">
      <div aria-hidden className={cn("absolute inset-0 flex items-center justify-center gap-4 transition-opacity duration-200", shown && "opacity-0")}>
        <Crest url={crests[0]} size={56} />
        <Crest url={crests[1]} size={56} />
      </div>
      {src && (
        <video
          key={src}
          src={src}
          preload="metadata"
          muted
          playsInline
          aria-hidden
          data-game-frame
          className={cn("absolute inset-0 size-full object-cover transition-opacity duration-300 motion-reduce:transition-none", shown ? "opacity-100" : "opacity-0")}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            v.currentTime = Math.min(frameAt(match), Math.max(0, (v.duration || 0) - 1));
          }}
          onSeeked={() => setShown(true)}
        />
      )}
    </div>
  );
}

const TONE: Record<GameIssue["severity"], string> = {
  error: "text-destructive",
  warning: "text-amber-600 dark:text-amber-400",
  note: "text-muted-foreground",
};

/**
 * The newest game in the list, as the Games page's one picture: a frame from its video, both crests and the
 * score large, one meta line, what is wrong with it if anything, and Open game. The whole card opens it.
 */
export function LatestGameCard({
  match,
  issues,
  teamName,
  leagueName,
  crestOf,
  playable,
  openInTab,
}: {
  match: StoredMatch;
  issues: readonly GameIssue[];
  teamName: string | null;
  leagueName: string | null;
  crestOf: (teamName: string, leagueId?: string | null) => string | null;
  /** Its video can be read here (not a missing file). */
  playable: boolean;
  /** The game is open on this computer (the sidebar's Open games). */
  openInTab?: boolean;
}) {
  const reduced = useReducedMotionSafe();
  const side = teamSide(match, teamName);
  const result = resultFor(match.finalScore, side);
  const score = match.finalScore ?? null;
  const crests: [string | null, string | null] = [crestOf(match.homeTeam.name, match.leagueId), crestOf(match.awayTeam.name, match.leagueId)];
  const plays = match.eventCount ?? match.events.length;
  const meta = [match.date ? formatDate(match.date, "weekday").replace(",", "") : null, leagueName, `${plays} plays`].filter(Boolean).join(" · ");
  const worst = issues[0];
  const WorstIcon = worst && (worst.kind === "missing" || worst.kind === "unreadable" || worst.kind === "no_video") ? VideoOff : worst?.severity === "warning" ? TriangleAlert : null;
  const team = (name: string, own: boolean, crest: string | null) => (
    <span className="flex min-w-0 flex-col items-center gap-2 text-center">
      <Crest key={crest ?? "none"} url={crest} size={44} />
      <span className={cn("max-w-full truncate text-callout", own ? "font-semibold text-foreground" : "text-muted-foreground")}>{name}</span>
    </span>
  );

  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0.15 } : springs.standard}
    >
      <Link
        to={`/matches/${match.id}`}
        state={openInTab ? { via: "library_tab" } : undefined}
        data-latest-game={match.id}
        aria-label={`Open ${match.title}`}
        className="group grid grid-cols-[minmax(0,22rem)_minmax(0,1fr)] items-center gap-6 rounded-2xl p-3 ring-1 ring-separator outline-none transition-[background-color,transform] duration-100 hover:bg-fill-1 active:scale-[0.995] active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-selection @max-[40rem]/games:grid-cols-1"
      >
        <span data-game-title className="sr-only">{match.title}</span>
        <GameFrame match={match} crests={crests} playable={playable} />

        <div className="flex min-w-0 flex-col gap-4 pr-3 @max-[40rem]/games:px-1 @max-[40rem]/games:pb-1">
          <span className="flex items-center gap-2 text-subheadline font-medium text-muted-foreground">
            Latest game
            {openInTab && <span className="rounded-full bg-fill-2 px-1.5 py-px text-caption">Open</span>}
          </span>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4">
            {team(match.homeTeam.name, side === "home", crests[0])}
            <span data-score className="shrink-0 text-[1.75rem] leading-none font-semibold tracking-tight nums">
              {score ? (
                <>
                  <span className={score.home > score.away ? "text-foreground" : "text-muted-foreground"}>{score.home}</span>
                  <span className="px-1.5 text-muted-foreground/50">–</span>
                  <span className={score.away > score.home ? "text-foreground" : "text-muted-foreground"}>{score.away}</span>
                </>
              ) : (
                <span className="text-title-3 text-muted-foreground">vs</span>
              )}
            </span>
            {team(match.awayTeam.name, side === "away", crests[1])}
          </div>
          <div className="flex min-w-0 items-center gap-2 text-subheadline text-muted-foreground nums">
            <span className="truncate">
              {result?.outcome && (
                <>
                  <span data-result={result.outcome} className={cn("font-semibold", result.outcome === "W" && "text-foreground")}>
                    {result.outcome === "W" ? "Won" : "Lost"}
                  </span>
                  {" · "}
                </>
              )}
              {meta}
            </span>
            {videoKind(match) === "cloud" && <Cloud aria-label="Cloud video" data-video="cloud" className="size-3.5 shrink-0" />}
          </div>
          <div className="flex items-center justify-between gap-3">
            <span data-status={worst?.kind} className={cn("flex min-w-0 items-center gap-1.5 text-callout", worst ? TONE[worst.severity] : "")} title={issues.map((i) => `${i.label}. ${i.detail}`).join("\n") || undefined}>
              {worst && WorstIcon && <WorstIcon className="size-3.5 shrink-0" />}
              {worst && <span className="truncate">{worst.label}</span>}
            </span>
            <span className={cn(buttonVariants({ size: "sm" }), "shrink-0")}>Open game</span>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}
