/**
 * Plays: every play of the subject's in the project's games (suggestions, assists, rebounds), by game, to add to
 * the video, and a way to cut any stretch of a game by hand for what the stats don't have.
 */
import { useMemo, useState } from "react";
import { Check, Plus, Scissors } from "lucide-react";
import { eventLabel, playClock } from "@scoutable/shared/lib/events";
import type { SubjectPlay, SubjectPlayKind } from "@scoutable/shared/lib/highlight-games";
import { formatLength, playName } from "@/components/highlight/highlight-parts";
import { Button } from "@/components/ui/button";
import { PlayRowCells, playRowClass, REVEAL, RowTip } from "@/components/plays/play-row";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface PlaysPanelGame {
  id: string;
  title: string;
  plays: SubjectPlay[];
  /** The stretches cut from it by hand, in the video's order: where each is in the game, and how long. */
  cuts: { id: string; at: string | null; seconds: number }[];
  /** Its video is on this computer and it's synced: plays can be added and cut. */
  usable: boolean;
}

type Filter = "all" | "baskets" | "three" | "dunk" | "defence" | "assist" | "rebound";

const FILTERS: { id: Filter; label: string; kinds: SubjectPlayKind[] | null }[] = [
  { id: "all", label: "All", kinds: null },
  { id: "baskets", label: "Baskets", kinds: ["two", "three", "dunk"] },
  { id: "three", label: "Threes", kinds: ["three"] },
  { id: "dunk", label: "Dunks", kinds: ["dunk"] },
  { id: "defence", label: "Blocks and steals", kinds: ["block", "steal"] },
  { id: "assist", label: "Assists", kinds: ["assist"] },
  { id: "rebound", label: "Rebounds", kinds: ["rebound"] },
];

/** What a play is called in the list. */
export function subjectPlayName(p: SubjectPlay): string {
  if (p.candidate) return playName(p.candidate);
  if (p.kind === "other") return eventLabel(p.anchor);
  if (p.kind === "assist") return "Assist";
  const sub = p.anchor.subType?.toLowerCase() ?? "";
  return sub.startsWith("off") ? "Offensive rebound" : "Rebound";
}

/** The score after the play, the side that scored in bold: what every play row in the app shows. */
function scoreAfter(p: SubjectPlay): { home: number; away: number; scored: 1 | 2 } | null {
  const e = p.anchor;
  if (e.scoreHome == null || e.scoreAway == null) return null;
  return { home: e.scoreHome, away: e.scoreAway, scored: e.player?.teamNumber === 2 ? 2 : 1 };
}

/** A row action, as the app's play rows draw theirs. */
const rowAction =
  "flex size-6 shrink-0 items-center justify-center rounded-md outline-none transition-[background-color,transform,opacity,color] duration-100 hover:bg-fill-2 active:scale-90 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-selection [&_svg]:size-3.5";

export function PlaysPanel({ games, inProject, onAdd, onShow, onCut, onShowCut, withPlayer = false }: {
  games: PlaysPanelGame[];
  /** A team's video: each play says whose it is. */
  withPlayer?: boolean;
  /** Play keys already in the video. */
  inProject: ReadonlySet<string>;
  onAdd: (p: SubjectPlay) => void;
  /** A play already in the video: select its clip. */
  onShow: (p: SubjectPlay) => void;
  onCut: (gameId: string) => void;
  /** A cut in the video: select its clip. */
  onShowCut: (clipId: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const kinds = FILTERS.find((f) => f.id === filter)!.kinds;
  const shown = useMemo(
    () => games.map((g) => ({ ...g, plays: kinds ? g.plays.filter((p) => kinds.includes(p.kind)) : g.plays })),
    [games, kinds],
  );
  const present = new Set(games.flatMap((g) => g.plays.map((p) => p.kind)));
  return (
    <section aria-label="Plays" className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap gap-1 px-3 pt-3 pb-2" role="group" aria-label="Show">
        {FILTERS.filter((f) => !f.kinds || f.kinds.some((k) => present.has(k))).map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={cn(
              "h-6 rounded-md px-2 text-xs font-medium outline-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-selection",
              filter === f.id ? "bg-fill-2 text-foreground" : "text-muted-foreground hover:bg-fill-1 hover:text-foreground",
            )}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {shown.map((g) => (
          <div key={g.id} className="mb-3">
            <div className="flex items-center gap-1 px-1 py-1">
              <p className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">{g.title}</p>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label={`Cut from ${g.title}`} disabled={!g.usable} onClick={() => onCut(g.id)} className="text-muted-foreground">
                    <Scissors />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">Cut any part of this game</TooltipContent>
              </Tooltip>
            </div>
            {g.cuts.length > 0 && (
              <ul className="mb-1 flex flex-col" aria-label={`Your cuts from ${g.title}`}>
                {g.cuts.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => onShowCut(c.id)}
                      aria-label={`Show your cut${c.at ? ` at ${c.at}` : ""}`}
                      className={cn(playRowClass({ selected: false }), "rounded-md")}
                      data-cut-id={c.id}
                    >
                      <span className="flex w-3 shrink-0 justify-center"><Scissors className="size-3 text-muted-foreground" /></span>
                      <span className="shrink-0 whitespace-nowrap text-muted-foreground nums">{c.at ?? ""}</span>
                      <span className="min-w-0 flex-1 truncate font-medium">Your cut</span>
                      <span className="shrink-0 text-muted-foreground nums">{formatLength(c.seconds)}</span>
                      <span className={cn(rowAction, "text-muted-foreground")}><Check /></span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {g.plays.length === 0 ? (
              <p className="px-1 py-1 text-xs text-muted-foreground">No plays like this</p>
            ) : (
              <ul className="flex flex-col">
                {g.plays.map((p) => {
                  const added = inProject.has(p.key);
                  const name = subjectPlayName(p);
                  return (
                    <li key={p.key}>
                      <div
                        role="button"
                        tabIndex={0}
                        aria-disabled={!g.usable}
                        onClick={() => g.usable && (added ? onShow(p) : onAdd(p))}
                        onKeyDown={(e) => {
                          // Enter adds it; Space plays and pauses the video wherever focus is (key-scope.ts).
                          if (e.key === "Enter" && g.usable) {
                            e.preventDefault();
                            if (added) onShow(p);
                            else onAdd(p);
                          }
                        }}
                        aria-label={`${added ? "Show" : "Add"} ${name}, ${playClock(p.anchor)}`}
                        className={cn(playRowClass({ selected: false }), "rounded-md", !g.usable && "pointer-events-none")}
                        data-play-key={p.key}
                      >
                        <PlayRowCells
                          event={p.anchor}
                          clock="with-period"
                          now={false}
                          strong={added}
                          team={null}
                          labels={[]}
                          score={scoreAfter(p)}
                          what={name}
                          showWho={withPlayer}
                          dim={!g.usable}
                          actions={
                            added ? (
                              <RowTip label="In the video. Show it">
                                <span className={cn(rowAction, "text-primary")} aria-hidden><Check className="stroke-[2.5]" /></span>
                              </RowTip>
                            ) : (
                              <RowTip label="Add to the video">
                                <span className={cn(rowAction, REVEAL, "text-muted-foreground hover:text-foreground")} aria-hidden><Plus /></span>
                              </RowTip>
                            )
                          }
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
