/**
 * The Highlights page's suggestions (2026-12-05): a ready-made video per game, opened with one click
 * (packages/shared/lib/highlight-suggestions.ts). The best game is shown large while the space has no highlight yet;
 * the others are cards. Games that can't make one are listed quietly with what to do.
 *
 * Stills are the whole game frame (lib/highlight-stills.ts), cropped to the card's 3:4 around its middle, where a
 * broadcast keeps the ball: a 9:16 window often shows the empty half of the court before a play is framed.
 */
import { Loader2 } from "lucide-react";
import type { BlockedReason, GameSuggestion } from "@scoutable/shared/lib/highlight-suggestions";
import { formatDate, formatLength } from "@/components/highlight/highlight-parts";
import { Button } from "@/components/ui/button";
import { GroupedList, GroupFooter, GroupHeader, GroupRow } from "@/components/ui/group";
import { useHighlightStill } from "@/lib/highlight-stills";
import { cn } from "@/lib/utils";

export interface SuggestionView {
  s: GameSuggestion;
  /** "vs Borås Basket", or the game when the subject's side isn't known. */
  against: string;
  /** The game's video on this computer. */
  path: string | null;
}

function Poster({ v, className }: { v: SuggestionView; className?: string }) {
  const still = useHighlightStill(v.path && v.s.posterAt !== null ? { path: v.path, at: v.s.posterAt, crop: null } : null);
  return (
    <span className={cn("relative block overflow-hidden rounded-xl bg-black", className)}>
      {still && <img src={still} alt="" draggable={false} className="absolute inset-0 size-full object-cover" data-suggestion-still />}
    </span>
  );
}

const playsText = (n: number) => (n === 1 ? "1 play" : `${n} plays`);

/** The best game, large: the line it was, who against, and one button. */
export function SuggestionHero({ v, own, making, onMake }: { v: SuggestionView; own: boolean; making: boolean; onMake: () => void }) {
  const { s } = v;
  return (
    <section aria-label="Your best game" className="flex items-center gap-8" data-suggestion-hero={s.game.id}>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={onMake}
        disabled={making}
        className="shrink-0 rounded-xl outline-none transition-transform duration-100 active:scale-[0.98]"
      >
        <Poster v={v} className="aspect-[3/4] w-52" />
      </button>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <p className="text-callout text-muted-foreground">
          {own ? "Your best game" : "The team's best game"} · {formatDate(s.game.date)}
        </p>
        {s.game.line && <h2 className="text-large-title font-semibold tracking-tight text-foreground nums">{s.game.line}</h2>}
        <p className="text-body text-foreground">{v.against}</p>
        <p className="mt-1 text-callout text-muted-foreground nums">
          {own ? "Your" : "The"} {s.plays === 1 ? "best play" : `${s.plays} best plays`}, {formatLength(s.seconds)}, ready to send to {own ? "your" : "a"} phone
        </p>
        <Button className="mt-4" disabled={making} onClick={onMake}>
          {making && <Loader2 className="animate-spin motion-reduce:animate-none" />}
          {own ? "Make my highlight" : "Make the team recap"}
        </Button>
      </div>
    </section>
  );
}

/** A game's video as a card: its still, the line, who against and when, how long. The whole card makes it. */
export function SuggestionCard({ v, making, busy = false, onMake }: { v: SuggestionView; making: boolean; /** Another highlight is being made. */ busy?: boolean; onMake: () => void }) {
  const { s } = v;
  return (
    <button
      type="button"
      onClick={onMake}
      disabled={making || busy}
      aria-label={`Make a highlight of ${v.against}, ${formatDate(s.game.date)}: ${playsText(s.plays)}, ${formatLength(s.seconds)}`}
      className="group relative block w-full overflow-hidden rounded-xl text-left outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-default"
      data-suggestion={s.game.id}
    >
      <Poster v={v} className="aspect-[3/4] w-full transition-transform duration-300 ease-out group-hover:scale-[1.03] motion-reduce:transition-none" />
      <span className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-black/85 via-black/45 to-transparent" />
      <span className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-0.5 p-3 text-white">
        {s.game.line && <span className="text-title-3 font-semibold tracking-tight nums">{s.game.line}</span>}
        <span className="truncate text-callout text-white/85">{v.against}</span>
        <span className="text-subheadline text-white/65 nums">
          {formatDate(s.game.date)} · {playsText(s.plays)} · {formatLength(s.seconds)}
        </span>
      </span>
      {making && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/40">
          <Loader2 className="size-6 animate-spin text-white motion-reduce:animate-none" />
        </span>
      )}
    </button>
  );
}

const REASON: Record<BlockedReason, { text: (own: boolean) => string; action: string | null }> = {
  video_missing: { text: () => "The game's video isn't on this computer", action: "Open game" },
  not_synced: { text: () => "The plays aren't placed in the video yet", action: "Open game" },
  no_plays: { text: (own) => (own ? "No baskets, blocks or steals by you" : "No baskets, blocks or steals"), action: null },
};

/** Games that can't make a highlight yet, with what to do. */
export function BlockedGames({ games, own, onFix }: {
  games: { id: string; label: string; date: string; reason: BlockedReason }[];
  own: boolean;
  onFix: (gameId: string) => void;
}) {
  if (games.length === 0) return null;
  return (
    <section aria-label="Not ready yet">
      <GroupHeader title="Not ready yet" />
      <GroupedList>
        {games.map((g) => {
          const r = REASON[g.reason];
          return (
            <GroupRow
              key={g.id}
              label={g.label}
              description={`${formatDate(g.date)} · ${r.text(own)}`}
              trailing={
                r.action ? (
                  <Button variant="ghost" size="sm" onClick={() => onFix(g.id)}>
                    {r.action}
                  </Button>
                ) : undefined
              }
            />
          );
        })}
      </GroupedList>
      <GroupFooter>A game makes a highlight once its video is here and its plays are placed in it.</GroupFooter>
    </section>
  );
}
