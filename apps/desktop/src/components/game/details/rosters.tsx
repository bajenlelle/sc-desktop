import { useMemo } from "react";
import { Plus, X } from "lucide-react";
import { gameRoster, type GamePlayer } from "@scoutable/shared/lib/player-roster";
import { Crest } from "@/components/crest";
import { PlayerPhoto } from "@/components/report/player-photo";
import { usePlayerPhotos } from "@/components/report/use-player-photos";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { StoredMatch } from "@/types/match";
import { Disclosure } from "./disclosure";

export interface RosterEntry {
  jerseyNumber: string;
  playerName: string;
}

/** Fields inside a row: plain text until hovered or focused. */
const inlineField =
  "h-8 border-0 bg-transparent px-1.5 shadow-none ring-0 hover:bg-fill-1 focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-selection";

const norm = (s: string) => s.trim().toLowerCase();

/** The league player a roster line is, by shirt number, else by name: whose photo the line shows. */
function playerFor(entry: RosterEntry, players: readonly GamePlayer[]): GamePlayer | null {
  const n = entry.jerseyNumber.trim();
  return (n && players.find((p) => p.number === n)) || (entry.playerName.trim() && players.find((p) => norm(p.name) === norm(entry.playerName))) || null;
}

function TeamRoster({
  name,
  crest,
  roster,
  players,
  photos,
  onChange,
  onCommit,
}: {
  name: string;
  crest: string | null;
  roster: RosterEntry[];
  players: readonly GamePlayer[];
  photos: ReadonlyMap<string, string>;
  onChange: (next: RosterEntry[]) => void;
  /** Saves the given roster (blur, add, remove). */
  onCommit: (next: RosterEntry[]) => void;
}) {
  const update = (i: number, field: keyof RosterEntry, value: string) => {
    const next = [...roster];
    next[i] = { ...next[i], [field]: value };
    onChange(next);
  };
  return (
    <div className="min-w-0" data-roster={name}>
      <div className="flex items-center gap-2.5 px-1 pb-2">
        <Crest url={crest} size={24} />
        <h4 className="truncate text-sm font-semibold text-foreground">{name}</h4>
      </div>
      <ul>
        {roster.map((entry, i) => {
          const player = playerFor(entry, players);
          return (
            <li key={i} className="group flex min-h-10 items-center gap-1.5 rounded-md px-1 focus-within:bg-fill-1/60">
              <PlayerPhoto
                photoKey={player ? photos.get(player.playerId) : undefined}
                px={28}
                // No league photo: nothing in its place (the number is beside it), so faces stand out where they are.
                fallback={<span aria-hidden className="size-7 shrink-0" />}
              />
              <Input
                aria-label="Number"
                placeholder="#"
                className={cn(inlineField, "w-11 text-right font-semibold nums")}
                value={entry.jerseyNumber}
                onChange={(e) => update(i, "jerseyNumber", e.target.value)}
                onBlur={() => onCommit(roster)}
              />
              <Input
                aria-label="Player name"
                placeholder="Player name"
                className={cn(inlineField, "min-w-0 flex-1")}
                value={entry.playerName}
                onChange={(e) => update(i, "playerName", e.target.value)}
                onBlur={() => onCommit(roster)}
              />
              {roster.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove ${entry.playerName || "player"}`}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-[opacity,background-color] duration-100 group-hover:opacity-100 hover:bg-fill-2 hover:text-destructive focus-visible:opacity-100 active:scale-95"
                  onClick={() => {
                    const next = roster.filter((_, idx) => idx !== i);
                    onChange(next);
                    onCommit(next);
                  }}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={() => onChange([...roster, { jerseyNumber: "", playerName: "" }])}
        className="mt-1 flex h-8 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground outline-none transition-colors duration-100 hover:bg-fill-1 hover:text-foreground active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-selection"
      >
        <Plus className="size-4" />
        Add player
      </button>
    </div>
  );
}

const counted = (r: RosterEntry[]) => r.filter((e) => e.playerName.trim() || e.jerseyNumber.trim()).length;

/**
 * Both rosters side by side under their crests, folded under one row that counts them. A line shows the
 * league photo of the player it matches in the game's plays (by number, else name); a line without one
 * keeps its place empty, never initials. Edited in place, saved on leaving a field.
 */
export function Rosters({
  match,
  crests,
  home,
  away,
  onHomeChange,
  onAwayChange,
  onHomeCommit,
  onAwayCommit,
}: {
  match: StoredMatch;
  crests: [string | null, string | null];
  home: RosterEntry[];
  away: RosterEntry[];
  onHomeChange: (r: RosterEntry[]) => void;
  onAwayChange: (r: RosterEntry[]) => void;
  onHomeCommit: (r: RosterEntry[]) => void;
  onAwayCommit: (r: RosterEntry[]) => void;
}) {
  const teams = useMemo(() => gameRoster(match), [match]);
  const playersOf = (name: string) => teams.find((t) => t.teamName === name)?.players ?? [];
  const homePlayers = playersOf(match.homeTeam.name);
  const awayPlayers = playersOf(match.awayTeam.name);
  const photos = usePlayerPhotos(useMemo(() => [...homePlayers, ...awayPlayers].map((p) => p.playerId), [homePlayers, awayPlayers]));
  return (
    <Disclosure
      title="Rosters"
      data-section="rosters"
      summary={
        <span>
          {counted(home)} + {counted(away)} players
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-8 pt-2">
        <TeamRoster
          name={match.homeTeam.name || "Home"}
          crest={crests[0]}
          roster={home}
          players={homePlayers}
          photos={photos}
          onChange={onHomeChange}
          onCommit={onHomeCommit}
        />
        <TeamRoster
          name={match.awayTeam.name || "Away"}
          crest={crests[1]}
          roster={away}
          players={awayPlayers}
          photos={photos}
          onChange={onAwayChange}
          onCommit={onAwayCommit}
        />
      </div>
    </Disclosure>
  );
}
