/**
 * Plays: every play of the subject's in the project's games (suggestions, assists, rebounds), by game, to add to
 * the video, and a way to cut any stretch of a game by hand for what the stats don't have.
 */
import { useMemo, useState } from "react";
import { Check, Plus, Scissors } from "lucide-react";
import { playClock } from "@scoutable/shared/lib/events";
import type { SubjectPlay, SubjectPlayKind } from "@scoutable/shared/lib/highlight-games";
import { formatLength, playName } from "@/components/highlight/highlight-parts";
import { Button } from "@/components/ui/button";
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
  if (p.kind === "assist") return "Assist";
  const sub = p.anchor.subType?.toLowerCase() ?? "";
  return sub.startsWith("off") ? "Offensive rebound" : "Rebound";
}

function scoreAfter(p: SubjectPlay): string | null {
  const e = p.anchor;
  return e.scoreHome != null && e.scoreAway != null ? `${e.scoreHome}–${e.scoreAway}` : null;
}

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
                      className="group flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left outline-none transition-colors duration-100 hover:bg-fill-1 focus-visible:ring-2 focus-visible:ring-selection"
                      data-cut-id={c.id}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1 truncate text-sm text-foreground"><Scissors className="size-3 shrink-0 text-muted-foreground" />Your cut</span>
                        <span className="block text-xs text-muted-foreground nums">{c.at ? `${c.at} · ` : ""}{formatLength(c.seconds)}</span>
                      </span>
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full text-primary">
                        <Check className="size-4" />
                      </span>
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
                  const score = scoreAfter(p);
                  return (
                    <li key={p.key}>
                      <button
                        type="button"
                        disabled={!g.usable}
                        onClick={() => (added ? onShow(p) : onAdd(p))}
                        aria-label={`${added ? "Show" : "Add"} ${subjectPlayName(p)}, ${playClock(p.anchor)}`}
                        className="group flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left outline-none transition-colors duration-100 hover:bg-fill-1 focus-visible:ring-2 focus-visible:ring-selection disabled:opacity-50"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-foreground">
                            {withPlayer && p.anchor.player ? <span className="text-muted-foreground">{p.anchor.player.pno ? `#${p.anchor.player.pno} ` : ""}{p.anchor.player.familyName} · </span> : null}
                            {subjectPlayName(p)}
                          </span>
                          <span className="block text-xs text-muted-foreground nums">{playClock(p.anchor)}{score ? ` · ${score}` : ""}</span>
                        </span>
                        <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full", added ? "text-primary" : "text-muted-foreground group-hover:bg-fill-2 group-hover:text-foreground")}>
                          {added ? <Check className="size-4" /> : <Plus className="size-4" />}
                        </span>
                      </button>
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
