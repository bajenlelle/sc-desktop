/**
 * Whose name plate it is: the clip's game's players by team, opened at
 * `anchor` (the bar's button, or the plate itself). The play's own player is first, so Enter takes them; a
 * shirt number or part of a name finds anyone else. The plays name the
 * players at once and the box score adds those who have none.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { gameRoster, playerMatches, type GamePlayer } from "@scoutable/shared/lib/player-roster";
import type { GameStats } from "@scoutable/shared/lib/stats-card-data";
import type { League } from "@scoutable/shared/types/league";
import type { StoredMatch } from "@/types/match";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { SearchField } from "@/components/ui/search-field";
import { loadGameStats } from "@/lib/stats-card-data";
import { cn } from "@/lib/utils";

interface PlayersProps {
  match: StoredMatch | undefined;
  eventId: number | null;
  leagues: League[];
  onPick: (player: GamePlayer) => void;
  /** Offers to take the name away. */
  onNone?: () => void;
}

export function NamePicker({
  open,
  onOpenChange,
  anchor,
  ...players
}: PlayersProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A PopoverTrigger or PopoverAnchor. */
  anchor: React.ReactNode;
}) {
  return (
    // Modal: in the report's sheet its list wouldn't scroll otherwise (ui/popover.tsx).
    <Popover modal open={open} onOpenChange={onOpenChange}>
      {anchor}
      <PopoverContent
        align="start"
        className="flex max-h-[min(20rem,var(--radix-popover-content-available-height))] w-60 flex-col gap-1.5 p-1.5"
        collisionPadding={8}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <Players {...players} />
      </PopoverContent>
    </Popover>
  );
}

function Players({ match, eventId, leagues, onPick, onNone }: PlayersProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [boxScore, setBoxScore] = useState<GameStats | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!match) return;
    let stale = false;
    loadGameStats(match, leagues)
      .then((stats) => !stale && setBoxScore(stats))
      .catch(() => {}); // the plays' players are there without it
    return () => {
      stale = true;
    };
  }, [match, leagues]);

  const teams = useMemo(
    () => (match ? gameRoster(match, { boxScore, play: match.events?.find((e) => e.eventId === eventId) }) : []),
    [match, boxScore, eventId],
  );
  const shown = teams
    .map((t) => ({ ...t, players: t.players.filter((p) => playerMatches(p, query)) }))
    .filter((t) => t.players.length > 0);
  const flat = shown.flatMap((t) => t.players);
  const index = Math.min(active, flat.length - 1);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.max(0, Math.min(flat.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)));
      setActive(next);
      listRef.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      if (flat[index]) onPick(flat[index]);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5" onKeyDown={onKeyDown}>
      <SearchField
        autoFocus
        role="combobox"
        aria-expanded
        aria-controls="name-picker-list"
        aria-activedescendant={flat[index] ? `name-picker-${index}` : undefined}
        aria-label="Search players"
        placeholder="Name or number"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
      />
      <div ref={listRef} id="name-picker-list" role="listbox" aria-label="Players" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {flat.length === 0 && (
          <p className="px-2 py-3 text-callout text-muted-foreground">
            {teams.length === 0 ? "This game has no player list. Use Text to write a name." : `No player matches "${query.trim()}". Use Text to write a name.`}
          </p>
        )}
        {shown.map((team, t) => {
          const before = shown.slice(0, t).reduce((n, x) => n + x.players.length, 0);
          return (
            <div key={t} role="group" aria-label={team.teamName}>
              <p className="truncate px-2 pt-1.5 pb-0.5 text-caption text-muted-foreground">{team.teamName}</p>
              {team.players.map((p, i) => {
                const k = before + i;
                return (
                  <div
                    key={p.playerId}
                    id={`name-picker-${k}`}
                    data-index={k}
                    role="option"
                    aria-selected={k === index}
                    onPointerMove={() => k !== index && setActive(k)}
                    onClick={() => onPick(p)}
                    className={cn("flex items-center gap-2 rounded-md px-2 py-1 text-sm active:opacity-70", k === index && "bg-fill-2")}
                  >
                    <span className="w-6 shrink-0 text-right text-muted-foreground nums">{p.number ?? ""}</span>
                    <span className="truncate">{p.name}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {onNone && (
        <button
          type="button"
          onClick={onNone}
          className="shrink-0 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-fill-2 focus-visible:bg-fill-2 active:opacity-70"
        >
          Remove name
        </button>
      )}
    </div>
  );
}
