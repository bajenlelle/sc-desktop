/**
 * New highlight: what kind of video, which games, and whose plays (the account's own player, asked once). Create
 * makes the project with the kind's suggestion on its timeline and opens it.
 */
import { useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { bestGameId, type MyGame } from "@scoutable/shared/lib/highlight-games";
import { PRESETS, type HighlightPreset } from "@scoutable/shared/lib/highlight-project";
import type { MyPlayer } from "@scoutable/shared/lib/my-player-db";
import { formatDate } from "@/components/highlight/highlight-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { GroupedList, GroupHeader, GroupRow } from "@/components/ui/group";
import { cn } from "@/lib/utils";

/** The kinds a player makes. Team recap and player of the game come with the coach's version. */
const KINDS: { preset: HighlightPreset; label: string; description: string }[] = [
  { preset: "game_recap", label: "Game recap", description: "Your best plays from one game, about 30 s" },
  { preset: "single_play", label: "Single play", description: "One play, for a quick post" },
  { preset: "mix", label: "Season mix", description: "Your best plays from several games, about a minute" },
  { preset: "recruiting", label: "Recruiting tape", description: "Wide 16:9 with an intro card, for coaches and scouts" },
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
  player,
  mine,
  missingVideo,
  creating,
  onChangePlayer,
  onCreate,
  onCancel,
}: {
  player: MyPlayer;
  mine: MyGame[];
  missingVideo: ReadonlySet<string>;
  creating: boolean;
  onChangePlayer: () => void;
  onCreate: (choice: NewHighlightChoice) => void;
  onCancel?: () => void;
}) {
  const usable = useMemo(() => mine.filter((g) => g.synced && g.candidates.length > 0 && !missingVideo.has(g.id)), [mine, missingVideo]);
  const [preset, setPreset] = useState<HighlightPreset>("game_recap");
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
      <section>
        <GroupHeader title="Kind" />
        <GroupedList aria-label="Kind">
          {KINDS.map((k) => (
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
        <p className="min-w-0 truncate text-sm">
          <span className="text-muted-foreground">Your plays as </span>
          <span className="font-medium">{player.number ? `#${player.number} ` : ""}{player.name}</span>
          <Button variant="link" size="sm" className="ml-1 h-auto p-0 align-baseline" onClick={onChangePlayer}>Change</Button>
        </p>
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
