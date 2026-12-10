import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Loader2 } from "lucide-react";
import { gameCountdown, type ReportListItem } from "@scoutable/shared/lib/scouting-report-list";
import { reportGameDay } from "@scoutable/shared/lib/team-report";
import type { ReportGame } from "@scoutable/shared/lib/report-draft";
import { sortReaders, type ReportReader } from "@scoutable/shared/lib/scouting-report-inbox";
import { Crest } from "@/components/crest";
import { buttonVariants } from "@/components/ui/button";
import { relativeTime } from "@/lib/format-date";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { getReportDelivery } from "@/lib/scouting-report-inbox-db";
import { cn } from "@/lib/utils";
import { ReportFaces } from "./report-faces";

/** "Erik, Sami and 2 more": the first names of those who haven't opened it, as many as read well. */
function notYet(readers: readonly ReportReader[]): string | null {
  const names = readers.filter((r) => !r.openedAt).map((r) => r.name.trim().split(/\s+/)[0] || r.name);
  if (names.length === 0) return null;
  if (names.length <= 3) return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** Who a shared report reaches, read once for the card (get_scouting_report_delivery); null until read or on failure. */
function useReaders(reportId: string | null): ReportReader[] | null {
  const [readers, setReaders] = useState<{ id: string; list: ReportReader[] } | null>(null);
  useEffect(() => {
    if (!reportId) return;
    let current = true;
    getReportDelivery(reportId)
      .then((d) => current && setReaders({ id: reportId, list: sortReaders(d.readers) }))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [reportId]);
  return readers && readers.id === reportId ? readers.list : null;
}

export type NextGameCardProps = {
  /** "Next game" for the space's next game, "Coming up" for the soonest report with a game ahead. */
  eyebrow: string;
  teamName: string;
  game: ReportGame;
  /** The space's team's crest and the opponent's. */
  ownCrest: string | null;
  theirCrest: string | null;
  /** The report for this game; absent: none yet. */
  item?: ReportListItem;
  /** With none yet: the coach's latest report on this team (another game), to start from. */
  last?: ReportListItem;
  /** How many a report sent to phones reaches and how many opened it. */
  reach?: { reached: number; opened: number };
  photos: ReadonlyMap<string, string>;
  now: Date;
  busy?: boolean;
  onOpen: () => void;
  onStart: () => void;
  onShareAgain: () => void;
  /** Start from last report: a copy of `last` for this game. */
  onStartFromLast: () => void;
};

/**
 * The Reports page's one picture: the game the coach prepares for next. Both crests on a quiet tile, the
 * day and how far off it is, the opponent's name large, the players in the report by face and number, where
 * the report stands, and its one action: Start report, Continue, Open report or Share again. The whole card
 * acts.
 */
export function NextGameCard(props: NextGameCardProps) {
  const { item, reach, game, now } = props;
  const reduced = useReducedMotionSafe();
  const live = item?.status === "live";
  const readers = useReaders(live && reach && reach.reached > 0 ? item!.reportId : null);
  const countdown = gameCountdown(game.at, now);
  const where = game.home ? "Away" : "Home";
  const eyebrow = [props.eyebrow, reportGameDay(game.at), countdown, where].filter(Boolean).join(" · ");

  let state: React.ReactNode;
  let action: string;
  let run: () => void;
  // The quiet second way, beside the action: only when a new report can start from the last one.
  let other: { label: string; run: () => void } | null = null;
  if (!item && props.last) {
    const last = props.last;
    const when = last.game ? reportGameDay(last.game.at) : relativeTime(last.changedAt, now.getTime());
    state = (
      <span className="text-muted-foreground nums">
        <span className="font-medium text-foreground">No report yet</span>
        {` · last time: ${when}`}
        {last.players > 0 ? ` · ${last.players === 1 ? "1 player" : `${last.players} players`}` : ""}
      </span>
    );
    action = "Start from last report";
    run = props.onStartFromLast;
    other = { label: "Start fresh", run: props.onStart };
  } else if (!item) {
    state = <span className="text-muted-foreground">No report yet</span>;
    action = "Start report";
    run = props.onStart;
  } else if (item.status === "draft") {
    const edited = relativeTime(item.changedAt, now.getTime());
    state = (
      <span className="text-muted-foreground">
        <span className="font-medium text-foreground">Draft</span>
        {edited ? ` · edited ${edited}` : ""}
        {item.players === 0 ? " · no players yet" : ""}
      </span>
    );
    action = "Continue";
    run = props.onOpen;
  } else if (live && reach && reach.reached > 0) {
    const missing = readers ? notYet(readers) : null;
    state = (
      <span className="flex min-w-0 flex-col gap-1.5">
        <span className="flex items-center gap-2.5">
          <span className="nums">
            <span className="font-medium text-foreground">Seen by {reach.opened}</span>
            <span className="text-muted-foreground"> of {reach.reached}</span>
          </span>
          <ReachBar opened={reach.opened} reached={reach.reached} className="w-24" />
        </span>
        {missing && <span className="truncate text-muted-foreground">Not yet: {missing}</span>}
      </span>
    );
    action = "Open report";
    run = props.onOpen;
  } else if (live) {
    state = (
      <span className="text-muted-foreground nums">
        <span className="font-medium text-foreground">Shared</span> · {item.opens === 1 ? "1 open" : `${item.opens} opens`}
      </span>
    );
    action = "Open report";
    run = props.onOpen;
  } else {
    state = <span className="font-medium text-muted-foreground">{item.status === "expired" ? "Link expired" : "Sharing stopped"}</span>;
    action = "Share again";
    run = props.onShareAgain;
  }

  return (
    <motion.div initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={reduced ? { duration: 0.15 } : springs.standard}>
      {/* The whole card acts (its action); the real buttons inside carry the keyboard. */}
      <div
        data-next-game={game.id}
        data-report-state={item ? item.status : props.last ? "none_with_last" : "none"}
        onClick={(e) => {
          if (props.busy || (e.target as HTMLElement).closest("button")) return;
          run();
        }}
        className={cn(
          "group grid w-full grid-cols-[11rem_minmax(0,1fr)] items-center gap-6 rounded-2xl p-3 text-left ring-1 ring-separator transition-[background-color,transform] duration-100 hover:bg-fill-1 has-[[data-primary]:active]:scale-[0.995] has-[[data-primary]:active]:bg-fill-2 has-[[data-primary]:focus-visible]:ring-2 has-[[data-primary]:focus-visible]:ring-selection @max-[36rem]/reports:grid-cols-1",
          props.busy && "opacity-70",
        )}
      >
        <span aria-hidden className="flex aspect-[4/3] items-center justify-center gap-3 rounded-[14px] bg-fill-1 ring-1 ring-separator @max-[36rem]/reports:aspect-[3/1]">
          <Crest url={props.ownCrest} size={44} />
          <span className="text-subheadline font-medium text-muted-foreground">vs</span>
          <Crest url={props.theirCrest} size={56} />
        </span>

        <span className="flex min-w-0 flex-col gap-3 pr-2">
          <span className="text-subheadline font-medium text-muted-foreground nums">{eyebrow}</span>
          <span className="truncate text-[1.375rem] leading-tight font-semibold tracking-[-0.016em] text-foreground">{props.teamName}</span>
          {(item ?? props.last) && (item ?? props.last)!.faces.length > 0 && (
            <ReportFaces faces={(item ?? props.last)!.faces} total={(item ?? props.last)!.players} photos={props.photos} size={36} spread />
          )}
          <span className="flex items-end justify-between gap-3 text-callout">
            <span className="min-w-0">{state}</span>
            <span className="flex shrink-0 items-center gap-2">
              {other && (
                <button type="button" disabled={props.busy} onClick={other.run} className={buttonVariants({ size: "sm", variant: "ghost" })}>
                  {other.label}
                </button>
              )}
              <button
                type="button"
                data-primary
                disabled={props.busy}
                onClick={run}
                aria-label={`${action}: ${props.teamName}, ${reportGameDay(game.at)}`}
                className={cn(buttonVariants({ size: "sm" }), "shrink-0 outline-none")}
              >
                {props.busy && <Loader2 className="animate-spin" />}
                {action}
              </button>
            </span>
          </span>
        </span>
      </div>
    </motion.div>
  );
}

/** How many of those it reaches have opened it: a thin ink bar on a fill. */
export function ReachBar({ opened, reached, className }: { opened: number; reached: number; className?: string }) {
  const v = reached > 0 ? Math.min(1, opened / reached) : 0;
  return (
    <span aria-hidden className={cn("block h-1 overflow-hidden rounded-full bg-fill-3", className)}>
      <span className="block h-full rounded-full bg-foreground transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${Math.max(v > 0 ? 6 : 0, v * 100)}%` }} />
    </span>
  );
}
