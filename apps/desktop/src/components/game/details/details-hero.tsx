import { parseISO } from "date-fns";
import { motion } from "framer-motion";
import { CircleCheck, Cloud, Loader2, TriangleAlert, VideoOff } from "lucide-react";
import type { GameSetup } from "@scoutable/shared/lib/game-setup";
import { resultFor, teamSide, videoKind } from "@scoutable/shared/lib/library-summary";
import type { ReportFrameRequest } from "@scoutable/shared/lib/report-clip-source";
import { Crest } from "@/components/crest";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format-date";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { StoredMatch } from "@/types/match";
import { FrameStill } from "./frame-still";

export interface HeroActions {
  chooseVideo: () => void;
  /** The missing file was found near where it was: link that one. */
  useFound: (() => void) | null;
  /** A file of another length was linked to a synced game: the sync wants a look ("4:12 shorter"). */
  relinkGap: string | null;
  adjustSync: () => void;
  sync: () => void;
  openGame: () => void;
  checkSync: () => void;
  buildPlaylist: () => void;
}

/** What the status line says, and the one thing to do about it. */
function status(setup: GameSetup, fileName: string | null, plays: number, act: HeroActions) {
  const file = fileName ?? "the video";
  switch (setup.stage) {
    case "no_video":
      return { tone: "muted", icon: null, text: "No video yet", primary: { label: "Choose video…", run: act.chooseVideo } } as const;
    case "missing":
      return {
        tone: "error",
        icon: VideoOff,
        text: `Can’t find ${file}`,
        primary: act.useFound ? { label: "Use this file", run: act.useFound } : { label: "Locate…", run: act.chooseVideo },
      } as const;
    case "unreadable":
      return { tone: "error", icon: VideoOff, text: `No access to ${file}`, primary: { label: "Choose again…", run: act.chooseVideo } } as const;
    case "checking":
      return { tone: "muted", icon: Loader2, text: "Looking for the video…", primary: null } as const;
    case "not_synced":
      return { tone: "muted", icon: null, text: "Not synced yet", primary: { label: "Sync the game", run: act.sync } } as const;
    case "check":
      return { tone: "warning", icon: TriangleAlert, text: setup.warning?.label ?? "Check the sync", primary: { label: "Check sync", run: act.checkSync } } as const;
    case "ready":
      if (act.relinkGap)
        return { tone: "warning", icon: TriangleAlert, text: `New file is ${act.relinkGap}`, primary: { label: "Adjust the sync", run: act.adjustSync } } as const;
      return {
        tone: "success",
        icon: CircleCheck,
        text: `Ready · ${plays} ${plays === 1 ? "play" : "plays"} in the video`,
        primary: { label: "Open game", run: act.openGame },
      } as const;
  }
}

const TONE = {
  muted: "text-muted-foreground",
  error: "text-destructive",
  warning: "text-amber-600 dark:text-amber-400",
  success: "text-foreground",
} as const;

/**
 * The Details view's one picture: a still from the game's video (both crests while there is none), the teams
 * and the score large, one meta line, and where the game stands with the one thing to do next. The Games
 * page's latest-game card is the same game seen from the list (components/latest-game-card.tsx).
 */
export function DetailsHero({
  match,
  setup,
  crests,
  teamName,
  leagueName,
  clipsInPlaylists,
  still,
  fileName,
  actions,
}: {
  match: StoredMatch;
  setup: GameSetup;
  crests: [string | null, string | null];
  teamName: string | null;
  leagueName: string | null;
  /** This game's clips in the space's playlists. */
  clipsInPlaylists: number;
  still: ReportFrameRequest | null;
  fileName: string | null;
  actions: HeroActions;
}) {
  const reduced = useReducedMotionSafe();
  const side = teamSide(match, teamName);
  const result = resultFor(match.finalScore, side);
  const score = match.finalScore ?? null;
  const plays = match.eventCount ?? match.events.length;
  const meta = [match.date ? formatDate(parseISO(match.date), "weekday").replace(",", "") : null, leagueName, `${plays} plays`, clipsInPlaylists > 0 ? `${clipsInPlaylists} in playlists` : null]
    .filter(Boolean)
    .join(" · ");
  const s = status(setup, fileName, plays, actions);
  const broken = setup.stage === "missing" || setup.stage === "unreadable";
  const Icon = s.icon;

  const team = (name: string, own: boolean, crest: string | null) => (
    <span className="flex min-w-0 flex-col items-center gap-2 text-center">
      <Crest key={crest ?? "none"} url={crest} size={44} />
      <span className={cn("max-w-full truncate text-callout", own ? "font-semibold text-foreground" : "text-muted-foreground")}>{name}</span>
    </span>
  );

  return (
    <motion.section
      aria-label="Game"
      data-details-hero={setup.stage}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0.15 } : springs.standard}
      className="grid grid-cols-[minmax(0,22rem)_minmax(0,1fr)] items-center gap-7 max-[52rem]:grid-cols-1"
    >
      <FrameStill
        request={still}
        className="aspect-video w-full rounded-[14px]"
        fallback={
          broken ? (
            <span className="flex flex-col items-center gap-1.5 text-callout font-medium text-muted-foreground">
              <VideoOff className="size-6" />
              {setup.stage === "missing" ? "Video not found" : "Can’t read the video"}
            </span>
          ) : (
            <span className="flex items-center gap-4">
              <Crest url={crests[0]} size={56} />
              <Crest url={crests[1]} size={56} />
            </span>
          )
        }
      />

      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4">
          {team(match.homeTeam.name, side === "home", crests[0])}
          <span data-score className="shrink-0 text-[2rem] leading-none font-semibold tracking-tight nums">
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
        <p className="flex min-w-0 items-center justify-center gap-2 text-subheadline text-muted-foreground nums">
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
          {videoKind(match) === "cloud" && <Cloud aria-label="Cloud video" className="size-3.5 shrink-0" />}
        </p>
        <div className="flex min-h-9 items-center justify-between gap-3 border-t border-separator pt-4">
          <span data-setup-status={setup.stage} role="status" className={cn("flex min-w-0 items-center gap-1.5 text-callout", TONE[s.tone])}>
            {Icon && <Icon className={cn("size-4 shrink-0", setup.stage === "checking" && "animate-spin")} />}
            <span className="truncate">{s.text}</span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {/* Collecting from the game: quiet beside the main action, wherever there is a game to collect from. */}
            {setup.stage !== "no_video" && setup.stage !== "checking" && (
              <Button variant="outline" size="sm" onClick={actions.buildPlaylist}>
                Build a playlist
              </Button>
            )}
            {s.primary && (
              <Button variant="ink" size="sm" data-setup-action onClick={s.primary.run}>
                {s.primary.label}
              </Button>
            )}
          </span>
        </div>
      </div>
    </motion.section>
  );
}
