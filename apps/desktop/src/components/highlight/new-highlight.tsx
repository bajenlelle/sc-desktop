/**
 * New highlight: what kind of video, which games, and whose plays: in a personal space the account's own player
 * (asked once), in a club the team or one of its players (`ClubWho`). The kinds offered follow the subject. Create
 * makes the project with the kind's suggestion on its timeline and opens it.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { bestGameId, type GamePlayer, type MyGame } from "@scoutable/shared/lib/highlight-games";
import { PRESETS, type HighlightPreset } from "@scoutable/shared/lib/highlight-project";
import type { MyPlayer } from "@scoutable/shared/lib/my-player-db";
import { formatDate, PlayerChooser } from "@/components/highlight/highlight-parts";
import { PlayerPhoto } from "@/components/report/player-photo";
import { usePlayerPhotos } from "@/components/report/use-player-photos";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GroupedList, GroupHeader, GroupRow } from "@/components/ui/group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PopUpButton } from "@/components/ui/pop-up-button";
import { cn } from "@/lib/utils";

export interface KindOption {
  preset: HighlightPreset;
  label: string;
  description: string;
}

/** The kinds a player makes of their own plays (a personal space). */
export const PLAYER_KINDS: KindOption[] = [
  { preset: "game_recap", label: "Game recap", description: "Your best plays from one game, about 30 s" },
  { preset: "single_play", label: "Single play", description: "One play, for a quick post" },
  { preset: "mix", label: "Season mix", description: "Your best plays from several games, about a minute" },
  { preset: "recruiting", label: "Recruiting tape", description: "Wide 16:9 with an intro card, for coaches and scouts" },
];

/** The kinds a coach makes of one of their players. */
export const CLUB_PLAYER_KINDS: KindOption[] = [
  { preset: "potg", label: "Player of the game", description: "Their card, then their best plays from one game" },
  { preset: "game_recap", label: "Game recap", description: "Their best plays from one game, about 30 s" },
  { preset: "single_play", label: "Single play", description: "One play, for a quick post" },
  { preset: "mix", label: "Season mix", description: "Their best plays from several games, about a minute" },
  { preset: "recruiting", label: "Recruiting tape", description: "Wide 16:9 with an intro card, for coaches and scouts" },
];

/** The kinds a coach makes of the whole team. */
export const TEAM_KINDS: KindOption[] = [
  { preset: "team_recap", label: "Team recap", description: "The team's best plays from one game, in order, ending on the result" },
  { preset: "mix", label: "Season mix", description: "The team's best plays from several games, about a minute" },
  { preset: "single_play", label: "Single play", description: "One play, for a quick post" },
];

export interface NewHighlightChoice {
  preset: HighlightPreset;
  gameIds: string[];
}

function Mark({ on, round }: { on: boolean; round: boolean }) {
  return (
    <span className={cn("flex size-5 items-center justify-center border", round ? "rounded-full" : "rounded-[5px]", on ? "border-primary bg-primary text-primary-foreground" : "border-separator")}>
      {on && <Check className="size-3.5" />}
    </span>
  );
}

export function NewHighlightForm({
  kinds = PLAYER_KINDS,
  who,
  player,
  mine,
  missingVideo,
  creating,
  onChangePlayer,
  onCreate,
  onCancel,
}: {
  kinds?: KindOption[];
  /** Whose plays, chosen above the kinds (a club's team or player); without it the player's own, below. */
  who?: ReactNode;
  player?: MyPlayer;
  mine: MyGame[];
  missingVideo: ReadonlySet<string>;
  creating: boolean;
  onChangePlayer?: () => void;
  onCreate: (choice: NewHighlightChoice) => void;
  onCancel?: () => void;
}) {
  const usable = useMemo(() => mine.filter((g) => g.synced && g.candidates.length > 0 && !missingVideo.has(g.id)), [mine, missingVideo]);
  const [picked0, setPreset] = useState<HighlightPreset>(kinds[0].preset);
  // A subject that changed may not offer the kind picked: the first it offers then.
  const preset = kinds.some((k) => k.preset === picked0) ? picked0 : kinds[0].preset;
  const many = PRESETS[preset].games === "many";
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // A kind of one game starts on the best game; a mix on every game that can be used.
  useEffect(() => {
    if (many) setPicked(new Set(usable.map((g) => g.id)));
    else {
      const best = bestGameId(usable);
      setPicked(best ? new Set([best]) : new Set());
    }
  }, [many, usable]);

  const toggle = (id: string) =>
    setPicked((s) => {
      if (!many) return new Set([id]);
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const chosen = usable.filter((g) => picked.has(g.id));
  return (
    <div className="flex flex-col gap-6">
      {who}
      <section>
        <GroupHeader title="What to make" />
        <GroupedList aria-label="What to make">
          {kinds.map((k) => (
            <GroupRow
              key={k.preset}
              onClick={() => setPreset(k.preset)}
              leading={<Mark on={preset === k.preset} round />}
              label={k.label}
              description={k.description}
            />
          ))}
        </GroupedList>
      </section>

      <section>
        <GroupHeader title={many ? "Games" : "Game"} />
        <GroupedList aria-label={many ? "Games" : "Game"}>
          {mine.map((g) => {
            const missing = missingVideo.has(g.id);
            const blocked = missing || !g.synced || g.candidates.length === 0;
            return (
              <GroupRow
                key={g.id}
                onClick={blocked ? undefined : () => toggle(g.id)}
                disabled={blocked}
                leading={<Mark on={picked.has(g.id)} round={!many} />}
                label={`${g.homeTeam} – ${g.awayTeam}`}
                description={`${formatDate(g.date)} · ${g.line}`}
                trailing={
                  missing ? <Badge variant="warning">Video missing</Badge>
                  : !g.synced ? <Badge variant="secondary">Not synced</Badge>
                  : g.candidates.length === 0 ? <Badge variant="secondary">No plays</Badge>
                  : undefined
                }
              />
            );
          })}
        </GroupedList>
      </section>

      <div className="flex items-center justify-between gap-3 px-1">
        {player ? (
          <p className="min-w-0 truncate text-sm">
            <span className="text-muted-foreground">Your plays as </span>
            <span className="font-medium">{player.number ? `#${player.number} ` : ""}{player.name}</span>
            {onChangePlayer && <Button variant="link" size="sm" className="ml-1 h-auto p-0 align-baseline" onClick={onChangePlayer}>Change</Button>}
          </p>
        ) : (
          <span />
        )}
        <div className="flex shrink-0 gap-2">
          {onCancel && <Button variant="outline" onClick={onCancel}>Cancel</Button>}
          <Button disabled={chosen.length === 0 || creating} onClick={() => onCreate({ preset, gameIds: chosen.map((g) => g.id) })}>
            {creating ? "Creating…" : "Create highlight"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** A club's choice of whose plays: one of the teams in its games, and the whole team or one of its players. */
export function ClubWho({
  teams,
  team,
  onTeam,
  players,
  playerKey,
  onPlayer,
}: {
  teams: { name: string; games: number }[];
  team: string;
  onTeam: (name: string) => void;
  players: GamePlayer[];
  /** Null: the whole team. */
  playerKey: string | null;
  onPlayer: (personKey: string | null) => void;
}) {
  return (
    <section>
      <GroupHeader title="Who" />
      <GroupedList aria-label="Who">
        <GroupRow
          label="Team"
          trailing={
            <PopUpButton
              aria-label="Team"
              value={team}
              onValueChange={onTeam}
              options={teams.map((t) => ({ value: t.name, label: t.name, description: t.games === 1 ? "1 game" : `${t.games} games` }))}
              variant="field"
              size="sm"
              align="end"
            />
          }
        />
        <GroupRow label="Plays of" trailing={<PlaysOf players={players} playerKey={playerKey} onPlayer={onPlayer} />} />
      </GroupedList>
    </section>
  );
}

/** The "Plays of" button: the whole team or the player chosen, opening a searchable list of the team's players. */
function PlaysOf({ players, playerKey, onPlayer }: { players: GamePlayer[]; playerKey: string | null; onPlayer: (personKey: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const current = playerKey ? players.find((p) => p.personId === playerKey) : undefined;
  const photos = usePlayerPhotos(current ? [current.personId] : []);
  return (
    // Modal: in the New highlight dialog the list must take the scroll lock to scroll.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Plays of"
          className={cn(
            "inline-flex h-6 max-w-64 min-w-0 items-center justify-between gap-1.5 rounded-md bg-card pr-1 text-callout text-foreground shadow-xs ring-1 ring-separator outline-none",
            "transition-[background-color,transform] duration-100 hover:bg-fill-1 active:scale-[0.98] active:bg-fill-2 data-[state=open]:bg-fill-2",
            "focus-visible:ring-2 focus-visible:ring-selection",
            current ? "pl-1" : "pl-2",
          )}
        >
          {current && <PlayerPhoto photoKey={photos.get(current.personId)} px={18} fallback={null} />}
          <span className="truncate">{current ? `${current.number ? `#${current.number} ` : ""}${current.name}` : "The whole team"}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      {/* Solid, not the translucent material: over the dialog, the form's text would show through the list. */}
      <PopoverContent align="end" className="w-80 overflow-hidden bg-popover p-0 backdrop-blur-none">
        <PlayerChooser
          players={players}
          value={playerKey}
          onChoose={(k) => {
            onPlayer(k);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
